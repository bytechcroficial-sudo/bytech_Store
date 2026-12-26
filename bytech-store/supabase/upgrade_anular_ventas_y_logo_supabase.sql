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
