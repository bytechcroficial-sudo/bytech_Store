-- BYTECH COSTA RICA — Facturar y Reportes (módulo oficial conectado)
-- Ejecutar una vez en Supabase > SQL Editor.
-- No borra productos ni usuarios. Conserva las tablas de ventas existentes y
-- agrega los campos necesarios para control de comprobantes electrónicos.

create extension if not exists pgcrypto;

create sequence if not exists public.bytech_receipt_sequence start with 1;

create table if not exists public.bytech_sales (
  id uuid primary key default gen_random_uuid(),
  receipt_number text not null unique,
  customer_name text not null,
  customer_identification text not null default '',
  customer_email text not null default '',
  customer_phone text not null default '',
  customer_address text not null default '',
  seller_name text not null default '',
  seller_identification text not null default '',
  seller_contact text not null default '',
  payment_method text not null default 'No especificado',
  notes text not null default '',
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  total numeric(12,2) not null default 0 check (total >= 0),
  currency text not null default 'CRC' check (currency = 'CRC'),
  created_by uuid references auth.users(id) on delete set null,
  email_sent_at timestamptz,
  email_delivery_id text,
  document_type text not null default 'receipt',
  electronic_invoice_status text not null default 'not_applicable',
  electronic_invoice_number text not null default '',
  electronic_invoice_key text not null default '',
  electronic_invoice_provider text not null default '',
  electronic_invoice_url text not null default '',
  created_at timestamptz not null default now()
);

alter table public.bytech_sales
  add column if not exists email_sent_at timestamptz,
  add column if not exists email_delivery_id text,
  add column if not exists document_type text not null default 'receipt',
  add column if not exists electronic_invoice_status text not null default 'not_applicable',
  add column if not exists electronic_invoice_number text not null default '',
  add column if not exists electronic_invoice_key text not null default '',
  add column if not exists electronic_invoice_provider text not null default '',
  add column if not exists electronic_invoice_url text not null default '';

create table if not exists public.bytech_sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.bytech_sales(id) on delete restrict,
  product_id uuid references public.products(id) on delete set null,
  product_code text not null default '',
  product_name text not null,
  product_brand text not null default '',
  quantity integer not null check (quantity > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  line_total numeric(12,2) not null check (line_total >= 0),
  created_at timestamptz not null default now()
);

alter table public.bytech_sale_items
  add column if not exists product_code text not null default '';

create index if not exists bytech_sales_created_at_idx on public.bytech_sales(created_at desc);
create index if not exists bytech_sales_receipt_number_idx on public.bytech_sales(receipt_number);
create index if not exists bytech_sales_document_type_idx on public.bytech_sales(document_type);
create index if not exists bytech_sale_items_sale_id_idx on public.bytech_sale_items(sale_id);
create index if not exists bytech_sale_items_product_code_idx on public.bytech_sale_items(product_code);

-- Reglas controladas para el tipo y el estado del comprobante.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'bytech_sales_document_type_check'
      and conrelid = 'public.bytech_sales'::regclass
  ) then
    alter table public.bytech_sales
      add constraint bytech_sales_document_type_check
      check (document_type in ('receipt', 'electronic_invoice'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'bytech_sales_electronic_invoice_status_check'
      and conrelid = 'public.bytech_sales'::regclass
  ) then
    alter table public.bytech_sales
      add constraint bytech_sales_electronic_invoice_status_check
      check (electronic_invoice_status in ('not_applicable', 'pending', 'issued', 'cancelled'));
  end if;
end $$;

alter table public.bytech_sales enable row level security;
alter table public.bytech_sale_items enable row level security;

revoke all on table public.bytech_sales from anon, authenticated;
revoke all on table public.bytech_sale_items from anon, authenticated;
grant select on table public.bytech_sales to authenticated;
grant update (
  email_sent_at,
  email_delivery_id,
  electronic_invoice_status,
  electronic_invoice_number,
  electronic_invoice_key,
  electronic_invoice_provider,
  electronic_invoice_url
) on table public.bytech_sales to authenticated;
grant select on table public.bytech_sale_items to authenticated;

drop policy if exists "Admins can read sales" on public.bytech_sales;
create policy "Admins can read sales"
on public.bytech_sales for select to authenticated
using ((select public.is_bytech_admin()));

drop policy if exists "Admins can update sales delivery and invoice metadata" on public.bytech_sales;
create policy "Admins can update sales delivery and invoice metadata"
on public.bytech_sales for update to authenticated
using ((select public.is_bytech_admin()))
with check ((select public.is_bytech_admin()));

drop policy if exists "Admins can read sale items" on public.bytech_sale_items;
create policy "Admins can read sale items"
on public.bytech_sale_items for select to authenticated
using ((select public.is_bytech_admin()));

-- Elimina la función anterior de 11 argumentos para evitar que PostgREST
-- encuentre una sobrecarga antigua. El frontend oficial envía los 17 campos.
drop function if exists public.create_bytech_sale(
  text, text, text, text, text, text, text, text, text, text, jsonb
);
drop function if exists public.create_bytech_sale(
  text, text, text, text, text, text, text, text, text, text,
  jsonb, text, text, text, text, text, text
);

create or replace function public.create_bytech_sale(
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
  v_quantity integer;
  v_unit_price numeric(12,2);
  v_line_total numeric(12,2);
  v_subtotal numeric(12,2) := 0;
  v_doc_type text;
  v_invoice_status text;
  v_item_count integer;
begin
  if not public.is_bytech_admin() then
    raise exception 'No tenés permisos para registrar ventas.';
  end if;

  if nullif(btrim(coalesce(p_customer_name, '')), '') is null then
    raise exception 'El nombre del cliente es obligatorio.';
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
    receipt_number, customer_name, customer_identification, customer_email,
    customer_phone, customer_address, seller_name, seller_identification,
    seller_contact, payment_method, notes, created_by, document_type,
    electronic_invoice_status, electronic_invoice_number, electronic_invoice_key,
    electronic_invoice_provider, electronic_invoice_url
  ) values (
    v_receipt_number,
    btrim(p_customer_name),
    coalesce(btrim(p_customer_identification), ''),
    coalesce(btrim(p_customer_email), ''),
    coalesce(btrim(p_customer_phone), ''),
    coalesce(btrim(p_customer_address), ''),
    coalesce(btrim(p_seller_name), ''),
    coalesce(btrim(p_seller_identification), ''),
    coalesce(btrim(p_seller_contact), ''),
    coalesce(nullif(btrim(p_payment_method), ''), 'No especificado'),
    coalesce(btrim(p_notes), ''),
    auth.uid(),
    v_doc_type,
    v_invoice_status,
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
    where p.id = (v_item->>'product_id')::uuid
      and p.status = 'active'
    for update;

    if not found then
      raise exception 'No se encontró uno de los productos activos de la venta.';
    end if;
    if v_product.stock < v_quantity then
      raise exception 'Inventario insuficiente para "%". Disponible: %, solicitado: %.',
        v_product.title, v_product.stock, v_quantity;
    end if;

    -- products.price es el precio de venta efectivo que mantiene sincronizado
    -- el panel de catálogo (precio normal o precio con descuento).
    v_unit_price := coalesce(v_product.price, 0);
    if v_unit_price < 0 then
      raise exception 'El precio del producto "%" no es válido.', v_product.title;
    end if;
    v_line_total := round(v_unit_price * v_quantity, 2);
    v_subtotal := v_subtotal + v_line_total;

    insert into public.bytech_sale_items (
      sale_id, product_id, product_code, product_name, product_brand,
      quantity, unit_price, line_total
    ) values (
      v_sale_id, v_product.id, coalesce(v_product.slug, ''), v_product.title,
      coalesce(v_product.brand, ''), v_quantity, v_unit_price, v_line_total
    );

    update public.products
    set stock = stock - v_quantity,
        updated_at = now()
    where id = v_product.id;
  end loop;

  update public.bytech_sales
  set subtotal = v_subtotal,
      total = v_subtotal
  where id = v_sale_id;

  return query
  select s.id, s.receipt_number, s.subtotal, s.total
  from public.bytech_sales s
  where s.id = v_sale_id;
end;
$$;

revoke all on function public.create_bytech_sale(
  text, text, text, text, text, text, text, text, text, text,
  jsonb, text, text, text, text, text, text
) from public, anon;
grant execute on function public.create_bytech_sale(
  text, text, text, text, text, text, text, text, text, text,
  jsonb, text, text, text, text, text, text
) to authenticated;

-- Actualiza el caché de funciones/PostgREST para que el RPC nuevo aparezca.
notify pgrst, 'reload schema';
-- BYTECH | Anulación segura de ventas + recibos con logo de Supabase
-- Aplicar DESPUÉS de upgrade_facturar_reportes.sql.
-- No elimina ventas ni productos existentes.

-- 1) Estado y auditoría de anulación.
alter table public.bytech_sales
  add column if not exists sale_status text not null default 'completed',
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references auth.users(id) on delete set null,
  add column if not exists cancellation_reason text not null default '';

-- Los registros históricos quedan como completados (no se modifica su contenido comercial).
update public.bytech_sales
set sale_status = 'completed'
where sale_status is null or btrim(sale_status) = '';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'bytech_sales_sale_status_check'
      and conrelid = 'public.bytech_sales'::regclass
  ) then
    alter table public.bytech_sales
      add constraint bytech_sales_sale_status_check
      check (sale_status in ('completed', 'cancelled'));
  end if;
end $$;

create index if not exists bytech_sales_sale_status_created_idx
  on public.bytech_sales(sale_status, created_at desc);

-- 2) RPC transaccional: bloquea la venta, repone las existencias y marca la anulación.
-- Si alguna línea no puede reponerse, toda la operación falla y no se marca la venta.
create or replace function public.cancel_bytech_sale(
  p_sale_id uuid,
  p_reason text
)
returns table (
  sale_id uuid,
  receipt_number text,
  sale_status text,
  cancelled_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.bytech_sales%rowtype;
  v_line record;
  v_reason text;
  v_rows integer;
begin
  if not public.is_bytech_admin() then
    raise exception 'No tenés permisos para anular ventas.';
  end if;

  v_reason := btrim(coalesce(p_reason, ''));
  if length(v_reason) < 4 then
    raise exception 'Indicá un motivo de anulación de al menos 4 caracteres.';
  end if;
  if length(v_reason) > 1000 then
    raise exception 'El motivo de anulación no puede superar los 1.000 caracteres.';
  end if;

  select s.*
    into v_sale
    from public.bytech_sales s
   where s.id = p_sale_id
   for update;

  if not found then
    raise exception 'No se encontró la venta indicada.';
  end if;

  if v_sale.sale_status = 'cancelled' then
    raise exception 'La venta % ya fue anulada. No se puede devolver el inventario dos veces.', v_sale.receipt_number;
  end if;

  if v_sale.sale_status <> 'completed' then
    raise exception 'La venta no se encuentra en un estado que permita anularla.';
  end if;

  for v_line in
    select i.product_id, i.product_name, i.quantity
      from public.bytech_sale_items i
     where i.sale_id = p_sale_id
     order by i.id
  loop
    if v_line.product_id is null then
      raise exception 'No se puede anular automáticamente: el producto "%" ya no está vinculado al catálogo. Revisá esa línea antes de continuar.', v_line.product_name;
    end if;

    update public.products p
       set stock = coalesce(p.stock, 0) + v_line.quantity,
           updated_at = now()
     where p.id = v_line.product_id;

    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'No se encontró el producto "%" en el inventario. La anulación fue detenida sin cambios.', v_line.product_name;
    end if;
  end loop;

  update public.bytech_sales
     set sale_status = 'cancelled',
         cancelled_at = now(),
         cancelled_by = auth.uid(),
         cancellation_reason = v_reason
   where id = p_sale_id;

  return query
  select s.id, s.receipt_number, s.sale_status, s.cancelled_at
    from public.bytech_sales s
   where s.id = p_sale_id;
end;
$$;

revoke all on function public.cancel_bytech_sale(uuid, text) from public, anon;
grant execute on function public.cancel_bytech_sale(uuid, text) to authenticated;

-- Las ventas y sus líneas siguen siendo consultables por administradores; la anulación
-- solo se realiza mediante la RPC para que inventario y auditoría sean atómicos.
notify pgrst, 'reload schema';
