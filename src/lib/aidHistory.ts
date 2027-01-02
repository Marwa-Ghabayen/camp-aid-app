import { db } from '../db/dexie';
import { CATEGORY_LABELS, type AidCategory } from '../types/domain';
import { ZERO_UUID } from './aidTargets';

export interface AidHistoryRow {
  id: string;
  family_id: string;
  category: AidCategory;
  /** صنف المساعدة (غذاء، بطانيات...) */
  type: string;
  /** اسم الدفعة/المساعدة إن وُجد */
  name: string;
  /** YYYY-MM-DD (local date) */
  date: string;
  quantity: string;
  source: 'توزيع' | 'سجل سابق';
  /** Set for rows that come from a batch (used to exclude the current batch when ranking). */
  aid_item_id?: string;
  /** Set when one person (not the whole family) received. */
  member_id?: string;
  beneficiary?: string;
}

function localDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * Full aid history = imported previous receipts + every distribution marked "received".
 * Everything is read from this device, so it works offline and updates live after syncing.
 * `distributionsLoaded` is kept for older callers and is always true now.
 */
export async function loadAidHistory(
  familyId?: string
): Promise<{ rows: AidHistoryRow[]; distributionsLoaded: boolean }> {
  const rows: AidHistoryRow[] = [];

  const baselines = familyId
    ? await db.baselineReceipts.where('family_id').equals(familyId).toArray()
    : await db.baselineReceipts.toArray();

  for (const b of baselines) {
    rows.push({
      id: `base-${b.id}`,
      family_id: b.family_id,
      category: b.category,
      type: CATEGORY_LABELS[b.category] ?? b.category,
      name: 'استلام سابق (مستورد)',
      date: b.last_received_at.slice(0, 10),
      quantity: '',
      source: 'سجل سابق',
    });
  }

  const dists = (
    familyId
      ? await db.distributions.where('family_id').equals(familyId).toArray()
      : await db.distributions.toArray()
  ).filter((d) => d.status === 'received');

  const items = new Map((await db.aidItems.toArray()).map((i) => [i.id, i]));
  const memberNames = new Map((await db.members.toArray()).map((m) => [m.id, m.full_name]));

  for (const d of dists) {
    const item = items.get(d.aid_item_id);
    const category: AidCategory = item?.category ?? 'other';
    rows.push({
      id: `dist-${d.id}`,
      family_id: d.family_id,
      category,
      type: CATEGORY_LABELS[category] ?? category,
      name: item?.name ?? '',
      date: localDate(d.received_at),
      quantity: `${Number(d.quantity)} ${item?.unit ?? ''}`.trim(),
      source: 'توزيع',
      aid_item_id: d.aid_item_id,
      member_id: d.member_id && d.member_id !== ZERO_UUID ? d.member_id : undefined,
      beneficiary: d.member_id && d.member_id !== ZERO_UUID ? memberNames.get(d.member_id) : undefined,
    });
  }

  rows.sort((a, b) => b.date.localeCompare(a.date));
  return { rows, distributionsLoaded: true };
}
