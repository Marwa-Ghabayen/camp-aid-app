import { useCallback, useEffect, useMemo, useState } from 'react';
import { db, enqueueSync } from '../db/dexie';
import { supabase } from '../lib/supabase';
import { flushSyncQueue, pullFromSupabaseSafe } from '../lib/syncEngine';
import type { BaselineReceipt, Family } from '../types/domain';
import { FamilyFormModal } from '../components/FamilyFormModal';
import { CsvImportModal } from '../components/CsvImportModal';
import type { ParsedFamilyRow } from '../lib/csvFamilies';

interface FamiliesPageProps {
  canEdit: boolean;
  onSelectFamily: (family: Family) => void;
  onLogout: () => void;
}

export function FamiliesPage({ canEdit, onSelectFamily, onLogout }: FamiliesPageProps) {
  const [families, setFamilies] = useState<Family[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'left_camp'>('active');
  const [editingFamily, setEditingFamily] = useState<Family | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }, []);

  const refreshQueueCount = useCallback(async () => {
    const count = await db.syncQueue.count();
    setPendingCount(count);
  }, []);

  const loadLocalFamilies = useCallback(async () => {
    const all = await db.families.orderBy('family_number').toArray();
    setFamilies(all);
    await refreshQueueCount();
  }, [refreshQueueCount]);

  const syncNow = useCallback(async () => {
    if (!navigator.onLine) return;
    const { synced, failed } = await flushSyncQueue();
    await pullFromSupabaseSafe();
    await loadLocalFamilies();
    if (synced > 0 && failed === 0) {
      notify(`تمت مزامنة ${synced} عملية مع السيرفر.`);
    } else if (failed > 0) {
      notify(`تمت مزامنة ${synced} وتبقّت ${failed} بانتظار المحاولة.`);
    }
  }, [loadLocalFamilies, notify]);

  useEffect(() => {
    void loadLocalFamilies();
    void syncNow();

    const handleOnline = () => {
      setIsOnline(true);
      void syncNow();
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [loadLocalFamilies, syncNow]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return families.filter((f) => {
      if (statusFilter !== 'all' && f.status !== statusFilter) return false;
      if (!q) return true;
      return (
        f.head_name.toLowerCase().includes(q) ||
        f.tent_number.toLowerCase().includes(q) ||
        String(f.family_number).includes(q) ||
        (f.phone ?? '').includes(q)
      );
    });
  }, [families, query, statusFilter]);

  const nextFamilyNumber = useMemo(() => {
    const maxNum = families.reduce((max, f) => Math.max(max, f.family_number), 0);
    return maxNum + 1;
  }, [families]);

  async function handleSaveFamily(data: Omit<Family, 'created_at' | 'updated_at'>) {
    const now = new Date().toISOString();
    const existing = await db.families.get(data.id);
    const record: Family = {
      ...data,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };

    await db.families.put(record);
    await enqueueSync('families', 'upsert', record as unknown as Record<string, unknown>);
    await loadLocalFamilies();

    if (navigator.onLine) {
      const { error } = await supabase
        .from('families')
        .upsert(record, { onConflict: 'family_number' });
      if (error) {
        notify('تم الحفظ محلياً، وتعذرت المزامنة الفورية وسيُعاد المحاولة.');
        return;
      }
      const pending = await db.syncQueue.where('entity').equals('families').toArray();
      for (const item of pending) {
        if (String(item.payload.id) === record.id) {
          await db.syncQueue.delete(item.id);
        }
      }
      await refreshQueueCount();
      notify('تم حفظ بيانات العائلة ومزامنتها.');
    } else {
      notify('تم حفظ بيانات العائلة محلياً وسيتزامن تلقائياً عند عودة الإنترنت.');
    }
  }

  async function handleImportRows(rows: ParsedFamilyRow[]) {
    const now = new Date().toISOString();
    const familyRecords: Family[] = [];
    const baselineRecords: BaselineReceipt[] = [];

    const remoteByNumber = new Map<number, string>();
    if (navigator.onLine) {
      const { data } = await supabase
        .from('families')
        .select('id, family_number')
        .in(
          'family_number',
          rows.map((r) => r.family_number)
        );
      if (data) {
        for (const row of data as Array<{ id: string; family_number: number }>) {
          remoteByNumber.set(row.family_number, row.id);
        }
      }
    }

    for (const r of rows) {
      const existingLocal = families.find((f) => f.family_number === r.family_number);
      const id = existingLocal?.id ?? remoteByNumber.get(r.family_number) ?? crypto.randomUUID();
      const fam: Family = {
        id,
        family_number: r.family_number,
        head_name: r.head_name,
        phone: r.phone,
        id_last4: r.id_last4,
        tent_number: r.tent_number,
        members_count: r.members_count,
        note: r.note,
        status: r.status,
        created_at: existingLocal?.created_at ?? now,
        updated_at: now,
      };
      familyRecords.push(fam);

      for (const [category, dateIso] of Object.entries(r.baselineDates)) {
        if (!dateIso) continue;
        baselineRecords.push({
          id: crypto.randomUUID(),
          family_id: id,
          category: category as BaselineReceipt['category'],
          last_received_at: dateIso,
        });
      }
    }

    await db.families.bulkPut(familyRecords);
    if (baselineRecords.length > 0) {
      await db.baselineReceipts.bulkPut(baselineRecords);
    }

    for (const fam of familyRecords) {
      await enqueueSync('families', 'upsert', fam as unknown as Record<string, unknown>);
    }
    for (const bl of baselineRecords) {
      await enqueueSync(
        'category_baseline_receipts',
        'upsert',
        bl as unknown as Record<string, unknown>
      );
    }

    await loadLocalFamilies();
    if (navigator.onLine) {
      await syncNow();
      notify(`تم استيراد ${familyRecords.length} عائلة ومزامنتها.`);
    } else {
      notify(`تم حفظ ${familyRecords.length} عائلة محلياً بانتظار المزامنة.`);
    }
  }

  return (
    <div dir="rtl" className="min-h-screen bg-slate-100 pb-24">
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 py-3">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold text-slate-900">العائلات ({families.length})</h1>
            <p className="text-xs text-slate-600">
              البيانات سرية وتُستخدم للتوزيع فقط •{' '}
              <span className={isOnline ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
                {isOnline ? 'متصل بالإنترنت' : 'وضع عدم الاتصال'}
              </span>
              {pendingCount > 0 ? ` • معلّق: ${pendingCount}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isOnline && pendingCount > 0 && (
              <button
                type="button"
                onClick={() => void syncNow()}
                className="min-h-[48px] px-3 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-sm font-semibold"
              >
                مزامنة الآن
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                onClick={() => setShowImport(true)}
                className="min-h-[48px] px-3 rounded-xl border border-slate-300 bg-white text-sm font-semibold"
              >
                استيراد CSV
              </button>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[48px] px-3 rounded-xl bg-slate-200 text-slate-800 text-sm font-semibold"
            >
              خروج
            </button>
          </div>
        </div>
      </header>

      {toast && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-xl text-sm shadow-lg">
          {toast}
        </div>
      )}

      <main className="max-w-4xl mx-auto p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="بحث سريع بالاسم، رقم الخيمة، رقم العائلة، أو الجوال..."
            className="flex-1 min-h-[48px] px-4 rounded-xl border border-slate-300 bg-white text-base"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'left_camp')}
            className="min-h-[48px] px-3 rounded-xl border border-slate-300 bg-white font-semibold"
          >
            <option value="active">المقيمة فقط</option>
            <option value="left_camp">المغادرة</option>
            <option value="all">الكل</option>
          </select>
        </div>

        <div className="space-y-2">
          {filtered.map((family) => (
            <div
              key={family.id}
              className="bg-white rounded-2xl p-4 border border-slate-200 flex items-center justify-between gap-3"
            >
              <button
                type="button"
                onClick={() => onSelectFamily(family)}
                className="text-right flex-1 min-h-[48px]"
              >
                <div className="font-bold text-slate-900 text-base">
                  #{family.family_number} — {family.head_name}
                </div>
                <div className="text-sm text-slate-600 mt-0.5">
                  خيمة: <strong>{family.tent_number}</strong> • الأفراد:{' '}
                  <strong>{family.members_count}</strong>
                  {family.phone ? ` • ${family.phone}` : ''}
                </div>
              </button>

              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingFamily(family);
                    setShowForm(true);
                  }}
                  className="min-h-[48px] px-4 rounded-xl bg-slate-100 hover:bg-slate-200 font-semibold text-sm"
                >
                  تعديل
                </button>
              )}
            </div>
          ))}

          {filtered.length === 0 && (
            <div className="bg-white rounded-2xl p-8 text-center text-slate-500">
              لا توجد نتائج مطابقة.
            </div>
          )}
        </div>
      </main>

      {canEdit && (
        <button
          type="button"
          onClick={() => {
            setEditingFamily(null);
            setShowForm(true);
          }}
          className="fixed bottom-5 left-5 z-30 min-h-[56px] px-6 rounded-2xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-base shadow-xl"
        >
          + إضافة عائلة
        </button>
      )}

      {showForm && (
        <FamilyFormModal
          initial={editingFamily}
          existingFamilies={families}
          nextFamilyNumber={nextFamilyNumber}
          onClose={() => setShowForm(false)}
          onSave={handleSaveFamily}
        />
      )}

      {showImport && (
        <CsvImportModal
          onClose={() => setShowImport(false)}
          onImportRows={handleImportRows}
        />
      )}
    </div>
  );
}
