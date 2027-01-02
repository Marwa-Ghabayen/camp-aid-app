import {
  CATEGORY_LABELS,
  type AidCategory,
  type FamilyStatus,
  type GuardianKind,
  type HeadRole,
  type HealthStatus,
  type MaritalStatus,
  type MemberRelation,
  type MemberStatus,
  type OrphanStatus,
} from '../types/domain';
import {
  MARITAL_LABELS,
  isHeadGuardianText,
  parseHeadRole,
  parseHealthStatus,
  parseMaritalStatus,
  parseMemberStatus,
  parseOrphanStatus,
  parseRelation,
} from './people';
import { digitsOnly, isValidNationalId, normalizeDigits } from './digits';
import { todayIso } from './age';

export interface ParsedFamilyRow {
  rowNumber: number;
  family_number: number;
  head_name: string;
  phone: string | null;
  national_id: string | null;
  original_residence: string | null;
  head_birth_date: string | null;
  head_marital_status: MaritalStatus | null;
  head_role: HeadRole | null;
  /** Only filled from old files that still use the id_last4 column. */
  id_last4: string | null;
  tent_number: string;
  members_count: number;
  note: string | null;
  status: FamilyStatus;
  baselineDates: Partial<Record<AidCategory, string>>;
  errors: string[];
}

export interface ParsedMemberRow {
  rowNumber: number;
  family_number: number;
  full_name: string;
  national_id: string | null;
  birth_date: string | null;
  relation: MemberRelation | null;
  member_status: MemberStatus;
  orphan_status: OrphanStatus;
  guardian_kind: GuardianKind | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  health_status: HealthStatus;
  health_note: string | null;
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


function normalizeHeader(value: string): string {
  return value
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');
}

const HEADER_ALIASES: Record<string, string[]> = {
  family_number: ['رقم العائلة', 'رقم الأسرة', 'رقم الاسرة', 'م'],
  head_name: ['اسم رب الأسرة', 'اسم رب الاسرة', 'اسم رب العائلة', 'الاسم'],
  phone: ['رقم الجوال', 'الجوال', 'الهاتف', 'رقم الهاتف'],
  national_id: ['رقم الهوية', 'الهوية', 'رقم الهويه', 'رقم هوية الفرد', 'هوية الفرد'],
  original_residence: ['السكن الأصلي', 'السكن الاصلي', 'مكان السكن الأصلي'],
  tent_number: ['رقم الخيمة', 'الخيمة', 'رقم الخيمه'],
  members_count: ['عدد الأفراد', 'عدد الافراد'],
  status: ['الحالة', 'الحاله'],
  note: ['ملاحظات', 'ملاحظة'],
  full_name: ['اسم الفرد', 'الاسم الرباعي'],
  birth_date: ['تاريخ الميلاد', 'تاريخ الولادة', 'الميلاد'],
  head_birth_date: ['تاريخ ميلاد رب الأسرة', 'ميلاد رب الأسرة', 'تاريخ ميلاد رب الاسرة'],
  head_marital_status: ['الحالة الاجتماعية', 'الحاله الاجتماعيه', 'الحالة الإجتماعية'],
  head_role: ['صفة رب الأسرة', 'صفة رب الاسرة', 'صفة المعيل'],
  orphan_status: ['حالة اليتم', 'حاله اليتم', 'اليتم'],
  guardian: ['الكفيل', 'كفيل اليتيم'],
  guardian_phone: ['جوال الكفيل', 'هاتف الكفيل'],
  health_status: ['الحالة الصحية', 'الحاله الصحيه', 'الحالة المرضية'],
  health_note: ['تفاصيل الحالة', 'تفاصيل الحاله', 'نوع المرض'],
  relation: ['صلة القرابة', 'صلة القرابه', 'القرابة'],
  member_status: ['حالة الفرد', 'حاله الفرد', 'وضع الفرد'],
  ...Object.fromEntries(
    VALID_CATEGORIES.map((cat) => [
      `last_${cat}_date`,
      [`آخر استلام ${CATEGORY_LABELS[cat]}`, `اخر استلام ${CATEGORY_LABELS[cat]}`],
    ])
  ),
};

const ALIAS_LOOKUP: Map<string, string> = (() => {
  const map = new Map<string, string>();
  for (const [canonical, names] of Object.entries(HEADER_ALIASES)) {
    for (const name of names) map.set(normalizeHeader(name), canonical);
  }
  return map;
})();

export function canonicalHeader(raw: string): string {
  const n = normalizeHeader(raw);
  return ALIAS_LOOKUP.get(n) ?? n;
}

function detectDelimiter(line: string): ',' | ';' {
  const semicolons = (line.match(/;/g) ?? []).length;
  const commas = (line.match(/,/g) ?? []).length;
  return semicolons > commas ? ';' : ',';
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

/** Accepts YYYY-MM-DD, YYYY/MM/DD, DD/MM/YYYY (also with Arabic digits). Returns YYYY-MM-DD or null. */
export function parseFlexibleDate(raw: string): string | null {
  const s = normalizeDigits(raw).trim();
  if (!s) return null;
  let y: number;
  let m: number;
  let d: number;
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (match) {
    y = Number(match[1]);
    m = Number(match[2]);
    d = Number(match[3]);
  } else {
    match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
    if (!match) return null;
    d = Number(match[1]);
    m = Number(match[2]);
    y = Number(match[3]);
  }
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

interface Table {
  headers: string[];
  lines: string[][];
  delimiterLines: string[];
}

function readTable(rawText: string): Table | null {
  const clean = rawText.replace(/^\uFEFF/, '').trim();
  if (!clean) return null;
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return null;
  const delimiter = detectDelimiter(lines[0]);
  const headers = splitCsvLine(lines[0], delimiter).map(canonicalHeader);
  return {
    headers,
    lines: lines.slice(1).map((l) => splitCsvLine(l, delimiter)),
    delimiterLines: lines.slice(1),
  };
}

function checkNationalId(raw: string, label: string, errors: string[]): string | null {
  const digits = digitsOnly(raw);
  if (!digits) return null;
  if (!isValidNationalId(digits)) {
    errors.push(`${label} يجب أن يكون 9 أرقام (تأكد أن العمود منسق كنص في Excel حتى لا يحذف الأصفار)`);
    return null;
  }
  return digits;
}

export function parseFamiliesCsv(rawText: string): ParsedFamilyRow[] {
  const table = readTable(rawText);
  if (!table) return [];
  const { headers, lines } = table;
  const idx = (name: string) => headers.indexOf(name);

  const missing = ['family_number', 'head_name', 'tent_number', 'members_count'].filter(
    (h) => idx(h) < 0
  );
  if (missing.length > 0) {
    return [
      {
        rowNumber: 1,
        family_number: 0,
        head_name: '',
        phone: null,
        national_id: null,
        original_residence: null,
        head_birth_date: null,
        head_marital_status: null,
        head_role: null,
        id_last4: null,
        tent_number: '',
        members_count: 1,
        note: null,
        status: 'active',
        baselineDates: {},
        errors: [`أعمدة ناقصة في الملف: ${missing.join('، ')} (حمّل القالب الجاهز)`],
      },
    ];
  }

  const seenFamilyNumbers = new Set<number>();

  return lines.map((cols, i) => {
    const errors: string[] = [];
    const cell = (name: string) => (idx(name) >= 0 ? (cols[idx(name)] ?? '').trim() : '');

    const familyNum = Number(normalizeDigits(cell('family_number')));
    if (!Number.isInteger(familyNum) || familyNum <= 0) {
      errors.push('رقم العائلة يجب أن يكون رقماً صحيحاً موجباً');
    } else if (seenFamilyNumbers.has(familyNum)) {
      errors.push('رقم العائلة مكرر داخل الملف');
    } else {
      seenFamilyNumbers.add(familyNum);
    }

    const headName = cell('head_name');
    if (!headName) errors.push('اسم رب الأسرة مطلوب');

    const tentNumber = cell('tent_number');
    if (!tentNumber) errors.push('رقم الخيمة مطلوب');

    const membersCount = Number(normalizeDigits(cell('members_count') || '1'));
    if (!Number.isInteger(membersCount) || membersCount < 1) {
      errors.push('عدد الأفراد يجب أن يكون 1 أو أكثر');
    }

    const nationalId = checkNationalId(cell('national_id'), 'رقم الهوية', errors);

    let headBirth: string | null = null;
    const rawHeadBirth = cell('head_birth_date');
    if (rawHeadBirth) {
      headBirth = parseFlexibleDate(rawHeadBirth);
      if (!headBirth) errors.push('تاريخ ميلاد رب الأسرة غير صحيح (المطلوب مثل 1985-04-12)');
      else if (headBirth > todayIso()) errors.push('تاريخ ميلاد رب الأسرة في المستقبل');
    }

    const marital = parseMaritalStatus(cell('head_marital_status'));
    if (marital === undefined) {
      errors.push(
        `الحالة الاجتماعية غير مفهومة (استخدم: ${Object.values(MARITAL_LABELS).join('، ')})`
      );
    }

    const headRole = parseHeadRole(cell('head_role'));
    if (headRole === undefined) {
      errors.push('صفة رب الأسرة غير مفهومة (مثل: الأب، الأم، الجد، العم، كفيل)');
    }

    const legacy = digitsOnly(cell('id_last4'));
    const idLast4 = nationalId ? nationalId.slice(-4) : legacy ? legacy.slice(-4) : null;

    const rawStatus = cell('status').toLowerCase();
    const status: FamilyStatus =
      rawStatus === 'left_camp' || rawStatus.includes('غادر') ? 'left_camp' : 'active';

    const baselineDates: Partial<Record<AidCategory, string>> = {};
    const today = todayIso();
    for (const cat of VALID_CATEGORIES) {
      const val = cell(`last_${cat}_date`);
      if (!val) continue;
      const iso = parseFlexibleDate(val);
      if (!iso) {
        errors.push(`تاريخ غير صحيح للصنف ${CATEGORY_LABELS[cat]} (المطلوب مثل 2026-11-20)`);
      } else if (iso > today) {
        errors.push(`تاريخ الصنف ${CATEGORY_LABELS[cat]} في المستقبل`);
      } else {
        baselineDates[cat] = new Date(`${iso}T12:00:00Z`).toISOString();
      }
    }

    const rawPhone = digitsOnly(cell('phone'), 15);
    // Excel drops the leading zero of mobile numbers (599... instead of 0599...)
    const phone = rawPhone ? (rawPhone.length === 9 && rawPhone.startsWith('5') ? `0${rawPhone}` : rawPhone) : null;

    return {
      rowNumber: i + 2,
      family_number: familyNum,
      head_name: headName,
      phone,
      national_id: nationalId,
      original_residence: cell('original_residence') || null,
      head_birth_date: headBirth,
      head_marital_status: marital ?? null,
      head_role: headRole ?? null,
      id_last4: idLast4,
      tent_number: tentNumber,
      members_count: Number.isFinite(membersCount) && membersCount >= 1 ? membersCount : 1,
      note: cell('note') || null,
      status,
      baselineDates,
      errors,
    };
  });
}

export function parseMembersCsv(rawText: string): ParsedMemberRow[] {
  const table = readTable(rawText);
  if (!table) return [];
  const { headers, lines } = table;
  const idx = (name: string) => headers.indexOf(name);

  const missing = ['family_number', 'full_name'].filter((h) => idx(h) < 0);
  if (missing.length > 0) {
    return [
      {
        rowNumber: 1,
        family_number: 0,
        full_name: '',
        national_id: null,
        birth_date: null,
        relation: null,
        member_status: 'with_family',
        orphan_status: 'none',
        guardian_kind: null,
        guardian_name: null,
        guardian_phone: null,
        health_status: 'none',
        health_note: null,
        errors: [`أعمدة ناقصة في الملف: ${missing.join('، ')} (حمّل القالب الجاهز)`],
      },
    ];
  }

  const today = todayIso();
  return lines.map((cols, i) => {
    const errors: string[] = [];
    const cell = (name: string) => (idx(name) >= 0 ? (cols[idx(name)] ?? '').trim() : '');

    const familyNum = Number(normalizeDigits(cell('family_number')));
    if (!Number.isInteger(familyNum) || familyNum <= 0) {
      errors.push('رقم العائلة غير صحيح');
    }

    const fullName = cell('full_name');
    if (!fullName) errors.push('اسم الفرد مطلوب');

    const nationalId = checkNationalId(cell('national_id'), 'رقم هوية الفرد', errors);

    let birth: string | null = null;
    const rawBirth = cell('birth_date');
    if (rawBirth) {
      birth = parseFlexibleDate(rawBirth);
      if (!birth) errors.push('تاريخ الميلاد غير صحيح (المطلوب مثل 2014-03-25)');
      else if (birth > today) errors.push('تاريخ الميلاد في المستقبل');
    }

    const relation = parseRelation(cell('relation'));
    if (relation === undefined) errors.push('صلة القرابة غير مفهومة (مثل: زوجة، ابن، ابنة، أب، أم)');
    const memberStatus = parseMemberStatus(cell('member_status'));
    if (memberStatus === undefined) errors.push('حالة الفرد غير مفهومة (مع الأسرة، متوفى/ة، مطلق/ة، خارج المخيم)');

    const orphan = parseOrphanStatus(cell('orphan_status'));
    if (orphan === undefined) errors.push('حالة اليتم غير مفهومة (يتيم الأب، يتيم الأم، يتيم الأبوين)');
    const orphanStatus: OrphanStatus = orphan ?? 'none';

    const health = parseHealthStatus(cell('health_status'));
    if (health === undefined) errors.push('الحالة الصحية غير مفهومة (مرض مزمن، إعاقة، حالة خاصة)');
    const healthStatus: HealthStatus = health ?? 'none';

    const guardianText = cell('guardian');
    let guardianKind: GuardianKind | null = null;
    let guardianName: string | null = null;
    if (guardianText && orphanStatus !== 'none') {
      if (isHeadGuardianText(guardianText)) {
        guardianKind = 'head';
      } else {
        guardianKind = 'external';
        guardianName = guardianText;
      }
    }
    const guardianPhone = guardianKind === 'external' ? digitsOnly(cell('guardian_phone'), 15) || null : null;

    return {
      rowNumber: i + 2,
      family_number: familyNum,
      full_name: fullName,
      national_id: nationalId,
      birth_date: birth,
      relation: relation ?? null,
      member_status: memberStatus ?? 'with_family',
      orphan_status: orphanStatus,
      guardian_kind: guardianKind,
      guardian_name: guardianName,
      guardian_phone: guardianPhone,
      health_status: healthStatus,
      health_note: healthStatus === 'none' ? null : cell('health_note') || null,
      errors,
    };
  });
}
