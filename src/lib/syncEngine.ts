import { db } from '../db/dexie';
import { supabase } from './supabase';
import { fetchAllPages } from './paging';
import { ZERO_UUID } from './aidTargets';
import type {
  AidItem,
  BaselineReceipt,
  Distribution,
  Family,
  FamilyMember,
  SyncQueueItem,
} from '../types/domain';

let isFlushing = false;
let isPulling = false;

// Parents must reach the server before their children (members, baselines); deletes go last.
const ENTITY_ORDER: Record<SyncQueueItem['entity'], number> = {
  families: 0,
  aid_items: 0,
  category_baseline_receipts: 1,
  family_members: 1,
  distributions: 2,
};

// Deleting a family must wait until its children are gone on the server.
function queueRank(item: SyncQueueItem): number {
  if (item.action !== 'delete') return ENTITY_ORDER[item.entity];
  return item.entity === 'families' ? 11 : 10;
}

function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = String((err as { message: unknown }).message ?? '');
    if (msg) return msg;
  }
  return 'خطأ في المزامنة';
}

export async function flushSyncQueue(): Promise<{ synced: number; failed: number }> {
  if (!navigator.onLine || isFlushing) return { synced: 0, failed: 0 };
  isFlushing = true;

  let synced = 0;
  let failed = 0;

  try {
    const items = (await db.syncQueue.toArray()).sort(
      (a, b) => queueRank(a) - queueRank(b) || a.created_at.localeCompare(b.created_at)
    );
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

    if (item.entity === 'category_baseline_receipts' && item.action === 'delete') {
      const id = String(item.payload.id ?? '');
      const { error } = await supabase.from('category_baseline_receipts').delete().eq('id', id);
      if (error) throw error;
      return true;
    }

    if (item.entity === 'distributions' && item.action === 'delete') {
      const id = String(item.payload.id ?? '');
      const { error } = await supabase.from('distributions').delete().eq('id', id);
      if (error) throw error;
      return true;
    }

    if (item.entity === 'category_baseline_receipts' && item.action === 'upsert') {
      const payload = item.payload as unknown as BaselineReceipt;
      const { error } = await supabase
        .from('category_baseline_receipts')
        .upsert(payload, { onConflict: 'family_id,category' });
      if (error) throw error;
      return true;
    }

    if (item.entity === 'family_members') {
      if (item.action === 'upsert') {
        const payload = item.payload as unknown as FamilyMember;
        const { error } = await supabase
          .from('family_members')
          .upsert(payload, { onConflict: 'id' });
        if (error) throw error;
        return true;
      }
      if (item.action === 'delete') {
        const id = String(item.payload.id ?? '');
        const { error } = await supabase.from('family_members').delete().eq('id', id);
        if (error) throw error;
        return true;
      }
    }

    if (item.entity === 'aid_items' && item.action === 'upsert') {
      const payload = item.payload as unknown as AidItem;
      const { error } = await supabase.from('aid_items').upsert(payload, { onConflict: 'id' });
      if (error) throw error;
      return true;
    }

    if (item.entity === 'distributions' && item.action === 'upsert') {
      const payload = {
        ...(item.payload as unknown as Distribution),
        member_id: (item.payload.member_id as string | undefined) || ZERO_UUID,
      };
      const { error } = await supabase
        .from('distributions')
        .upsert(payload, { onConflict: 'aid_item_id,family_id,member_id' });
      if (error) throw error;
      return true;
    }

    return false;
  } catch (err) {
    await db.syncQueue.update(item.id, {
      retries: (item.retries ?? 0) + 1,
      last_error: errorMessage(err),
    });
    return false;
  }
}

function pendingIds(pending: SyncQueueItem[], entity: SyncQueueItem['entity']): Set<string> {
  const ids = new Set<string>();
  for (const p of pending) {
    if (p.entity === entity && p.payload.id) ids.add(String(p.payload.id));
  }
  return ids;
}

export async function pullFromSupabaseSafe(): Promise<void> {
  if (!navigator.onLine || isPulling) return;
  isPulling = true;

  try {
    // Records with unsent local changes are never overwritten by server data.
    const pending = await db.syncQueue.toArray();
    const dirtyFamilyIds = pendingIds(pending, 'families');

    const families = await fetchAllPages<Family>((from, to) =>
      supabase.from('families').select('*').order('family_number', { ascending: true }).range(from, to)
    );

    if (families) {
      const localMap = new Map((await db.families.toArray()).map((f) => [f.id, f]));
      const safeToPut: Family[] = [];
      for (const remote of families) {
        if (dirtyFamilyIds.has(remote.id)) continue;
        const local = localMap.get(remote.id);
        if (!local || new Date(remote.updated_at) >= new Date(local.updated_at)) {
          safeToPut.push(remote);
        }
      }
      if (safeToPut.length > 0) await db.families.bulkPut(safeToPut);

      // Families deleted from another device: remove them here too (with a safety margin).
      const remoteIds = new Set(families.map((f) => f.id));
      const cutoff = Date.now() - 5 * 60 * 1000;
      const gone = [...localMap.values()].filter(
        (f) =>
          !remoteIds.has(f.id) &&
          !dirtyFamilyIds.has(f.id) &&
          new Date(f.updated_at).getTime() < cutoff
      );
      for (const f of gone) {
        await db.members.where('family_id').equals(f.id).delete();
        await db.distributions.where('family_id').equals(f.id).delete();
        await db.baselineReceipts.where('family_id').equals(f.id).delete();
        await db.families.delete(f.id);
      }
    }

    const baselines = await fetchAllPages<BaselineReceipt>((from, to) =>
      supabase.from('category_baseline_receipts').select('*').order('id').range(from, to)
    );
    if (baselines && baselines.length > 0) {
      await db.baselineReceipts.bulkPut(baselines);
    }

    const remoteMembers = await fetchAllPages<FamilyMember>((from, to) =>
      supabase.from('family_members').select('*').order('id').range(from, to)
    );
    if (remoteMembers) {
      const pendingNow = await db.syncQueue.toArray();
      const dirtyMemberIds = pendingIds(pendingNow, 'family_members');
      const localMap = new Map((await db.members.toArray()).map((m) => [m.id, m]));

      const toPut: FamilyMember[] = [];
      for (const remote of remoteMembers) {
        if (dirtyMemberIds.has(remote.id)) continue;
        const local = localMap.get(remote.id);
        if (!local || new Date(remote.updated_at) >= new Date(local.updated_at)) {
          toPut.push(remote);
        }
      }
      if (toPut.length > 0) await db.members.bulkPut(toPut);

      // Members deleted on another device: remove them here too (with a safety margin).
      const remoteIds = new Set(remoteMembers.map((m) => m.id));
      const cutoff = Date.now() - 5 * 60 * 1000;
      const toDelete: string[] = [];
      for (const local of localMap.values()) {
        if (
          !remoteIds.has(local.id) &&
          !dirtyMemberIds.has(local.id) &&
          new Date(local.updated_at).getTime() < cutoff
        ) {
          toDelete.push(local.id);
        }
      }
      if (toDelete.length > 0) await db.members.bulkDelete(toDelete);
    }

    const remoteItems = await fetchAllPages<AidItem>((from, to) =>
      supabase.from('aid_items').select('*').order('id').range(from, to)
    );
    if (remoteItems) {
      const dirty = pendingIds(await db.syncQueue.toArray(), 'aid_items');
      const local = new Map((await db.aidItems.toArray()).map((x) => [x.id, x]));
      const toPut = remoteItems.filter((r) => {
        if (dirty.has(r.id)) return false;
        const l = local.get(r.id);
        return !l || new Date(r.updated_at ?? 0) >= new Date(l.updated_at ?? 0);
      });
      if (toPut.length > 0) await db.aidItems.bulkPut(toPut);
    }

    const remoteDists = await fetchAllPages<Distribution>((from, to) =>
      supabase.from('distributions').select('*').order('id').range(from, to)
    );
    if (remoteDists) {
      const dirty = pendingIds(await db.syncQueue.toArray(), 'distributions');
      const local = new Map((await db.distributions.toArray()).map((x) => [x.id, x]));
      const toPut = remoteDists.filter((r) => {
        if (dirty.has(r.id)) return false;
        const l = local.get(r.id);
        return !l || new Date(r.updated_at ?? 0) >= new Date(l.updated_at ?? 0);
      });
      if (toPut.length > 0) await db.distributions.bulkPut(toPut);
    }
  } finally {
    isPulling = false;
  }
}

/** Operations that keep failing (3+ attempts). Shown to the delegate so they never fail silently. */
export async function getStuckItems(): Promise<SyncQueueItem[]> {
  return (await db.syncQueue.toArray()).filter((i) => (i.retries ?? 0) >= 3);
}

export async function discardStuckItems(): Promise<number> {
  const stuck = await getStuckItems();
  await db.syncQueue.bulkDelete(stuck.map((s) => s.id));
  return stuck.length;
}
