import { memberMatchesFilter } from './age';
import { hasCondition, isCounted, isOrphan, needsGuardian } from './people';
import type { AidHistoryRow } from './aidHistory';
import type { AidCategory, Family, FamilyMember, HealthStatus } from '../types/domain';

export type Tri = 'all' | 'yes' | 'no';

/** all = no orphan filter; any = any orphan; no_guardian = orphan of both parents without a guardian. */
/** all = no filter; any = any condition; otherwise a specific one. */
export type HealthFilter = 'all' | 'any' | Exclude<HealthStatus, 'none'>;

export function memberMatchesHealth(m: FamilyMember, kind: HealthFilter): boolean {
  if (kind === 'all') return true;
  if (kind === 'any') return hasCondition(m);
  return (m.health_status ?? 'none') === kind;
}

export type OrphanFilter = 'all' | 'any' | 'father' | 'mother' | 'both' | 'no_guardian';

export function memberMatchesOrphan(
  m: FamilyMember,
  kind: OrphanFilter,
  familyMembers: FamilyMember[],
  family: Pick<Family, 'head_name' | 'phone'>
): boolean {
  switch (kind) {
    case 'all':
      return true;
    case 'any':
      return isOrphan(m);
    case 'father':
    case 'mother':
    case 'both':
      return (m.orphan_status ?? 'none') === kind;
    case 'no_guardian':
      return needsGuardian(m, familyMembers, family);
  }
}

export interface FamilyFilters {
  status: 'all' | 'active' | 'left_camp';
  query: string;
  residence: string;
  tent: string;
  membersMin: string;
  membersMax: string;
  hasPhone: Tri;
  hasNationalId: Tri;
  /** yes = بيانات الأفراد مكتملة، no = ناقصة (لا أفراد أو بلا تاريخ ميلاد) */
  membersComplete: Tri;
  memberAgeFrom: string;
  memberAgeTo: string;
  /** أسر فيها أيتام (أب / أم / أبوين / بلا كفيل) */
  orphans: OrphanFilter;
  /** أسر فيها فرد بمرض مزمن / إعاقة / حالة خاصة */
  health: HealthFilter;
  /** أسر لم تستلم أي مساعدة */
  noAid: boolean;
  /** أسر ببيانات ناقصة (بلا هوية أو فيها فرد بلا تاريخ ميلاد) */
  incomplete: boolean;
  /** نوع المساعدة المراد فحصها */
  aidCategory: AidCategory | '';
  /** لم تستلم هذا النوع خلال آخر N يوم (أو لم تستلم أبداً) */
  notReceivedDays: string;
}

export const DEFAULT_FILTERS: FamilyFilters = {
  status: 'active',
  query: '',
  residence: '',
  tent: '',
  membersMin: '',
  membersMax: '',
  hasPhone: 'all',
  hasNationalId: 'all',
  membersComplete: 'all',
  memberAgeFrom: '',
  memberAgeTo: '',
  orphans: 'all',
  health: 'all',
  noAid: false,
  incomplete: false,
  aidCategory: '',
  notReceivedDays: '',
};

function num(value: string): number | null {
  const t = value.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function tri(value: boolean, want: Tri): boolean {
  return want === 'all' || (want === 'yes' ? value : !value);
}

/** Number of advanced filters currently active (the status filter is shown separately). */
export function countActiveFilters(f: FamilyFilters): number {
  let n = 0;
  if (f.residence.trim()) n++;
  if (f.tent.trim()) n++;
  if (f.membersMin.trim() || f.membersMax.trim()) n++;
  if (f.hasPhone !== 'all') n++;
  if (f.hasNationalId !== 'all') n++;
  if (f.membersComplete !== 'all') n++;
  if (f.memberAgeFrom.trim() || f.memberAgeTo.trim()) n++;
  if (f.orphans !== 'all') n++;
  if (f.health !== 'all') n++;
  if (f.noAid) n++;
  if (f.incomplete) n++;
  if (f.aidCategory && f.notReceivedDays.trim()) n++;
  return n;
}

export function applyFamilyFilters(
  families: Family[],
  members: FamilyMember[],
  aidRows: AidHistoryRow[],
  f: FamilyFilters,
  today: Date = new Date()
): Family[] {
  const q = f.query.trim().toLowerCase();
  const residence = f.residence.trim().toLowerCase();
  const tent = f.tent.trim().toLowerCase();
  const min = num(f.membersMin);
  const max = num(f.membersMax);
  const ageFrom = num(f.memberAgeFrom);
  const ageTo = num(f.memberAgeTo);
  const days = num(f.notReceivedDays);

  const membersByFamily = new Map<string, FamilyMember[]>();
  for (const m of members) {
    const list = membersByFamily.get(m.family_id);
    if (list) list.push(m);
    else membersByFamily.set(m.family_id, [m]);
  }

  // last receipt date per family for the chosen category
  const lastByFamily = new Map<string, string>();
  if (f.aidCategory) {
    for (const row of aidRows) {
      if (row.category !== f.aidCategory || !row.date) continue;
      const prev = lastByFamily.get(row.family_id);
      if (!prev || row.date > prev) lastByFamily.set(row.family_id, row.date);
    }
  }
  const cutoff = days != null ? new Date(today.getTime() - days * 86400000).toISOString().slice(0, 10) : null;

  return families.filter((fam) => {
    if (f.status !== 'all' && fam.status !== f.status) return false;
    const allMembers = membersByFamily.get(fam.id) ?? [];
    const list = allMembers.filter(isCounted);

    if (q) {
      const text = [
        fam.head_name,
        fam.tent_number,
        String(fam.family_number),
        fam.phone ?? '',
        fam.national_id ?? '',
        fam.original_residence ?? '',
        ...allMembers.flatMap((m) => [m.full_name, m.national_id ?? '']),
      ]
        .join(' ')
        .toLowerCase();
      if (!text.includes(q)) return false;
    }

    if (residence && !(fam.original_residence ?? '').toLowerCase().includes(residence)) return false;
    if (tent && !fam.tent_number.toLowerCase().includes(tent)) return false;
    if (min != null && fam.members_count < min) return false;
    if (max != null && fam.members_count > max) return false;
    if (!tri(Boolean(fam.phone), f.hasPhone)) return false;
    if (!tri(Boolean(fam.national_id), f.hasNationalId)) return false;

    if (f.membersComplete !== 'all') {
      const complete = list.length > 0 && list.every((m) => Boolean(m.birth_date));
      if (!tri(complete, f.membersComplete)) return false;
    }

    if (ageFrom != null || ageTo != null) {
      const filter = { mode: 'age' as const, from: ageFrom, to: ageTo };
      if (!list.some((m) => memberMatchesFilter(m.birth_date, filter, today))) return false;
    }

    if (f.health !== 'all') {
      if (!list.some((m) => memberMatchesHealth(m, f.health))) return false;
    }

    if (f.incomplete) {
      const missing = !fam.national_id || list.some((m) => !m.birth_date);
      if (!missing) return false;
    }

    if (f.noAid) {
      if (aidRows.some((r) => r.family_id === fam.id && r.date)) return false;
    }

    if (f.orphans !== 'all') {
      if (!list.some((m) => memberMatchesOrphan(m, f.orphans, allMembers, fam))) return false;
    }

    if (f.aidCategory && cutoff) {
      const last = lastByFamily.get(fam.id);
      if (last && last >= cutoff) return false;
    }

    return true;
  });
}
