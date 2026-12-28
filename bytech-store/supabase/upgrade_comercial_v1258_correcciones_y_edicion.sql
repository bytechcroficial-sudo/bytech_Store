-- BYTECH V12.5.8 | Correcciones comerciales, edición de proformas y límites finitos
-- Ejecutar DESPUÉS de upgrade_comercial_proformas_apartados_cupones_v1257.sql.
-- También instala/actualiza la RPC de anulación para permitir apartados con saldo.
-- Operación idempotente: no elimina ventas, pagos, cupones ni proformas.

begin;

-- -----------------------------------------------------------------------------
-- 1) Proformas: nunca más de 3 días de vigencia.
-- Los documentos ya creados con vigencias superiores se acortan a 3 días desde
-- su fecha de emisión; no se modifica su número ni sus líneas.
-- -----------------------------------------------------------------------------
update public.bytech_proformas
   set expires_at = least(expires_at, ((created_at at time zone 'America/Costa_Rica')::date + 3))
 where expires_at > ((created_at at time zone 'America/Costa_Rica')::date + 3);

create or replace function public.enforce_bytech_proforma_max_validity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.expires_at is null then
    raise exception 'Toda proforma debe tener una fecha de vencimiento.';
  end if;
  new.expires_at := least(new.expires_at, (coalesce(new.created_at, now()) at time zone 'America/Costa_Rica')::date + 3);
  return new;
end;
$$;

drop trigger if exists bytech_proformas_max_validity on public.bytech_proformas;
create trigger bytech_proformas_max_validity
before insert or update of expires_at on public.bytech_proformas
for each row execute function public.enforce_bytech_proforma_max_validity();

-- Edición en el mismo registro: mantiene el consecutivo y reemplaza los datos
-- y artículos dentro de la misma transacción. La RPC base valida los productos,
-- descuentos, cliente y límites, y el trigger impone los 3 días máximos.
create or replace function public.update_bytech_proforma(
  p_proforma_id uuid,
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
  v_current public.bytech_proformas%rowtype;
  v_temporary public.bytech_proformas%rowtype;
  v_temporary_id uuid;
  v_result_number text;
begin
  if not public.is_bytech_admin() then
    raise exception 'No tenés permisos para editar proformas.';
  end if;

  select * into v_current
    from public.bytech_proformas p
   where p.id = p_proforma_id
   for update;
  if not found then raise exception 'No se encontró la proforma que querés editar.'; end if;
  if v_current.status = 'converted' or v_current.converted_sale_id is not null then
    raise exception 'Una proforma convertida en venta ya no se puede editar.';
  end if;

  select r.proforma_id, r.proforma_number
    into v_temporary_id, v_result_number
    from public.create_bytech_proforma(
      p_customer_id, p_customer_name, p_customer_identification, p_customer_email,
      p_customer_phone, p_customer_address, p_seller_name, p_seller_identification,
      p_seller_contact, p_notes, p_items, p_sale_discount_type, p_sale_discount_value,
      p_shipping_included, p_shipping_cost, least(3, greatest(1, coalesce(p_validity_days, 3)))
    ) r;

  select * into v_temporary from public.bytech_proformas p where p.id = v_temporary_id;

  update public.bytech_proformas original
     set customer_id = v_temporary.customer_id,
         customer_name = v_temporary.customer_name,
         customer_identification = v_temporary.customer_identification,
         customer_email = v_temporary.customer_email,
         customer_phone = v_temporary.customer_phone,
         customer_address = v_temporary.customer_address,
         seller_name = v_temporary.seller_name,
         seller_identification = v_temporary.seller_identification,
         seller_contact = v_temporary.seller_contact,
         notes = v_temporary.notes,
         subtotal = v_temporary.subtotal,
         subtotal_after_product_discount = v_temporary.subtotal_after_product_discount,
         product_discount_total = v_temporary.product_discount_total,
         sale_discount_total = v_temporary.sale_discount_total,
         shipping_included = v_temporary.shipping_included,
         shipping_cost = v_temporary.shipping_cost,
         total = v_temporary.total,
         status = 'pending',
         expires_at = v_temporary.expires_at,
         created_at = now()
   where original.id = p_proforma_id;

  delete from public.bytech_proforma_items
   where proforma_id = p_proforma_id;

  update public.bytech_proforma_items
     set proforma_id = p_proforma_id
   where proforma_id = v_temporary_id;

  delete from public.bytech_proformas where id = v_temporary_id;

  return query
  select p.id, p.proforma_number, p.total, p.expires_at
    from public.bytech_proformas p
   where p.id = p_proforma_id;
end;
$$;

revoke all on function public.update_bytech_proforma(uuid,uuid,text,text,text,text,text,text,text,text,text,jsonb,text,numeric,boolean,numeric,integer) from public, anon;
grant execute on function public.update_bytech_proforma(uuid,uuid,text,text,text,text,text,text,text,text,text,jsonb,text,numeric,boolean,numeric,integer) to authenticated;

-- -----------------------------------------------------------------------------
-- 2) Cupones: todo cupón debe tener vigencia y límites finitos.
-- Los cupones antiguos sin límite global se convierten a 100 usos; los que no
-- tenían vencimiento reciben 30 días desde su creación (o desde su inicio).
-- -----------------------------------------------------------------------------
update public.bytech_coupons
   set usage_limit = least(10000, greatest(1, coalesce(usage_limit, 100))),
       per_customer_limit = least(100, greatest(1, coalesce(per_customer_limit, 1))),
       expires_on = coalesce(expires_on, greatest(coalesce(starts_on, created_at::date), created_at::date) + 30);

alter table public.bytech_coupons
  alter column usage_limit set default 100,
  alter column usage_limit set not null,
  alter column per_customer_limit set default 1,
  alter column per_customer_limit set not null,
  alter column expires_on set not null;

alter table public.bytech_coupons drop constraint if exists bytech_coupons_usage_limit_finite_check;
alter table public.bytech_coupons add constraint bytech_coupons_usage_limit_finite_check
  check (usage_limit between 1 and 10000);

alter table public.bytech_coupons drop constraint if exists bytech_coupons_per_customer_finite_check;
alter table public.bytech_coupons add constraint bytech_coupons_per_customer_finite_check
  check (per_customer_limit between 1 and 100);

-- -----------------------------------------------------------------------------
-- 3) Anulación transaccional disponible también para apartados con abonos.
-- Los pagos recibidos se conservan para auditoría; no se hace un reembolso
-- automático. El PDF distinguirá el saldo anulado del saldo por cobrar.
-- -----------------------------------------------------------------------------
alter table public.bytech_sales
  add column if not exists sale_status text not null default 'completed',
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references auth.users(id) on delete set null,
  add column if not exists cancellation_reason text not null default '';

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
  if length(v_reason) < 4 then raise exception 'Indicá un motivo de anulación de al menos 4 caracteres.'; end if;
  if length(v_reason) > 1000 then raise exception 'El motivo de anulación no puede superar los 1.000 caracteres.'; end if;

  select s.* into v_sale
    from public.bytech_sales s
   where s.id = p_sale_id
   for update;
  if not found then raise exception 'No se encontró la venta indicada.'; end if;
  if v_sale.sale_status = 'cancelled' then
    raise exception 'La venta % ya fue anulada. No se puede devolver el inventario dos veces.', v_sale.receipt_number;
  end if;
  if v_sale.sale_status <> 'completed' then raise exception 'La venta no se encuentra en un estado que permita anularla.'; end if;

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

notify pgrst, 'reload schema';
commit;
