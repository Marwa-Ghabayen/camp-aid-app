import { db, buildQueueItem } from '../db/dexie';
import { CAMP_NAME } from '../config';
import {
  aidItemsSheet,
  distributionsSheet,
  downloadWorkbook,
  exportDateStamp,
  familiesSheet,
  membersSheet,
  type SheetData,
} from './exportExcel';
import { loadAidHistory } from './aidHistory';
import { CATEGORY_LABELS } from '../types/domain';
import type {
  AidItem,
  BaselineReceipt,
  Distribution,
  Family,
  FamilyMember,
} from '../types/domain';

const KEY = 'camp_last_backup_at';
export const BACKUP_REMINDER_DAYS = 7;

export function getLastBackupAt(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function markBackupDone(): void {
  try {
    localStorage.setItem(KEY, new Date().toISOString());
  } catch {
    /* private mode: the reminder simply stays visible */
  }
}

/** Whole days since the last backup, or null if none was ever taken on this device. */
export function daysSinceBackup(now: Date = new Date()): number | null {
  const last = getLastBackupAt();
  if (!last) return null;
  const diff = now.getTime() - new Date(last).getTime();
  return Number.isFinite(diff) ? Math.max(0, Math.floor(diff / 86400000)) : null;
}

export interface BackupResult {
  kind: 'xlsx' | 'csv' | 'json';
  families: number;
  members: number;
  batches: number;
  distributions: number;
}

async function readAll() {
  const [families, members, baselines, aidItems, distributions] = await Promise.all([
    db.families.orderBy('family_number').toArray(),
    db.members.toArray(),
    db.baselineReceipts.toArray(),
    db.aidItems.toArray(),
    db.distributions.toArray(),
  ]);
  return { families, members, baselines, aidItems, distributions };
}

function baselinesSheet(families: Family[], baselines: BaselineReceipt[]): SheetData {
  const byId = new Map(families.map((f) => [f.id, f]));
  const rows = baselines
    .map((b) => ({ b, f: byId.get(b.family_id) }))
    .filter((x): x is { b: BaselineReceipt; f: Family } => Boolean(x.f))
    .sort((x, y) => x.f.family_number - y.f.family_number)
    .map(({ b, f }) => [
      f.family_number,
      f.head_name,
      CATEGORY_LABELS[b.category] ?? b.category,
      b.last_received_at.slice(0, 10),
    ]);
  return {
    name: 'استلامات سابقة',
    header: ['رقم العائلة', 'رب الأسرة', 'النوع', 'تاريخ آخر استلام'],
    widths: [11, 26, 16, 16],
    rows,
  };
}

/**
 * Detailed Excel backup, readable and printable:
 * families (with the head's data and last receipts), every person with relation and status,
 * aid batches, every distribution (received and no-show) and previous receipts.
 * The first two sheets use the import column names, so they can restore people and families.
 */
export async function createExcelBackup(): Promise<BackupResult> {
  const { families, members, baselines, aidItems, distributions } = await readAll();
  const { rows } = await loadAidHistory();

  const kind = await downloadWorkbook(`camp-backup-${exportDateStamp()}`, [
    familiesSheet(families, rows, members),
    membersSheet(families, members),
    aidItemsSheet(aidItems),
    distributionsSheet(families, aidItems, distributions, members),
    baselinesSheet(families, baselines),
  ]);
  markBackupDone();
  return {
    kind,
    families: families.length,
    members: members.length,
    batches: aidItems.length,
    distributions: distributions.filter((d) => d.status !== 'planned').length,
  };
}

export interface BackupFile {
  app: 'camp-aid';
  version: 3;
  camp: string;
  exported_at: string;
  families: Family[];
  members: FamilyMember[];
  baselines: BaselineReceipt[];
  aid_items: AidItem[];
  distributions: Distribution[];
}

/** Exact copy of every record. Use "restore" to bring it back into the app. */
export async function createJsonBackup(): Promise<BackupResult> {
  const { families, members, baselines, aidItems, distributions } = await readAll();
  const file: BackupFile = {
    app: 'camp-aid',
    version: 3,
    camp: CAMP_NAME,
    exported_at: new Date().toISOString(),
    families,
    members,
    baselines,
    aid_items: aidItems,
    distributions,
  };
  const blob = new Blob([JSON.stringify(file)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `camp-backup-full-${exportDateStamp()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  markBackupDone();
  return {
    kind: 'json',
    families: families.length,
    members: members.length,
    batches: aidItems.length,
    distributions: distributions.filter((d) => d.status !== 'planned').length,
  };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function list(v: unknown, name: string, required: string[]): Array<Record<string, unknown>> {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new Error(`الملف تالف: القسم ${name} غير صحيح.`);
  for (const row of v) {
    if (!isObj(row) || required.some((k) => row[k] === undefined || row[k] === null)) {
      throw new Error(`الملف تالف: سجل ناقص في القسم ${name}.`);
    }
  }
  return v as Array<Record<string, unknown>>;
}

export interface RestoreResult {
  families: number;
  members: number;
  batches: number;
  distributions: number;
}

/**
 * Puts a JSON backup back: every record is saved on this device and queued for the server.
 * Existing records with the same id are overwritten by the backup's version.
 */
export async function restoreFromJson(file: File): Promise<RestoreResult> {
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error('الملف ليس نسخة احتياطية صالحة (JSON).');
  }
  if (!isObj(data) || data.app !== 'camp-aid') {
    throw new Error('هذا الملف ليس نسخة احتياطية من هذا النظام.');
  }
  if (typeof data.version !== 'number' || data.version > 3) {
    throw new Error('نسخة الملف أحدث من هذا التطبيق. حدّث الموقع أولاً.');
  }

  const families = list(data.families, 'العائلات', ['id', 'family_number', 'head_name', 'tent_number']) as unknown as Family[];
  const members = list(data.members, 'الأفراد', ['id', 'family_id', 'full_name']) as unknown as FamilyMember[];
  const baselines = list(data.baselines, 'الاستلامات السابقة', ['id', 'family_id', 'category', 'last_received_at']) as unknown as BaselineReceipt[];
  const aidItems = list(data.aid_items, 'الدفعات', ['id', 'name', 'category', 'total_quantity', 'received_date']) as unknown as AidItem[];
  const distributions = list(data.distributions, 'التوزيعات', ['id', 'aid_item_id', 'family_id', 'status']) as unknown as Distribution[];

  const asPayload = (r: object) => ({ ...r }) as Record<string, unknown>;

  await db.transaction(
    'rw',
    [db.families, db.members, db.baselineReceipts, db.aidItems, db.distributions, db.syncQueue],
    async () => {
      await db.families.bulkPut(families);
      await db.members.bulkPut(members);
      await db.baselineReceipts.bulkPut(baselines);
      await db.aidItems.bulkPut(aidItems);
      await db.distributions.bulkPut(distributions);
      await db.syncQueue.bulkAdd([
        ...families.map((r) => buildQueueItem('families', 'upsert', asPayload(r))),
        ...aidItems.map((r) => buildQueueItem('aid_items', 'upsert', asPayload(r))),
        ...baselines.map((r) => buildQueueItem('category_baseline_receipts', 'upsert', asPayload(r))),
        ...members.map((r) => buildQueueItem('family_members', 'upsert', asPayload(r))),
        ...distributions.map((r) => buildQueueItem('distributions', 'upsert', asPayload(r))),
      ]);
    }
  );

  return {
    families: families.length,
    members: members.length,
    batches: aidItems.length,
    distributions: distributions.length,
  };
}
