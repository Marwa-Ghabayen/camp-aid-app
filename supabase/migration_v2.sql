-- Migration v2: مخيم رشاد الشوا
alter table public.profiles
  drop constraint if exists profiles_role_check;

alter table public.profiles
  add constraint profiles_role_check check (role in ('admin', 'assistant', 'viewer')),
  add column if not exists permissions jsonb not null default '{
    "can_edit_families": true,
    "can_import_export": true,
    "can_manage_staff": false,
    "can_backup": false
  }'::jsonb;

alter table public.families
  drop constraint if exists families_id_last4_check;

alter table public.families
  add column if not exists national_id text,
  add column if not exists original_residence text,
  add column if not exists delegate_name text,
  add column if not exists members jsonb not null default '[]'::jsonb;

create index if not exists idx_families_national_id on public.families(national_id);
create index if not exists idx_families_delegate on public.families(delegate_name);
