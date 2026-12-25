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
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.errors)).toEqual([[], [], []]);
    expect(rows[1].birth_date).toBe('2014-03-25');
    expect(rows[2].national_id).toBeNull();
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
    expect(s.rows[0][3]).toBe('ف a');
    expect(s.header).toContain('العمر');
    expect(aidSheet([fam(1)], []).rows).toEqual([]);
  });
});
