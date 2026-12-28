-- BYTECH V12.5.6 | Proformas, apartados, abonos y cupones
-- Ejecutar UNA SOLA VEZ en Supabase > SQL Editor después de las migraciones
-- actuales de Bytech (incluida upgrade_descuento_por_articulo.sql).
-- Conserva ventas, productos, clientes, inventario y comprobantes existentes.

begin;

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. Pagos parciales: una venta puede quedar pagada o con saldo pendiente.
-- -----------------------------------------------------------------------------
alter table public.bytech_sales
  add column if not exists amount_paid numeric(12,2),
  add column if not exists balance_due numeric(12,2),
  add column if not exists payment_status text,
  add column if not exists was_apartado boolean not null default false,
  add column if not exists coupon_code text not null default '',
  add column if not exists coupon_discount_total numeric(12,2) not null default 0;

-- Las ventas anteriores se consideran canceladas por el importe total, porque
-- el sistema anterior no manejaba saldos pendientes ni historial de abonos.
update public.bytech_sales
   set amount_paid = case when sale_status = 'cancelled' then 0 else total end,
       balance_due = 0,
       payment_status = 'paid',
       was_apartado = false
 where amount_paid is null or balance_due is null or payment_status is null;

alter table public.bytech_sales
  alter column amount_paid set default 0,
  alter column amount_paid set not null,
  alter column balance_due set default 0,
  alter column balance_due set not null,
  alter column payment_status set default 'paid',
  alter column payment_status set not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'bytech_sales_payment_status_check' and conrelid = 'public.bytech_sales'::regclass) then
    alter table public.bytech_sales add constraint bytech_sales_payment_status_check
      check (payment_status in ('paid', 'partial'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'bytech_sales_payment_amounts_check' and conrelid = 'public.bytech_sales'::regclass) then
    alter table public.bytech_sales add constraint bytech_sales_payment_amounts_check
      check (amount_paid >= 0 and balance_due >= 0 and coupon_discount_total >= 0);
  end if;
end $$;

create table if not exists public.bytech_sale_payments (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.bytech_sales(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  payment_method text not null default 'No especificado',
  reference text not null default '',
  notes text not null default '',
  is_initial boolean not null default false,
  received_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists bytech_sale_payments_sale_created_idx
  on public.bytech_sale_payments(sale_id, created_at desc);

alter table public.bytech_sale_payments enable row level security;
revoke all on table public.bytech_sale_payments from anon, authenticated;
grant select on table public.bytech_sale_payments to authenticated;
drop policy if exists "Admins can read sale payments" on public.bytech_sale_payments;
create policy "Admins can read sale payments"
  on public.bytech_sale_payments for select to authenticated
  using ((select public.is_bytech_admin()));

-- Crea un único registro histórico por venta antigua, sin duplicarlo al re-ejecutar.
insert into public.bytech_sale_payments (sale_id, amount, payment_method, notes, is_initial, received_by, created_at)
select s.id, s.total, coalesce(nullif(s.payment_method, ''), 'No especificado'),
       'Registro histórico generado durante la actualización de pagos.', true, s.created_by, s.created_at
  from public.bytech_sales s
 where s.total > 0
   and s.sale_status <> 'cancelled'
   and not exists (select 1 from public.bytech_sale_payments p where p.sale_id = s.id);

-- -----------------------------------------------------------------------------
-- 2. Cupones y sus redenciones.
-- -----------------------------------------------------------------------------
create table if not exists public.bytech_coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  discount_type text not null check (discount_type in ('amount', 'percent')),
  discount_value numeric(12,2) not null check (discount_value > 0),
  min_purchase_amount numeric(12,2) not null default 0 check (min_purchase_amount >= 0),
  starts_on date,
  expires_on date,
  usage_limit integer check (usage_limit is null or usage_limit > 0),
  per_customer_limit integer not null default 1 check (per_customer_limit > 0),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bytech_coupons_percent_limit check (discount_type <> 'percent' or discount_value <= 100),
  constraint bytech_coupons_dates_check check (expires_on is null or starts_on is null or expires_on >= starts_on)
);

-- Modalidad de distribución y alcance del descuento. NULL en product_ids = todos los productos.
alter table public.bytech_coupons
  add column if not exists audience text not null default 'public' check (audience in ('public','individual')),
  add column if not exists assigned_customer_id uuid references public.bytech_customers(id) on delete restrict,
  add column if not exists product_ids uuid[];

alter table public.bytech_coupons drop constraint if exists bytech_coupons_individual_customer_check;
alter table public.bytech_coupons add constraint bytech_coupons_individual_customer_check
  check (audience <> 'individual' or assigned_customer_id is not null) not valid;
alter table public.bytech_coupons validate constraint bytech_coupons_individual_customer_check;

create or replace function public.set_bytech_coupon_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.code := upper(regexp_replace(btrim(coalesce(new.code, '')), '[^A-Za-z0-9_-]', '', 'g'));
  new.updated_at := now();
  if length(new.code) < 3 then raise exception 'El código del cupón debe tener al menos 3 caracteres.'; end if;
  return new;
end;
$$;

drop trigger if exists bytech_coupons_set_fields on public.bytech_coupons;
create trigger bytech_coupons_set_fields
before insert or update on public.bytech_coupons
for each row execute function public.set_bytech_coupon_fields();

create table if not exists public.bytech_coupon_redemptions (
  id uuid primary key default gen_random_uuid(),
  coupon_id uuid not null references public.bytech_coupons(id) on delete restrict,
  sale_id uuid not null unique references public.bytech_sales(id) on delete restrict,
  coupon_code text not null,
  customer_key text not null,
  customer_name text not null default '',
  discount_amount numeric(12,2) not null check (discount_amount >= 0),
  redeemed_by uuid references auth.users(id) on delete set null,
  redeemed_at timestamptz not null default now()
);

create index if not exists bytech_coupon_redemptions_coupon_idx
  on public.bytech_coupon_redemptions(coupon_id, redeemed_at desc);
create index if not exists bytech_coupon_redemptions_customer_idx
  on public.bytech_coupon_redemptions(coupon_id, customer_key);

alter table public.bytech_coupons enable row level security;
alter table public.bytech_coupon_redemptions enable row level security;
revoke all on table public.bytech_coupons from anon, authenticated;
revoke all on table public.bytech_coupon_redemptions from anon, authenticated;
grant select, insert, update on table public.bytech_coupons to authenticated;
grant select on table public.bytech_coupon_redemptions to authenticated;
drop policy if exists "Admins manage Bytech coupons" on public.bytech_coupons;
create policy "Admins manage Bytech coupons" on public.bytech_coupons for all to authenticated
  using ((select public.is_bytech_admin())) with check ((select public.is_bytech_admin()));
drop policy if exists "Admins read Bytech coupon redemptions" on public.bytech_coupon_redemptions;
create policy "Admins read Bytech coupon redemptions" on public.bytech_coupon_redemptions for select to authenticated
  using ((select public.is_bytech_admin()));

-- Valida un cupón para mostrar la vista previa en el formulario. La venta vuelve
-- a validar todo dentro de la transacción de creación.
drop function if exists public.preview_bytech_coupon(text, uuid, text, text, numeric);

create or replace function public.preview_bytech_coupon(
  p_code text,
  p_customer_id uuid,
  p_customer_identification text,
  p_customer_name text,
  p_subtotal numeric
)
returns table (
  coupon_id uuid,
  coupon_code text,
  discount_type text,
  discount_value numeric,
  discount_amount numeric,
  min_purchase_amount numeric,
  expires_on date,
  audience text,
  assigned_customer_id uuid,
  product_ids uuid[]
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_coupon public.bytech_coupons%rowtype;
  v_customer_key text;
  v_used integer;
  v_total_used integer;
  v_discount numeric(12,2);
  v_today date := (timezone('America/Costa_Rica', now()))::date;
begin
  if not public.is_bytech_admin() then raise exception 'No tenés permisos para validar cupones.'; end if;
  select * into v_coupon from public.bytech_coupons c
   where c.code = upper(btrim(coalesce(p_code, ''))) and c.is_active = true;
  if not found then raise exception 'El cupón no existe o está desactivado.'; end if;
  if v_coupon.audience = 'individual' and (v_coupon.assigned_customer_id is null or v_coupon.assigned_customer_id <> p_customer_id) then
    raise exception 'Este cupón es individual y está asignado a otro cliente.';
  end if;
  if v_coupon.starts_on is not null and v_today < v_coupon.starts_on then raise exception 'Este cupón todavía no está vigente.'; end if;
  if v_coupon.expires_on is not null and v_today > v_coupon.expires_on then raise exception 'Este cupón ya venció.'; end if;
  if v_coupon.product_ids is null and coalesce(p_subtotal, 0) < v_coupon.min_purchase_amount then
    raise exception 'La compra mínima para este cupón es ₡%.', to_char(v_coupon.min_purchase_amount, 'FM999,999,990.00');
  end if;
  select count(*) into v_total_used from public.bytech_coupon_redemptions r where r.coupon_id = v_coupon.id;
  if v_coupon.usage_limit is not null and v_total_used >= v_coupon.usage_limit then raise exception 'Este cupón ya alcanzó su límite de usos.'; end if;
  v_customer_key := case
    when p_customer_id is not null then 'customer:' || p_customer_id::text
    when nullif(regexp_replace(upper(coalesce(p_customer_identification, '')), '[^A-Z0-9]', '', 'g'), '') is not null
      then 'id:' || regexp_replace(upper(coalesce(p_customer_identification, '')), '[^A-Z0-9]', '', 'g')
    else case when lower(btrim(coalesce(p_customer_name, ''))) in ('', 'consumidor final', 'cliente ocasional')
       then 'anonymous:' || gen_random_uuid()::text
       else 'name:' || lower(btrim(p_customer_name)) end
  end;
  select count(*) into v_used from public.bytech_coupon_redemptions r
   where r.coupon_id = v_coupon.id and r.customer_key = v_customer_key;
  if v_used >= v_coupon.per_customer_limit then raise exception 'Este cliente ya utilizó el máximo permitido para este cupón.'; end if;
  v_discount := case when v_coupon.discount_type = 'percent'
    then round(coalesce(p_subtotal, 0) * v_coupon.discount_value / 100, 2)
    else least(coalesce(p_subtotal, 0), v_coupon.discount_value) end;
  return query select v_coupon.id, v_coupon.code, v_coupon.discount_type, v_coupon.discount_value,
    v_discount, v_coupon.min_purchase_amount, v_coupon.expires_on,
    v_coupon.audience, v_coupon.assigned_customer_id, v_coupon.product_ids;
end;
$$;

revoke all on function public.preview_bytech_coupon(text, uuid, text, text, numeric) from public, anon;
grant execute on function public.preview_bytech_coupon(text, uuid, text, text, numeric) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Proformas: no crean ventas y NO rebajan inventario.
-- -----------------------------------------------------------------------------
create sequence if not exists public.bytech_proforma_sequence start with 1;

create table if not exists public.bytech_proformas (
  id uuid primary key default gen_random_uuid(),
  proforma_number text not null unique,
  customer_id uuid references public.bytech_customers(id) on delete set null,
  customer_name text not null default 'Consumidor final',
  customer_identification text not null default '',
  customer_email text not null default '',
  customer_phone text not null default '',
  customer_address text not null default '',
  seller_name text not null default '',
  seller_identification text not null default '',
  seller_contact text not null default '',
  notes text not null default '',
  subtotal numeric(12,2) not null default 0,
  subtotal_after_product_discount numeric(12,2) not null default 0,
  product_discount_total numeric(12,2) not null default 0,
  sale_discount_total numeric(12,2) not null default 0,
  shipping_included boolean not null default false,
  shipping_cost numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'expired', 'converted')),
  expires_at date not null,
  converted_sale_id uuid references public.bytech_sales(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.bytech_proforma_items (
  id uuid primary key default gen_random_uuid(),
  proforma_id uuid not null references public.bytech_proformas(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_code text not null default '',
  product_name text not null,
  product_brand text not null default '',
  quantity integer not null check (quantity > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  unit_regular_price numeric(12,2) not null check (unit_regular_price >= 0),
  product_discount_total numeric(12,2) not null default 0,
  item_discount_type text not null default 'amount' check (item_discount_type in ('amount', 'percent')),
  item_discount_value numeric(12,2) not null default 0,
  item_discount_total numeric(12,2) not null default 0,
  line_total numeric(12,2) not null check (line_total >= 0),
  created_at timestamptz not null default now()
);

create index if not exists bytech_proformas_created_idx on public.bytech_proformas(created_at desc);
create index if not exists bytech_proformas_status_idx on public.bytech_proformas(status, expires_at);
create index if not exists bytech_proforma_items_proforma_idx on public.bytech_proforma_items(proforma_id);

alter table public.bytech_proformas enable row level security;
alter table public.bytech_proforma_items enable row level security;
revoke all on table public.bytech_proformas from anon, authenticated;
revoke all on table public.bytech_proforma_items from anon, authenticated;
grant select on table public.bytech_proformas to authenticated;
grant select on table public.bytech_proforma_items to authenticated;
drop policy if exists "Admins read Bytech proformas" on public.bytech_proformas;
create policy "Admins read Bytech proformas" on public.bytech_proformas for select to authenticated
  using ((select public.is_bytech_admin()));
drop policy if exists "Admins read Bytech proforma items" on public.bytech_proforma_items;
create policy "Admins read Bytech proforma items" on public.bytech_proforma_items for select to authenticated
  using ((select public.is_bytech_admin()));

create or replace function public.create_bytech_proforma(
  p_customer_id uuid,
  p_customer_name text,
  p_customer_identification text,
  p_customer_email text,
  p_customer_phone text,
  p_customer_address text,
  p_seller_name text,
  p_seller_identification text,
  p_seller_contact text,
  p_notes text,
  p_items jsonb,
  p_sale_discount_type text,
  p_sale_discount_value numeric,
  p_shipping_included boolean,
  p_shipping_cost numeric,
  p_validity_days integer
)
returns table (proforma_id uuid, proforma_number text, total numeric, expires_at date)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer public.bytech_customers%rowtype;
  v_proforma_id uuid;
  v_proforma_number text;
  v_item jsonb;
  v_product public.products%rowtype;
  v_qty integer;
  v_unit numeric(12,2);
  v_regular numeric(12,2);
  v_item_discount numeric(12,2);
  v_item_discount_type text;
  v_item_discount_value numeric(12,2);
  v_line numeric(12,2);
  v_gross numeric(12,2) := 0;
  v_net_before_manual numeric(12,2) := 0;
  v_catalog_discount numeric(12,2) := 0;
  v_manual_discount numeric(12,2) := 0;
  v_net numeric(12,2) := 0;
  v_sale_discount numeric(12,2) := 0;
  v_discount_type text;
  v_discount_value numeric(12,2);
  v_shipping_included boolean := coalesce(p_shipping_included, false);
  v_shipping numeric(12,2) := 0;
  v_total numeric(12,2) := 0;
  v_days integer := least(90, greatest(1, coalesce(p_validity_days, 15)));
  v_today date := (timezone('America/Costa_Rica', now()))::date;
begin
  if not public.is_bytech_admin() then raise exception 'No tenés permisos para crear proformas.'; end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'Agregá al menos un producto para generar la proforma.';
  end if;
  if jsonb_array_length(p_items) > 100 then raise exception 'Una proforma no puede contener más de 100 líneas.'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) e(value) group by e.value->>'product_id' having count(*) > 1) then
    raise exception 'Un producto aparece más de una vez en la proforma.';
  end if;
  if p_customer_id is not null then
    select * into v_customer from public.bytech_customers c where c.id = p_customer_id and c.is_active = true;
    if not found then raise exception 'El cliente seleccionado no existe o está inactivo.'; end if;
  end if;

  v_proforma_number := 'PF-' || to_char(timezone('America/Costa_Rica', now()), 'YYYY') || '-' ||
    lpad(nextval('public.bytech_proforma_sequence'::regclass)::text, 6, '0');
  insert into public.bytech_proformas (
    proforma_number, customer_id, customer_name, customer_identification, customer_email,
    customer_phone, customer_address, seller_name, seller_identification, seller_contact,
    notes, expires_at, created_by
  ) values (
    v_proforma_number, p_customer_id,
    case when p_customer_id is not null then v_customer.name else coalesce(nullif(btrim(p_customer_name), ''), 'Consumidor final') end,
    case when p_customer_id is not null then v_customer.identification else coalesce(btrim(p_customer_identification), '') end,
    case when p_customer_id is not null then v_customer.email else coalesce(btrim(p_customer_email), '') end,
    case when p_customer_id is not null then v_customer.phone else coalesce(btrim(p_customer_phone), '') end,
    case when p_customer_id is not null then v_customer.address else coalesce(btrim(p_customer_address), '') end,
    coalesce(btrim(p_seller_name), ''), coalesce(btrim(p_seller_identification), ''), coalesce(btrim(p_seller_contact), ''),
    coalesce(btrim(p_notes), ''), v_today + v_days, auth.uid()
  ) returning id into v_proforma_id;

  for v_item in select e.value from jsonb_array_elements(p_items) e(value) loop
    if nullif(v_item->>'product_id', '') is null then raise exception 'Uno de los productos no es válido.'; end if;
    if coalesce(v_item->>'quantity', '') !~ '^[0-9]+$' then raise exception 'La cantidad de uno de los productos no es válida.'; end if;
    v_qty := (v_item->>'quantity')::integer;
    if v_qty < 1 then raise exception 'La cantidad debe ser mayor que cero.'; end if;
    select * into v_product from public.products p where p.id = (v_item->>'product_id')::uuid and p.status = 'active';
    if not found then raise exception 'Uno de los productos ya no está activo.'; end if;
    v_unit := coalesce(v_product.price, v_product.discount_price, v_product.normal_price, 0);
    v_regular := greatest(coalesce(nullif(v_product.normal_price, 0), v_unit), v_unit);
    if v_unit < 0 or v_regular < 0 then raise exception 'El precio de un producto no es válido.'; end if;
    v_item_discount_type := coalesce(nullif(v_item->>'item_discount_type', ''), 'amount');
    if v_item_discount_type not in ('amount', 'percent') then raise exception 'El tipo de descuento por artículo no es válido.'; end if;
    v_item_discount_value := round(coalesce(nullif(v_item->>'item_discount_value', '')::numeric, 0), 2);
    if v_item_discount_value < 0 or (v_item_discount_type = 'percent' and v_item_discount_value > 100) then raise exception 'El descuento de un artículo no es válido.'; end if;
    if v_item_discount_type = 'percent' then
      v_item_discount := round(v_unit * v_qty * v_item_discount_value / 100, 2);
    else
      v_item_discount := v_item_discount_value;
    end if;
    if v_item_discount > v_unit * v_qty + 0.009 then raise exception 'El descuento de un artículo supera su importe.'; end if;
    v_line := round(greatest(0, v_unit * v_qty - v_item_discount), 2);
    v_gross := v_gross + round(v_regular * v_qty, 2);
    v_net_before_manual := v_net_before_manual + round(v_unit * v_qty, 2);
    v_catalog_discount := v_catalog_discount + round(greatest(v_regular - v_unit, 0) * v_qty, 2);
    v_manual_discount := v_manual_discount + v_item_discount;
    insert into public.bytech_proforma_items (
      proforma_id, product_id, product_code, product_name, product_brand, quantity,
      unit_price, unit_regular_price, product_discount_total, item_discount_type,
      item_discount_value, item_discount_total, line_total
    ) values (
      v_proforma_id, v_product.id, coalesce(v_product.slug, ''), v_product.title, coalesce(v_product.brand, ''), v_qty,
      v_unit, v_regular, round(greatest(v_regular - v_unit, 0) * v_qty, 2), v_item_discount_type,
      v_item_discount_value, v_item_discount, v_line
    );
  end loop;

  v_net := round(greatest(0, v_net_before_manual - v_manual_discount), 2);
  v_discount_type := coalesce(nullif(btrim(p_sale_discount_type), ''), 'amount');
  v_discount_value := round(coalesce(p_sale_discount_value, 0), 2);
  if v_discount_value < 0 then raise exception 'El descuento adicional no puede ser negativo.'; end if;
  if v_discount_type = 'amount' then v_sale_discount := v_discount_value;
  elsif v_discount_type = 'percent' then
    if v_discount_value > 100 then raise exception 'El descuento porcentual no puede superar el 100 por ciento.'; end if;
    v_sale_discount := round(v_net * v_discount_value / 100, 2);
  else raise exception 'El tipo de descuento adicional no es válido.';
  end if;
  if v_sale_discount > v_net + 0.009 then raise exception 'El descuento adicional supera el subtotal.'; end if;
  if coalesce(p_shipping_cost, 0) < 0 then raise exception 'El costo de envío no puede ser negativo.'; end if;
  v_shipping := case when v_shipping_included then coalesce(p_shipping_cost, 0) else 0 end;
  if v_shipping > 99999999 then raise exception 'El costo de envío no es válido.'; end if;
  v_total := round(v_net - v_sale_discount + v_shipping, 2);

  update public.bytech_proformas set
    subtotal = round(v_gross, 2),
    subtotal_after_product_discount = v_net,
    product_discount_total = round(v_catalog_discount + v_manual_discount, 2),
    sale_discount_total = v_sale_discount,
    shipping_included = v_shipping_included,
    shipping_cost = v_shipping,
    total = v_total
  where id = v_proforma_id;

  return query select v_proforma_id, v_proforma_number, v_total, v_today + v_days;
end;
$$;

create or replace function public.set_bytech_proforma_status(p_proforma_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_current public.bytech_proformas%rowtype;
begin
  if not public.is_bytech_admin() then raise exception 'No tenés permisos para actualizar proformas.'; end if;
  if p_status not in ('accepted', 'rejected') then raise exception 'El estado solicitado no está permitido.'; end if;
  select * into v_current from public.bytech_proformas p where p.id = p_proforma_id for update;
  if not found then raise exception 'No se encontró la proforma.'; end if;
  if v_current.status = 'converted' then raise exception 'La proforma ya fue convertida en venta.'; end if;
  if v_current.expires_at < (timezone('America/Costa_Rica', now()))::date and p_status = 'accepted' then raise exception 'La proforma está vencida y no se puede aceptar.'; end if;
  update public.bytech_proformas set status = p_status where id = p_proforma_id;
end;
$$;

revoke all on function public.create_bytech_proforma(uuid,text,text,text,text,text,text,text,text,text,jsonb,text,numeric,boolean,numeric,integer) from public, anon;
grant execute on function public.create_bytech_proforma(uuid,text,text,text,text,text,text,text,text,text,jsonb,text,numeric,boolean,numeric,integer) to authenticated;
revoke all on function public.set_bytech_proforma_status(uuid,text) from public, anon;
grant execute on function public.set_bytech_proforma_status(uuid,text) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Venta con cupón, apartado o pago completo, y conversión atómica de proforma.
-- Esta envoltura utiliza la RPC existente para validar precios, descuentos por línea
-- y stock. Cualquier error revierte también la venta y el rebajo de inventario.
-- -----------------------------------------------------------------------------
create or replace function public.create_bytech_sale_with_commercial_terms(
  p_customer_id uuid,
  p_customer_name text,
  p_customer_identification text,
  p_customer_email text,
  p_customer_phone text,
  p_customer_address text,
  p_seller_name text,
  p_seller_identification text,
  p_seller_contact text,
  p_payment_method text,
  p_notes text,
  p_items jsonb,
  p_sale_discount_type text,
  p_sale_discount_value numeric,
  p_document_type text,
  p_electronic_invoice_status text,
  p_electronic_invoice_number text,
  p_electronic_invoice_key text,
  p_electronic_invoice_provider text,
  p_electronic_invoice_url text,
  p_shipping_included boolean,
  p_shipping_cost numeric,
  p_coupon_code text,
  p_initial_payment numeric,
  p_proforma_id uuid
)
returns table (
  sale_id uuid,
  receipt_number text,
  subtotal numeric,
  subtotal_after_product_discount numeric,
  product_discount_total numeric,
  sale_discount_total numeric,
  total numeric,
  shipping_included boolean,
  shipping_cost numeric,
  amount_paid numeric,
  balance_due numeric,
  payment_status text,
  coupon_discount_total numeric
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base record;
  v_coupon public.bytech_coupons%rowtype;
  v_proforma public.bytech_proformas%rowtype;
  v_customer_key text;
  v_usage_count integer;
  v_total_usage integer;
  v_coupon_discount numeric(12,2) := 0;
  v_coupon_base numeric(12,2) := 0;
  v_coupon_code text := upper(btrim(coalesce(p_coupon_code, '')));
  v_discount_type text := coalesce(nullif(btrim(p_sale_discount_type), ''), 'amount');
  v_discount_value numeric(12,2) := round(coalesce(p_sale_discount_value, 0), 2);
  v_final_total numeric(12,2);
  v_initial_payment numeric(12,2);
  v_balance numeric(12,2);
  v_status text;
  v_proforma_item_count integer;
  v_payload_item_count integer;
  v_items_for_base jsonb := coalesce(p_items, '[]'::jsonb);
  v_today date := (timezone('America/Costa_Rica', now()))::date;
begin
  if not public.is_bytech_admin() then raise exception 'No tenés permisos para registrar ventas.'; end if;
  if v_discount_value < 0 then raise exception 'El descuento adicional no puede ser negativo.'; end if;

  if p_proforma_id is not null then
    select * into v_proforma from public.bytech_proformas p where p.id = p_proforma_id for update;
    if not found then raise exception 'No se encontró la proforma que intentás convertir.'; end if;
    if v_proforma.status not in ('pending', 'accepted') then raise exception 'La proforma no se encuentra disponible para convertir.'; end if;
    if v_proforma.expires_at < v_today then raise exception 'La proforma está vencida. Actualizá la cotización antes de convertirla.'; end if;
    if v_coupon_code <> '' or v_discount_value > 0 then raise exception 'Para conservar el precio cotizado, quitá el cupón y el descuento general antes de convertir esta proforma.'; end if;
    select count(*) into v_proforma_item_count from public.bytech_proforma_items i where i.proforma_id = p_proforma_id;
    select count(*) into v_payload_item_count from jsonb_array_elements(coalesce(p_items, '[]'::jsonb));
    if v_proforma_item_count = 0 or v_payload_item_count <> v_proforma_item_count then
      raise exception 'El detalle de la venta ya no coincide con la proforma. Volvé a cargarla antes de convertir.';
    end if;
    if exists (
      select 1 from public.bytech_proforma_items pi
      where pi.proforma_id = p_proforma_id
        and not exists (
          select 1 from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e(value)
          where (e.value->>'product_id')::uuid = pi.product_id
            and (e.value->>'quantity')::integer = pi.quantity
        )
    ) then raise exception 'Los productos o cantidades cambiaron respecto a la proforma. Volvé a cargarla.'; end if;
    -- La RPC base valida stock y registra la venta usando precios vigentes. Para
    -- evitar que un cambio posterior del catálogo invalide descuentos ya cotizados,
    -- se omiten temporalmente descuentos por línea y luego se restauran los valores
    -- exactos de la proforma en la misma transacción.
    select coalesce(jsonb_agg(
      jsonb_set(
        jsonb_set(entry.value, '{item_discount_type}', '"amount"'::jsonb, true),
        '{item_discount_value}', '0'::jsonb, true
      )
    ), '[]'::jsonb)
      into v_items_for_base
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as entry(value);
  end if;

  if v_coupon_code <> '' then
    if v_discount_value > 0 then raise exception 'No se puede combinar un cupón con el descuento adicional de la venta.'; end if;
    select * into v_coupon from public.bytech_coupons c where c.code = v_coupon_code and c.is_active = true for update;
    if not found then raise exception 'El cupón no existe o está desactivado.'; end if;
    if v_coupon.audience = 'individual' and (v_coupon.assigned_customer_id is null or v_coupon.assigned_customer_id <> p_customer_id) then
      raise exception 'Este cupón es individual y está asignado a otro cliente.';
    end if;
    if v_coupon.product_ids is not null and not exists (select 1 from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e(value) where (e.value->>'product_id')::uuid = any(v_coupon.product_ids)) then
      raise exception 'Ningún producto de la venta cumple las condiciones de este cupón.';
    end if;
    if v_coupon.starts_on is not null and v_today < v_coupon.starts_on then raise exception 'Este cupón todavía no está vigente.'; end if;
    if v_coupon.expires_on is not null and v_today > v_coupon.expires_on then raise exception 'Este cupón ya venció.'; end if;
    select count(*) into v_total_usage from public.bytech_coupon_redemptions r where r.coupon_id = v_coupon.id;
    if v_coupon.usage_limit is not null and v_total_usage >= v_coupon.usage_limit then raise exception 'Este cupón ya alcanzó su límite de usos.'; end if;
    v_customer_key := case
      when p_customer_id is not null then 'customer:' || p_customer_id::text
      when nullif(regexp_replace(upper(coalesce(p_customer_identification, '')), '[^A-Z0-9]', '', 'g'), '') is not null
        then 'id:' || regexp_replace(upper(coalesce(p_customer_identification, '')), '[^A-Z0-9]', '', 'g')
      else case when lower(btrim(coalesce(p_customer_name, ''))) in ('', 'consumidor final', 'cliente ocasional')
           then 'anonymous:' || gen_random_uuid()::text
           else 'name:' || lower(btrim(p_customer_name)) end
    end;
    select count(*) into v_usage_count from public.bytech_coupon_redemptions r
     where r.coupon_id = v_coupon.id and r.customer_key = v_customer_key;
    if v_usage_count >= v_coupon.per_customer_limit then raise exception 'Este cliente ya utilizó el máximo permitido para este cupón.'; end if;
  end if;

  select result.* into v_base
    from public.create_bytech_sale_with_item_discounts(
      p_customer_id, p_customer_name, p_customer_identification, p_customer_email,
      p_customer_phone, p_customer_address, p_seller_name, p_seller_identification,
      p_seller_contact, p_payment_method, p_notes, v_items_for_base,
      case when v_coupon_code <> '' then 'amount' else v_discount_type end,
      case when v_coupon_code <> '' then 0 else v_discount_value end,
      p_document_type, p_electronic_invoice_status, p_electronic_invoice_number,
      p_electronic_invoice_key, p_electronic_invoice_provider, p_electronic_invoice_url,
      p_shipping_included, p_shipping_cost
    ) as result;

  v_final_total := v_base.total;
  if p_proforma_id is not null then
    -- La proforma conserva los precios y descuentos aceptados aunque el catálogo
    -- haya cambiado entre la cotización y su conversión en venta.
    update public.bytech_sale_items si
       set unit_price = pi.unit_price,
           unit_regular_price = pi.unit_regular_price,
           product_discount_total = pi.product_discount_total,
           item_discount_type = pi.item_discount_type,
           item_discount_value = pi.item_discount_value,
           item_discount_total = pi.item_discount_total,
           line_total = pi.line_total
      from public.bytech_proforma_items pi
     where pi.proforma_id = p_proforma_id
       and si.sale_id = v_base.sale_id
       and si.product_id = pi.product_id;
    update public.bytech_sales set
      subtotal = v_proforma.subtotal,
      subtotal_after_product_discount = v_proforma.subtotal_after_product_discount,
      product_discount_total = v_proforma.product_discount_total,
      sale_discount_total = v_proforma.sale_discount_total,
      shipping_included = v_proforma.shipping_included,
      shipping_cost = v_proforma.shipping_cost,
      total = v_proforma.total
    where id = v_base.sale_id;
    v_final_total := v_proforma.total;
  end if;
  if v_coupon_code <> '' then
    if v_coupon.product_ids is null then
      v_coupon_base := v_base.subtotal_after_product_discount;
    else
      select coalesce(sum(si.line_total), 0) into v_coupon_base
        from public.bytech_sale_items si
       where si.sale_id = v_base.sale_id and si.product_id = any(v_coupon.product_ids);
      if v_coupon_base <= 0 then raise exception 'Ningún producto de la venta cumple las condiciones de este cupón.'; end if;
    end if;
    if v_coupon_base < v_coupon.min_purchase_amount then
      raise exception 'La compra mínima aplicable para este cupón es ₡%.', to_char(v_coupon.min_purchase_amount, 'FM999,999,990.00');
    end if;
    v_coupon_discount := case when v_coupon.discount_type = 'percent'
      then round(v_coupon_base * v_coupon.discount_value / 100, 2)
      else least(v_coupon_base, v_coupon.discount_value) end;
    v_final_total := round(v_base.subtotal_after_product_discount - v_coupon_discount +
      case when v_base.shipping_included then coalesce(v_base.shipping_cost, 0) else 0 end, 2);
    update public.bytech_sales set sale_discount_total = v_coupon_discount,
      coupon_code = v_coupon_code, coupon_discount_total = v_coupon_discount, total = v_final_total
    where id = v_base.sale_id;
    insert into public.bytech_coupon_redemptions (coupon_id, sale_id, coupon_code, customer_key, customer_name, discount_amount, redeemed_by)
    values (v_coupon.id, v_base.sale_id, v_coupon_code, v_customer_key,
      coalesce(nullif(btrim(p_customer_name), ''), 'Consumidor final'), v_coupon_discount, auth.uid());
  end if;

  v_initial_payment := round(coalesce(p_initial_payment, v_final_total), 2);
  if v_initial_payment < 0 or v_initial_payment > v_final_total + 0.009 then
    raise exception 'El abono debe estar entre ₡0 y el total de la venta.';
  end if;
  if v_final_total > 0 and v_initial_payment <= 0 then
    raise exception 'Registrá un abono inicial mayor que cero para crear el apartado.';
  end if;
  v_initial_payment := least(v_final_total, greatest(0, v_initial_payment));
  v_balance := round(greatest(0, v_final_total - v_initial_payment), 2);
  v_status := case when v_balance <= 0.009 then 'paid' else 'partial' end;

  update public.bytech_sales set amount_paid = v_initial_payment,
    balance_due = v_balance, payment_status = v_status, was_apartado = (v_balance > 0.009)
  where id = v_base.sale_id;

  if v_initial_payment > 0 then
    insert into public.bytech_sale_payments (sale_id, amount, payment_method, notes, is_initial, received_by)
    values (v_base.sale_id, v_initial_payment,
      coalesce(nullif(btrim(p_payment_method), ''), 'No especificado'),
      case when v_status = 'partial' then 'Abono inicial de apartado.' else 'Pago inicial de la venta.' end,
      true, auth.uid());
  end if;

  if p_proforma_id is not null then
    update public.bytech_proformas set status = 'converted', converted_sale_id = v_base.sale_id
     where id = p_proforma_id;
  end if;

  return query select s.id, s.receipt_number, s.subtotal, s.subtotal_after_product_discount,
    s.product_discount_total, s.sale_discount_total, s.total, s.shipping_included,
    s.shipping_cost, s.amount_paid, s.balance_due, s.payment_status, s.coupon_discount_total
  from public.bytech_sales s where s.id = v_base.sale_id;
end;
$$;

create or replace function public.add_bytech_sale_payment(
  p_sale_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_reference text,
  p_notes text
)
returns table (sale_id uuid, receipt_number text, amount_paid numeric, balance_due numeric, payment_status text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.bytech_sales%rowtype;
  v_amount numeric(12,2) := round(coalesce(p_amount, 0), 2);
  v_paid numeric(12,2);
  v_balance numeric(12,2);
  v_status text;
begin
  if not public.is_bytech_admin() then raise exception 'No tenés permisos para registrar abonos.'; end if;
  if v_amount <= 0 then raise exception 'El abono debe ser mayor que cero.'; end if;
  select * into v_sale from public.bytech_sales s where s.id = p_sale_id for update;
  if not found then raise exception 'No se encontró la venta.'; end if;
  if v_sale.sale_status = 'cancelled' then raise exception 'No se pueden recibir abonos para una venta anulada.'; end if;
  if coalesce(v_sale.balance_due, 0) <= 0.009 then raise exception 'Esta venta ya está completamente pagada.'; end if;
  if v_amount > v_sale.balance_due + 0.009 then raise exception 'El abono supera el saldo pendiente de ₡%.', to_char(v_sale.balance_due, 'FM999,999,990.00'); end if;
  v_paid := round(v_sale.amount_paid + v_amount, 2);
  v_balance := round(greatest(0, v_sale.total - v_paid), 2);
  v_status := case when v_balance <= 0.009 then 'paid' else 'partial' end;
  insert into public.bytech_sale_payments (sale_id, amount, payment_method, reference, notes, is_initial, received_by)
  values (p_sale_id, v_amount, coalesce(nullif(btrim(p_payment_method), ''), 'No especificado'),
    coalesce(btrim(p_reference), ''), coalesce(btrim(p_notes), ''), false, auth.uid());
  update public.bytech_sales set amount_paid = v_paid, balance_due = v_balance, payment_status = v_status
   where id = p_sale_id;
  return query select s.id, s.receipt_number, s.amount_paid, s.balance_due, s.payment_status
    from public.bytech_sales s where s.id = p_sale_id;
end;
$$;

revoke all on function public.create_bytech_sale_with_commercial_terms(uuid,text,text,text,text,text,text,text,text,text,text,jsonb,text,numeric,text,text,text,text,text,text,boolean,numeric,text,numeric,uuid) from public, anon;
grant execute on function public.create_bytech_sale_with_commercial_terms(uuid,text,text,text,text,text,text,text,text,text,text,jsonb,text,numeric,text,text,text,text,text,text,boolean,numeric,text,numeric,uuid) to authenticated;
revoke all on function public.add_bytech_sale_payment(uuid,numeric,text,text,text) from public, anon;
grant execute on function public.add_bytech_sale_payment(uuid,numeric,text,text,text) to authenticated;

notify pgrst, 'reload schema';
commit;
