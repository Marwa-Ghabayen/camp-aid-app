import { CATEGORY_LABELS, type AidCategory, type Family, type FamilyMember } from '../types/domain';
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
export function familiesSheet(families: Family[], aidRows?: AidHistoryRow[]): SheetData {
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
      'السكن الأصلي',
      'رقم الخيمة',
      'عدد الأفراد',
      'الحالة',
      'ملاحظات',
      ...(withReceipts ? RECEIPT_CATEGORIES.map((c) => `آخر استلام ${CATEGORY_LABELS[c]}`) : []),
    ],
    widths: [11, 26, 14, 14, 24, 12, 11, 10, 30, ...(withReceipts ? RECEIPT_CATEGORIES.map(() => 16) : [])],
    rows: families.map((f) => [
      f.family_number,
      f.head_name,
      f.phone ?? '',
      f.national_id ?? '',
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
  for (const m of members) {
    const f = byId.get(m.family_id);
    if (!f) continue;
    rows.push([
      f.family_number,
      f.head_name,
      f.tent_number,
      m.full_name,
      m.national_id ?? '',
      m.birth_date ?? '',
      formatAge(calcAge(m.birth_date)),
    ]);
  }
  rows.sort((a, b) => Number(a[0]) - Number(b[0]));
  return {
    name: 'أفراد الأسر',
    header: [
      'رقم العائلة',
      'رب الأسرة',
      'الخيمة',
      'اسم الفرد',
      'رقم هوية الفرد',
      'تاريخ الميلاد',
      'العمر',
    ],
    widths: [11, 24, 10, 26, 14, 14, 16],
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
