import { db } from '../db/dexie';
import { loadAidHistory } from './aidHistory';
import {
  aidSheet,
  downloadWorkbook,
  exportDateStamp,
  familiesSheet,
  membersSheet,
} from './exportExcel';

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
  kind: 'xlsx' | 'csv';
  families: number;
  members: number;
  distributionsLoaded: boolean;
}

/**
 * Full backup: ALL families (any status), ALL members and the whole aid history, in one Excel file.
 * The sheets use the same column names as the import templates, so the file can restore the data.
 */
export async function createFullBackup(): Promise<BackupResult> {
  const families = await db.families.orderBy('family_number').toArray();
  const members = await db.members.toArray();
  const { rows, distributionsLoaded } = await loadAidHistory();

  const kind = await downloadWorkbook(`camp-backup-${exportDateStamp()}`, [
    familiesSheet(families, rows),
    membersSheet(families, members),
    aidSheet(families, rows),
  ]);
  markBackupDone();
  return { kind, families: families.length, members: members.length, distributionsLoaded };
}
