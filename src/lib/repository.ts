import { db, buildQueueItem } from '../db/dexie';
import { supabase } from './supabase';
import { flushSyncQueue, pullFromSupabaseSafe } from './syncEngine';
import { uuid } from './uuid';
import type { ParsedFamilyRow, ParsedMemberRow } from './csvFamilies';
import type { BaselineReceipt, Family, FamilyMember } from '../types/domain';

export type FamilyFormData = Omit<Family, 'created_at' | 'updated_at'>;
export type MemberFormData = Pick<FamilyMember, 'id' | 'full_name' | 'national_id' | 'birth_date'>;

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
        (old.birth_date ?? null) === (m.birth_date ?? null);
      if (unchanged) continue;

      const memberRecord: FamilyMember = {
        id: m.id,
        family_id: data.id,
        full_name: m.full_name,
        national_id: m.national_id,
        birth_date: m.birth_date,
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

  await db.transaction('rw', db.families, db.baselineReceipts, db.syncQueue, async () => {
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
        tent_number: r.tent_number,
        members_count: r.members_count,
        note: r.note ?? existing?.note ?? null,
        status: r.status,
        created_at: existing?.created_at ?? now,
        updated_at: now,
      };
      await db.families.put(fam);
      await db.syncQueue.add(buildQueueItem('families', 'upsert', asPayload(fam)));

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
  duplicates: number;
  unknownFamily: number;
}

export async function importMembers(rows: ParsedMemberRow[]): Promise<MembersImportResult> {
  const now = new Date().toISOString();
  const result: MembersImportResult = { added: 0, duplicates: 0, unknownFamily: 0 };

  await db.transaction('rw', db.families, db.members, db.syncQueue, async () => {
    const familyByNumber = new Map((await db.families.toArray()).map((f) => [f.family_number, f]));
    const touched = new Set<string>();
    const keyOf = (familyId: string, name: string, birth: string | null, nid: string | null) =>
      `${familyId}|${name.trim()}|${birth ?? ''}|${nid ?? ''}`;

    const seen = new Set<string>();
    for (const m of await db.members.toArray()) {
      seen.add(keyOf(m.family_id, m.full_name, m.birth_date, m.national_id));
    }

    for (const r of rows) {
      const family = familyByNumber.get(r.family_number);
      if (!family) {
        result.unknownFamily++;
        continue;
      }
      const key = keyOf(family.id, r.full_name, r.birth_date, r.national_id);
      if (seen.has(key)) {
        result.duplicates++;
        continue;
      }
      seen.add(key);

      const member: FamilyMember = {
        id: uuid(),
        family_id: family.id,
        full_name: r.full_name.trim(),
        national_id: r.national_id,
        birth_date: r.birth_date,
        created_at: now,
        updated_at: now,
      };
      await db.members.put(member);
      await db.syncQueue.add(buildQueueItem('family_members', 'upsert', asPayload(member)));
      touched.add(family.id);
      result.added++;
    }

    // keep "عدد الأفراد" equal to the number of listed members
    for (const familyId of touched) {
      const family = await db.families.get(familyId);
      if (!family) continue;
      const count = await db.members.where('family_id').equals(familyId).count();
      if (count >= 1 && count !== family.members_count) {
        const updated: Family = { ...family, members_count: count, updated_at: now };
        await db.families.put(updated);
        await db.syncQueue.add(buildQueueItem('families', 'upsert', asPayload(updated)));
      }
    }
  });

  return result;
}
