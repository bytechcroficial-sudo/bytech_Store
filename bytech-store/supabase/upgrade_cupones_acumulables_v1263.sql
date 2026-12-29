-- BYTECH V12.6.3 | Política de acumulación de cupones
-- Agrega un control por cupón para permitir o impedir que se combine con
-- el descuento general, las promociones de catálogo y los descuentos por artículo
-- de los productos incluidos en el cupón.
-- Ejecutar en Supabase SQL Editor. Es idempotente.

begin;

alter table public.bytech_coupons
  add column if not exists allow_with_other_discounts boolean not null default false;

-- Modifica la RPC comercial existente sin reemplazar el resto de sus reglas
-- de inventario, pagos, apartados, proformas y límites de uso.
do $migration$
declare
  v_function regprocedure := to_regprocedure(
    'public.create_bytech_sale_with_commercial_terms(uuid,text,text,text,text,text,text,text,text,text,text,jsonb,text,numeric,text,text,text,text,text,text,boolean,numeric,text,numeric,uuid)'
  );
  v_definition text;
begin
  if v_function is null then
    raise exception 'No se encontró create_bytech_sale_with_commercial_terms. Ejecutá primero las migraciones comerciales V12.5.7/V12.5.8.';
  end if;

  select pg_get_functiondef(v_function) into v_definition;

  -- Evita volver a modificar la función si esta misma migración ya fue aplicada.
  if strpos(v_definition, $installed$if v_discount_value > 0 and not v_coupon.allow_with_other_discounts then$installed$) = 0 then
  -- La fila del cupón debe cargarse antes de decidir si permite acumulación.
  if strpos(v_definition, $find$
  if v_coupon_code <> '' then
    if v_discount_value > 0 then raise exception 'No se puede combinar un cupón con el descuento adicional de la venta.'; end if;
    select * into v_coupon from public.bytech_coupons c where c.code = v_coupon_code and c.is_active = true for update;
    if not found then raise exception 'El cupón no existe o está desactivado.'; end if;$find$) = 0 then
    raise exception 'No se encontró el bloque de validación de cupón esperado; no se modificó la función.';
  end if;

  v_definition := replace(v_definition, $find$
  if v_coupon_code <> '' then
    if v_discount_value > 0 then raise exception 'No se puede combinar un cupón con el descuento adicional de la venta.'; end if;
    select * into v_coupon from public.bytech_coupons c where c.code = v_coupon_code and c.is_active = true for update;
    if not found then raise exception 'El cupón no existe o está desactivado.'; end if;$find$, $replace$
  if v_coupon_code <> '' then
    select * into v_coupon from public.bytech_coupons c where c.code = v_coupon_code and c.is_active = true for update;
    if not found then raise exception 'El cupón no existe o está desactivado.'; end if;
    if v_discount_value > 0 and not v_coupon.allow_with_other_discounts then
      raise exception 'Este cupón no permite acumularse con el descuento general de la venta.';
    end if;$replace$);

  -- Solo se suprime el descuento general cuando el cupón no es acumulable.
  if strpos(v_definition, $find$case when v_coupon_code <> '' then 'amount' else v_discount_type end$find$) = 0
     or strpos(v_definition, $find$case when v_coupon_code <> '' then 0 else v_discount_value end$find$) = 0 then
    raise exception 'No se encontró el bloque esperado de aplicación de descuento; no se modificó la función.';
  end if;
  v_definition := replace(v_definition,
    $find$case when v_coupon_code <> '' then 'amount' else v_discount_type end$find$,
    $replace$case when v_coupon_code <> '' and not v_coupon.allow_with_other_discounts then 'amount' else v_discount_type end$replace$);
  v_definition := replace(v_definition,
    $find$case when v_coupon_code <> '' then 0 else v_discount_value end$find$,
    $replace$case when v_coupon_code <> '' and not v_coupon.allow_with_other_discounts then 0 else v_discount_value end$replace$);

  -- Un cupón no acumulable tampoco puede aplicarse sobre líneas elegibles que
  -- ya tengan un precio promocional o un descuento manual por artículo.
  if strpos(v_definition, $find$v_final_total := v_base.total;$find$) = 0 then
    raise exception 'No se encontró el punto de validación de descuentos por producto; no se modificó la función.';
  end if;
  v_definition := replace(v_definition,
    $find$v_final_total := v_base.total;$find$,
    $replace$if v_coupon_code <> '' and not v_coupon.allow_with_other_discounts and exists (
    select 1 from public.bytech_sale_items si
     where si.sale_id = v_base.sale_id
       and (v_coupon.product_ids is null or si.product_id = any(v_coupon.product_ids))
       and (
         coalesce(si.unit_regular_price, 0) > coalesce(si.unit_price, 0) + 0.009
         or coalesce(si.item_discount_total, 0) > 0.009
       )
  ) then
    raise exception 'Este cupón no se puede combinar con promociones o descuentos por artículo de los productos incluidos.';
  end if;

  v_final_total := v_base.total;$replace$);

  -- Si se permite acumular, el cupón se calcula sobre la base elegible que
  -- queda después de asignar proporcionalmente el descuento general.
  if strpos(v_definition, $find$    if v_coupon_base < v_coupon.min_purchase_amount then$find$) = 0 then
    raise exception 'No se encontró la validación de compra mínima esperada; no se modificó la función.';
  end if;
  v_definition := replace(v_definition,
    $find$    if v_coupon_base < v_coupon.min_purchase_amount then$find$,
    $replace$    if v_coupon.allow_with_other_discounts and coalesce(v_base.sale_discount_total, 0) > 0 then
      if v_coupon.product_ids is null then
        v_coupon_base := greatest(0, v_coupon_base - v_base.sale_discount_total);
      elsif coalesce(v_base.subtotal_after_product_discount, 0) > 0 then
        v_coupon_base := greatest(0, v_coupon_base - round(
          v_base.sale_discount_total * v_coupon_base / v_base.subtotal_after_product_discount, 2
        ));
      end if;
    end if;
    if v_coupon_base < v_coupon.min_purchase_amount then$replace$);

  -- El total final parte del total que ya calculó la RPC base (incluye el
  -- descuento general y el envío) y después resta el descuento del cupón.
  if strpos(v_definition, $find$v_final_total := round(v_base.subtotal_after_product_discount - v_coupon_discount +
      case when v_base.shipping_included then coalesce(v_base.shipping_cost, 0) else 0 end, 2);$find$) = 0 then
    raise exception 'No se encontró el cálculo del total final esperado; no se modificó la función.';
  end if;
  v_definition := replace(v_definition,
    $find$v_final_total := round(v_base.subtotal_after_product_discount - v_coupon_discount +
      case when v_base.shipping_included then coalesce(v_base.shipping_cost, 0) else 0 end, 2);$find$,
    $replace$v_final_total := round(v_base.total - v_coupon_discount, 2);$replace$);

  if strpos(v_definition, $find$sale_discount_total = v_coupon_discount,$find$) = 0 then
    raise exception 'No se encontró el campo sale_discount_total esperado; no se modificó la función.';
  end if;
  v_definition := replace(v_definition,
    $find$sale_discount_total = v_coupon_discount,$find$,
    $replace$sale_discount_total = round(coalesce(v_base.sale_discount_total, 0) + v_coupon_discount, 2),$replace$);

  else
    -- Si ya aparece el nuevo control, verificá que los otros cambios también estén instalados.
    if strpos(v_definition, $installed$if v_coupon_code <> '' and not v_coupon.allow_with_other_discounts and exists ($installed$) = 0
       or strpos(v_definition, $installed$sale_discount_total = round(coalesce(v_base.sale_discount_total, 0) + v_coupon_discount, 2),$installed$) = 0 then
      raise exception 'La función de cupones parece estar parcialmente actualizada. Revisá su definición antes de continuar.';
    end if;
  end if;

  execute v_definition;
end;
$migration$;

notify pgrst, 'reload schema';
commit;
