import * as XLSX from 'xlsx';
import {
  CAMP_NAME,
  CATEGORY_LABELS,
  calculateAge,
  type AidCategory,
  type BaselineReceipt,
  type Family,
  type FamilyMember,
  type FamilyStatus,
  type Profile,
} from '../types/domain';

export interface ParsedFamilyRow {
  rowNumber: number;
  family_number: number;
  head_name: string;
  national_id: string | null;
  phone: string | null;
  id_last4: string | null;
  tent_number: string;
  original_residence: string | null;
  delegate_name: string | null;
  members_count: number;
  members: FamilyMember[];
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

const LAST_BACKUP_KEY = 'camp_aid_last_backup_at';
const BACKUP_INTERVAL_DAYS_KEY = 'camp_aid_backup_interval_days';
const BACKUP_SNAPSHOT_KEY = 'camp_aid_local_backup_snapshot';

export function normalizeDigits(input: string): string {
  return input
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

function parseMembersCell(raw: string): FamilyMember[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed.map((m, idx) => ({
        id: String(m.id ?? `m-${idx}-${Date.now()}`),
        full_name: String(m.full_name ?? m.name ?? '').trim(),
        national_id: normalizeDigits(String(m.national_id ?? m.id_number ?? '')).replace(/\D/g, ''),
        birth_date: normalizeDigits(String(m.birth_date ?? '')).trim(),
        relation: m.relation ? String(m.relation) : 'فرد أسرة',
      }));
    }
  } catch {
    // Fallback pipe-delimited format: الاسم|الهوية|2012-05-01;الاسم2|الهوية2|2015-01-01
  }
  return trimmed
    .split(';')
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk, idx) => {
      const [full_name = '', national_id = '', birth_date = '', relation = 'فرد أسرة'] = chunk
        .split('|')
        .map((s) => s.trim());
      return {
        id: `m-${idx}-${Date.now()}`,
        full_name,
        national_id: normalizeDigits(national_id).replace(/\D/g, ''),
        birth_date: normalizeDigits(birth_date),
        relation,
      };
    });
}

export function downloadFamilyExcelTemplate(): void {
  const rows = [
    {
      family_number: 1,
      head_name: 'سعيد محمد أبو الخير',
      national_id: '901234567',
      phone: '0599100016',
      tent_number: 'D-01',
      original_residence: 'غزة - الشجاعية',
      delegate_name: 'أبو أحمد',
      members_count: 3,
      status: 'active',
      note: 'مثال',
      members_summary: 'سعيد أبو الخير|901234567|1985-03-10|رب الأسرة; أحمد أبو الخير|409876543|2014-07-15|ابن',
      last_food_date: '2026-11-20',
      last_clothes_date: '',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'العائلات');
  XLSX.writeFile(wb, 'قالب_عائلات_مخيم_رشاد_الشوا.xlsx');
}

export function parseFamiliesFromWorkbook(buffer: ArrayBuffer): ParsedFamilyRow[] {
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) return [];
  const ws = wb.Sheets[firstSheet];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
  const seenFamilyNumbers = new Set<number>();

  return rawRows.map((row, idx) => {
    const errors: string[] = [];
    const lowerMap: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      lowerMap[k.trim().toLowerCase()] = String(v ?? '').trim();
    }

    const rawFamilyNum = normalizeDigits(lowerMap['family_number'] ?? lowerMap['رقم العائلة'] ?? '');
    const familyNum = Number(rawFamilyNum);
    if (!Number.isInteger(familyNum) || familyNum <= 0) {
      errors.push('رقم العائلة يجب أن يكون رقماً صحيحاً موجباً');
    } else if (seenFamilyNumbers.has(familyNum)) {
      errors.push('رقم العائلة مكرر داخل الملف');
    } else {
      seenFamilyNumbers.add(familyNum);
    }

    const headName = lowerMap['head_name'] ?? lowerMap['اسم رب الأسرة'] ?? '';
    if (!headName) errors.push('اسم رب الأسرة مطلوب');

    const tentNumber = lowerMap['tent_number'] ?? lowerMap['رقم الخيمة'] ?? '';
    if (!tentNumber) errors.push('رقم الخيمة مطلوب');

    const cleanNationalId = normalizeDigits(
      lowerMap['national_id'] ?? lowerMap['رقم الهوية'] ?? lowerMap['id_last4'] ?? ''
    ).replace(/\D/g, '');
    const idLast4 = cleanNationalId ? cleanNationalId.slice(-4) : null;

    const originalResidence =
      lowerMap['original_residence'] ?? lowerMap['السكن الأصلي'] ?? '' || null;
    const delegateName = lowerMap['delegate_name'] ?? lowerMap['المندوب'] ?? '' || null;

    const members = parseMembersCell(
      lowerMap['members_summary'] ?? lowerMap['members'] ?? lowerMap['الأفراد'] ?? ''
    );

    const rawMembersCount = normalizeDigits(
      lowerMap['members_count'] ?? lowerMap['عدد الأفراد'] ?? ''
    );
    const parsedCount = Number(rawMembersCount);
    const membersCount =
      Number.isInteger(parsedCount) && parsedCount >= 1
        ? parsedCount
        : Math.max(1, members.length || 1);

    const rawStatus = (lowerMap['status'] ?? lowerMap['الحالة'] ?? 'active').toLowerCase();
    const status: FamilyStatus =
      rawStatus === 'left_camp' || rawStatus.includes('غادر') ? 'left_camp' : 'active';

    const baselineDates: Partial<Record<AidCategory, string>> = {};
    for (const cat of VALID_CATEGORIES) {
      const val = normalizeDigits(lowerMap[`last_${cat}_date`] ?? '').trim();
      if (val) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
          baselineDates[cat] = new Date(`${val}T12:00:00Z`).toISOString();
        } else {
          errors.push(`صيغة تاريخ غير صحيحة للصنف ${CATEGORY_LABELS[cat]} (YYYY-MM-DD)`);
        }
      }
    }

    const rawPhone = normalizeDigits(lowerMap['phone'] ?? lowerMap['الجوال'] ?? '');
    const note = (lowerMap['note'] ?? lowerMap['ملاحظة'] ?? '') || null;

    return {
      rowNumber: idx + 2,
      family_number: familyNum,
      head_name: headName,
      national_id: cleanNationalId || null,
      phone: rawPhone || null,
      id_last4: idLast4,
      tent_number: tentNumber,
      original_residence: originalResidence,
      delegate_name: delegateName,
      members_count: membersCount,
      members,
      note,
      status,
      baselineDates,
      errors,
    };
  });
}

export function exportFamiliesToExcel(families: Family[]): void {
  const familySheetRows = families.map((f) => ({
    'رقم العائلة': f.family_number,
    'المخيم': CAMP_NAME,
    'اسم رب الأسرة': f.head_name,
    'رقم الهوية الكامل': f.national_id ?? f.id_last4 ?? '',
    'رقم الجوال': f.phone ?? '',
    'رقم الخيمة': f.tent_number,
    'السكن الأصلي': f.original_residence ?? '',
    'المندوب': f.delegate_name ?? '',
    'عدد الأفراد': f.members_count,
    'الحالة': f.status === 'active' ? 'مقيمة في المخيم' : 'غادرت المخيم',
    'ملاحظات': f.note ?? '',
  }));

  const memberSheetRows: Array<Record<string, string | number>> = [];
  for (const f of families) {
    for (const m of f.members ?? []) {
      memberSheetRows.push({
        'رقم العائلة': f.family_number,
        'رب الأسرة': f.head_name,
        'الخيمة': f.tent_number,
        'اسم الفرد': m.full_name,
        'رقم هوية الفرد': m.national_id,
        'تاريخ الميلاد': m.birth_date,
        'العمر الحالي': calculateAge(m.birth_date) ?? '',
        'صلة القرابة': m.relation ?? 'فرد أسرة',
      });
    }
  }

  const wb = XLSX.utils.book_new();
  const wsFamilies = XLSX.utils.json_to_sheet(familySheetRows);
  XLSX.utils.book_append_sheet(wb, wsFamilies, 'العائلات');
  if (memberSheetRows.length > 0) {
    const wsMembers = XLSX.utils.json_to_sheet(memberSheetRows);
    XLSX.utils.book_append_sheet(wb, wsMembers, 'أفراد العائلات');
  }
  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `بيانات_عائلات_رشاد_الشوا_${stamp}.xlsx`);
}

export function exportFamiliesToCsv(families: Family[]): void {
  const headers = [
    'family_number',
    'camp_name',
    'head_name',
    'national_id',
    'phone',
    'tent_number',
    'original_residence',
    'delegate_name',
    'members_count',
    'status',
    'note',
  ];
  const lines = [headers.join(',')];
  for (const f of families) {
    const vals = [
      f.family_number,
      CAMP_NAME,
      f.head_name,
      f.national_id ?? f.id_last4 ?? '',
      f.phone ?? '',
      f.tent_number,
      f.original_residence ?? '',
      f.delegate_name ?? '',
      f.members_count,
      f.status,
      f.note ?? '',
    ].map((v) => `"${String(v).replace(/"/g, '""')}"`);
    lines.push(vals.join(','));
  }


  const csvWithBom = '\uFEFF' + lines.join('\n');
  const blob = new Blob([csvWithBom], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `families_rashad_al_shawa_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export interface FullBackupPayload {
  version: number;
  camp_name: string;
  exported_at: string;
  families: Family[];
  baseline_receipts: BaselineReceipt[];
  profiles: Profile[];
}

export function getBackupSettings(): { lastBackupAt: string | null; intervalDays: number; isDue: boolean } {
  const lastBackupAt = localStorage.getItem(LAST_BACKUP_KEY);
  const rawInterval = Number(localStorage.getItem(BACKUP_INTERVAL_DAYS_KEY) ?? '7');
  const intervalDays = Number.isFinite(rawInterval) && rawInterval > 0 ? rawInterval : 7;
  let isDue = !lastBackupAt;
  if (lastBackupAt) {
    const elapsedDays = (Date.now() - new Date(lastBackupAt).getTime()) / (1000 * 60 * 60 * 24);
    isDue = elapsedDays >= intervalDays;
  }
  return { lastBackupAt, intervalDays, isDue };
}

export function setBackupIntervalDays(days: number): void {
  localStorage.setItem(BACKUP_INTERVAL_DAYS_KEY, String(Math.max(1, days)));
}

export function downloadFullBackupJson(payload: FullBackupPayload): void {
  const json = JSON.stringify(payload, null, 2);
  localStorage.setItem(BACKUP_SNAPSHOT_KEY, json);
  localStorage.setItem(LAST_BACKUP_KEY, payload.exported_at);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `backup_rashad_al_shawa_${payload.exported_at.slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
