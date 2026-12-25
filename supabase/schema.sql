create extension if not exists "pgcrypto";

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role text not null default 'admin' check (role in ('admin', 'viewer')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and is_active = true
  );
$$;

create or replace function public.is_active_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and is_active = true and role = 'admin'
  );
$$;

create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  family_number integer not null unique,
  head_name text not null,
  phone text,
  id_last4 text check (id_last4 is null or id_last4 ~ '^[0-9]{4}$'),
  tent_number text not null,
  members_count integer not null default 1 check (members_count >= 1),
  note text,
  status text not null default 'active' check (status in ('active', 'left_camp')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);

create table if not exists public.aid_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null check (
    category in ('food', 'blankets', 'baby_milk', 'medicine', 'hygiene', 'clothes', 'other')
  ),
  total_quantity numeric(12,2) not null check (total_quantity > 0),
  unit text not null default 'طرد',
  received_date date not null default current_date,
  donor text,
  distribution_mode text not null default 'equal' check (distribution_mode in ('equal', 'per_member')),
  per_family_quantity numeric(12,2),
  status text not null default 'open' check (status in ('open', 'closed')),
  notes text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);

create table if not exists public.distributions (
  id uuid primary key default gen_random_uuid(),
  aid_item_id uuid not null references public.aid_items(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete restrict,
  quantity numeric(12,2) not null check (quantity >= 0),
  status text not null default 'planned' check (status in ('planned', 'received', 'skipped')),
  received_at timestamptz,
  confirmed_by uuid references auth.users(id),
  skip_reason text,
  updated_at timestamptz not null default now(),
  unique (aid_item_id, family_id)
);

create table if not exists public.category_baseline_receipts (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  category text not null check (
    category in ('food', 'blankets', 'baby_milk', 'medicine', 'hygiene', 'clothes', 'other')
  ),
  last_received_at timestamptz not null,
  updated_at timestamptz not null default now(),
  unique (family_id, category)
);

create table if not exists public.settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

insert into public.settings (key, value)
values ('cooldown_days', '7')
on conflict (key) do nothing;

create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  table_name text not null,
  record_id text not null,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_families_number on public.families(family_number);
create index if not exists idx_families_tent on public.families(tent_number);
create index if not exists idx_families_status on public.families(status);
create index if not exists idx_distributions_family on public.distributions(family_id);
create index if not exists idx_distributions_aid_item on public.distributions(aid_item_id);
create index if not exists idx_audit_log_created on public.audit_log(created_at desc);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_families_updated_at on public.families;
create trigger trg_families_updated_at
before update on public.families
for each row execute function public.set_updated_at();

drop trigger if exists trg_distributions_updated_at on public.distributions;
create trigger trg_distributions_updated_at
before update on public.distributions
for each row execute function public.set_updated_at();

create or replace function public.log_audit_changes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_record_id text;
begin
  if (tg_op = 'DELETE') then
    v_record_id := coalesce(old.id::text, '');
    insert into public.audit_log (user_id, action, table_name, record_id, old_data, new_data)
    values (auth.uid(), 'DELETE', tg_table_name, v_record_id, to_jsonb(old), null);
    return old;
  elsif (tg_op = 'UPDATE') then
    v_record_id := coalesce(new.id::text, '');
    insert into public.audit_log (user_id, action, table_name, record_id, old_data, new_data)
    values (auth.uid(), 'UPDATE', tg_table_name, v_record_id, to_jsonb(old), to_jsonb(new));
    return new;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_audit_families on public.families;
create trigger trg_audit_families
after update or delete on public.families
for each row execute function public.log_audit_changes();

drop trigger if exists trg_audit_distributions on public.distributions;
create trigger trg_audit_distributions
after update or delete on public.distributions
for each row execute function public.log_audit_changes();

drop trigger if exists trg_audit_aid_items on public.aid_items;
create trigger trg_audit_aid_items
after update or delete on public.aid_items
for each row execute function public.log_audit_changes();

create or replace view public.last_received_by_category
with (security_invoker = true) as
with categories as (
  select unnest(array['food','blankets','baby_milk','medicine','hygiene','clothes','other']) as category
),
confirmed as (
  select
    d.family_id,
    a.category,
    max(d.received_at) as last_dist_at
  from public.distributions d
  join public.aid_items a on a.id = d.aid_item_id
  where d.status = 'received' and d.received_at is not null
  group by d.family_id, a.category
)
select
  f.id as family_id,
  f.family_number,
  c.category,
  case
    when cf.last_dist_at is null then bl.last_received_at
    when bl.last_received_at is null then cf.last_dist_at
    else greatest(cf.last_dist_at, bl.last_received_at)
  end as last_received_at
from public.families f
cross join categories c
left join confirmed cf on cf.family_id = f.id and cf.category = c.category
left join public.category_baseline_receipts bl on bl.family_id = f.id and bl.category = c.category;

alter table public.profiles enable row level security;
alter table public.families enable row level security;
alter table public.aid_items enable row level security;
alter table public.distributions enable row level security;
alter table public.category_baseline_receipts enable row level security;
alter table public.settings enable row level security;
alter table public.audit_log enable row level security;

drop policy if exists "profiles_select_active" on public.profiles;
create policy "profiles_select_active" on public.profiles
for select using (public.is_active_user());

drop policy if exists "profiles_admin_manage" on public.profiles;
create policy "profiles_admin_manage" on public.profiles
for all using (public.is_active_admin()) with check (public.is_active_admin());

drop policy if exists "families_select_active" on public.families;
create policy "families_select_active" on public.families
for select using (public.is_active_user());

drop policy if exists "families_admin_write" on public.families;
create policy "families_admin_write" on public.families
for all using (public.is_active_admin()) with check (public.is_active_admin());

drop policy if exists "aid_items_select_active" on public.aid_items;
create policy "aid_items_select_active" on public.aid_items
for select using (public.is_active_user());

drop policy if exists "aid_items_admin_write" on public.aid_items;
create policy "aid_items_admin_write" on public.aid_items
for all using (public.is_active_admin()) with check (public.is_active_admin());

drop policy if exists "distributions_select_active" on public.distributions;
create policy "distributions_select_active" on public.distributions
for select using (public.is_active_user());

drop policy if exists "distributions_admin_write" on public.distributions;
create policy "distributions_admin_write" on public.distributions
for all using (public.is_active_admin()) with check (public.is_active_admin());

drop policy if exists "baseline_select_active" on public.category_baseline_receipts;
create policy "baseline_select_active" on public.category_baseline_receipts
for select using (public.is_active_user());

drop policy if exists "baseline_admin_write" on public.category_baseline_receipts;
create policy "baseline_admin_write" on public.category_baseline_receipts
for all using (public.is_active_admin()) with check (public.is_active_admin());

drop policy if exists "settings_select_active" on public.settings;
create policy "settings_select_active" on public.settings
for select using (public.is_active_user());

drop policy if exists "settings_admin_write" on public.settings;
create policy "settings_admin_write" on public.settings
for all using (public.is_active_admin()) with check (public.is_active_admin());

drop policy if exists "audit_log_select_active" on public.audit_log;
create policy "audit_log_select_active" on public.audit_log
for select using (public.is_active_user());
