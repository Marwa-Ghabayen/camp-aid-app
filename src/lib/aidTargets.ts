import { calcAge } from './age';
import { hasCondition, isCounted, isOrphan } from './people';
import type { AidItem, AidTarget, FamilyMember } from '../types/domain';

/** Distribution rows without a person use this id (the whole family received). */
export const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

export const TARGET_LABELS: Record<AidTarget, string> = {
  families: 'كل العائلات (لكل عائلة)',
  orphans: 'الأيتام فقط (لكل يتيم)',
  health_any: 'ذوو الأمراض والحالات الخاصة (لكل فرد)',
  health_chronic: 'أصحاب الأمراض المزمنة (لكل فرد)',
  health_disability: 'ذوو الإعاقة (لكل فرد)',
  health_special: 'الحالات الخاصة (لكل فرد)',
  age: 'فئة عمرية (لكل فرد)',
};

export const TARGET_SHORT: Record<AidTarget, string> = {
  families: 'كل العائلات',
  orphans: 'للأيتام',
  health_any: 'ذوو الحالات الخاصة',
  health_chronic: 'الأمراض المزمنة',
  health_disability: 'ذوو الإعاقة',
  health_special: 'الحالات الخاصة',
  age: 'فئة عمرية',
};

type TargetFields = Pick<AidItem, 'target' | 'target_age_from' | 'target_age_to'>;

/** true when the batch is given to individual people instead of whole families. */
export function isPersonTarget(item: Pick<AidItem, 'target'> | undefined | null): boolean {
  return Boolean(item?.target && item.target !== 'families');
}

export function targetLabel(item: TargetFields): string {
  const t = item.target ?? 'families';
  if (t === 'age') {
    const from = item.target_age_from;
    const to = item.target_age_to;
    if (from != null && to != null) return `أعمار من ${from} إلى ${to} سنة`;
    if (from != null) return `عمر ${from} سنة فأكثر`;
    if (to != null) return `عمر ${to} سنة فأقل`;
    return TARGET_SHORT.age;
  }
  return TARGET_SHORT[t];
}

/** Does this person qualify for the batch? (people not living with the family never do) */
export function memberMatchesTarget(m: FamilyMember, item: TargetFields, today: Date = new Date()): boolean {
  if (!isCounted(m)) return false;
  switch (item.target ?? 'families') {
    case 'families':
      return false;
    case 'orphans':
      return isOrphan(m);
    case 'health_any':
      return hasCondition(m);
    case 'health_chronic':
      return (m.health_status ?? 'none') === 'chronic';
    case 'health_disability':
      return (m.health_status ?? 'none') === 'disability';
    case 'health_special':
      return (m.health_status ?? 'none') === 'special';
    case 'age': {
      const age = calcAge(m.birth_date, today);
      if (!age) return false;
      const from = item.target_age_from;
      const to = item.target_age_to;
      return (from == null || age.years >= from) && (to == null || age.years <= to);
    }
  }
}

export function distributionMemberId(d: { member_id?: string | null }): string {
  return d.member_id || ZERO_UUID;
}
