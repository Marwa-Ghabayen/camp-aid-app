-- =====================================================================
-- الترقية رقم 4: الحالة الصحية لكل فرد (مرض مزمن / إعاقة / حالة خاصة)
-- شغّله مرة واحدة في Supabase > SQL Editor (Run بدون تحديد جزء منه).
-- يتطلب تنفيذ الترقيات 2 و3 سابقاً. آمن لإعادة التشغيل.
-- =====================================================================

alter table public.family_members add column if not exists health_status text not null default 'none';
alter table public.family_members drop constraint if exists family_members_health_status_check;
alter table public.family_members
  add constraint family_members_health_status_check
  check (health_status in ('none', 'chronic', 'disability', 'special'));

alter table public.family_members add column if not exists health_note text;

create index if not exists idx_family_members_health on public.family_members(health_status)
  where health_status <> 'none';

-- حذف العائلة: للمندوب فقط (يحذف أفرادها وسجل مساعداتها). السياسات الحالية تكفي، نؤكد الصلاحيات:
grant select, insert, update, delete on
  public.families, public.family_members, public.distributions, public.category_baseline_receipts
  to authenticated;
