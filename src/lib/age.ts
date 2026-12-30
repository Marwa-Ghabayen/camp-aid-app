export interface Age {
  years: number;
  months: number;
}

export type AgeFilterMode = 'age' | 'birthYear';

export interface AgeFilter {
  mode: AgeFilterMode;
  from: number | null;
  to: number | null;
}

/** Local date as YYYY-MM-DD. */
export function todayIso(now: Date = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${m}-${d}`;
}

function parseYmd(value: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

/** Completed years and months since birth. Returns null for missing/invalid/future dates. */
export function calcAge(birth: string | null | undefined, today: Date = new Date()): Age | null {
  if (!birth) return null;
  const b = parseYmd(birth);
  if (!b) return null;
  let years = today.getFullYear() - b.y;
  let months = today.getMonth() + 1 - b.m;
  if (today.getDate() - b.d < 0) months -= 1;
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  if (years < 0) return null;
  return { years, months };
}

function monthsLabel(n: number): string {
  if (n === 1) return 'شهر';
  if (n === 2) return 'شهران';
  if (n <= 10) return `${n} أشهر`;
  return `${n} شهراً`;
}

function yearsLabel(n: number): string {
  if (n === 1) return 'سنة';
  if (n === 2) return 'سنتان';
  if (n <= 10) return `${n} سنوات`;
  return `${n} سنة`;
}

export function formatAge(age: Age | null): string {
  if (!age) return '—';
  if (age.years === 0) return age.months === 0 ? 'أقل من شهر' : monthsLabel(age.months);
  if (age.years < 3 && age.months > 0) return `${yearsLabel(age.years)} و${monthsLabel(age.months)}`;
  return yearsLabel(age.years);
}

/** Age filter uses completed years (8y 11m counts as 8). Members without a birth date never match. */
export function memberMatchesFilter(
  birth: string | null | undefined,
  filter: AgeFilter,
  today: Date = new Date()
): boolean {
  if (!birth) return false;
  if (filter.mode === 'birthYear') {
    const year = Number(birth.slice(0, 4));
    if (!Number.isInteger(year)) return false;
    return (filter.from == null || year >= filter.from) && (filter.to == null || year <= filter.to);
  }
  const age = calcAge(birth, today);
  if (!age) return false;
  return (filter.from == null || age.years >= filter.from) && (filter.to == null || age.years <= filter.to);
}
