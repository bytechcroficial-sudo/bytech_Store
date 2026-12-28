-- BYTECH V12 | Preservar la relación histórica ventas-productos
-- Ejecutar una sola vez en Supabase > SQL Editor antes de publicar V12.
-- Los productos vendidos deben archivarse (status = 'inactive'), no borrarse.

alter table public.bytech_sale_items
  drop constraint if exists bytech_sale_items_product_id_fkey;

alter table public.bytech_sale_items
  add constraint bytech_sale_items_product_id_fkey
  foreign key (product_id)
  references public.products(id)
  on delete restrict;

create index if not exists bytech_sale_items_product_id_idx
  on public.bytech_sale_items(product_id);
