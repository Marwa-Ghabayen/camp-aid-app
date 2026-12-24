import { useCallback, useEffect, useMemo, useState } from 'react';
import { db, enqueueSync } from '../db/dexie';
import { supabase } from '../lib/supabase';
import { flushSyncQueue, pullFromSupabaseSafe } from '../lib/syncEngine';
import {
  CAMP_NAME,
  calculateAge,
  type BaselineReceipt,
  type Family,
  type Profile,
} from '../types/domain';
import { FamilyFormModal } from '../components/FamilyFormModal';
import { CsvImportModal } from '../components/CsvImportModal';
import { StaffManagementModal } from '../components/StaffManagementModal';
import { BackupModal } from '../components/BackupModal';
import {
  exportFamiliesToCsv,
  exportFamiliesToExcel,
  getBackupSettings,
  type ParsedFamilyRow,
} from '../lib/excelFamilies';

interface FamiliesPageProps {
  profile: Profile;
  onSelectFamily: (family: Family) => void;
  onLogout: () => void;
}

export function FamiliesPage({ profile, onSelectFamily, onLogout }: FamiliesPageProps) {
  const [families, setFamilies] = useState<Family[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'left_camp'>('active');
  const [delegateFilter, setDelegateFilter] = useState('all');
  const [residenceFilter, setResidenceFilter] = useState('');
  const [minAge, setMinAge] = useState('');
  const [maxAge, setMaxAge] = useState('');
  const [birthYearFrom, setBirthYearFrom] = useState('');
  const [birthYearTo, setBirthYearTo] = useState('');
  const [showFilters, setShowFilters] = useState(false);

  const [editingFamily, setEditingFamily] = useState<Family | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showStaff, setShowStaff] = useState(false);
  const [showBackup, setShowBackup] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  const perms = profile.permissions ?? {
    can_edit_families: profile.role === 'admin' || profile.role === 'assistant',
    can_import_export: profile.role === 'admin' || profile.role === 'assistant',
    can_manage_staff: profile.role === 'admin',
    can_backup: profile.role === 'admin',
  };

  const backupInfo = getBackupSettings();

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

  const delegates = useMemo(() => {
    const set = new Set<string>();
    for (const f of families) {
      if (f.delegate_name) set.add(f.delegate_name);
    }
    return Array.from(set).sort();
  }, [families]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const resQ = residenceFilter.trim().toLowerCase();
    const minA = minAge ? Number(minAge) : null;
    const maxA = maxAge ? Number(maxAge) : null;
    const yrFrom = birthYearFrom ? Number(birthYearFrom) : null;
    const yrTo = birthYearTo ? Number(birthYearTo) : null;

    return families.filter((f) => {
      if (statusFilter !== 'all' && f.status !== statusFilter) return false;
      if (delegateFilter !== 'all' && (f.delegate_name ?? '') !== delegateFilter) return false;
      if (resQ && !(f.original_residence ?? '').toLowerCase().includes(resQ)) return false;

      if (minA !== null || maxA !== null || yrFrom !== null || yrTo !== null) {
        const members = f.members ?? [];
        const matchedMember = members.some((m) => {
          const age = calculateAge(m.birth_date);
          const birthYear = m.birth_date ? Number(m.birth_date.slice(0, 4)) : NaN;
          if (minA !== null && (age === null || age < minA)) return false;
          if (maxA !== null && (age === null || age > maxA)) return false;
          if (yrFrom !== null && (Number.isNaN(birthYear) || birthYear < yrFrom)) return false;
          if (yrTo !== null && (Number.isNaN(birthYear) || birthYear > yrTo)) return false;
          return true;
        });
        if (!matchedMember) return false;
      }

      if (!q) return true;
      const memberMatch = (f.members ?? []).some(
        (m) =>
          m.full_name.toLowerCase().includes(q) ||
          (m.national_id ?? '').includes(q)
      );
      return (
        f.head_name.toLowerCase().includes(q) ||
        (f.national_id ?? '').includes(q) ||
        f.tent_number.toLowerCase().includes(q) ||
        (f.original_residence ?? '').toLowerCase().includes(q) ||
        (f.delegate_name ?? '').toLowerCase().includes(q) ||
        String(f.family_number).includes(q) ||
        (f.phone ?? '').includes(q) ||
        memberMatch
      );
    });
  }, [
    families,
    query,
    statusFilter,
    delegateFilter,
    residenceFilter,
    minAge,
    maxAge,
    birthYearFrom,
    birthYearTo,
  ]);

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
        national_id: r.national_id,
        phone: r.phone,
        id_last4: r.id_last4,
        tent_number: r.tent_number,
        original_residence: r.original_residence,
        delegate_name: r.delegate_name,
        members_count: r.members_count,
        members: r.members,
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
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-extrabold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                {CAMP_NAME}
              </span>
              <h1 className="text-xl font-bold text-slate-900">
                العائلات ({filtered.length} / {families.length})
              </h1>
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              المستخدم: <strong>{profile.full_name}</strong> •{' '}
              <span className={isOnline ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
                {isOnline ? 'متصل بالإنترنت' : 'وضع عدم الاتصال'}
              </span>
              {pendingCount > 0 ? ` • معلّق: ${pendingCount}` : ''}
              {perms.can_backup && backupInfo.isDue ? ' • تذكير: أخذ نسخة احتياطية' : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isOnline && pendingCount > 0 && (
              <button
                type="button"
                onClick={() => void syncNow()}
                className="min-h-[44px] px-3 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold"
              >
                مزامنة الآن
              </button>
            )}
            {perms.can_import_export && (
              <>
                <button
                  type="button"
                  onClick={() => setShowImport(true)}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                >
                  استيراد Excel/CSV
                </button>
                <button
                  type="button"
                  onClick={() => exportFamiliesToExcel(filtered)}
                  className="min-h-[44px] px-3 rounded-xl bg-emerald-50 text-emerald-900 border border-emerald-200 text-xs font-bold"
                >
                  تصدير Excel
                </button>
                <button
                  type="button"
                  onClick={() => exportFamiliesToCsv(filtered)}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                >
                  CSV
                </button>
              </>
            )}
            {perms.can_backup && (
              <button
                type="button"
                onClick={() => setShowBackup(true)}
                className="min-h-[44px] px-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-bold"
              >
                نسخ احتياطي
              </button>
            )}
            {perms.can_manage_staff && (
              <button
                type="button"
                onClick={() => setShowStaff(true)}
                className="min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-xs font-bold"
              >
                المسؤولون
              </button>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[44px] px-3 rounded-xl bg-slate-200 text-slate-800 text-xs font-bold"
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

      <main className="max-w-5xl mx-auto p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="بحث بالاسم، الهوية الكاملة، السكن الأصلي، الخيمة، أو أفراد الأسرة..."
            className="flex-1 min-h-[48px] px-4 rounded-xl border border-slate-300 bg-white text-sm"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'left_camp')}
            className="min-h-[48px] px-3 rounded-xl border border-slate-300 bg-white font-semibold text-sm"
          >
            <option value="active">المقيمة فقط</option>
            <option value="left_camp">المغادرة</option>
            <option value="all">الكل</option>
          </select>
          <button
            type="button"
            onClick={() => setShowFilters((s) => !s)}
            className="min-h-[48px] px-4 rounded-xl bg-slate-800 text-white font-semibold text-sm"
          >
            {showFilters ? 'إخفاء الفلاتر' : 'فلاتر متقدمة'}
          </button>
        </div>

        {showFilters && (
          <div className="bg-white rounded-2xl p-4 border border-slate-200 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-sm">
            <div>
              <label className="block text-xs font-semibold mb-1">المندوب</label>
              <select
                value={delegateFilter}
                onChange={(e) => setDelegateFilter(e.target.value)}
                className="w-full min-h-[40px] px-2 rounded-lg border border-slate-300 bg-white"
              >
                <option value="all">كل المندوبين</option>
                {delegates.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">السكن الأصلي</label>
              <input
                type="text"
                value={residenceFilter}
                onChange={(e) => setResidenceFilter(e.target.value)}
                placeholder="مثال: الشجاعية"
                className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">العمر (من - إلى)</label>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  min={0}
                  value={minAge}
                  onChange={(e) => setMinAge(e.target.value)}
                  placeholder="من"
                  className="w-1/2 min-h-[40px] px-2 rounded-lg border border-slate-300"
                />
                <input
                  type="number"
                  min={0}
                  value={maxAge}
                  onChange={(e) => setMaxAge(e.target.value)}
                  placeholder="إلى"
                  className="w-1/2 min-h-[40px] px-2 rounded-lg border border-slate-300"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">سنة الميلاد (من - إلى)</label>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  value={birthYearFrom}
                  onChange={(e) => setBirthYearFrom(e.target.value)}
                  placeholder="2010"
                  className="w-1/2 min-h-[40px] px-2 rounded-lg border border-slate-300"
                />
                <input
                  type="number"
                  value={birthYearTo}
                  onChange={(e) => setBirthYearTo(e.target.value)}
                  placeholder="2014"
                  className="w-1/2 min-h-[40px] px-2 rounded-lg border border-slate-300"
                />
              </div>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => {
                  setDelegateFilter('all');
                  setResidenceFilter('');
                  setMinAge('');
                  setMaxAge('');
                  setBirthYearFrom('');
                  setBirthYearTo('');
                }}
                className="w-full min-h-[40px] rounded-lg bg-slate-100 font-bold text-xs"
              >
                إعادة ضبط الفلاتر
              </button>
            </div>
          </div>
        )}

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
                <div className="text-sm text-slate-600 mt-0.5 flex flex-wrap gap-x-3 gap-y-1">
                  <span>خيمة: <strong>{family.tent_number}</strong></span>
                  <span>الهوية: <strong>{family.national_id ?? family.id_last4 ?? '—'}</strong></span>
                  <span>الأفراد: <strong>{family.members_count}</strong></span>
                  {family.original_residence && (
                    <span>السكن الأصلي: <strong>{family.original_residence}</strong></span>
                  )}
                  {family.delegate_name && (
                    <span>المندوب: <strong>{family.delegate_name}</strong></span>
                  )}
                  {family.phone && <span>{family.phone}</span>}
                </div>
              </button>

              {perms.can_edit_families && (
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

      {perms.can_edit_families && (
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
          currentDelegateName={profile.full_name}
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

      {showStaff && (
        <StaffManagementModal
          currentProfile={profile}
          onClose={() => setShowStaff(false)}
          onNotify={notify}
        />
      )}

      {showBackup && (
        <BackupModal
          onClose={() => setShowBackup(false)}
          onNotify={notify}
        />
      )}
    </div>
  );
}
