import { db, buildQueueItem } from '../db/dexie';
import { supabase } from './supabase';
import { flushSyncQueue, pullFromSupabaseSafe } from './syncEngine';
import { deterministicUuid, uuid } from './uuid';
import type { ParsedFamilyRow, ParsedMemberRow } from './csvFamilies';
import type {
  AidCategory,
  AidItem,
  AidTarget,
  BaselineReceipt,
  Distribution,
  DistributionMode,
  DistributionStatus,
  Family,
  FamilyMember,
} from '../types/domain';
import { todayIso } from './age';
import { findHeadMember, headMemberId, isCounted } from './people';
import { ZERO_UUID } from './aidTargets';

export type FamilyFormData = Omit<Family, 'created_at' | 'updated_at'>;
export type MemberFormData = Pick<
  FamilyMember,
  | 'id'
  | 'full_name'
  | 'national_id'
  | 'birth_date'
  | 'relation'
  | 'member_status'
  | 'orphan_status'
  | 'guardian_kind'
  | 'guardian_member_id'
  | 'guardian_name'
  | 'guardian_phone'
  | 'health_status'
  | 'health_note'
>;

function sameGuardian(a: Partial<FamilyMember>, b: Partial<FamilyMember>): boolean {
  return (
    (a.orphan_status ?? 'none') === (b.orphan_status ?? 'none') &&
    (a.guardian_kind ?? null) === (b.guardian_kind ?? null) &&
    (a.guardian_member_id ?? null) === (b.guardian_member_id ?? null) &&
    (a.guardian_name ?? null) === (b.guardian_name ?? null) &&
    (a.guardian_phone ?? null) === (b.guardian_phone ?? null)
  );
}

function asPayload(record: object): Record<string, unknown> {
  return { ...record } as Record<string, unknown>;
}

/**
 * Saves a family and its members locally (never lost), queues them for the server,
 * and tries to sync right away. Throws Error('DUPLICATE_NUMBER') if the number is taken.
 */
export async function saveFamilyWithMembers(
  data: FamilyFormData,
  members: MemberFormData[]
): Promise<void> {
  const now = new Date().toISOString();

  await db.transaction('rw', db.families, db.members, db.syncQueue, async () => {
    const existing = await db.families.get(data.id);
    const clash = await db.families.where('family_number').equals(data.family_number).first();
    if (clash && clash.id !== data.id) throw new Error('DUPLICATE_NUMBER');

    const record: Family = {
      ...data,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };
    await db.families.put(record);
    await db.syncQueue.add(buildQueueItem('families', 'upsert', asPayload(record)));

    const oldMembers = await db.members.where('family_id').equals(data.id).toArray();
    const oldById = new Map(oldMembers.map((m) => [m.id, m]));
    const keepIds = new Set(members.map((m) => m.id));

    for (const m of members) {
      const old = oldById.get(m.id);
      const unchanged =
        old &&
        old.full_name === m.full_name &&
        (old.national_id ?? null) === (m.national_id ?? null) &&
        (old.birth_date ?? null) === (m.birth_date ?? null) &&
        (old.relation ?? null) === (m.relation ?? null) &&
        (old.member_status ?? 'with_family') === (m.member_status ?? 'with_family') &&
        (old.health_status ?? 'none') === (m.health_status ?? 'none') &&
        (old.health_note ?? null) === (m.health_note ?? null) &&
        sameGuardian(old, m);
      if (unchanged) continue;

      const memberRecord: FamilyMember = {
        id: m.id,
        family_id: data.id,
        full_name: m.full_name,
        national_id: m.national_id,
        birth_date: m.birth_date,
        relation: m.relation ?? null,
        member_status: m.member_status ?? 'with_family',
        orphan_status: m.orphan_status ?? 'none',
        guardian_kind: m.guardian_kind ?? null,
        guardian_member_id: m.guardian_member_id ?? null,
        guardian_name: m.guardian_name ?? null,
        guardian_phone: m.guardian_phone ?? null,
        health_status: m.health_status ?? 'none',
        health_note: m.health_note ?? null,
        created_at: old?.created_at ?? now,
        updated_at: now,
      };
      await db.members.put(memberRecord);
      await db.syncQueue.add(buildQueueItem('family_members', 'upsert', asPayload(memberRecord)));
    }

    for (const old of oldMembers) {
      if (keepIds.has(old.id)) continue;
      await db.members.delete(old.id);
      await db.syncQueue.add(buildQueueItem('family_members', 'delete', { id: old.id }));
    }
  });
}

export async function syncAll(): Promise<{ synced: number; failed: number }> {
  const result = await flushSyncQueue();
  await pullFromSupabaseSafe();
  return result;
}

export async function importFamilies(rows: ParsedFamilyRow[]): Promise<number> {
  const now = new Date().toISOString();

  const remoteByNumber = new Map<number, string>();
  if (navigator.onLine) {
    const numbers = rows.map((r) => r.family_number);
    for (let i = 0; i < numbers.length; i += 100) {
      const { data } = await supabase
        .from('families')
        .select('id, family_number')
        .in('family_number', numbers.slice(i, i + 100));
      for (const row of (data ?? []) as Array<{ id: string; family_number: number }>) {
        remoteByNumber.set(row.family_number, row.id);
      }
    }
  }

  await db.transaction('rw', db.families, db.members, db.baselineReceipts, db.syncQueue, async () => {
    const existingByNumber = new Map((await db.families.toArray()).map((f) => [f.family_number, f]));

    for (const r of rows) {
      const existing = existingByNumber.get(r.family_number);
      const id = existing?.id ?? remoteByNumber.get(r.family_number) ?? uuid();
      const nationalId = r.national_id ?? existing?.national_id ?? null;

      const fam: Family = {
        id,
        family_number: r.family_number,
        head_name: r.head_name,
        phone: r.phone ?? existing?.phone ?? null,
        id_last4: nationalId ? nationalId.slice(-4) : (r.id_last4 ?? existing?.id_last4 ?? null),
        national_id: nationalId,
        original_residence: r.original_residence ?? existing?.original_residence ?? null,
        head_marital_status: r.head_marital_status ?? existing?.head_marital_status ?? null,
        head_role: r.head_role ?? existing?.head_role ?? null,
        tent_number: r.tent_number,
        members_count: r.members_count,
        note: r.note ?? existing?.note ?? null,
        status: r.status,
        created_at: existing?.created_at ?? now,
        updated_at: now,
      };
      await db.families.put(fam);
      await db.syncQueue.add(buildQueueItem('families', 'upsert', asPayload(fam)));

      // the head of the family is always a person in the family list (used by age filters)
      const familyMembers = await db.members.where('family_id').equals(id).toArray();
      const headRow = findHeadMember(familyMembers, { name: r.head_name, nationalId });
      const head: FamilyMember = {
        id: headRow?.id ?? headMemberId(id),
        family_id: id,
        full_name: r.head_name,
        national_id: nationalId,
        birth_date: r.head_birth_date ?? headRow?.birth_date ?? null,
        relation: 'head',
        member_status: 'with_family',
        created_at: headRow?.created_at ?? now,
        updated_at: now,
      };
      await db.members.put(head);
      await db.syncQueue.add(buildQueueItem('family_members', 'upsert', asPayload(head)));

      for (const [category, dateIso] of Object.entries(r.baselineDates)) {
        if (!dateIso) continue;
        const cat = category as BaselineReceipt['category'];
        const old = await db.baselineReceipts
          .where('[family_id+category]')
          .equals([id, cat])
          .first();
        const baseline: BaselineReceipt = {
          id: old?.id ?? uuid(),
          family_id: id,
          category: cat,
          last_received_at: dateIso,
        };
        await db.baselineReceipts.put(baseline);
        await db.syncQueue.add(
          buildQueueItem('category_baseline_receipts', 'upsert', asPayload(baseline))
        );
      }
    }
  });

  return rows.length;
}

export interface MembersImportResult {
  added: number;
  updated: number;
  duplicates: number;
  unknownFamily: number;
}

export async function importMembers(rows: ParsedMemberRow[]): Promise<MembersImportResult> {
  const now = new Date().toISOString();
  const result: MembersImportResult = { added: 0, updated: 0, duplicates: 0, unknownFamily: 0 };

  await db.transaction('rw', db.families, db.members, db.syncQueue, async () => {
    const familyByNumber = new Map((await db.families.toArray()).map((f) => [f.family_number, f]));
    const touched = new Set<string>();
    const keyOf = (familyId: string, name: string, birth: string | null, nid: string | null) =>
      `${familyId}|${name.trim()}|${birth ?? ''}|${nid ?? ''}`;

    const byKey = new Map<string, FamilyMember>();
    for (const m of await db.members.toArray()) {
      byKey.set(keyOf(m.family_id, m.full_name, m.birth_date, m.national_id), m);
    }

    const save = async (m: FamilyMember) => {
      await db.members.put(m);
      await db.syncQueue.add(buildQueueItem('family_members', 'upsert', asPayload(m)));
    };

    for (const r of rows) {
      const family = familyByNumber.get(r.family_number);
      if (!family) {
        result.unknownFamily++;
        continue;
      }
      touched.add(family.id);

      const isHead =
        r.relation === 'head' ||
        (Boolean(family.national_id) && r.national_id === family.national_id) ||
        r.full_name.trim() === family.head_name.trim();

      if (isHead) {
        const list = await db.members.where('family_id').equals(family.id).toArray();
        const old = findHeadMember(list, { name: family.head_name, nationalId: family.national_id ?? null });
        const head: FamilyMember = {
          id: old?.id ?? headMemberId(family.id),
          family_id: family.id,
          full_name: family.head_name,
          national_id: r.national_id ?? old?.national_id ?? family.national_id ?? null,
          birth_date: r.birth_date ?? old?.birth_date ?? null,
          relation: 'head',
          member_status: 'with_family',
          health_status: r.health_status !== 'none' ? r.health_status : (old?.health_status ?? 'none'),
          health_note: r.health_note ?? old?.health_note ?? null,
          created_at: old?.created_at ?? now,
          updated_at: now,
        };
        const changed =
          !old ||
          old.birth_date !== head.birth_date ||
          old.relation !== 'head' ||
          old.national_id !== head.national_id;
        if (changed) {
          await save(head);
          if (old) result.updated++;
          else result.added++;
        } else {
          result.duplicates++;
        }
        continue;
      }

      const key = keyOf(family.id, r.full_name, r.birth_date, r.national_id);
      const same = byKey.get(key);
      if (same) {
        const relationChanged = r.relation !== null && (same.relation ?? null) !== r.relation;
        const statusChanged = (same.member_status ?? 'with_family') !== r.member_status;
        const healthChanged =
          (same.health_status ?? 'none') !== r.health_status ||
          (same.health_note ?? null) !== r.health_note;
        const orphanChanged = !sameGuardian(same, {
          orphan_status: r.orphan_status,
          guardian_kind: r.guardian_kind,
          guardian_member_id: null,
          guardian_name: r.guardian_name,
          guardian_phone: r.guardian_phone,
        });
        if (relationChanged || statusChanged || orphanChanged || healthChanged) {
          const updated: FamilyMember = {
            ...same,
            relation: r.relation ?? same.relation ?? null,
            member_status: r.member_status,
            orphan_status: r.orphan_status,
            guardian_kind: r.guardian_kind,
            guardian_member_id: null,
            guardian_name: r.guardian_name,
            guardian_phone: r.guardian_phone,
            health_status: r.health_status,
            health_note: r.health_note,
            updated_at: now,
          };
          await save(updated);
          byKey.set(key, updated);
          result.updated++;
        } else {
          result.duplicates++;
        }
        continue;
      }

      const member: FamilyMember = {
        id: uuid(),
        family_id: family.id,
        full_name: r.full_name.trim(),
        national_id: r.national_id,
        birth_date: r.birth_date,
        relation: r.relation,
        member_status: r.member_status,
        orphan_status: r.orphan_status,
        guardian_kind: r.guardian_kind,
        guardian_member_id: null,
        guardian_name: r.guardian_name,
        guardian_phone: r.guardian_phone,
        health_status: r.health_status,
        health_note: r.health_note,
        created_at: now,
        updated_at: now,
      };
      await save(member);
      byKey.set(key, member);
      result.added++;
    }

    // "عدد الأفراد" = the head + everyone currently living with the family
    for (const familyId of touched) {
      const family = await db.families.get(familyId);
      if (!family) continue;
      let list = await db.members.where('family_id').equals(familyId).toArray();
      if (!findHeadMember(list, { name: family.head_name, nationalId: family.national_id ?? null })) {
        const head: FamilyMember = {
          id: headMemberId(familyId),
          family_id: familyId,
          full_name: family.head_name,
          national_id: family.national_id ?? null,
          birth_date: null,
          relation: 'head',
          member_status: 'with_family',
          created_at: now,
          updated_at: now,
        };
        await save(head);
        list = [...list, head];
      }
      const count = list.filter(isCounted).length;
      if (count >= 1 && count !== family.members_count) {
        const updated: Family = { ...family, members_count: count, updated_at: now };
        await db.families.put(updated);
        await db.syncQueue.add(buildQueueItem('families', 'upsert', asPayload(updated)));
      }
    }
  });

  return result;
}

// ---------------------------------------------------------------------------
// Aid batches and distributions
// ---------------------------------------------------------------------------

export interface AidItemInput {
  id?: string;
  name: string;
  category: AidCategory;
  total_quantity: number;
  unit: string;
  received_date: string;
  donor: string | null;
  distribution_mode: DistributionMode;
  per_family_quantity: number | null;
  notes: string | null;
  target?: AidTarget;
  target_age_from?: number | null;
  target_age_to?: number | null;
}

export async function saveAidItem(input: AidItemInput): Promise<AidItem> {
  const now = new Date().toISOString();
  const id = input.id ?? uuid();
  let saved: AidItem | undefined;

  await db.transaction('rw', db.aidItems, db.syncQueue, async () => {
    const existing = await db.aidItems.get(id);
    const item: AidItem = {
      id,
      name: input.name.trim(),
      category: input.category,
      total_quantity: input.total_quantity,
      unit: input.unit.trim() || 'طرد',
      received_date: input.received_date,
      donor: input.donor?.trim() || null,
      distribution_mode: input.distribution_mode,
      per_family_quantity: input.per_family_quantity,
      target: input.target ?? existing?.target ?? 'families',
      target_age_from: (input.target ?? existing?.target) === 'age' ? (input.target_age_from ?? existing?.target_age_from ?? null) : null,
      target_age_to: (input.target ?? existing?.target) === 'age' ? (input.target_age_to ?? existing?.target_age_to ?? null) : null,
      status: existing?.status ?? 'open',
      notes: input.notes?.trim() || null,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };
    await db.aidItems.put(item);
    await db.syncQueue.add(buildQueueItem('aid_items', 'upsert', asPayload(item)));
    saved = item;
  });

  void syncAll();
  return saved as AidItem;
}

export async function setAidItemStatus(id: string, status: AidItem['status']): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction('rw', db.aidItems, db.syncQueue, async () => {
    const item = await db.aidItems.get(id);
    if (!item) return;
    const updated: AidItem = { ...item, status, updated_at: now };
    await db.aidItems.put(updated);
    await db.syncQueue.add(buildQueueItem('aid_items', 'upsert', asPayload(updated)));
  });
  void syncAll();
}

/** Default share of one family in a batch (per-member mode multiplies by family size). */
export function defaultQuantityFor(item: AidItem, family: Family): number {
  const base = Number(item.per_family_quantity ?? 1);
  return item.distribution_mode === 'per_member' ? base * Math.max(1, family.members_count) : base;
}

/** Share of one person when the batch is given to individuals. */
export function defaultQuantityForPerson(item: AidItem): number {
  return Number(item.per_family_quantity ?? 1);
}

export interface SetDistributionParams {
  aidItemId: string;
  familyId: string;
  /** The person who received (omit = the whole family). */
  memberId?: string | null;
  status: DistributionStatus;
  quantity: number;
  userId: string;
  skipReason?: string | null;
  receivedAt?: string;
}

/**
 * Marks a family as received / skipped / back to pending for one batch.
 * The record id is derived from (batch, family), so it can never be duplicated.
 */
export async function setDistribution(p: SetDistributionParams): Promise<Distribution> {
  const now = new Date().toISOString();
  const id = distributionId(p.aidItemId, p.familyId, p.memberId);
  let record: Distribution | undefined;

  await db.transaction('rw', db.distributions, db.syncQueue, async () => {
    const existing = await db.distributions.get(id);
    const keepReceivedAt = existing?.status === 'received' ? existing.received_at : null;
    record = {
      id,
      aid_item_id: p.aidItemId,
      family_id: p.familyId,
      member_id: p.memberId || ZERO_UUID,
      quantity: p.quantity,
      status: p.status,
      received_at: p.status === 'received' ? (p.receivedAt ?? keepReceivedAt ?? now) : null,
      confirmed_by: p.status === 'planned' ? null : p.userId,
      skip_reason: p.status === 'skipped' ? (p.skipReason?.trim() || null) : null,
      updated_at: now,
    };
    await db.distributions.put(record);
    await db.syncQueue.add(buildQueueItem('distributions', 'upsert', asPayload(record)));
  });

  void syncAll();
  return record as Distribution;
}

/** Same (batch, family, person) => same id on every device, so it can never be duplicated. */
export function distributionId(aidItemId: string, familyId: string, memberId?: string | null): string {
  return deterministicUuid(memberId ? `dist|${aidItemId}|${familyId}|${memberId}` : `dist|${aidItemId}|${familyId}`);
}

export interface QuickAidParams {
  familyId: string;
  /** The person who received (omit = the whole family). */
  memberId?: string | null;
  userId: string;
  quantity: number;
  /** YYYY-MM-DD */
  date: string;
  /** Existing open batch to record into. Otherwise a quick batch is created/reused. */
  aidItemId?: string;
  category?: AidCategory;
  name?: string;
  unit?: string;
}

/** Records that one family received aid, from the family's own page. */
export async function recordQuickAid(p: QuickAidParams): Promise<'created' | 'updated'> {
  const now = new Date().toISOString();
  const receivedAt = p.date === todayIso() ? now : new Date(`${p.date}T12:00:00`).toISOString();
  let itemId = p.aidItemId;

  if (!itemId) {
    const category = p.category ?? 'other';
    const name = (p.name ?? '').trim();
    // Same type + name + day => the same batch on every device
    itemId = deterministicUuid(`quick|${category}|${name}|${p.date}`);
    const existing = await db.aidItems.get(itemId);
    if (!existing) {
      await saveAidItem({
        id: itemId,
        name,
        category,
        total_quantity: p.quantity,
        unit: p.unit ?? 'طرد',
        received_date: p.date,
        donor: null,
        distribution_mode: 'equal',
        per_family_quantity: p.quantity,
        notes: 'تسجيل سريع من صفحة العائلة',
      });
      await setAidItemStatus(itemId, 'closed');
    }
  }

  const previous = await db.distributions.get(distributionId(itemId, p.familyId, p.memberId));
  await setDistribution({
    aidItemId: itemId,
    familyId: p.familyId,
    memberId: p.memberId,
    status: 'received',
    quantity: p.quantity,
    userId: p.userId,
    receivedAt,
  });

  // quick batches have no stock plan: keep the total at least equal to what was handed out
  const item = await db.aidItems.get(itemId);
  if (item && item.notes === 'تسجيل سريع من صفحة العائلة') {
    const received = (await db.distributions.where('aid_item_id').equals(itemId).toArray())
      .filter((d) => d.status === 'received')
      .reduce((sum, d) => sum + Number(d.quantity), 0);
    if (received > Number(item.total_quantity)) {
      await saveAidItem({ ...item, total_quantity: received, id: item.id });
      if (item.status === 'closed') await setAidItemStatus(item.id, 'closed');
    }
  }

  return previous?.status === 'received' ? 'updated' : 'created';
}

// ---------------------------------------------------------------------------
// Leaving the camp / deleting a family
// ---------------------------------------------------------------------------

/** Keeps the whole record but moves the family to "left the camp" (or back). */
export async function setFamilyStatus(familyId: string, status: Family['status']): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction('rw', db.families, db.syncQueue, async () => {
    const family = await db.families.get(familyId);
    if (!family || family.status === status) return;
    const updated: Family = { ...family, status, updated_at: now };
    await db.families.put(updated);
    await db.syncQueue.add(buildQueueItem('families', 'upsert', asPayload(updated)));
  });
  void syncAll();
}

export interface FamilyDeletionSummary {
  members: number;
  distributions: number;
  baselines: number;
}

export async function summarizeFamilyData(familyId: string): Promise<FamilyDeletionSummary> {
  const [members, distributions, baselines] = await Promise.all([
    db.members.where('family_id').equals(familyId).count(),
    db.distributions.where('family_id').equals(familyId).count(),
    db.baselineReceipts.where('family_id').equals(familyId).count(),
  ]);
  return { members, distributions, baselines };
}

/**
 * Permanently removes a family with its members and aid records.
 * Children are deleted before the family on the server (aid records block the family otherwise).
 */
export async function deleteFamily(familyId: string): Promise<void> {
  await db.transaction(
    'rw',
    [db.families, db.members, db.baselineReceipts, db.distributions, db.syncQueue],
    async () => {
      const members = await db.members.where('family_id').equals(familyId).toArray();
      const dists = await db.distributions.where('family_id').equals(familyId).toArray();
      const bases = await db.baselineReceipts.where('family_id').equals(familyId).toArray();

      const memberIds = new Set(members.map((m) => m.id));
      const distIds = new Set(dists.map((d) => d.id));
      const baseIds = new Set(bases.map((b) => b.id));

      // pending changes for this family must not be sent any more
      const pending = await db.syncQueue.toArray();
      const drop = pending
        .filter((q) => {
          const id = String(q.payload.id ?? '');
          if (q.entity === 'families') return id === familyId;
          if (q.entity === 'family_members') return memberIds.has(id) || q.payload.family_id === familyId;
          if (q.entity === 'distributions') return distIds.has(id) || q.payload.family_id === familyId;
          if (q.entity === 'category_baseline_receipts') return baseIds.has(id) || q.payload.family_id === familyId;
          return false;
        })
        .map((q) => q.id);
      if (drop.length) await db.syncQueue.bulkDelete(drop);

      await db.distributions.bulkDelete([...distIds]);
      await db.members.bulkDelete([...memberIds]);
      await db.baselineReceipts.bulkDelete([...baseIds]);
      await db.families.delete(familyId);

      const queue = [
        ...dists.map((d) => buildQueueItem('distributions', 'delete', { id: d.id })),
        ...bases.map((b) => buildQueueItem('category_baseline_receipts', 'delete', { id: b.id })),
        ...members.map((m) => buildQueueItem('family_members', 'delete', { id: m.id })),
        buildQueueItem('families', 'delete', { id: familyId }),
      ];
      await db.syncQueue.bulkAdd(queue);
    }
  );
  void syncAll();
}
