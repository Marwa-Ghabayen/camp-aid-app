import Dexie, { type Table } from 'dexie';
import type {
  AidItem,
  BaselineReceipt,
  Distribution,
  Family,
  FamilyMember,
  Profile,
  SyncQueueItem,
} from '../types/domain';
import { uuid } from '../lib/uuid';

class CampAidDatabase extends Dexie {
  families!: Table<Family, string>;
  baselineReceipts!: Table<BaselineReceipt, string>;
  profiles!: Table<Profile, string>;
  syncQueue!: Table<SyncQueueItem, string>;
  members!: Table<FamilyMember, string>;
  aidItems!: Table<AidItem, string>;
  distributions!: Table<Distribution, string>;

  constructor() {
    super('camp_aid_db_v1');
    this.version(1).stores({
      families: 'id, family_number, head_name, tent_number, phone, status',
      baselineReceipts: 'id, family_id, category, [family_id+category]',
      profiles: 'id, role, is_active',
      syncQueue: 'id, created_at, entity',
    });
    // v2: family members (name, ID, birth date). Existing data is kept.
    this.version(2).stores({
      members: 'id, family_id, birth_date',
    });
    // v3: aid batches and who received what
    this.version(3).stores({
      aidItems: 'id, received_date, category, status',
      distributions: 'id, aid_item_id, family_id, status, [aid_item_id+family_id]',
    });
  }
}

export const db = new CampAidDatabase();

export function buildQueueItem(
  entity: SyncQueueItem['entity'],
  action: SyncQueueItem['action'],
  payload: Record<string, unknown>
): SyncQueueItem {
  return {
    id: uuid(),
    entity,
    action,
    payload,
    created_at: new Date().toISOString(),
    retries: 0,
  };
}

export async function enqueueSync(
  entity: SyncQueueItem['entity'],
  action: SyncQueueItem['action'],
  payload: Record<string, unknown>
): Promise<void> {
  await db.syncQueue.add(buildQueueItem(entity, action, payload));
}
