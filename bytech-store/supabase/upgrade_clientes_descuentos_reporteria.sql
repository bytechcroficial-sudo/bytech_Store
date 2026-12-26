-- BYTECH | Clientes, descuentos comerciales y reportería ampliada
-- Ejecutar DESPUÉS de upgrade_facturar_reportes.sql y upgrade_anular_ventas_y_logo_supabase.sql.
-- Migración idempotente: conserva las ventas y sus comprobantes históricos.

create extension if not exists pgcrypto;

-- Asegura los campos de precio que ya utiliza el catálogo (precio normal y precio final).
alter table public.products
  add column if not exists normal_price numeric(12,2),
  add column if not exists discount_price numeric(12,2);
update public.products
   set normal_price = coalesce(nullif(normal_price, 0), price),
       price = coalesce(discount_price, coalesce(nullif(normal_price, 0), price));

-- 1. Directorio de clientes. La identificación es opcional; si existe, se normaliza
-- para evitar duplicados aunque se escriba con guiones, espacios o puntos.
create table if not exists public.bytech_customers (
  id uuid primary key default gen_random_uuid(),
  identification text not null default '',
  identification_normalized text not null default '',
  name text not null,
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  notes text not null default '',
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bytech_customers_name_not_blank check (length(btrim(name)) > 0)
);

alter table public.bytech_customers
  add column if not exists identification text not null default '',
  add column if not exists identification_normalized text not null default '',
  add column if not exists phone text not null default '',
  add column if not exists email text not null default '',
  add column if not exists address text not null default '',
  add column if not exists notes text not null default '',
  add column if not exists is_active boolean not null default true,
  add column if not exists created_by uuid references auth.users(id) on delete set null,
  add column if not exists updated_by uuid references auth.users(id) on delete set null,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create or replace function public.set_bytech_customer_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.identification := btrim(coalesce(new.identification, ''));
  new.identification_normalized := upper(regexp_replace(new.identification, '[^A-Za-z0-9]', '', 'g'));
  new.name := btrim(coalesce(new.name, ''));
  new.phone := btrim(coalesce(new.phone, ''));
  new.email := btrim(coalesce(new.email, ''));
  new.address := btrim(coalesce(new.address, ''));
  new.notes := btrim(coalesce(new.notes, ''));
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists bytech_customers_set_fields on public.bytech_customers;
create trigger bytech_customers_set_fields
before insert or update on public.bytech_customers
for each row execute function public.set_bytech_customer_fields();

update public.bytech_customers
   set identification = btrim(coalesce(identification, '')),
       identification_normalized = upper(regexp_replace(coalesce(identification, ''), '[^A-Za-z0-9]', '', 'g'));

create unique index if not exists bytech_customers_identification_unique
  on public.bytech_customers(identification_normalized)
  where identification_normalized <> '';
create index if not exists bytech_customers_name_idx
  on public.bytech_customers(lower(name));
create index if not exists bytech_customers_active_idx
  on public.bytech_customers(is_active, name);

alter table public.bytech_customers enable row level security;
revoke all on table public.bytech_customers from anon, authenticated;
grant select, insert, update on table public.bytech_customers to authenticated;
drop policy if exists "Admins manage Bytech customers" on public.bytech_customers;
create policy "Admins manage Bytech customers"
on public.bytech_customers for all to authenticated
using ((select public.is_bytech_admin()))
with check ((select public.is_bytech_admin()));

-- 2. Vincula ventas al cliente y conserva siempre una copia histórica de sus datos.
alter table public.bytech_sales
  add column if not exists customer_id uuid references public.bytech_customers(id) on delete set null,
  add column if not exists subtotal_after_product_discount numeric(12,2) not null default 0,
  add column if not exists product_discount_total numeric(12,2) not null default 0,
  add column if not exists sale_discount_total numeric(12,2) not null default 0;

-- Los datos previos se conservan: se consideran ventas sin descuentos desglosados.
update public.bytech_sales
   set subtotal_after_product_discount = subtotal,
       product_discount_total = 0,
       sale_discount_total = 0
 where subtotal_after_product_discount = 0
   and product_discount_total = 0
   and sale_discount_total = 0;

create index if not exists bytech_sales_customer_created_idx
  on public.bytech_sales(customer_id, created_at desc);

-- 3. Detalle de precio por línea. unit_price conserva el precio vigente del catálogo;
-- unit_regular_price permite mostrar el precio previo al descuento y product_discount_total
-- registra el ahorro de catálogo por cantidad.
alter table public.bytech_sale_items
  add column if not exists unit_regular_price numeric(12,2) not null default 0,
  add column if not exists product_discount_total numeric(12,2) not null default 0;
update public.bytech_sale_items
   set unit_regular_price = unit_price,
       product_discount_total = 0
 where unit_regular_price = 0;

-- 4. Reemplaza la RPC de venta para calcular importes desde products y bloquear stock.
-- La base de datos es la autoridad: no confía en precios enviados por el navegador.
drop function if exists public.create_bytech_sale(
  text, text, text, text, text, text, text, text, text, text, jsonb
);
drop function if exists public.create_bytech_sale(
  text, text, text, text, text, text, text, text, text, text,
  jsonb, text, text, text, text, text, text
);
drop function if exists public.create_bytech_sale(
  uuid, text, text, text, text, text, text, text, text, text, text,
  jsonb, numeric, text, text, text, text, text, text
);
drop function if exists public.create_bytech_sale(
  uuid, text, text, text, text, text, text, text, text, text, text,
  jsonb, text, numeric, text, text, text, text, text, text
);

create function public.create_bytech_sale(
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
  p_electronic_invoice_url text
)
returns table (
  sale_id uuid,
  receipt_number text,
  subtotal numeric,
  subtotal_after_product_discount numeric,
  product_discount_total numeric,
  sale_discount_total numeric,
  total numeric
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale_id uuid;
  v_receipt_number text;
  v_item jsonb;
  v_product public.products%rowtype;
  v_customer public.bytech_customers%rowtype;
  v_quantity integer;
  v_unit_price numeric(12,2);
  v_regular_price numeric(12,2);
  v_product_discount numeric(12,2);
  v_line_total numeric(12,2);
  v_gross_subtotal numeric(12,2) := 0;
  v_net_subtotal numeric(12,2) := 0;
  v_product_discount_total numeric(12,2) := 0;
  v_sale_discount numeric(12,2) := 0;
  v_discount_type text;
  v_discount_value numeric(12,2) := 0;
  v_total numeric(12,2) := 0;
  v_customer_name text;
  v_customer_identification text;
  v_customer_email text;
  v_customer_phone text;
  v_customer_address text;
  v_doc_type text;
  v_invoice_status text;
  v_item_count integer;
begin
  if not public.is_bytech_admin() then
    raise exception 'No tenés permisos para registrar ventas.';
  end if;

  if p_customer_id is not null then
    select * into v_customer
      from public.bytech_customers c
     where c.id = p_customer_id and c.is_active = true;
    if not found then
      raise exception 'El cliente seleccionado no existe o está inactivo. Actualizá la ficha e intentá de nuevo.';
    end if;
    v_customer_name := v_customer.name;
    v_customer_identification := v_customer.identification;
    v_customer_email := v_customer.email;
    v_customer_phone := v_customer.phone;
    v_customer_address := v_customer.address;
  else
    v_customer_name := coalesce(nullif(btrim(p_customer_name), ''), 'Consumidor final');
    v_customer_identification := coalesce(btrim(p_customer_identification), '');
    v_customer_email := coalesce(btrim(p_customer_email), '');
    v_customer_phone := coalesce(btrim(p_customer_phone), '');
    v_customer_address := coalesce(btrim(p_customer_address), '');
  end if;

  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'La lista de productos no es válida.';
  end if;
  v_item_count := jsonb_array_length(coalesce(p_items, '[]'::jsonb));
  if v_item_count = 0 then
    raise exception 'Agregá al menos un producto a la venta.';
  end if;
  if v_item_count > 100 then
    raise exception 'Una venta no puede contener más de 100 líneas de producto.';
  end if;

  v_doc_type := coalesce(nullif(btrim(p_document_type), ''), 'receipt');
  if v_doc_type not in ('receipt', 'electronic_invoice') then
    raise exception 'El tipo de comprobante seleccionado no es válido.';
  end if;

  if v_doc_type = 'electronic_invoice' then
    v_invoice_status := coalesce(nullif(btrim(p_electronic_invoice_status), ''), 'pending');
    if v_invoice_status not in ('pending', 'issued', 'cancelled') then
      raise exception 'El estado de la factura electrónica no es válido.';
    end if;
    if v_invoice_status = 'issued'
      and nullif(btrim(coalesce(p_electronic_invoice_number, '')), '') is null
      and nullif(btrim(coalesce(p_electronic_invoice_key, '')), '') is null then
      raise exception 'Para marcar la factura electrónica como emitida, indicá su consecutivo o clave.';
    end if;
    if nullif(btrim(coalesce(p_electronic_invoice_url, '')), '') is not null
      and p_electronic_invoice_url !~* '^https?://' then
      raise exception 'El enlace de la factura debe comenzar con http:// o https://.';
    end if;
  else
    v_invoice_status := 'not_applicable';
  end if;

  v_receipt_number := 'BT-' || to_char(timezone('America/Costa_Rica', now()), 'YYYY') || '-' ||
    lpad(nextval('public.bytech_receipt_sequence'::regclass)::text, 6, '0');

  insert into public.bytech_sales (
    receipt_number, customer_id, customer_name, customer_identification, customer_email,
    customer_phone, customer_address, seller_name, seller_identification, seller_contact,
    payment_method, notes, created_by, document_type, electronic_invoice_status,
    electronic_invoice_number, electronic_invoice_key, electronic_invoice_provider, electronic_invoice_url
  ) values (
    v_receipt_number, p_customer_id, v_customer_name, v_customer_identification, v_customer_email,
    v_customer_phone, v_customer_address, coalesce(btrim(p_seller_name), ''),
    coalesce(btrim(p_seller_identification), ''), coalesce(btrim(p_seller_contact), ''),
    coalesce(nullif(btrim(p_payment_method), ''), 'No especificado'), coalesce(btrim(p_notes), ''),
    auth.uid(), v_doc_type, v_invoice_status,
    case when v_doc_type = 'electronic_invoice' then coalesce(btrim(p_electronic_invoice_number), '') else '' end,
    case when v_doc_type = 'electronic_invoice' then coalesce(btrim(p_electronic_invoice_key), '') else '' end,
    case when v_doc_type = 'electronic_invoice' then coalesce(btrim(p_electronic_invoice_provider), '') else '' end,
    case when v_doc_type = 'electronic_invoice' then coalesce(btrim(p_electronic_invoice_url), '') else '' end
  ) returning id into v_sale_id;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    if nullif(v_item->>'product_id', '') is null then
      raise exception 'Uno de los productos seleccionados no es válido.';
    end if;
    if coalesce(v_item->>'quantity', '') !~ '^[0-9]+$' then
      raise exception 'La cantidad indicada para uno de los productos no es válida.';
    end if;
    v_quantity := (v_item->>'quantity')::integer;
    if v_quantity < 1 then
      raise exception 'La cantidad debe ser al menos 1.';
    end if;

    select * into v_product
      from public.products p
     where p.id = (v_item->>'product_id')::uuid and p.status = 'active'
     for update;
    if not found then
      raise exception 'No se encontró uno de los productos activos de la venta.';
    end if;
    if v_product.stock < v_quantity then
      raise exception 'Inventario insuficiente para "%". Disponible: %, solicitado: %.',
        v_product.title, v_product.stock, v_quantity;
    end if;

    v_unit_price := coalesce(v_product.price, v_product.discount_price, v_product.normal_price, 0);
    v_regular_price := greatest(coalesce(nullif(v_product.normal_price, 0), v_unit_price), v_unit_price);
    if v_unit_price < 0 or v_regular_price < 0 then
      raise exception 'El precio del producto "%" no es válido.', v_product.title;
    end if;
    v_product_discount := round(greatest(v_regular_price - v_unit_price, 0) * v_quantity, 2);
    v_line_total := round(v_unit_price * v_quantity, 2);
    v_gross_subtotal := v_gross_subtotal + round(v_regular_price * v_quantity, 2);
    v_net_subtotal := v_net_subtotal + v_line_total;
    v_product_discount_total := v_product_discount_total + v_product_discount;

    insert into public.bytech_sale_items (
      sale_id, product_id, product_code, product_name, product_brand,
      quantity, unit_price, unit_regular_price, product_discount_total, line_total
    ) values (
      v_sale_id, v_product.id, coalesce(v_product.slug, ''), v_product.title,
      coalesce(v_product.brand, ''), v_quantity, v_unit_price, v_regular_price,
      v_product_discount, v_line_total
    );

    update public.products
       set stock = stock - v_quantity, updated_at = now()
     where id = v_product.id;
  end loop;

  v_discount_type := coalesce(nullif(btrim(p_sale_discount_type), ''), 'amount');
  v_discount_value := round(coalesce(p_sale_discount_value, 0), 2);
  if v_discount_value < 0 then
    raise exception 'El descuento adicional no puede ser negativo.';
  end if;
  if v_discount_type = 'amount' then
    v_sale_discount := v_discount_value;
  elsif v_discount_type = 'percent' then
    if v_discount_value > 100 then
      raise exception 'El descuento porcentual no puede superar el 100 por ciento.';
    end if;
    v_sale_discount := round(v_net_subtotal * v_discount_value / 100, 2);
  else
    raise exception 'El tipo de descuento adicional no es válido.';
  end if;
  if v_sale_discount > v_net_subtotal then
    raise exception 'El descuento adicional no puede superar el subtotal después de los descuentos de producto.';
  end if;
  v_total := round(v_net_subtotal - v_sale_discount, 2);

  update public.bytech_sales
     set subtotal = round(v_gross_subtotal, 2),
         subtotal_after_product_discount = round(v_net_subtotal, 2),
         product_discount_total = round(v_product_discount_total, 2),
         sale_discount_total = v_sale_discount,
         total = v_total
   where id = v_sale_id;

  return query
  select s.id, s.receipt_number, s.subtotal, s.subtotal_after_product_discount,
         s.product_discount_total, s.sale_discount_total, s.total
    from public.bytech_sales s
   where s.id = v_sale_id;
end;
$$;

revoke all on function public.create_bytech_sale(
  uuid, text, text, text, text, text, text, text, text, text, text,
  jsonb, text, numeric, text, text, text, text, text, text
) from public, anon;
grant execute on function public.create_bytech_sale(
  uuid, text, text, text, text, text, text, text, text, text, text,
  jsonb, text, numeric, text, text, text, text, text, text
) to authenticated;

notify pgrst, 'reload schema';
