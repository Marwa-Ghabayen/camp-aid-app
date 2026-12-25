import { db } from '../db/dexie';
import { supabase } from './supabase';
import { fetchAllPages } from './paging';
import { CATEGORY_LABELS, type AidCategory } from '../types/domain';

export interface AidHistoryRow {
  id: string;
  family_id: string;
  category: AidCategory;
  /** صنف المساعدة (غذاء، بطانيات...) */
  type: string;
  /** اسم الدفعة/المساعدة إن وُجد */
  name: string;
  /** YYYY-MM-DD */
  date: string;
  quantity: string;
  source: 'توزيع' | 'سجل سابق';
}

interface RawDistribution {
  id: string;
  family_id: string;
  quantity: number | null;
  received_at: string | null;
  aid_items:
    | { name?: string; category?: AidCategory; unit?: string }
    | Array<{ name?: string; category?: AidCategory; unit?: string }>
    | null;
}

/**
 * Full aid history: previous receipts saved on this device + confirmed distributions from the server.
 * Distributions need an internet connection; `distributionsLoaded` tells the screen whether they were read.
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

  let distributionsLoaded = false;
  if (navigator.onLine) {
    const data = await fetchAllPages<RawDistribution>((from, to) => {
      let query = supabase
        .from('distributions')
        .select('id, family_id, quantity, received_at, aid_items(name, category, unit)')
        .eq('status', 'received');
      if (familyId) query = query.eq('family_id', familyId);
      return query.order('id').range(from, to);
    });

    if (data) {
      distributionsLoaded = true;
      for (const d of data) {
        const item = Array.isArray(d.aid_items) ? d.aid_items[0] : d.aid_items;
        const category = item?.category ?? 'other';
        rows.push({
          id: `dist-${d.id}`,
          family_id: d.family_id,
          category,
          type: CATEGORY_LABELS[category] ?? category,
          name: item?.name ?? '',
          date: (d.received_at ?? '').slice(0, 10),
          quantity: d.quantity != null ? `${d.quantity} ${item?.unit ?? ''}`.trim() : '',
          source: 'توزيع',
        });
      }
    }
  }

  rows.sort((a, b) => b.date.localeCompare(a.date));
  return { rows, distributionsLoaded };
}
