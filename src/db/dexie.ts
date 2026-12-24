import Dexie, { type Table } from 'dexie';
import type { BaselineReceipt, Family, Profile, SyncQueueItem } from '../types/domain';

class CampAidDatabase extends Dexie {
  families!: Table<Family, string>;
  baselineReceipts!: Table<BaselineReceipt, string>;
  profiles!: Table<Profile, string>;
  syncQueue!: Table<SyncQueueItem, string>;

  constructor() {
    super('camp_aid_db_v2');
    this.version(1).stores({
      families: 'id, family_number, head_name, national_id, tent_number, original_residence, delegate_name, phone, status',
      baselineReceipts: 'id, family_id, category, [family_id+category]',
      profiles: 'id, role, is_active',
      syncQueue: 'id, created_at, entity',
    });
  }
}

export const db = new CampAidDatabase();

export async function enqueueSync(
  entity: SyncQueueItem['entity'],
  action: SyncQueueItem['action'],
  payload: Record<string, unknown>
): Promise<void> {
  const item: SyncQueueItem = {
    id: crypto.randomUUID(),
    entity,
    action,
    payload,
    created_at: new Date().toISOString(),
    retries: 0,
  };
  await db.syncQueue.add(item);
}
