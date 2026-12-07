-- BYTECH COSTA RICA — esquema inicial para Supabase
-- Ejecutar completo una sola vez desde Supabase > SQL Editor.
-- No crea ni registra pedidos: el cierre de compra será por WhatsApp.

create extension if not exists pgcrypto;

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  brand text not null,
  category text not null,
  price numeric(12,2) not null default 0 check (price >= 0),
  stock integer not null default 0 check (stock >= 0),
  status text not null default 'active' check (status in ('active', 'inactive')),
  badge text not null default '',
  subtitle text not null default '',
  description text not null default '',
  image text not null default '',
  gallery_base text not null default '',
  whatsapp_text text not null default '',
  features jsonb not null default '[]'::jsonb check (jsonb_typeof(features) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists products_status_idx on public.products (status);
create index if not exists products_category_idx on public.products (category);

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Comprueba si el usuario autenticado está incluido en admin_users.
-- SECURITY DEFINER evita recursión de políticas al consultar admin_users.
create or replace function public.is_bytech_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admin_users as a
    where a.user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_bytech_admin() from public;
grant execute on function public.is_bytech_admin() to anon, authenticated;

-- Actualiza updated_at automáticamente al modificar un producto.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists products_set_updated_at on public.products;
create trigger products_set_updated_at
before update on public.products
for each row execute function public.set_updated_at();

-- Activar RLS y asignar permisos explícitos.
alter table public.products enable row level security;
alter table public.admin_users enable row level security;

revoke all on table public.products from anon, authenticated;
revoke all on table public.admin_users from anon, authenticated;

grant select on table public.products to anon, authenticated;
grant insert, update, delete on table public.products to authenticated;
grant select on table public.admin_users to authenticated;

-- Visitantes: solo leen productos activos. Administradores: pueden leer todo.
drop policy if exists "Public can read active products" on public.products;
create policy "Public can read active products"
on public.products
for select
to anon, authenticated
using (status = 'active' or (select public.is_bytech_admin()));

-- Solo usuarios incluidos en admin_users pueden crear, editar o eliminar productos.
drop policy if exists "Admins can insert products" on public.products;
create policy "Admins can insert products"
on public.products
for insert
to authenticated
with check ((select public.is_bytech_admin()));

drop policy if exists "Admins can update products" on public.products;
create policy "Admins can update products"
on public.products
for update
to authenticated
using ((select public.is_bytech_admin()))
with check ((select public.is_bytech_admin()));

drop policy if exists "Admins can delete products" on public.products;
create policy "Admins can delete products"
on public.products
for delete
to authenticated
using ((select public.is_bytech_admin()));

-- Un administrador solo puede consultar su propio registro de autorización.
drop policy if exists "Admins can read own membership" on public.admin_users;
create policy "Admins can read own membership"
on public.admin_users
for select
to authenticated
using (user_id = (select auth.uid()));

-- IMPORTANTE: no se habilitan políticas de registro público ni tabla de pedidos.
-- Después de crear el usuario en Authentication > Users, agrega su UUID así:
-- insert into public.admin_users (user_id) values ('UUID-DEL-USUARIO-ADMIN');


-- Galería de imágenes asociadas al producto. La columna image sigue siendo
-- la portada para mantener compatibilidad con productos y carritos existentes.
alter table public.products
  add column if not exists images jsonb not null default '[]'::jsonb;

update public.products
set images = jsonb_build_array(image)
where images = '[]'::jsonb and nullif(image, '') is not null;

-- Configuración pública de la tienda (por ahora, el logo).
create table if not exists public.store_settings (
  key text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.store_settings enable row level security;
revoke all on table public.store_settings from anon, authenticated;
grant select on table public.store_settings to anon, authenticated;
grant insert, update, delete on table public.store_settings to authenticated;

drop policy if exists "Anyone can read store settings" on public.store_settings;
create policy "Anyone can read store settings"
on public.store_settings
for select
to anon, authenticated
using (true);

drop policy if exists "Admins can insert store settings" on public.store_settings;
create policy "Admins can insert store settings"
on public.store_settings
for insert
to authenticated
with check ((select public.is_bytech_admin()));

drop policy if exists "Admins can update store settings" on public.store_settings;
create policy "Admins can update store settings"
on public.store_settings
for update
to authenticated
using ((select public.is_bytech_admin()))
with check ((select public.is_bytech_admin()));

drop policy if exists "Admins can delete store settings" on public.store_settings;
create policy "Admins can delete store settings"
on public.store_settings
for delete
to authenticated
using ((select public.is_bytech_admin()));

-- Bucket público para imágenes de productos y logo. La lectura es pública;
-- solo los usuarios incluidos en admin_users pueden subir, reemplazar o borrar.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'bytech-assets',
  'bytech-assets',
  true,
  10485760,
  array['image/png', 'image/jpeg', 'image/webp']::text[]
)
on conflict (id) do update
set public = true,
    file_size_limit = 10485760,
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp']::text[];

drop policy if exists "Public can view bytech assets" on storage.objects;
create policy "Public can view bytech assets"
on storage.objects
for select
to anon, authenticated
using (bucket_id = 'bytech-assets');

drop policy if exists "Admins can upload bytech assets" on storage.objects;
create policy "Admins can upload bytech assets"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'bytech-assets'
  and (select public.is_bytech_admin())
);

drop policy if exists "Admins can update bytech assets" on storage.objects;
create policy "Admins can update bytech assets"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'bytech-assets'
  and (select public.is_bytech_admin())
)
with check (
  bucket_id = 'bytech-assets'
  and (select public.is_bytech_admin())
);

drop policy if exists "Admins can delete bytech assets" on storage.objects;
create policy "Admins can delete bytech assets"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'bytech-assets'
  and (select public.is_bytech_admin())
);

-- Ampliacion de catalogo y redes sociales.
-- BYTECH COSTA RICA - ACTUALIZACION DE CATALOGO Y REDES SOCIALES
-- Ejecutar una sola vez desde Supabase > SQL Editor.
-- Es idempotente: se puede volver a ejecutar sin borrar productos ni usuarios.

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1) Precios normal y con descuento. La columna `price` existente se conserva
--    como precio efectivo para mantener compatibilidad con el carrito actual.
-- -----------------------------------------------------------------------------
alter table public.products
  add column if not exists normal_price numeric(12,2),
  add column if not exists discount_price numeric(12,2);

update public.products
set normal_price = coalesce(normal_price, price)
where normal_price is null or (normal_price = 0 and price > 0);

alter table public.products
  alter column normal_price set default 0,
  alter column normal_price set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'products_normal_price_valid'
      and conrelid = 'public.products'::regclass
  ) then
    alter table public.products
      add constraint products_normal_price_valid check (normal_price >= 0);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'products_discount_price_valid'
      and conrelid = 'public.products'::regclass
  ) then
    alter table public.products
      add constraint products_discount_price_valid
      check (discount_price is null or (discount_price >= 0 and discount_price < normal_price));
  end if;
end $$;

-- Porcentaje calculado por PostgreSQL, no escrito manualmente desde el panel.
alter table public.products
  add column if not exists discount_percentage integer
  generated always as (
    case
      when discount_price is not null and normal_price > 0 and discount_price < normal_price
        then round(((normal_price - discount_price) / normal_price) * 100)::integer
      else 0
    end
  ) stored;

-- Mantener price igual al precio final de venta para los registros que ya existen.
update public.products
set price = coalesce(discount_price, normal_price)
where price is distinct from coalesce(discount_price, normal_price);

-- -----------------------------------------------------------------------------
-- 2) Marcas y categorías independientes, con nombre normalizado y unicidad.
--    Se mantienen products.brand y products.category como texto para compatibilidad;
--    brand_id y category_id incorporan las relaciones con claves foráneas.
-- -----------------------------------------------------------------------------
create or replace function public.normalize_catalog_name(input_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
    translate(
      lower(btrim(coalesce(input_text, ''))),
      'áàäâãåæçéèëêíìïîñóòöôõøúùüûýÿšž',
      'aaaaaaaceeeeiiiinoooooouuuuyysz'
    ),
    '[^a-z0-9]+',
    '',
    'g'
  );
$$;

create table if not exists public.brands (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  normalized_key text not null unique,
  created_at timestamptz not null default now(),
  constraint brands_name_not_empty check (length(btrim(name)) > 0)
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  normalized_key text not null unique,
  created_at timestamptz not null default now(),
  constraint categories_name_not_empty check (length(btrim(name)) > 0)
);

create or replace function public.set_catalog_normalized_key()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.name := btrim(regexp_replace(coalesce(new.name, ''), '\s+', ' ', 'g'));
  new.normalized_key := public.normalize_catalog_name(new.name);
  if new.normalized_key = '' then
    raise exception 'El nombre no puede estar vacío.';
  end if;
  return new;
end;
$$;

drop trigger if exists brands_normalize_name on public.brands;
create trigger brands_normalize_name
before insert or update of name on public.brands
for each row execute function public.set_catalog_normalized_key();

drop trigger if exists categories_normalize_name on public.categories;
create trigger categories_normalize_name
before insert or update of name on public.categories
for each row execute function public.set_catalog_normalized_key();

-- Completar valores vacíos antes de crear las relaciones independientes.
update public.products
set brand = 'Sin marca'
where nullif(btrim(brand), '') is null or public.normalize_catalog_name(brand) = '';

update public.products
set category = 'Sin categoría'
where nullif(btrim(category), '') is null or public.normalize_catalog_name(category) = '';

-- Sembrar automáticamente marcas y categorías que ya existen en productos.
insert into public.brands (name, normalized_key)
select min(btrim(brand)), public.normalize_catalog_name(brand)
from public.products
where nullif(btrim(brand), '') is not null
group by public.normalize_catalog_name(brand)
on conflict (normalized_key) do nothing;

insert into public.categories (name, normalized_key)
select min(btrim(category)), public.normalize_catalog_name(category)
from public.products
where nullif(btrim(category), '') is not null
group by public.normalize_catalog_name(category)
on conflict (normalized_key) do nothing;

-- Agregar relaciones reales sin quitar los campos de texto que usa la tienda.
alter table public.products
  add column if not exists brand_id uuid references public.brands(id) on delete restrict,
  add column if not exists category_id uuid references public.categories(id) on delete restrict;

-- Unificar los textos existentes usando el nombre canónico guardado en cada catálogo.
update public.products p
set brand = b.name
from public.brands b
where b.normalized_key = public.normalize_catalog_name(p.brand)
  and p.brand is distinct from b.name;

update public.products p
set category = c.name
from public.categories c
where c.normalized_key = public.normalize_catalog_name(p.category)
  and p.category is distinct from c.name;

update public.products p
set brand_id = b.id
from public.brands b
where b.normalized_key = public.normalize_catalog_name(p.brand)
  and p.brand_id is distinct from b.id;

update public.products p
set category_id = c.id
from public.categories c
where c.normalized_key = public.normalize_catalog_name(p.category)
  and p.category_id is distinct from c.id;

alter table public.products
  alter column brand_id set not null,
  alter column category_id set not null;

create or replace function public.sync_product_catalog_refs()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  brand_row record;
  category_row record;
begin
  select id, name into brand_row
  from public.brands
  where normalized_key = public.normalize_catalog_name(new.brand)
  limit 1;
  if not found then
    raise exception 'La marca seleccionada no existe en el catálogo.';
  end if;

  select id, name into category_row
  from public.categories
  where normalized_key = public.normalize_catalog_name(new.category)
  limit 1;
  if not found then
    raise exception 'La categoría seleccionada no existe en el catálogo.';
  end if;

  new.brand_id := brand_row.id;
  new.brand := brand_row.name;
  new.category_id := category_row.id;
  new.category := category_row.name;
  return new;
end;
$$;

drop trigger if exists products_sync_catalog_refs on public.products;
create trigger products_sync_catalog_refs
before insert or update of brand, category on public.products
for each row execute function public.sync_product_catalog_refs();

alter table public.brands enable row level security;
alter table public.categories enable row level security;
revoke all on table public.brands from anon, authenticated;
revoke all on table public.categories from anon, authenticated;
grant select on table public.brands to anon, authenticated;
grant select on table public.categories to anon, authenticated;
grant insert, update, delete on table public.brands to authenticated;
grant insert, update, delete on table public.categories to authenticated;

drop policy if exists "Public can read brands" on public.brands;
create policy "Public can read brands" on public.brands
for select to anon, authenticated using (true);
drop policy if exists "Admins can manage brands" on public.brands;
create policy "Admins can manage brands" on public.brands
for all to authenticated
using ((select public.is_bytech_admin()))
with check ((select public.is_bytech_admin()));

drop policy if exists "Public can read categories" on public.categories;
create policy "Public can read categories" on public.categories
for select to anon, authenticated using (true);
drop policy if exists "Admins can manage categories" on public.categories;
create policy "Admins can manage categories" on public.categories
for all to authenticated
using ((select public.is_bytech_admin()))
with check ((select public.is_bytech_admin()));

-- -----------------------------------------------------------------------------
-- 3) Slugs numéricos automáticos desde 10001. El slug sigue siendo editable,
--    y la restricción UNIQUE de products evita duplicados incluso en concurrencia.
-- -----------------------------------------------------------------------------
create sequence if not exists public.products_slug_seq start with 10001;
do $$
declare
  max_numeric_slug bigint;
  sequence_last bigint;
  sequence_called boolean;
  sequence_effective bigint;
begin
  select max(slug::bigint)
    into max_numeric_slug
  from public.products
  where slug ~ '^[0-9]{5,18}$';

  select last_value, is_called
    into sequence_last, sequence_called
  from public.products_slug_seq;

  sequence_effective := case
    when sequence_called then sequence_last
    else sequence_last - 1
  end;

  -- Una segunda ejecución nunca retrocede el contador.
  perform setval(
    'public.products_slug_seq',
    greatest(coalesce(max_numeric_slug, 10000), coalesce(sequence_effective, 10000), 10000),
    true
  );
end $$;

create or replace function public.next_product_slug()
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_bytech_admin() then
    raise exception 'Solo un administrador puede generar identificadores.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('bytech-products-slug-sequence'));
  return pg_catalog.nextval('public.products_slug_seq'::regclass)::text;
end;
$$;

-- Si el administrador edita manualmente un identificador a un número mayor,
-- el siguiente ID automático continúa por encima y no lo vuelve a ofrecer.
create or replace function public.sync_products_slug_sequence()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  sequence_last bigint;
  sequence_called boolean;
  sequence_effective bigint;
begin
  if new.slug ~ '^[0-9]{5,18}$' and new.slug::bigint >= 10001 then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('bytech-products-slug-sequence'));
    select last_value, is_called
      into sequence_last, sequence_called
    from public.products_slug_seq;
    sequence_effective := case when sequence_called then sequence_last else sequence_last - 1 end;
    perform setval(
      'public.products_slug_seq',
      greatest(coalesce(sequence_effective, 10000), new.slug::bigint, 10000),
      true
    );
  end if;
  return new;
end;
$$;

drop trigger if exists products_sync_slug_sequence on public.products;
create trigger products_sync_slug_sequence
before insert or update of slug on public.products
for each row execute function public.sync_products_slug_sequence();

revoke all on function public.next_product_slug() from public, anon;
grant execute on function public.next_product_slug() to authenticated;

-- -----------------------------------------------------------------------------
-- 4) Redes sociales configurables en store_settings. Conserva logo_url existente.
-- -----------------------------------------------------------------------------
insert into public.store_settings (key, value)
values (
  'social_links',
  '{"facebook":"https://www.facebook.com/share/1Cvpdcpwd8/","instagram":"https://www.instagram.com/bytech.cr?jplx=MTRweW5mdjZtcWw5aA==","tiktok":"https://www.tiktok.com/@bytech.cr?_r=1&_t=ZS-9BvOwPxh1ko","whatsapp":"https://wa.me/50660399665","youtube":""}'
)
on conflict (key) do nothing;

-- Asegurar lectura pública de la configuración de tienda (logo y redes).
alter table public.store_settings enable row level security;
grant select on table public.store_settings to anon, authenticated;
drop policy if exists "Anyone can read store settings" on public.store_settings;
create policy "Anyone can read store settings" on public.store_settings
for select to anon, authenticated using (true);

-- Asegurar que exista el bucket de fotos/logos y que sea público para lectura.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'bytech-assets',
  'bytech-assets',
  true,
  10485760,
  array['image/png', 'image/jpeg', 'image/webp']::text[]
)
on conflict (id) do update
set public = true,
    file_size_limit = greatest(coalesce(storage.buckets.file_size_limit, 10485760), 10485760),
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp']::text[];

drop policy if exists "Public can view bytech assets" on storage.objects;
create policy "Public can view bytech assets"
on storage.objects for select to anon, authenticated
using (bucket_id = 'bytech-assets');

drop policy if exists "Admins can upload bytech assets" on storage.objects;
create policy "Admins can upload bytech assets"
on storage.objects for insert to authenticated
with check (bucket_id = 'bytech-assets' and (select public.is_bytech_admin()));

drop policy if exists "Admins can update bytech assets" on storage.objects;
create policy "Admins can update bytech assets"
on storage.objects for update to authenticated
using (bucket_id = 'bytech-assets' and (select public.is_bytech_admin()))
with check (bucket_id = 'bytech-assets' and (select public.is_bytech_admin()));

drop policy if exists "Admins can delete bytech assets" on storage.objects;
create policy "Admins can delete bytech assets"
on storage.objects for delete to authenticated
using (bucket_id = 'bytech-assets' and (select public.is_bytech_admin()));

-- Nota: no se elimina ni recrea ningún producto, usuario, imagen o configuración.

-- Esta versión no crea ni utiliza tablas de variantes.





-- Jerarquía Categoría principal > Subcategoría (también aplicada para nuevas instalaciones).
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

