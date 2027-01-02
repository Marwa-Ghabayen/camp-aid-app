import type {
  Family,
  FamilyMember,
  HeadRole,
  HealthStatus,
  MaritalStatus,
  MemberRelation,
  MemberStatus,
  OrphanStatus,
} from '../types/domain';
import { calcAge } from './age';
import { deterministicUuid } from './uuid';

export const MARITAL_LABELS: Record<MaritalStatus, string> = {
  married: 'متزوج/ة',
  widowed: 'أرمل/ة',
  divorced: 'مطلق/ة',
  single: 'أعزب/عزباء',
  separated: 'منفصل/ة',
};

export const RELATION_LABELS: Record<MemberRelation, string> = {
  head: 'رب الأسرة',
  wife: 'زوجة',
  husband: 'زوج',
  son: 'ابن',
  daughter: 'ابنة',
  father: 'أب',
  mother: 'أم',
  brother: 'أخ',
  sister: 'أخت',
  grandfather: 'جد',
  grandmother: 'جدة',
  grandchild: 'حفيد/ة',
  ward: 'طفل مكفول / متبنّى',
  other: 'قريب آخر',
};

const FEMININE: MemberRelation[] = ['wife', 'daughter', 'mother', 'sister', 'grandmother'];

export function isFeminine(relation: MemberRelation | null | undefined): boolean {
  return relation ? FEMININE.includes(relation) : false;
}

/** Label that follows the person's gender when the relation tells it (e.g. wife -> متوفاة). */
export function memberStatusLabel(status: MemberStatus, relation?: MemberRelation | null): string {
  const f = isFeminine(relation);
  switch (status) {
    case 'with_family':
      return 'مع الأسرة';
    case 'deceased':
      return f ? 'متوفاة' : 'متوفى';
    case 'divorced':
      return f ? 'مطلقة' : 'مطلق';
    case 'away':
      return 'خارج المخيم / مسافر';
  }
}

export const MEMBER_STATUSES: MemberStatus[] = ['with_family', 'deceased', 'divorced', 'away'];

/** Only people currently living with the family count (not deceased / divorced / away). */
export function isCounted(m: Pick<FamilyMember, 'member_status'>): boolean {
  return (m.member_status ?? 'with_family') === 'with_family';
}

export function headMemberId(familyId: string): string {
  return deterministicUuid(`head|${familyId}`);
}

/** Finds the member row that represents the head of the family (also for older data). */
export function findHeadMember(
  members: FamilyMember[],
  head: { name: string; nationalId: string | null }
): FamilyMember | undefined {
  return (
    members.find((m) => m.relation === 'head') ??
    (head.nationalId ? members.find((m) => m.national_id === head.nationalId) : undefined) ??
    members.find((m) => m.full_name.trim() === head.name.trim())
  );
}

function norm(v: string): string {
  return v
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ');
}

function lookup<T extends string>(raw: string, table: Array<[T, string[]]>): T | null | undefined {
  const n = norm(raw);
  if (!n) return null;
  for (const [value, names] of table) {
    if (value === n || names.some((x) => norm(x) === n)) return value;
  }
  return undefined; // invalid
}

/** null = blank, undefined = not understood */
export function parseMaritalStatus(raw: string): MaritalStatus | null | undefined {
  return lookup<MaritalStatus>(raw, [
    ['married', ['متزوج', 'متزوجة', 'متزوج/ة']],
    ['widowed', ['ارمل', 'ارملة', 'أرمل', 'أرملة', 'ارمل/ة', 'أرمل/ة']],
    ['divorced', ['مطلق', 'مطلقة', 'مطلق/ة']],
    ['single', ['اعزب', 'عزباء', 'أعزب', 'اعزب/عزباء', 'أعزب/عزباء']],
    ['separated', ['منفصل', 'منفصلة', 'منفصل/ة']],
  ]);
}

export function parseRelation(raw: string): MemberRelation | null | undefined {
  return lookup<MemberRelation>(raw, [
    ['head', ['رب الاسرة', 'رب الأسرة', 'رب العائلة', 'المعيل']],
    ['wife', ['زوجة', 'الزوجة']],
    ['husband', ['زوج', 'الزوج']],
    ['son', ['ابن', 'ولد']],
    ['daughter', ['ابنة', 'بنت']],
    ['father', ['اب', 'أب', 'الاب']],
    ['mother', ['ام', 'أم', 'الام']],
    ['brother', ['اخ', 'أخ']],
    ['sister', ['اخت', 'أخت']],
    ['grandfather', ['جد']],
    ['grandmother', ['جدة']],
    ['grandchild', ['حفيد', 'حفيدة', 'حفيد/ة']],
    ['ward', ['طفل مكفول', 'مكفول', 'مكفولة', 'متبنى', 'متبنّى', 'طفل مكفول / متبنى', 'طفل مكفول / متبنّى']],
    ['other', ['قريب اخر', 'قريب آخر', 'اخرى', 'أخرى', 'اخر', 'آخر']],
  ]);
}

export function parseMemberStatus(raw: string): MemberStatus | null | undefined {
  return lookup<MemberStatus>(raw, [
    ['with_family', ['مع الاسرة', 'مع الأسرة', 'مقيم', 'مقيمة', 'حي', 'على قيد الحياة']],
    ['deceased', ['متوفى', 'متوفاة', 'متوفي', 'متوفية', 'متوفى/ة', 'شهيد', 'شهيدة']],
    ['divorced', ['مطلق', 'مطلقة', 'مطلق/ة']],
    ['away', ['خارج المخيم', 'مسافر', 'مسافرة', 'خارج المخيم / مسافر', 'غائب']],
  ]);
}

// ---------------------------------------------------------------------------
// Head of family role, orphans and guardians
// ---------------------------------------------------------------------------

export const HEAD_ROLE_LABELS: Record<HeadRole, string> = {
  father: 'الأب',
  mother: 'الأم (أرملة / مطلقة / معيلة)',
  grandfather: 'الجد',
  grandmother: 'الجدة',
  uncle: 'العم / الخال',
  aunt: 'العمة / الخالة',
  brother: 'الأخ الأكبر',
  sister: 'الأخت الكبرى',
  guardian: 'كفيل / وصي',
  other: 'أخرى',
};

export const ORPHAN_STATUSES: OrphanStatus[] = ['none', 'father', 'mother', 'both'];

/** Orphan label that follows the child's gender when the relation tells it. */
export function orphanLabel(status: OrphanStatus, relation?: MemberRelation | null): string {
  const f = isFeminine(relation);
  switch (status) {
    case 'none':
      return 'ليس يتيماً';
    case 'father':
      return f ? 'يتيمة الأب' : 'يتيم الأب';
    case 'mother':
      return f ? 'يتيمة الأم' : 'يتيم الأم';
    case 'both':
      return f ? 'يتيمة الأبوين' : 'يتيم الأبوين';
  }
}

/** Relations for which an orphan status makes sense (children, siblings, grandchildren...). */
export const ORPHAN_RELATIONS: MemberRelation[] = ['son', 'daughter', 'grandchild', 'ward', 'brother', 'sister', 'other'];

export function canBeOrphan(relation: MemberRelation | null | undefined): boolean {
  return !relation || ORPHAN_RELATIONS.includes(relation);
}

export function isOrphan(m: Pick<FamilyMember, 'orphan_status'>): boolean {
  return (m.orphan_status ?? 'none') !== 'none';
}

export interface GuardianInfo {
  kind: 'head' | 'member' | 'external';
  name: string;
  phone: string | null;
}

/** Who looks after an orphan. Returns null when nobody valid is recorded. */
export function guardianOf(
  m: FamilyMember,
  members: FamilyMember[],
  family: Pick<Family, 'head_name' | 'phone'>
): GuardianInfo | null {
  if (m.guardian_kind === 'head') return { kind: 'head', name: family.head_name, phone: family.phone ?? null };
  if (m.guardian_kind === 'member' && m.guardian_member_id) {
    const g = members.find((x) => x.id === m.guardian_member_id);
    return g ? { kind: 'member', name: g.full_name, phone: null } : null;
  }
  if (m.guardian_kind === 'external' && (m.guardian_name ?? '').trim()) {
    return { kind: 'external', name: (m.guardian_name ?? '').trim(), phone: m.guardian_phone ?? null };
  }
  return null;
}

/** An orphan of both parents living with the family must have a guardian. */
export function needsGuardian(
  m: FamilyMember,
  members: FamilyMember[],
  family: Pick<Family, 'head_name' | 'phone'>
): boolean {
  return (
    (m.orphan_status ?? 'none') === 'both' && isCounted(m) && guardianOf(m, members, family) === null
  );
}

export function parseHeadRole(raw: string): HeadRole | null | undefined {
  return lookup<HeadRole>(raw, [
    ['father', ['الاب', 'الأب', 'اب', 'أب']],
    ['mother', ['الام', 'الأم', 'ام', 'أم', 'ارملة', 'أرملة', 'الام (ارملة / مطلقة / معيلة)']],
    ['grandfather', ['الجد', 'جد']],
    ['grandmother', ['الجدة', 'جدة']],
    ['uncle', ['العم', 'الخال', 'عم', 'خال', 'العم / الخال']],
    ['aunt', ['العمة', 'الخالة', 'عمة', 'خالة', 'العمة / الخالة']],
    ['brother', ['الاخ الاكبر', 'الأخ الأكبر', 'اخ', 'أخ']],
    ['sister', ['الاخت الكبرى', 'الأخت الكبرى', 'اخت', 'أخت']],
    ['guardian', ['كفيل', 'وصي', 'كفيل / وصي', 'الكفيل']],
    ['other', ['اخرى', 'أخرى', 'اخر', 'آخر']],
  ]);
}

export function parseOrphanStatus(raw: string): OrphanStatus | null | undefined {
  return lookup<OrphanStatus>(raw, [
    ['none', ['لا', 'ليس يتيما', 'ليس يتيماً', 'غير يتيم', 'لا يوجد']],
    ['father', ['يتيم الاب', 'يتيم الأب', 'يتيمة الاب', 'يتيمة الأب', 'الاب', 'الأب']],
    ['mother', ['يتيم الام', 'يتيم الأم', 'يتيمة الام', 'يتيمة الأم', 'الام', 'الأم']],
    [
      'both',
      ['يتيم الابوين', 'يتيم الأبوين', 'يتيمة الابوين', 'يتيمة الأبوين', 'الابوين', 'الأبوين', 'كلاهما', 'يتيم الاب والام', 'يتيم الأب والأم'],
    ],
  ]);
}

/** Matches the text "رب الأسرة" used in files to say that the head is the guardian. */
export function isHeadGuardianText(raw: string): boolean {
  const n = norm(raw);
  return n === norm('رب الأسرة') || n === norm('رب الاسرة') || n === 'head' || n === norm('رب العائلة');
}

// ---------------------------------------------------------------------------
// Health / special conditions
// ---------------------------------------------------------------------------

export const HEALTH_LABELS: Record<HealthStatus, string> = {
  none: 'لا يوجد',
  chronic: 'مرض مزمن',
  disability: 'إعاقة',
  special: 'حالة خاصة',
};

export const HEALTH_STATUSES: HealthStatus[] = ['none', 'chronic', 'disability', 'special'];

export function hasCondition(m: Pick<FamilyMember, 'health_status'>): boolean {
  return (m.health_status ?? 'none') !== 'none';
}

/** "مرض مزمن: سكري" */
export function healthText(m: Pick<FamilyMember, 'health_status' | 'health_note'>): string {
  const status = m.health_status ?? 'none';
  if (status === 'none') return '';
  const note = (m.health_note ?? '').trim();
  return note ? `${HEALTH_LABELS[status]}: ${note}` : HEALTH_LABELS[status];
}

export function parseHealthStatus(raw: string): HealthStatus | null | undefined {
  return lookup<HealthStatus>(raw, [
    ['none', ['لا', 'لا يوجد', 'لا شيء', 'سليم']],
    ['chronic', ['مرض مزمن', 'مزمن', 'مرض']],
    ['disability', ['اعاقة', 'إعاقة', 'ذو اعاقة', 'من ذوي الاعاقة']],
    ['special', ['حالة خاصة', 'خاصة', 'حالة خاصه']],
  ]);
}

/**
 * The orphan option only makes sense for minors who are children/siblings/grandchildren.
 * Adults, spouses and parents never get it (unless it was already set).
 */
export function orphanEligible(
  m: Pick<FamilyMember, 'relation' | 'birth_date'>
): boolean {
  if (!canBeOrphan(m.relation) || m.relation === 'head') return false;
  if (!m.birth_date) return true; // unknown age: let the delegate decide
  const age = calcAge(m.birth_date);
  return age === null ? true : age.years < 18;
}
