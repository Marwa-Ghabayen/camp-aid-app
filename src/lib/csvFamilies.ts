import { CATEGORY_LABELS, type AidCategory, type FamilyStatus } from '../types/domain';

export interface ParsedFamilyRow {
  rowNumber: number;
  family_number: number;
  head_name: string;
  phone: string | null;
  id_last4: string | null;
  tent_number: string;
  members_count: number;
  note: string | null;
  status: FamilyStatus;
  baselineDates: Partial<Record<AidCategory, string>>;
  errors: string[];
}

const VALID_CATEGORIES: AidCategory[] = [
  'food',
  'blankets',
  'baby_milk',
  'medicine',
  'hygiene',
  'clothes',
  'other',
];

function normalizeDigits(input: string): string {
  return input
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

function detectDelimiter(line: string): ',' | ';' {
  const semicolons = (line.match(/;/g) ?? []).length;
  const commas = (line.match(/,/g) ?? []).length;
  return semicolons > commas ? ';' : ',';
}

export function downloadFamilyCsvTemplate(): void {
  const headers = [
    'family_number',
    'head_name',
    'phone',
    'id_last4',
    'tent_number',
    'members_count',
    'status',
    'note',
    'last_food_date',
    'last_blankets_date',
    'last_baby_milk_date',
    'last_medicine_date',
    'last_hygiene_date',
    'last_clothes_date',
    'last_other_date',
  ];
  const sample = [
    '1',
    'سعيد محمد أبو الخير',
    '0599100016',
    '4120',
    'D-01',
    '6',
    'active',
    'مثال',
    '2026-11-20',
    '',
    '',
    '',
    '',
    '',
    '',
  ];
  const csvContent = '\uFEFF' + [headers.join(','), sample.join(',')].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'families_template.csv';
  a.click();
  URL.revokeObjectURL(url);
}

function splitCsvLine(line: string, delimiter: ',' | ';'): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseFamiliesCsv(rawText: string): ParsedFamilyRow[] {
  const clean = rawText.replace(/^\uFEFF/, '').trim();
  if (!clean) return [];
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const delimiter = detectDelimiter(lines[0]);
  const headers = splitCsvLine(lines[0], delimiter).map((h) => h.toLowerCase());
  const idx = (name: string) => headers.indexOf(name);
  const seenFamilyNumbers = new Set<number>();

  return lines.slice(1).map((line, i) => {
    const cols = splitCsvLine(line, delimiter);
    const errors: string[] = [];

    const rawFamilyNum = normalizeDigits((cols[idx('family_number')] ?? '').trim());
    const familyNum = Number(rawFamilyNum);
    if (!Number.isInteger(familyNum) || familyNum <= 0) {
      errors.push('رقم العائلة يجب أن يكون رقماً صحيحاً موجباً');
    } else if (seenFamilyNumbers.has(familyNum)) {
      errors.push('رقم العائلة مكرر داخل الملف');
    } else {
      seenFamilyNumbers.add(familyNum);
    }

    const headName = (cols[idx('head_name')] ?? '').trim();
    if (!headName) errors.push('اسم رب الأسرة مطلوب');

    const tentNumber = (cols[idx('tent_number')] ?? '').trim();
    if (!tentNumber) errors.push('رقم الخيمة مطلوب');

    const rawMembers = normalizeDigits((cols[idx('members_count')] ?? '1').trim());
    const membersCount = Number(rawMembers);
    if (!Number.isInteger(membersCount) || membersCount < 1) {
      errors.push('عدد الأفراد يجب أن يكون 1 أو أكثر');
    }

    const rawIdLast4 = normalizeDigits(cols[idx('id_last4')] ?? '').replace(/\D/g, '');
    const idLast4 = rawIdLast4 ? rawIdLast4.slice(-4) : null;
    if (rawIdLast4 && rawIdLast4.length !== 4) {
      errors.push('آخر 4 أرقام من الهوية يجب أن تكون 4 أرقام');
    }

    const rawStatus = (cols[idx('status')] ?? 'active').toLowerCase();
    const status: FamilyStatus = rawStatus === 'left_camp' ? 'left_camp' : 'active';

    const baselineDates: Partial<Record<AidCategory, string>> = {};
    for (const cat of VALID_CATEGORIES) {
      const val = normalizeDigits((cols[idx(`last_${cat}_date`)] ?? '').trim());
      if (val) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
          baselineDates[cat] = new Date(`${val}T12:00:00Z`).toISOString();
        } else {
          errors.push(`صيغة تاريخ غير صحيحة للصنف ${CATEGORY_LABELS[cat]} (المطلوب YYYY-MM-DD)`);
        }
      }
    }

    const rawPhone = normalizeDigits((cols[idx('phone')] ?? '').trim());
    const phoneVal = rawPhone || null;
    const noteVal = (cols[idx('note')] ?? '').trim() || null;

    return {
      rowNumber: i + 2,
      family_number: familyNum,
      head_name: headName,
      phone: phoneVal,
      id_last4: idLast4,
      tent_number: tentNumber,
      members_count: Number.isFinite(membersCount) ? membersCount : 1,
      note: noteVal,
      status,
      baselineDates,
      errors,
    };
  });
}
