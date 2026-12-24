import { db } from '../db/dexie';
import { supabase } from './supabase';
import type { BaselineReceipt, Family, Profile, SyncQueueItem } from '../types/domain';

let isFlushing = false;

export async function flushSyncQueue(): Promise<{ synced: number; failed: number }> {
  if (!navigator.onLine || isFlushing) return { synced: 0, failed: 0 };
  isFlushing = true;

  let synced = 0;
  let failed = 0;

  try {
    const items = await db.syncQueue.orderBy('created_at').toArray();
    for (const item of items) {
      const ok = await processQueueItem(item);
      if (ok) {
        await db.syncQueue.delete(item.id);
        synced++;
      } else {
        failed++;
      }
    }
  } finally {
    isFlushing = false;
  }

  return { synced, failed };
}

async function processQueueItem(item: SyncQueueItem): Promise<boolean> {
  try {
    if (item.entity === 'families') {
      if (item.action === 'upsert') {
        const payload = item.payload as unknown as Family;
        const { error } = await supabase
          .from('families')
          .upsert(payload, { onConflict: 'family_number' });
        if (error) throw error;
        return true;
      }
      if (item.action === 'delete') {
        const id = String(item.payload.id ?? '');
        const { error } = await supabase.from('families').delete().eq('id', id);
        if (error) throw error;
        return true;
      }
    }

    if (item.entity === 'category_baseline_receipts') {
      if (item.action === 'upsert') {
        const payload = item.payload as unknown as BaselineReceipt;
        const { error } = await supabase
          .from('category_baseline_receipts')
          .upsert(payload, { onConflict: 'family_id,category' });
        if (error) throw error;
        return true;
      }
    }

    if (item.entity === 'profiles') {
      if (item.action === 'upsert') {
        const payload = item.payload as unknown as Profile;
        const { error } = await supabase
          .from('profiles')
          .upsert(payload, { onConflict: 'id' });
        if (error) throw error;
        return true;
      }
    }

    return false;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'خطأ في المزامنة';
    await db.syncQueue.update(item.id, {
      retries: (item.retries ?? 0) + 1,
      last_error: msg,
    });
    return false;
  }
}

export async function pullFromSupabaseSafe(): Promise<void> {
  if (!navigator.onLine) return;

  const pending = await db.syncQueue.toArray();
  const dirtyFamilyIds = new Set<string>();
  for (const p of pending) {
    if (p.entity === 'families' && p.payload.id) {
      dirtyFamilyIds.add(String(p.payload.id));
    }
  }

  const { data: families, error: famErr } = await supabase
    .from('families')
    .select('*')
    .order('family_number', { ascending: true });

  if (!famErr && families) {
    const localMap = new Map((await db.families.toArray()).map((f) => [f.id, f]));
    const safeToPut: Family[] = [];

    for (const remote of families as Family[]) {
      if (dirtyFamilyIds.has(remote.id)) continue;
      const local = localMap.get(remote.id);
      const normalizedRemote: Family = {
        ...remote,
        members: Array.isArray(remote.members) ? remote.members : [],
        national_id: remote.national_id ?? remote.id_last4 ?? null,
        original_residence: remote.original_residence ?? null,
        delegate_name: remote.delegate_name ?? null,
      };
      if (!local || new Date(normalizedRemote.updated_at) >= new Date(local.updated_at)) {
        safeToPut.push(normalizedRemote);
      }
    }
    if (safeToPut.length > 0) {
      await db.families.bulkPut(safeToPut);
    }
  }

  const { data: baselines, error: baseErr } = await supabase
    .from('category_baseline_receipts')
    .select('*');

  if (!baseErr && baselines) {
    await db.baselineReceipts.bulkPut(baselines as BaselineReceipt[]);
  }
}
