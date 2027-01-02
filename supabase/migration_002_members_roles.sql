-- =====================================================================
-- الترقية رقم 2: الهوية الكاملة + السكن الأصلي + أفراد الأسرة + أدوار + مساعد
-- شغّل هذا الملف مرة واحدة في Supabase > SQL Editor (Run بدون تحديد جزء منه).
-- آمن لإعادة التشغيل أكثر من مرة.
-- =====================================================================

-- 1) بيانات العائلة: رقم الهوية الكامل والسكن الأصلي
alter table public.families add column if not exists national_id text;
alter table public.families add column if not exists original_residence text;

alter table public.families drop constraint if exists families_national_id_check;
alter table public.families
  add constraint families_national_id_check
  check (national_id is null or national_id ~ '^[0-9]{9}$');

-- 2) جدول أفراد الأسرة
create table if not exists public.family_members (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  full_name text not null,
  national_id text check (national_id is null or national_id ~ '^[0-9]{9}$'),
  birth_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_family_members_family on public.family_members(family_id);
create index if not exists idx_family_members_birth on public.family_members(birth_date);

drop trigger if exists trg_family_members_updated_at on public.family_members;
create trigger trg_family_members_updated_at
before update on public.family_members
for each row execute function public.set_updated_at();

drop trigger if exists trg_audit_family_members on public.family_members;
create trigger trg_audit_family_members
after update or delete on public.family_members
for each row execute function public.log_audit_changes();

-- 3) الأدوار: admin (مندوب) / assistant (مساعد) / viewer (مشاهد)
alter table public.profiles add column if not exists email text;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check check (role in ('admin', 'assistant', 'viewer'));

update public.profiles p
set email = u.email
from auth.users u
where u.id = p.id and p.email is null;

create or replace function public.is_active_editor()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and is_active = true and role in ('admin', 'assistant')
  );
$$;

-- 4) سياسات الحماية
alter table public.family_members enable row level security;

drop policy if exists "family_members_select_active" on public.family_members;
create policy "family_members_select_active" on public.family_members
for select using (public.is_active_user());

drop policy if exists "family_members_editor_write" on public.family_members;
create policy "family_members_editor_write" on public.family_members
for all using (public.is_active_editor()) with check (public.is_active_editor());

-- المساعد يستطيع إضافة العائلات وتعديلها (الحذف للمندوب فقط)
drop policy if exists "families_editor_insert" on public.families;
create policy "families_editor_insert" on public.families
for insert with check (public.is_active_editor());

drop policy if exists "families_editor_update" on public.families;
create policy "families_editor_update" on public.families
for update using (public.is_active_editor()) with check (public.is_active_editor());

-- 5) أي حساب جديد يُنشأ في Supabase يظهر عندك "بانتظار الاعتماد" (بلا أي صلاحية)
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, role, is_active, email)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), split_part(new.email, '@', 1)),
    'viewer',
    false,
    new.email
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- 6) حماية: لا يمكن إلغاء تفعيل آخر مندوب مفعّل أو تخفيض دوره
create or replace function public.guard_last_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.role = 'admin' and old.is_active = true
     and (new.role <> 'admin' or new.is_active = false) then
    if not exists (
      select 1 from public.profiles
      where role = 'admin' and is_active = true and id <> old.id
    ) then
      raise exception 'لا يمكن إلغاء تفعيل آخر مندوب مفعّل أو تغيير دوره.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_last_admin on public.profiles;
create trigger trg_guard_last_admin
before update on public.profiles
for each row execute function public.guard_last_admin();

-- 7) الصلاحيات للمستخدمين المسجّلين (بدون أي صلاحية للزائر anon)
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.family_members to authenticated;
grant select, insert, update, delete on public.profiles, public.families,
  public.aid_items, public.distributions, public.category_baseline_receipts, public.settings
  to authenticated;
grant select on public.audit_log, public.last_received_by_category to authenticated;
grant execute on function public.is_active_user(), public.is_active_admin(),
  public.is_active_editor() to authenticated;
