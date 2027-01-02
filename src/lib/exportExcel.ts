import {
  CATEGORY_LABELS,
  type AidCategory,
  type AidItem,
  type Distribution,
  type Family,
  type FamilyMember,
} from '../types/domain';
import { targetLabel } from './aidTargets';
import {
  HEAD_ROLE_LABELS,
  MARITAL_LABELS,
  HEALTH_LABELS,
  RELATION_LABELS,
  guardianOf,
  memberStatusLabel,
  orphanLabel,
} from './people';
import { calcAge, formatAge } from './age';
import type { AidHistoryRow } from './aidHistory';

type Cell = string | number | null;

export interface SheetData {
  name: string;
  header: string[];
  rows: Cell[][];
  widths?: number[];
}

function csvEscape(value: Cell): string {
  const s = value == null ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Writes an .xlsx file (loaded on demand). Falls back to CSV (Excel-compatible) if the library cannot load. */
export async function downloadWorkbook(
  fileName: string,
  sheets: SheetData[]
): Promise<'xlsx' | 'csv'> {
  try {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    for (const sheet of sheets) {
      const ws = XLSX.utils.aoa_to_sheet([sheet.header, ...sheet.rows]);
      ws['!cols'] = sheet.header.map((h, i) => ({
        wch: sheet.widths?.[i] ?? Math.max(12, h.length + 4),
      }));
      XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31));
    }
    wb.Workbook = { Views: [{ RTL: true }] };
    XLSX.writeFile(wb, `${fileName}.xlsx`);
    return 'xlsx';
  } catch {
    const first = sheets[0];
    const lines = [first.header, ...first.rows].map((r) => r.map(csvEscape).join(','));
    downloadBlob(
      new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' }),
      `${fileName}.csv`
    );
    return 'csv';
  }
}

export function exportDateStamp(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function statusLabel(status: Family['status']): string {
  return status === 'active' ? 'مقيمة' : 'غادرت';
}

const RECEIPT_CATEGORIES: AidCategory[] = [
  'food',
  'blankets',
  'baby_milk',
  'medicine',
  'hygiene',
  'clothes',
  'other',
];

/**
 * Column names match the import template exactly, so a full export can be re-imported
 * (this is what makes the Excel backup restorable). When aid rows are given, the last
 * receipt date per aid type is added as "آخر استلام ..." columns.
 */
export function familiesSheet(
  families: Family[],
  aidRows?: AidHistoryRow[],
  members?: FamilyMember[]
): SheetData {
  const headBirth = new Map<string, string>();
  for (const m of members ?? []) {
    if (m.relation === 'head' && m.birth_date) headBirth.set(m.family_id, m.birth_date);
  }
  const lastByFamily = new Map<string, Map<AidCategory, string>>();
  for (const row of aidRows ?? []) {
    if (!row.date) continue;
    const perCat = lastByFamily.get(row.family_id) ?? new Map<AidCategory, string>();
    const prev = perCat.get(row.category);
    if (!prev || row.date > prev) perCat.set(row.category, row.date);
    lastByFamily.set(row.family_id, perCat);
  }
  const withReceipts = aidRows !== undefined;

  return {
    name: 'العائلات',
    header: [
      'رقم العائلة',
      'اسم رب الأسرة',
      'رقم الجوال',
      'رقم الهوية',
      'تاريخ ميلاد رب الأسرة',
      'الحالة الاجتماعية',
      'صفة رب الأسرة',
      'السكن الأصلي',
      'رقم الخيمة',
      'عدد الأفراد',
      'الحالة',
      'ملاحظات',
      ...(withReceipts ? RECEIPT_CATEGORIES.map((c) => `آخر استلام ${CATEGORY_LABELS[c]}`) : []),
    ],
    widths: [11, 26, 14, 14, 16, 14, 18, 24, 12, 11, 10, 30, ...(withReceipts ? RECEIPT_CATEGORIES.map(() => 16) : [])],
    rows: families.map((f) => [
      f.family_number,
      f.head_name,
      f.phone ?? '',
      f.national_id ?? '',
      headBirth.get(f.id) ?? '',
      f.head_marital_status ? MARITAL_LABELS[f.head_marital_status] : '',
      f.head_role ? HEAD_ROLE_LABELS[f.head_role] : '',
      f.original_residence ?? '',
      f.tent_number,
      f.members_count,
      statusLabel(f.status),
      f.note ?? '',
      ...(withReceipts
        ? RECEIPT_CATEGORIES.map((c) => lastByFamily.get(f.id)?.get(c) ?? '')
        : []),
    ]),
  };
}

export function membersSheet(families: Family[], members: FamilyMember[]): SheetData {
  const byId = new Map(families.map((f) => [f.id, f]));
  const rows: Cell[][] = [];
  const byFamily = new Map<string, FamilyMember[]>();
  for (const m of members) byFamily.set(m.family_id, [...(byFamily.get(m.family_id) ?? []), m]);
  for (const m of members) {
    const f = byId.get(m.family_id);
    if (!f) continue;
    const orphan = m.orphan_status ?? 'none';
    const guardian = orphan !== 'none' ? guardianOf(m, byFamily.get(f.id) ?? [], f) : null;
    rows.push([
      f.family_number,
      f.head_name,
      f.tent_number,
      m.relation ? RELATION_LABELS[m.relation] : '',
      m.full_name,
      m.national_id ?? '',
      m.birth_date ?? '',
      formatAge(calcAge(m.birth_date)),
      memberStatusLabel(m.member_status ?? 'with_family', m.relation),
      orphan !== 'none' ? orphanLabel(orphan, m.relation) : '',
      guardian ? (guardian.kind === 'head' ? 'رب الأسرة' : guardian.name) : orphan === 'both' ? 'بلا كفيل' : '',
      guardian?.kind === 'external' ? (guardian.phone ?? '') : '',
      (m.health_status ?? 'none') !== 'none' ? HEALTH_LABELS[m.health_status ?? 'none'] : '',
      m.health_note ?? '',
    ]);
  }
  rows.sort((a, b) => Number(a[0]) - Number(b[0]));
  return {
    name: 'أفراد الأسر',
    header: [
      'رقم العائلة',
      'رب الأسرة',
      'الخيمة',
      'صلة القرابة',
      'اسم الفرد',
      'رقم هوية الفرد',
      'تاريخ الميلاد',
      'العمر',
      'حالة الفرد',
      'حالة اليتم',
      'الكفيل',
      'جوال الكفيل',
      'الحالة الصحية',
      'تفاصيل الحالة',
    ],
    widths: [11, 24, 10, 14, 26, 14, 14, 16, 18, 16, 22, 14, 16, 22],
    rows,
  };
}

/** One row per aid batch (what arrived, from whom, how it is shared). */
export function aidItemsSheet(items: AidItem[]): SheetData {
  return {
    name: 'دفعات المساعدات',
    header: [
      'اسم الدفعة',
      'النوع',
      'المستفيدون',
      'تاريخ الوصول',
      'إجمالي الكمية',
      'الوحدة',
      'كمية كل عائلة',
      'طريقة التوزيع',
      'الجهة المانحة',
      'الحالة',
      'ملاحظات',
    ],
    widths: [28, 14, 20, 14, 13, 10, 13, 16, 20, 10, 28],
    rows: [...items]
      .sort((a, b) => b.received_date.localeCompare(a.received_date))
      .map((i) => [
        i.name,
        CATEGORY_LABELS[i.category] ?? i.category,
        targetLabel(i),
        i.received_date,
        Number(i.total_quantity),
        i.unit,
        i.per_family_quantity != null ? Number(i.per_family_quantity) : '',
        i.distribution_mode === 'per_member' ? 'حسب عدد الأفراد' : 'بالتساوي',
        i.donor ?? '',
        i.status === 'open' ? 'مفتوحة' : 'مغلقة',
        i.notes ?? '',
      ]),
  };
}

/** Every family/batch record, including families that did not show up. */
export function distributionsSheet(
  families: Family[],
  items: AidItem[],
  distributions: Distribution[],
  members: FamilyMember[] = []
): SheetData {
  const memberName = new Map(members.map((m) => [m.id, m.full_name]));
  const famById = new Map(families.map((f) => [f.id, f]));
  const itemById = new Map(items.map((i) => [i.id, i]));
  const rows: Cell[][] = [];
  for (const d of distributions) {
    if (d.status === 'planned') continue;
    const f = famById.get(d.family_id);
    const item = itemById.get(d.aid_item_id);
    if (!f || !item) continue;
    rows.push([
      f.family_number,
      f.head_name,
      item.name,
      CATEGORY_LABELS[item.category] ?? item.category,
      d.member_id && memberName.get(d.member_id) ? memberName.get(d.member_id)! : 'الأسرة كلها',
      d.received_at ? d.received_at.replace('T', ' ').slice(0, 16) : '',
      Number(d.quantity),
      item.unit,
      d.status === 'received' ? 'استلمت' : 'لم تحضر',
      d.skip_reason ?? '',
    ]);
  }
  rows.sort((a, b) => Number(a[0]) - Number(b[0]) || String(b[5]).localeCompare(String(a[5])));
  return {
    name: 'سجل التوزيع',
    header: [
      'رقم العائلة',
      'رب الأسرة',
      'اسم الدفعة',
      'النوع',
      'المستفيد',
      'وقت الاستلام (UTC)',
      'الكمية',
      'الوحدة',
      'الحالة',
      'سبب عدم الاستلام',
    ],
    widths: [11, 24, 26, 14, 22, 20, 10, 10, 12, 24],
    rows,
  };
}

export function aidSheet(families: Family[], aidRows: AidHistoryRow[]): SheetData {
  const byId = new Map(families.map((f) => [f.id, f]));
  const rows: Cell[][] = [];
  for (const a of aidRows) {
    const f = byId.get(a.family_id);
    if (!f) continue;
    rows.push([f.family_number, f.head_name, a.type, a.name, a.date, a.quantity, a.source]);
  }
  rows.sort((a, b) => Number(a[0]) - Number(b[0]));
  return {
    name: 'سجل المساعدات',
    header: ['رقم العائلة', 'رب الأسرة', 'نوع المساعدة', 'الاسم', 'التاريخ', 'الكمية', 'المصدر'],
    widths: [11, 24, 16, 26, 12, 14, 12],
    rows,
  };
}
