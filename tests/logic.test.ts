import { describe, expect, it } from 'vitest';
import { readFileSync, rmSync } from 'node:fs';
import { calcAge, formatAge, memberMatchesFilter } from '../src/lib/age';
import { parseFamiliesCsv, parseMembersCsv, parseFlexibleDate } from '../src/lib/csvFamilies';
import { fileToCsvText } from '../src/lib/tableFile';
import { downloadFamilyTemplate, downloadMembersTemplate } from '../src/lib/templates';
import { applyFamilyFilters, DEFAULT_FILTERS } from '../src/lib/familyFilters';
import { aidSheet, membersSheet } from '../src/lib/exportExcel';
import type { Family, FamilyMember } from '../src/types/domain';

const T = new Date(2026, 11, 24); // 24 Dec 2026

describe('age', () => {
  it('computes completed years/months', () => {
    expect(calcAge('2016-12-24', T)).toEqual({ years: 10, months: 0 });
    expect(calcAge('2016-12-25', T)).toEqual({ years: 9, months: 11 });
    expect(calcAge('2026-06-01', T)).toEqual({ years: 0, months: 6 });
    expect(calcAge('2026-12-24', T)).toEqual({ years: 0, months: 0 });
    expect(calcAge('2027-01-01', T)).toBeNull();
    expect(calcAge(null, T)).toBeNull();
    expect(calcAge('garbage', T)).toBeNull();
  });
  it('formats in Arabic', () => {
    expect(formatAge({ years: 0, months: 0 })).toBe('أقل من شهر');
    expect(formatAge({ years: 0, months: 7 })).toBe('7 أشهر');
    expect(formatAge({ years: 1, months: 3 })).toBe('سنة وشهر'.replace('شهر', '3 أشهر'));
    expect(formatAge({ years: 2, months: 0 })).toBe('سنتان');
    expect(formatAge({ years: 8, months: 4 })).toBe('8 سنوات');
    expect(formatAge({ years: 15, months: 0 })).toBe('15 سنة');
    expect(formatAge(null)).toBe('—');
  });
  it('filters by age 1-10 and by birth year 2010-2014', () => {
    const age = { mode: 'age' as const, from: 1, to: 10 };
    expect(memberMatchesFilter('2025-12-24', age, T)).toBe(true); // exactly 1
    expect(memberMatchesFilter('2026-06-01', age, T)).toBe(false); // 6 months
    expect(memberMatchesFilter('2016-01-01', age, T)).toBe(true); // 10
    expect(memberMatchesFilter('2015-12-24', age, T)).toBe(false); // 11
    expect(memberMatchesFilter(null, age, T)).toBe(false);
    const yr = { mode: 'birthYear' as const, from: 2010, to: 2014 };
    expect(memberMatchesFilter('2010-01-01', yr, T)).toBe(true);
    expect(memberMatchesFilter('2014-12-31', yr, T)).toBe(true);
    expect(memberMatchesFilter('2015-01-01', yr, T)).toBe(false);
    expect(memberMatchesFilter('2009-12-31', yr, T)).toBe(false);
  });
});

describe('csv parsing', () => {
  it('parses Arabic headers, semicolons, Arabic digits, excel-stripped zeros', () => {
    const csv = [
      'رقم العائلة;اسم رب الأسرة;رقم الجوال;رقم الهوية;السكن الأصلي;رقم الخيمة;عدد الأفراد;الحالة;آخر استلام غذاء',
      '١;سعيد أبو الخير;599100016;٤٠٠١٢٣٤٥٦;الشجاعية;D-01;٦;مقيمة;20/11/2026',
      '2;منى;0569200017;12345678;;D-02;4;غادرت;',
      '1;مكرر;;;;D-03;2;;',
      '4;بلا خيمة;;;;;0;;',
    ].join('\n');
    const rows = parseFamiliesCsv(csv);
    expect(rows).toHaveLength(4);
    expect(rows[0].errors).toEqual([]);
    expect(rows[0]).toMatchObject({
      family_number: 1,
      phone: '0599100016',
      national_id: '400123456',
      id_last4: '3456',
      original_residence: 'الشجاعية',
      members_count: 6,
      status: 'active',
    });
    expect(rows[0].baselineDates.food).toContain('2026-11-20');
    expect(rows[1].errors.join()).toContain('9 أرقام');
    expect(rows[1].status).toBe('left_camp');
    expect(rows[2].errors.join()).toContain('مكرر');
    expect(rows[3].errors.length).toBeGreaterThanOrEqual(2);
  });
  it('reports missing columns', () => {
    const rows = parseFamiliesCsv('a,b\n1,2');
    expect(rows[0].errors[0]).toContain('أعمدة ناقصة');
  });
  it('parses members', () => {
    const rows = parseMembersCsv(
      'رقم العائلة,اسم الفرد,رقم هوية الفرد,تاريخ الميلاد\n1,أحمد,801234567,25/03/2014\n1,لينا,,2020-09-01\n1,خطأ,12,2040-01-01'
    );
    expect(rows[0]).toMatchObject({ family_number: 1, birth_date: '2014-03-25', national_id: '801234567' });
    expect(rows[1].birth_date).toBe('2020-09-01');
    expect(rows[2].errors.length).toBe(2);
  });
  it('dates', () => {
    expect(parseFlexibleDate('31/02/2020')).toBeNull();
    expect(parseFlexibleDate('٢٠٢٠/٠٢/٢٩')).toBe('2020-02-29');
  });
});

describe('excel round trip', () => {
  it('family template is importable', async () => {
    await downloadFamilyTemplate();
    const buf = readFileSync('families_template.xlsx');
    rmSync('families_template.xlsx');
    const csv = await fileToCsvText(new File([buf], 'families_template.xlsx'));
    const rows = parseFamiliesCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.errors)).toEqual([[], []]);
    expect(rows[0].national_id).toBe('400123456');
    expect(rows[0].phone).toBe('0599100016');
    expect(rows[0].original_residence).toBe('حي الشجاعية - غزة');
    expect(Object.keys(rows[0].baselineDates)).toEqual(['food']);
  });
  it('members template is importable', async () => {
    await downloadMembersTemplate();
    const buf = readFileSync('members_template.xlsx');
    rmSync('members_template.xlsx');
    const rows = parseMembersCsv(await fileToCsvText(new File([buf], 'members_template.xlsx')));
    expect(rows).toHaveLength(7);
    expect(rows.every((r) => r.errors.length === 0)).toBe(true);
    expect(rows[5].orphan_status).toBe('father');
    expect(rows[6].orphan_status).toBe('both');
    expect(rows[6].guardian_kind).toBe('head');
    expect(rows.some((r) => r.relation === 'wife' && r.member_status === 'deceased')).toBe(true);
    expect(rows[2].birth_date).toBe('2014-03-25');
    expect(rows[3].national_id).toBeNull();
  });
  it('real Excel file with numeric cells + true date cells', async () => {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet([
      ['رقم العائلة', 'اسم رب الأسرة', 'رقم الجوال', 'رقم الهوية', 'رقم الخيمة', 'عدد الأفراد', 'آخر استلام بطانيات'],
      [7, 'رجل', 599100016, 400123456, 'A1', 5, new Date(Date.UTC(2026, 10, 5, 12))],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'S');
    const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', cellDates: true }) as Buffer;
    const rows = parseFamiliesCsv(await fileToCsvText(new File([out], 'x.xlsx')));
    expect(rows[0].errors).toEqual([]);
    expect(rows[0]).toMatchObject({ family_number: 7, phone: '0599100016', national_id: '400123456' });
    expect(rows[0].baselineDates.blankets).toContain('2026-11-05');
  });
});

const fam = (n: number, over: Partial<Family> = {}): Family => ({
  id: `f${n}`, family_number: n, head_name: `رب ${n}`, phone: '0599', id_last4: null, national_id: '400123456',
  original_residence: 'غزة', tent_number: `T${n}`, members_count: 3, note: null, status: 'active',
  created_at: '', updated_at: '', ...over,
});
const mem = (id: string, fid: string, birth: string | null): FamilyMember => ({
  id, family_id: fid, full_name: `ف ${id}`, national_id: null, birth_date: birth, created_at: '', updated_at: '',
});

describe('family filters', () => {
  const families = [fam(1), fam(2, { phone: null, national_id: null, original_residence: 'رفح' }), fam(3, { status: 'left_camp' })];
  const members = [mem('a', 'f1', '2018-05-05'), mem('b', 'f1', null), mem('c', 'f2', '1980-01-01'), mem('d', 'f3', '2020-01-01')];
  const aid = [
    { id: '1', family_id: 'f1', category: 'food' as const, type: 'غذاء', name: '', date: '2026-12-20', quantity: '', source: 'توزيع' as const },
    { id: '2', family_id: 'f2', category: 'food' as const, type: 'غذاء', name: '', date: '2026-10-01', quantity: '', source: 'سجل سابق' as const },
  ];
  const run = (over: object) => applyFamilyFilters(families, members, aid, { ...DEFAULT_FILTERS, ...over }, T).map((f) => f.family_number);

  it('basic filters', () => {
    expect(run({})).toEqual([1, 2]);
    expect(run({ status: 'all' })).toEqual([1, 2, 3]);
    expect(run({ hasPhone: 'no' })).toEqual([2]);
    expect(run({ hasNationalId: 'no' })).toEqual([2]);
    expect(run({ residence: 'رفح' })).toEqual([2]);
    expect(run({ query: 'ف a' })).toEqual([1]);
    expect(run({ membersComplete: 'no' })).toEqual([1]);
    expect(run({ membersComplete: 'yes' })).toEqual([2]);
  });
  it('age & not received since', () => {
    expect(run({ memberAgeFrom: '1', memberAgeTo: '10' })).toEqual([1]);
    expect(run({ aidCategory: 'food', notReceivedDays: '30' })).toEqual([2]);
    expect(run({ aidCategory: 'food', notReceivedDays: '120' })).toEqual([]);
    expect(run({ aidCategory: 'blankets', notReceivedDays: '30' })).toEqual([1, 2]);
  });
});

describe('export sheets', () => {
  it('members sheet has computed age', () => {
    const s = membersSheet([fam(1)], [mem('a', 'f1', '2018-05-05')]);
    expect(s.rows[0][4]).toBe('ف a');
    expect(s.header).toContain('العمر');
    expect(aidSheet([fam(1)], []).rows).toEqual([]);
  });
});

import { parseFamilyNumbers } from '../src/lib/numbersInput';
import { deterministicUuid } from '../src/lib/uuid';
import { isCounted, parseMaritalStatus, parseMemberStatus, parseRelation, memberStatusLabel } from '../src/lib/people';

describe('family numbers typed by hand', () => {
  it('parses lists, ranges and arabic digits', () => {
    expect(parseFamilyNumbers('1, 5, 7-9').numbers).toEqual([1, 5, 7, 8, 9]);
    expect(parseFamilyNumbers('٣ ٤ ٩ إلى ١١').numbers).toEqual([3, 4, 9, 10, 11]);
    expect(parseFamilyNumbers('2،2\n2').numbers).toEqual([2]);
    const bad = parseFamilyNumbers('4, abc, 9-3, 0');
    expect(bad.numbers).toEqual([4]);
    expect(bad.invalid).toEqual(['abc', '9-3', '0']);
  });
});

describe('deterministic ids', () => {
  it('same input gives same uuid, different input differs, valid format', () => {
    const a = deterministicUuid('dist|a|b');
    expect(a).toBe(deterministicUuid('dist|a|b'));
    expect(a).not.toBe(deterministicUuid('dist|a|c'));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('spouse / relation / status vocabulary', () => {
  it('understands arabic labels', () => {
    expect(parseRelation('زوجة')).toBe('wife');
    expect(parseRelation('رب الأسرة')).toBe('head');
    expect(parseRelation('ابنة')).toBe('daughter');
    expect(parseRelation('')).toBeNull();
    expect(parseRelation('صديق')).toBeUndefined();
    expect(parseMemberStatus('متوفاة')).toBe('deceased');
    expect(parseMemberStatus('مطلقة')).toBe('divorced');
    expect(parseMemberStatus('')).toBeNull();
    expect(parseMaritalStatus('أرملة')).toBe('widowed');
    expect(parseMaritalStatus('متزوج')).toBe('married');
  });
  it('labels follow gender and only living-with-family members are counted', () => {
    expect(memberStatusLabel('deceased', 'wife')).toBe('متوفاة');
    expect(memberStatusLabel('deceased', 'son')).toBe('متوفى');
    expect(isCounted({ member_status: 'deceased' })).toBe(false);
    expect(isCounted({ member_status: undefined })).toBe(true);
  });
  it('members file keeps relation and status', () => {
    const rows = parseMembersCsv(
      'رقم العائلة,صلة القرابة,اسم الفرد,رقم الهوية,تاريخ الميلاد,حالة الفرد\n1,زوجة,ليلى,,1992-01-10,متوفاة\n1,ابن,أحمد,801234567,2014-03-25,\n1,صديق,x,,,'
    );
    expect(rows[0].relation).toBe('wife');
    expect(rows[0].member_status).toBe('deceased');
    expect(rows[1].member_status).toBe('with_family');
    expect(rows[2].errors.join(' ')).toContain('صلة القرابة');
  });
  it('families file keeps head birth date and marital status', () => {
    const rows = parseFamiliesCsv(
      'رقم العائلة,اسم رب الأسرة,رقم الخيمة,عدد الأفراد,تاريخ ميلاد رب الأسرة,الحالة الاجتماعية\n1,سعيد,D-1,5,12/04/1985,أرمل\n2,منى,D-2,3,1990-02-03,ؤؤ'
    );
    expect(rows[0].errors).toEqual([]);
    expect(rows[0].head_birth_date).toBe('1985-04-12');
    expect(rows[0].head_marital_status).toBe('widowed');
    expect(rows[1].errors.join(' ')).toContain('الحالة الاجتماعية');
  });
});

describe('flexible age / birth-year filters', () => {
  const t = new Date(2026, 11, 24);
  it('exact birth year, min and max', () => {
    expect(memberMatchesFilter('1990-06-01', { mode: 'birthYear', from: 1990, to: 1990 }, t)).toBe(true);
    expect(memberMatchesFilter('1991-01-01', { mode: 'birthYear', from: 1990, to: 1990 }, t)).toBe(false);
    expect(memberMatchesFilter('2005-01-01', { mode: 'birthYear', from: 2000, to: null }, t)).toBe(true);
    expect(memberMatchesFilter('1999-12-31', { mode: 'birthYear', from: 2000, to: null }, t)).toBe(false);
    expect(memberMatchesFilter('2024-01-01', { mode: 'age', from: null, to: 5 }, t)).toBe(true);
    expect(memberMatchesFilter('2000-01-01', { mode: 'age', from: 18, to: null }, t)).toBe(true);
  });
});


import { guardianOf, needsGuardian, orphanLabel, parseHeadRole, parseOrphanStatus } from '../src/lib/people';
import { memberMatchesOrphan } from '../src/lib/familyFilters';

describe('orphans, head role and guardians', () => {
  const family = { head_name: 'سعيد', phone: '0599' };
  const base = (over: Partial<FamilyMember>): FamilyMember => ({
    id: 'm', family_id: 'f1', full_name: 'طفل', national_id: null, birth_date: '2018-01-01',
    relation: 'son', member_status: 'with_family', orphan_status: 'none', created_at: '', updated_at: '', ...over,
  });

  it('parses labels', () => {
    expect(parseOrphanStatus('يتيم الأبوين')).toBe('both');
    expect(parseOrphanStatus('يتيمة الأب')).toBe('father');
    expect(parseOrphanStatus('يتيم الأم')).toBe('mother');
    expect(parseOrphanStatus('')).toBeNull();
    expect(parseOrphanStatus('غريب')).toBeUndefined();
    expect(parseHeadRole('الأم (أرملة / مطلقة / معيلة)')).toBe('mother');
    expect(parseHeadRole('كفيل')).toBe('guardian');
    expect(parseHeadRole('العم')).toBe('uncle');
  });

  it('labels follow gender', () => {
    expect(orphanLabel('father', 'son')).toBe('يتيم الأب');
    expect(orphanLabel('father', 'daughter')).toBe('يتيمة الأب');
    expect(orphanLabel('both', 'daughter')).toBe('يتيمة الأبوين');
  });

  it('an orphan of both parents needs a guardian', () => {
    const noOne = base({ orphan_status: 'both' });
    expect(needsGuardian(noOne, [noOne], family)).toBe(true);

    const withHead = base({ orphan_status: 'both', guardian_kind: 'head' });
    expect(needsGuardian(withHead, [withHead], family)).toBe(false);
    expect(guardianOf(withHead, [withHead], family)?.name).toBe('سعيد');

    const aunt = base({ id: 'a', relation: 'other', full_name: 'العمة سلمى', birth_date: '1980-01-01' });
    const viaMember = base({ orphan_status: 'both', guardian_kind: 'member', guardian_member_id: 'a' });
    expect(needsGuardian(viaMember, [viaMember, aunt], family)).toBe(false);
    expect(guardianOf(viaMember, [viaMember, aunt], family)?.name).toBe('العمة سلمى');

    const dangling = base({ orphan_status: 'both', guardian_kind: 'member', guardian_member_id: 'gone' });
    expect(needsGuardian(dangling, [dangling], family)).toBe(true);

    const external = base({ orphan_status: 'both', guardian_kind: 'external', guardian_name: 'أبو سالم', guardian_phone: '0599111222' });
    expect(needsGuardian(external, [external], family)).toBe(false);
    expect(guardianOf(external, [external], family)?.phone).toBe('0599111222');

    const single = base({ orphan_status: 'father' });
    expect(needsGuardian(single, [single], family)).toBe(false); // one parent is alive
  });

  it('orphan filters', () => {
    const f = base({ orphan_status: 'father' });
    const b = base({ id: 'b', orphan_status: 'both' });
    const n = base({ id: 'n' });
    const all = [f, b, n];
    expect(all.filter((m) => memberMatchesOrphan(m, 'any', all, family)).map((m) => m.id)).toEqual(['m', 'b']);
    expect(all.filter((m) => memberMatchesOrphan(m, 'father', all, family)).map((m) => m.id)).toEqual(['m']);
    expect(all.filter((m) => memberMatchesOrphan(m, 'both', all, family)).map((m) => m.id)).toEqual(['b']);
    expect(all.filter((m) => memberMatchesOrphan(m, 'no_guardian', all, family)).map((m) => m.id)).toEqual(['b']);
  });

  it('families file understands the head role', () => {
    const rows = parseFamiliesCsv('رقم العائلة,اسم رب الأسرة,رقم الخيمة,عدد الأفراد,صفة رب الأسرة\n1,منى,D-1,4,الأم\n2,علي,D-2,3,خبير');
    expect(rows[0].head_role).toBe('mother');
    expect(rows[1].errors.join(' ')).toContain('صفة رب الأسرة');
  });
});

import { healthText, orphanEligible, parseHealthStatus, hasCondition } from '../src/lib/people';
import { memberMatchesHealth } from '../src/lib/familyFilters';

describe('orphan option only for minors, special conditions per person', () => {
  const t = new Date();
  const yearsAgo = (n: number) => `${t.getFullYear() - n}-01-01`;
  it('orphan option is offered only to children under 18 (or unknown age)', () => {
    expect(orphanEligible({ relation: 'son', birth_date: yearsAgo(8) })).toBe(true);
    expect(orphanEligible({ relation: 'daughter', birth_date: null })).toBe(true);
    expect(orphanEligible({ relation: 'son', birth_date: yearsAgo(30) })).toBe(false);
    expect(orphanEligible({ relation: 'wife', birth_date: yearsAgo(8) })).toBe(false);
    expect(orphanEligible({ relation: 'mother', birth_date: null })).toBe(false);
    expect(orphanEligible({ relation: 'head', birth_date: null })).toBe(false);
    expect(orphanEligible({ relation: 'grandchild', birth_date: yearsAgo(5) })).toBe(true);
  });

  it('health vocabulary and text', () => {
    expect(parseHealthStatus('مرض مزمن')).toBe('chronic');
    expect(parseHealthStatus('إعاقة')).toBe('disability');
    expect(parseHealthStatus('حالة خاصة')).toBe('special');
    expect(parseHealthStatus('')).toBeNull();
    expect(parseHealthStatus('xyz')).toBeUndefined();
    expect(healthText({ health_status: 'chronic', health_note: 'سكري' })).toBe('مرض مزمن: سكري');
    expect(healthText({ health_status: 'none', health_note: 'x' })).toBe('');
    expect(hasCondition({ health_status: 'special' })).toBe(true);
    expect(hasCondition({})).toBe(false);
  });

  it('health filters and the quick family filters', () => {
    const sick: FamilyMember = { ...mem('h1', 'f1', '2010-01-01'), health_status: 'chronic', health_note: 'سكري' };
    const plain = mem('h2', 'f1', '2010-01-01');
    expect(memberMatchesHealth(sick, 'any')).toBe(true);
    expect(memberMatchesHealth(sick, 'chronic')).toBe(true);
    expect(memberMatchesHealth(sick, 'disability')).toBe(false);
    expect(memberMatchesHealth(plain, 'any')).toBe(false);

    const f1 = fam(1);
    const f2 = fam(2, { national_id: null });
    const members: FamilyMember[] = [
      { ...mem('a', 'f1', '2010-01-01'), health_status: 'chronic' },
      mem('b', 'f2', null),
    ];
    const aid: AidHistoryRow[] = [
      { id: 'x', family_id: 'f1', category: 'food', type: 'غذاء', name: '', date: '2026-12-01', quantity: '', source: 'توزيع' },
    ];
    const run = (over: Partial<typeof DEFAULT_FILTERS>) =>
      applyFamilyFilters([f1, f2], members, aid, { ...DEFAULT_FILTERS, ...over }).map((f) => f.id);
    expect(run({ health: 'any' })).toEqual(['f1']);
    expect(run({ noAid: true })).toEqual(['f2']);
    expect(run({ incomplete: true })).toEqual(['f2']);
  });

  it('members file keeps health condition and its details', () => {
    const rows = parseMembersCsv(
      'رقم العائلة,اسم الفرد,الحالة الصحية,تفاصيل الحالة\n1,أحمد,مرض مزمن,سكري\n1,سلمى,,\n1,هدى,مرض غريب,'
    );
    expect(rows[0].health_status).toBe('chronic');
    expect(rows[0].health_note).toBe('سكري');
    expect(rows[1].health_status).toBe('none');
    expect(rows[2].errors.join(' ')).toContain('الحالة الصحية');
  });
});

import { ZERO_UUID, isPersonTarget, memberMatchesTarget, targetLabel } from '../src/lib/aidTargets';
import { distributionId } from '../src/lib/repository';

describe('targeted aid (orphans / special needs / age) and per-person distributions', () => {
  const kid = (over: Partial<FamilyMember>): FamilyMember => ({
    ...mem('k', 'f1', '2018-06-01'), relation: 'son', member_status: 'with_family', orphan_status: 'none', health_status: 'none', ...over,
  });

  it('who qualifies for each kind of batch', () => {
    const orphan = kid({ orphan_status: 'father' });
    const sick = kid({ health_status: 'chronic' });
    const disabled = kid({ health_status: 'disability' });
    const plain = kid({});
    const dead = kid({ orphan_status: 'both', member_status: 'deceased' });
    expect(memberMatchesTarget(orphan, { target: 'orphans' })).toBe(true);
    expect(memberMatchesTarget(plain, { target: 'orphans' })).toBe(false);
    expect(memberMatchesTarget(dead, { target: 'orphans' })).toBe(false); // not living with the family
    expect(memberMatchesTarget(sick, { target: 'health_any' })).toBe(true);
    expect(memberMatchesTarget(sick, { target: 'health_chronic' })).toBe(true);
    expect(memberMatchesTarget(sick, { target: 'health_disability' })).toBe(false);
    expect(memberMatchesTarget(disabled, { target: 'health_disability' })).toBe(true);
    expect(memberMatchesTarget(plain, { target: 'families' })).toBe(false);
  });

  it('age batches use completed years and open ends', () => {
    const t = new Date(2026, 11, 24);
    const m = kid({ birth_date: '2018-06-01' }); // 8 years
    expect(memberMatchesTarget(m, { target: 'age', target_age_from: 1, target_age_to: 10 }, t)).toBe(true);
    expect(memberMatchesTarget(m, { target: 'age', target_age_from: 9, target_age_to: null }, t)).toBe(false);
    expect(memberMatchesTarget(m, { target: 'age', target_age_from: null, target_age_to: 8 }, t)).toBe(true);
    expect(memberMatchesTarget(kid({ birth_date: null }), { target: 'age', target_age_from: 1, target_age_to: 10 }, t)).toBe(false);
  });

  it('labels and person/family detection', () => {
    expect(isPersonTarget({ target: 'orphans' })).toBe(true);
    expect(isPersonTarget({ target: 'families' })).toBe(false);
    expect(isPersonTarget({})).toBe(false);
    expect(targetLabel({ target: 'orphans' })).toBe('للأيتام');
    expect(targetLabel({ target: 'age', target_age_from: 1, target_age_to: 10 })).toBe('أعمار من 1 إلى 10 سنة');
    expect(targetLabel({ target: 'age', target_age_from: 18, target_age_to: null })).toBe('عمر 18 سنة فأكثر');
  });

  it('a person gets their own distribution id, the family keeps the old one', () => {
    const family = distributionId('item', 'fam');
    expect(family).toBe(distributionId('item', 'fam', null));
    expect(distributionId('item', 'fam', 'm1')).not.toBe(family);
    expect(distributionId('item', 'fam', 'm1')).not.toBe(distributionId('item', 'fam', 'm2'));
    expect(distributionId('item', 'fam', 'm1')).toBe(distributionId('item', 'fam', 'm1'));
    expect(ZERO_UUID).toBe('00000000-0000-0000-0000-000000000000');
  });

  it('sponsored child is understood and gets the orphan option', () => {
    expect(parseRelation('طفل مكفول')).toBe('ward');
    expect(parseRelation('متبنى')).toBe('ward');
    expect(orphanEligible({ relation: 'ward', birth_date: '2020-01-01' })).toBe(true);
  });
});
