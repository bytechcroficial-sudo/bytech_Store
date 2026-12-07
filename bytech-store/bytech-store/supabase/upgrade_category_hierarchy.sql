-- BYTECH COSTA RICA — Categorías principales y subcategorías
-- Ejecutar UNA SOLA VEZ en Supabase > SQL Editor después de las migraciones
-- de catálogo y marcas existentes. Es idempotente y conserva los productos.

begin;

create extension if not exists pgcrypto;

-- Categorías de nivel superior.
create table if not exists public.parent_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  normalized_key text not null unique,
  created_at timestamptz not null default now(),
  constraint parent_categories_name_not_empty check (length(btrim(name)) > 0)
);

-- El catálogo `categories` existente pasa a representar subcategorías.
alter table public.categories
  add column if not exists parent_category_id uuid;

-- Categoría principal predeterminada, para que todos los registros actuales
-- y los que no especifican una categoría superior sigan clasificados.
insert into public.parent_categories (name, normalized_key)
values ('General', public.normalize_catalog_name('General'))
on conflict (normalized_key) do nothing;

-- Mantener normalizado el nombre y la clave al crear o renombrar categorías principales.
drop trigger if exists parent_categories_normalize_name on public.parent_categories;
create trigger parent_categories_normalize_name
before insert or update of name on public.parent_categories
for each row execute function public.set_catalog_normalized_key();

-- General es la categoría de respaldo del catálogo: no debe renombrarse ni eliminarse.
create or replace function public.protect_general_parent_category()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if public.normalize_catalog_name(old.name) = public.normalize_catalog_name('General') then
    if tg_op = 'DELETE' then
      raise exception 'La categoría principal General es necesaria como categoría predeterminada y no se puede eliminar.';
    end if;
    if new.name is distinct from old.name then
      raise exception 'La categoría principal General es la categoría predeterminada y no se puede renombrar.';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists parent_categories_protect_general on public.parent_categories;
create trigger parent_categories_protect_general
before update of name or delete on public.parent_categories
for each row execute function public.protect_general_parent_category();

update public.categories c
set parent_category_id = p.id
from public.parent_categories p
where p.normalized_key = public.normalize_catalog_name('General')
  and (
    c.parent_category_id is null
    or not exists (select 1 from public.parent_categories existing_parent where existing_parent.id = c.parent_category_id)
  );

alter table public.categories
  alter column parent_category_id set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'categories_parent_category_id_fkey'
      and conrelid = 'public.categories'::regclass
  ) then
    alter table public.categories
      add constraint categories_parent_category_id_fkey
      foreign key (parent_category_id)
      references public.parent_categories(id)
      on delete restrict;
  end if;
end $$;

create index if not exists categories_parent_category_id_idx
  on public.categories(parent_category_id);

-- Si un cliente antiguo crea una subcategoría sin indicar padre, se asigna a General.
create or replace function public.set_default_subcategory_parent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.parent_category_id is null then
    select id into new.parent_category_id
    from public.parent_categories
    where normalized_key = public.normalize_catalog_name('General')
    limit 1;
  end if;
  if new.parent_category_id is null then
    raise exception 'No existe la categoría principal predeterminada General.';
  end if;
  return new;
end;
$$;

drop trigger if exists categories_set_default_parent on public.categories;
create trigger categories_set_default_parent
before insert or update of parent_category_id on public.categories
for each row execute function public.set_default_subcategory_parent();

-- Relación de categoría principal en los productos. Se mantiene `category`
-- y `category_id` para compatibilidad; esos campos ahora identifican la subcategoría.
alter table public.products
  add column if not exists parent_category text,
  add column if not exists parent_category_id uuid;

update public.products
set parent_category = 'General'
where nullif(btrim(parent_category), '') is null;

update public.products p
set parent_category = pc.name,
    parent_category_id = pc.id
from public.parent_categories pc
where pc.normalized_key = public.normalize_catalog_name(p.parent_category)
  and (p.parent_category_id is distinct from pc.id or p.parent_category is distinct from pc.name);

-- Registros históricos con una categoría principal vacía/desconocida o un ID
-- huérfano reciben General. No se modifica la subcategoría existente.
update public.products p
set parent_category = general.name,
    parent_category_id = general.id
from public.parent_categories general
where general.normalized_key = public.normalize_catalog_name('General')
  and (
    p.parent_category_id is null
    or not exists (select 1 from public.parent_categories pc where pc.id = p.parent_category_id)
    or not exists (select 1 from public.parent_categories pc where pc.normalized_key = public.normalize_catalog_name(p.parent_category))
  );

-- No usar DEFAULT textual en productos: el trigger debe poder deducir
-- la categoría principal real de la subcategoría para clientes antiguos.
alter table public.products
  alter column parent_category drop default,
  alter column parent_category set not null,
  alter column parent_category_id set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'products_parent_category_id_fkey'
      and conrelid = 'public.products'::regclass
  ) then
    alter table public.products
      add constraint products_parent_category_id_fkey
      foreign key (parent_category_id)
      references public.parent_categories(id)
      on delete restrict;
  end if;
end $$;

create index if not exists products_parent_category_id_idx
  on public.products(parent_category_id);

-- Validar y sincronizar las tres referencias al guardar un producto.
create or replace function public.sync_product_catalog_refs()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  brand_row record;
  subcategory_row record;
  parent_row record;
begin
  select id, name into brand_row
  from public.brands
  where normalized_key = public.normalize_catalog_name(new.brand)
  limit 1;
  if not found then
    raise exception 'La marca seleccionada no existe en el catálogo.';
  end if;

  select id, name, parent_category_id into subcategory_row
  from public.categories
  where normalized_key = public.normalize_catalog_name(new.category)
  limit 1;
  if not found then
    raise exception 'La subcategoría seleccionada no existe en el catálogo.';
  end if;

  -- Si viene vacía, toma la categoría principal asignada a la subcategoría.
  if nullif(btrim(new.parent_category), '') is null then
    select id, name into parent_row
    from public.parent_categories
    where id = subcategory_row.parent_category_id
    limit 1;
  else
    select id, name into parent_row
    from public.parent_categories
    where normalized_key = public.normalize_catalog_name(new.parent_category)
    limit 1;
  end if;
  if not found then
    raise exception 'La categoría principal seleccionada no existe en el catálogo.';
  end if;

  if subcategory_row.parent_category_id is distinct from parent_row.id then
    raise exception 'La subcategoría no pertenece a la categoría principal seleccionada.';
  end if;

  new.brand_id := brand_row.id;
  new.brand := brand_row.name;
  new.category_id := subcategory_row.id;
  new.category := subcategory_row.name;
  new.parent_category_id := parent_row.id;
  new.parent_category := parent_row.name;
  return new;
end;
$$;

drop trigger if exists products_sync_catalog_refs on public.products;
create trigger products_sync_catalog_refs
before insert or update of brand, category, parent_category on public.products
for each row execute function public.sync_product_catalog_refs();

-- Al mover una subcategoría a otra categoría principal, todos sus productos
-- heredan la categoría principal nueva en la misma transacción.
create or replace function public.sync_subcategory_parent_to_products()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  parent_name text;
begin
  if new.parent_category_id is distinct from old.parent_category_id then
    select name into parent_name
    from public.parent_categories
    where id = new.parent_category_id;
    if parent_name is null then
      raise exception 'No existe la categoría principal asignada a esta subcategoría.';
    end if;
    update public.products
    set parent_category = parent_name
    where category_id = new.id
      and parent_category is distinct from parent_name;
  end if;
  return new;
end;
$$;

drop trigger if exists categories_sync_parent_to_products on public.categories;
create trigger categories_sync_parent_to_products
after update of parent_category_id on public.categories
for each row execute function public.sync_subcategory_parent_to_products();

-- Al renombrar una categoría principal, los productos muestran el nombre nuevo.
create or replace function public.sync_parent_category_name_to_products()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.name is distinct from old.name then
    update public.products
    set parent_category = new.name
    where parent_category_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists parent_categories_sync_product_names on public.parent_categories;
create trigger parent_categories_sync_product_names
after update of name on public.parent_categories
for each row execute function public.sync_parent_category_name_to_products();

-- Seguridad: lectura pública, escritura exclusiva de administradores.
alter table public.parent_categories enable row level security;
revoke all on table public.parent_categories from anon, authenticated;
grant select on table public.parent_categories to anon, authenticated;
grant insert, update, delete on table public.parent_categories to authenticated;

drop policy if exists "Public can read parent categories" on public.parent_categories;
create policy "Public can read parent categories"
on public.parent_categories for select to anon, authenticated using (true);

drop policy if exists "Admins can manage parent categories" on public.parent_categories;
create policy "Admins can manage parent categories"
on public.parent_categories for all to authenticated
using ((select public.is_bytech_admin()))
with check ((select public.is_bytech_admin()));

commit;

-- Comprobación posterior sugerida:
-- select parent_category, category, count(*)
-- from public.products group by parent_category, category order by 1, 2;
