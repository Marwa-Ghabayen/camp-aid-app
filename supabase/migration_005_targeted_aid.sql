-- =====================================================================
-- الترقية رقم 5: مساعدات موجّهة (أيتام / ذوو حالات خاصة / فئة عمرية)
--                + استلام لكل فرد + طفل مكفول
-- شغّله مرة واحدة في Supabase > SQL Editor (Run بدون تحديد جزء منه).
-- يتطلب الترقيات 2 و3 و4. آمن لإعادة التشغيل.
-- =====================================================================

-- 1) صلة قرابة جديدة: طفل مكفول / متبنّى
alter table public.family_members drop constraint if exists family_members_relation_check;
alter table public.family_members
  add constraint family_members_relation_check
  check (relation is null or relation in
    ('head', 'wife', 'husband', 'son', 'daughter', 'father', 'mother',
     'brother', 'sister', 'grandfather', 'grandmother', 'grandchild', 'ward', 'other'));

-- 2) دفعات موجّهة: لمن تُوزَّع المساعدة؟
alter table public.aid_items add column if not exists target text not null default 'families';
alter table public.aid_items drop constraint if exists aid_items_target_check;
alter table public.aid_items
  add constraint aid_items_target_check
  check (target in ('families', 'orphans', 'health_any', 'health_chronic',
                    'health_disability', 'health_special', 'age'));
alter table public.aid_items add column if not exists target_age_from integer;
alter table public.aid_items add column if not exists target_age_to integer;

-- 3) الاستلام لكل فرد: member_id (الصفر = استلام للأسرة كلها)
alter table public.distributions
  add column if not exists member_id uuid not null default '00000000-0000-0000-0000-000000000000';

do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.distributions'::regclass and contype = 'u'
  loop
    execute format('alter table public.distributions drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.distributions
  add constraint distributions_item_family_member_key unique (aid_item_id, family_id, member_id);

create index if not exists idx_distributions_member on public.distributions(member_id)
  where member_id <> '00000000-0000-0000-0000-000000000000';

grant select, insert, update, delete on public.aid_items, public.distributions to authenticated;
