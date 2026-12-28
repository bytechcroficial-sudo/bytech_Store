-- BYTECH V12.4 | Descuento individual por línea de producto
-- Ejecutar una vez en Supabase > SQL Editor después de las migraciones actuales de Bytech.
-- Conserva las ventas existentes y agrega el descuento manual de cada línea.

begin;

alter table public.bytech_sale_items
  add column if not exists item_discount_type text not null default 'amount',
  add column if not exists item_discount_value numeric(12,2) not null default 0,
  add column if not exists item_discount_total numeric(12,2) not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'bytech_sale_items_item_discount_type_check'
       and conrelid = 'public.bytech_sale_items'::regclass
  ) then
    alter table public.bytech_sale_items
      add constraint bytech_sale_items_item_discount_type_check
      check (item_discount_type in ('amount', 'percent'));
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'bytech_sale_items_item_discount_value_check'
       and conrelid = 'public.bytech_sale_items'::regclass
  ) then
    alter table public.bytech_sale_items
      add constraint bytech_sale_items_item_discount_value_check
      check (item_discount_value >= 0 and (item_discount_type <> 'percent' or item_discount_value <= 100));
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'bytech_sale_items_item_discount_total_check'
       and conrelid = 'public.bytech_sale_items'::regclass
  ) then
    alter table public.bytech_sale_items
      add constraint bytech_sale_items_item_discount_total_check
      check (item_discount_total >= 0);
  end if;
end $$;

-- La RPC base sigue siendo responsable de validar stock, bloquear filas, crear la venta
-- y guardar las líneas. Esta envoltura ajusta los importes por línea dentro de la misma
-- transacción; cualquier error revierte también la venta y el rebajo de inventario.
drop function if exists public.create_bytech_sale_with_item_discounts(
  uuid, text, text, text, text, text, text, text, text, text, text,
  jsonb, text, numeric, text, text, text, text, text, text, boolean, numeric
);

create function public.create_bytech_sale_with_item_discounts(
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
  p_shipping_cost numeric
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
  shipping_cost numeric
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base record;
  v_item jsonb;
  v_line public.bytech_sale_items%rowtype;
  v_product_id uuid;
  v_discount_type text;
  v_value_text text;
  v_discount_value numeric(12,2);
  v_discount_amount numeric(12,2);
  v_manual_discount_total numeric(12,2) := 0;
  v_net_after_item_discounts numeric(12,2) := 0;
  v_sale_discount_type text;
  v_sale_discount_value numeric(12,2) := 0;
  v_sale_discount numeric(12,2) := 0;
  v_shipping_included boolean := false;
  v_shipping_cost numeric(12,2) := 0;
  v_total numeric(12,2) := 0;
begin
  if not public.is_bytech_admin() then
    raise exception 'No tenés permisos para registrar ventas.';
  end if;

  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'La lista de productos no es válida.';
  end if;

  -- Evita aplicar dos descuentos a una misma línea por un payload manipulado.
  if exists (
    select 1
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as entry(value)
     group by entry.value->>'product_id'
    having count(*) > 1
  ) then
    raise exception 'Un producto aparece más de una vez en el detalle de la venta.';
  end if;

  select base_result.*
    into v_base
    from public.create_bytech_sale(
      p_customer_id,
      p_customer_name,
      p_customer_identification,
      p_customer_email,
      p_customer_phone,
      p_customer_address,
      p_seller_name,
      p_seller_identification,
      p_seller_contact,
      p_payment_method,
      p_notes,
      p_items,
      p_sale_discount_type,
      p_sale_discount_value,
      p_document_type,
      p_electronic_invoice_status,
      p_electronic_invoice_number,
      p_electronic_invoice_key,
      p_electronic_invoice_provider,
      p_electronic_invoice_url,
      p_shipping_included,
      p_shipping_cost
    ) as base_result;

  for v_item in
    select entry.value
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as entry(value)
  loop
    if nullif(v_item->>'product_id', '') is null then
      raise exception 'Uno de los productos seleccionados no es válido.';
    end if;
    v_product_id := (v_item->>'product_id')::uuid;

    select *
      into v_line
      from public.bytech_sale_items i
     where i.sale_id = v_base.sale_id
       and i.product_id = v_product_id
     for update;

    if not found then
      raise exception 'No se encontró la línea de producto para aplicar el descuento.';
    end if;

    v_discount_type := coalesce(nullif(btrim(v_item->>'item_discount_type'), ''), 'amount');
    if v_discount_type not in ('amount', 'percent') then
      raise exception 'El tipo de descuento individual no es válido.';
    end if;

    v_value_text := coalesce(nullif(btrim(v_item->>'item_discount_value'), ''), '0');
    if v_value_text !~ '^[0-9]+(\.[0-9]{1,2})?$' then
      raise exception 'El descuento individual debe ser un número con máximo dos decimales.';
    end if;
    v_discount_value := v_value_text::numeric(12,2);

    if v_discount_type = 'percent' then
      if v_discount_value > 100 then
        raise exception 'El descuento de porcentaje no puede superar el 100 por ciento.';
      end if;
      v_discount_amount := round(v_line.line_total * v_discount_value / 100, 2);
    else
      v_discount_amount := round(v_discount_value, 2);
    end if;

    if v_discount_amount > v_line.line_total + 0.009 then
      raise exception 'El descuento para "%" no puede superar el importe de la línea (%).',
        v_line.product_name, v_line.line_total;
    end if;

    v_discount_amount := least(v_line.line_total, greatest(0, v_discount_amount));
    update public.bytech_sale_items
       set item_discount_type = v_discount_type,
           item_discount_value = v_discount_value,
           item_discount_total = v_discount_amount,
           line_total = round(greatest(0, v_line.line_total - v_discount_amount), 2)
     where id = v_line.id;

    v_manual_discount_total := v_manual_discount_total + v_discount_amount;
  end loop;

  v_net_after_item_discounts := round(greatest(0, v_base.subtotal_after_product_discount - v_manual_discount_total), 2);
  v_sale_discount_type := coalesce(nullif(btrim(p_sale_discount_type), ''), 'amount');
  v_sale_discount_value := round(coalesce(p_sale_discount_value, 0), 2);

  if v_sale_discount_value < 0 then
    raise exception 'El descuento adicional no puede ser negativo.';
  end if;

  if v_sale_discount_type = 'amount' then
    v_sale_discount := v_sale_discount_value;
  elsif v_sale_discount_type = 'percent' then
    if v_sale_discount_value > 100 then
      raise exception 'El descuento porcentual de la venta no puede superar el 100 por ciento.';
    end if;
    v_sale_discount := round(v_net_after_item_discounts * v_sale_discount_value / 100, 2);
  else
    raise exception 'El tipo de descuento adicional no es válido.';
  end if;

  if v_sale_discount > v_net_after_item_discounts + 0.009 then
    raise exception 'El descuento adicional no puede superar el subtotal después de los descuentos por artículo.';
  end if;

  v_shipping_included := coalesce(v_base.shipping_included, false);
  v_shipping_cost := case when v_shipping_included then coalesce(v_base.shipping_cost, 0) else 0 end;
  v_total := round(v_net_after_item_discounts - v_sale_discount + v_shipping_cost, 2);

  update public.bytech_sales
     set subtotal_after_product_discount = v_net_after_item_discounts,
         product_discount_total = round(coalesce(v_base.product_discount_total, 0) + v_manual_discount_total, 2),
         sale_discount_total = v_sale_discount,
         total = v_total
   where id = v_base.sale_id;

  return query
  select s.id,
         s.receipt_number,
         s.subtotal,
         s.subtotal_after_product_discount,
         s.product_discount_total,
         s.sale_discount_total,
         s.total,
         s.shipping_included,
         s.shipping_cost
    from public.bytech_sales s
   where s.id = v_base.sale_id;
end;
$$;

revoke all on function public.create_bytech_sale_with_item_discounts(
  uuid, text, text, text, text, text, text, text, text, text, text,
  jsonb, text, numeric, text, text, text, text, text, text, boolean, numeric
) from public, anon;

grant execute on function public.create_bytech_sale_with_item_discounts(
  uuid, text, text, text, text, text, text, text, text, text, text,
  jsonb, text, numeric, text, text, text, text, text, text, boolean, numeric
) to authenticated;

notify pgrst, 'reload schema';

commit;
