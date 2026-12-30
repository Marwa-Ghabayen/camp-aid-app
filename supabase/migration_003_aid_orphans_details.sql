-- =====================================================================
-- الترقية رقم 3: تسجيل المساعدات + بيانات الأسرة التفصيلية + الأيتام والكفلاء
-- شغّله مرة واحدة في Supabase > SQL Editor (Run بدون تحديد جزء منه).
-- يتطلب أن تكون الترقية رقم 2 قد نُفّذت. آمن لإعادة التشغيل.
-- =====================================================================

-- 1) الدفعات: عمود آخر تعديل + تسجيل من أنشأ الدفعة تلقائياً
alter table public.aid_items add column if not exists updated_at timestamptz not null default now();

drop trigger if exists trg_aid_items_updated_at on public.aid_items;
create trigger trg_aid_items_updated_at
before update on public.aid_items
for each row execute function public.set_updated_at();

alter table public.aid_items alter column created_by set default auth.uid();

-- 2) المساعد (assistant) يستطيع إنشاء الدفعات وتسجيل الاستلام؛ الحذف للمندوب فقط
drop policy if exists "aid_items_editor_insert" on public.aid_items;
create policy "aid_items_editor_insert" on public.aid_items
for insert with check (public.is_active_editor());

drop policy if exists "aid_items_editor_update" on public.aid_items;
create policy "aid_items_editor_update" on public.aid_items
for update using (public.is_active_editor()) with check (public.is_active_editor());

drop policy if exists "distributions_editor_insert" on public.distributions;
create policy "distributions_editor_insert" on public.distributions
for insert with check (public.is_active_editor());

drop policy if exists "distributions_editor_update" on public.distributions;
create policy "distributions_editor_update" on public.distributions
for update using (public.is_active_editor()) with check (public.is_active_editor());

-- 3) الصلاحيات
grant select, insert, update, delete on public.aid_items, public.distributions to authenticated;

-- 4) بيانات الأسرة التفصيلية
alter table public.families add column if not exists head_marital_status text;
alter table public.families drop constraint if exists families_head_marital_status_check;
alter table public.families
  add constraint families_head_marital_status_check
  check (head_marital_status is null
         or head_marital_status in ('married', 'widowed', 'divorced', 'single', 'separated'));

alter table public.family_members add column if not exists relation text;
alter table public.family_members add column if not exists member_status text not null default 'with_family';

alter table public.family_members drop constraint if exists family_members_relation_check;
alter table public.family_members
  add constraint family_members_relation_check
  check (relation is null or relation in
    ('head', 'wife', 'husband', 'son', 'daughter', 'father', 'mother',
     'brother', 'sister', 'grandfather', 'grandmother', 'grandchild', 'other'));

alter table public.family_members drop constraint if exists family_members_member_status_check;
alter table public.family_members
  add constraint family_members_member_status_check
  check (member_status in ('with_family', 'deceased', 'divorced', 'away'));

-- 5) صفة رب الأسرة (قد لا يكون الأب: أم أرملة، جد، عم، كفيل...)
alter table public.families add column if not exists head_role text;
alter table public.families drop constraint if exists families_head_role_check;
alter table public.families
  add constraint families_head_role_check
  check (head_role is null
         or head_role in ('father', 'mother', 'grandfather', 'grandmother', 'uncle', 'aunt',
                          'brother', 'sister', 'guardian', 'other'));

-- 6) الأيتام والكفلاء (الكفيل مرجع غير مقيّد بمفتاح أجنبي حتى لا تتعارض المزامنة دون إنترنت)
alter table public.family_members add column if not exists orphan_status text not null default 'none';
alter table public.family_members drop constraint if exists family_members_orphan_status_check;
alter table public.family_members
  add constraint family_members_orphan_status_check
  check (orphan_status in ('none', 'father', 'mother', 'both'));

alter table public.family_members add column if not exists guardian_kind text;
alter table public.family_members drop constraint if exists family_members_guardian_kind_check;
alter table public.family_members
  add constraint family_members_guardian_kind_check
  check (guardian_kind is null or guardian_kind in ('head', 'member', 'external'));

alter table public.family_members add column if not exists guardian_member_id uuid;
alter table public.family_members add column if not exists guardian_name text;
alter table public.family_members add column if not exists guardian_phone text;

create index if not exists idx_family_members_orphan on public.family_members(orphan_status)
  where orphan_status <> 'none';
