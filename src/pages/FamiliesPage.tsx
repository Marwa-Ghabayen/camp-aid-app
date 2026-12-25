import { useCallback, useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { db } from '../db/dexie';
import {
  discardStuckItems,
} from '../lib/syncEngine';
import {
  importFamilies,
  importMembers,
  saveFamilyWithMembers,
  syncAll,
  type FamilyFormData,
  type MemberFormData,
  type MembersImportResult,
} from '../lib/repository';
import { loadAidHistory, type AidHistoryRow } from '../lib/aidHistory';
import {
  applyFamilyFilters,
  countActiveFilters,
  DEFAULT_FILTERS,
  type FamilyFilters,
  type Tri,
} from '../lib/familyFilters';
import { CAMP_NAME } from '../config';
import { BACKUP_REMINDER_DAYS, createFullBackup, daysSinceBackup } from '../lib/backup';
import {
  aidSheet,
  downloadWorkbook,
  exportDateStamp,
  familiesSheet,
  membersSheet,
} from '../lib/exportExcel';
import {
  CATEGORY_LABELS,
  type AidCategory,
  type Family,
  type FamilyMember,
  type SyncQueueItem,
} from '../types/domain';
import { FamilyFormModal } from '../components/FamilyFormModal';
import { CsvImportModal } from '../components/CsvImportModal';
import { MembersImportModal } from '../components/MembersImportModal';
import type { ParsedFamilyRow, ParsedMemberRow } from '../lib/csvFamilies';

interface FamiliesPageProps {
  canEdit: boolean;
  isAdmin: boolean;
  onSelectFamily: (family: Family) => void;
  onOpenAgeFilter: () => void;
  onOpenDelegates: () => void;
  onLogout: () => void;
}

const menuButton =
  'min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-sm font-semibold whitespace-nowrap';

export function FamiliesPage({
  canEdit,
  isAdmin,
  onSelectFamily,
  onOpenAgeFilter,
  onOpenDelegates,
  onLogout,
}: FamiliesPageProps) {
  const [families, setFamilies] = useState<Family[]>([]);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [queue, setQueue] = useState<SyncQueueItem[]>([]);
  const [filters, setFilters] = useState<FamilyFilters>(DEFAULT_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [aidRows, setAidRows] = useState<AidHistoryRow[]>([]);
  const [editingFamily, setEditingFamily] = useState<Family | null>(null);
  const [editingMembers, setEditingMembers] = useState<FamilyMember[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showMembersImport, setShowMembersImport] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [exporting, setExporting] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [backupDays, setBackupDays] = useState<number | null>(daysSinceBackup());

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4500);
  }, []);

  useEffect(() => {
    const subs = [
      liveQuery(() => db.families.orderBy('family_number').toArray()).subscribe({ next: setFamilies }),
      liveQuery(() => db.members.toArray()).subscribe({ next: setMembers }),
      liveQuery(() => db.syncQueue.toArray()).subscribe({ next: setQueue }),
    ];
    return () => subs.forEach((s) => s.unsubscribe());
  }, []);

  const pendingCount = queue.length;
  const stuck = useMemo(() => queue.filter((i) => (i.retries ?? 0) >= 3), [queue]);

  const syncNow = useCallback(
    async (quiet = false) => {
      if (!navigator.onLine) return;
      const { synced, failed } = await syncAll();
      if (quiet) return;
      if (synced > 0 && failed === 0) {
        notify(`تمت مزامنة ${synced} عملية مع السيرفر.`);
      } else if (failed > 0) {
        notify(`تمت مزامنة ${synced} وتبقّت ${failed} بانتظار المحاولة.`);
      }
    },
    [notify]
  );

  useEffect(() => {
    void syncNow(true);
    const handleOnline = () => {
      setIsOnline(true);
      void syncNow();
    };
    const handleOffline = () => setIsOnline(false);
    const timer = window.setInterval(() => void syncNow(true), 60000);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [syncNow]);

  // aid history is only needed when filtering by "not received since"
  useEffect(() => {
    if (!filters.aidCategory) return;
    let cancelled = false;
    void loadAidHistory().then((res) => {
      if (!cancelled) setAidRows(res.rows);
    });
    return () => {
      cancelled = true;
    };
  }, [filters.aidCategory, pendingCount]);

  const filtered = useMemo(
    () => applyFamilyFilters(families, members, aidRows, filters),
    [families, members, aidRows, filters]
  );

  const activeFilterCount = countActiveFilters(filters);

  function setFilter<K extends keyof FamilyFilters>(key: K, value: FamilyFilters[K]) {
    setFilters((f) => ({ ...f, [key]: value }));
  }

  const nextFamilyNumber = useMemo(
    () => families.reduce((max, f) => Math.max(max, f.family_number), 0) + 1,
    [families]
  );

  async function openEdit(family: Family) {
    setEditingMembers(await db.members.where('family_id').equals(family.id).toArray());
    setEditingFamily(family);
    setShowForm(true);
  }

  function openAdd() {
    setEditingMembers([]);
    setEditingFamily(null);
    setShowForm(true);
  }

  async function handleSaveFamily(data: FamilyFormData, memberList: MemberFormData[]) {
    await saveFamilyWithMembers(data, memberList);
    if (navigator.onLine) {
      const { failed } = await syncAll();
      notify(
        failed > 0
          ? 'تم الحفظ على الجهاز، وتعذرت مزامنة بعض العمليات وسيُعاد المحاولة.'
          : 'تم حفظ بيانات العائلة ومزامنتها.'
      );
    } else {
      notify('تم حفظ بيانات العائلة محلياً وسيتزامن تلقائياً عند عودة الإنترنت.');
    }
  }

  async function handleImportRows(rows: ParsedFamilyRow[]) {
    const count = await importFamilies(rows);
    if (navigator.onLine) {
      await syncNow(true);
      notify(`تم استيراد ${count} عائلة ومزامنتها.`);
    } else {
      notify(`تم حفظ ${count} عائلة محلياً بانتظار المزامنة.`);
    }
  }

  async function handleImportMembers(rows: ParsedMemberRow[]): Promise<MembersImportResult> {
    const result = await importMembers(rows);
    if (navigator.onLine) await syncNow(true);
    return result;
  }

  async function handleExport() {
    setExporting(true);
    try {
      const ids = new Set(filtered.map((f) => f.id));
      const { rows, distributionsLoaded } = await loadAidHistory();
      const kind = await downloadWorkbook(`families-${exportDateStamp()}`, [
        familiesSheet(filtered, rows),
        membersSheet(
          filtered,
          members.filter((m) => ids.has(m.family_id))
        ),
        aidSheet(filtered, rows),
      ]);
      if (kind === 'csv') {
        notify('تعذر تحميل مكتبة Excel، فتم تصدير ورقة العائلات بصيغة CSV.');
      } else if (!distributionsLoaded) {
        notify('تم التصدير. سجل التوزيعات غير مشمول لعدم وجود اتصال بالإنترنت.');
      } else {
        notify(`تم تصدير ${filtered.length} عائلة إلى Excel.`);
      }
    } finally {
      setExporting(false);
    }
  }

  async function handleBackup() {
    setBackingUp(true);
    try {
      const res = await createFullBackup();
      setBackupDays(0);
      notify(
        res.kind === 'xlsx'
          ? `تم تنزيل النسخة الاحتياطية (${res.families} عائلة و${res.members} فرداً). احفظ الملف في مكان آمن خارج الجوال.`
          : 'تعذر تحميل مكتبة Excel، فتم تنزيل ورقة العائلات بصيغة CSV.'
      );
    } finally {
      setBackingUp(false);
    }
  }

  async function handleDiscardStuck() {
    if (
      !window.confirm(
        'سيتم حذف العمليات العالقة من طابور الإرسال. ستبقى البيانات على هذا الجهاز لكنها لن تُرسل للسيرفر. هل تريد المتابعة؟'
      )
    )
      return;
    const n = await discardStuckItems();
    notify(`تم حذف ${n} عملية عالقة.`);
  }

  return (
    <div dir="rtl" className="min-h-screen bg-slate-100 pb-24">
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 py-3">
        <div className="max-w-4xl mx-auto space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-sm font-extrabold text-emerald-800">{CAMP_NAME}</p>
              <h1 className="text-xl font-bold text-slate-900">العائلات ({families.length})</h1>
              <p className="text-xs text-slate-600">
                البيانات سرية وتُستخدم للتوزيع فقط •{' '}
                <span className={isOnline ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
                  {isOnline ? 'متصل بالإنترنت' : 'وضع عدم الاتصال'}
                </span>
                {pendingCount > 0 ? ` • معلّق: ${pendingCount}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[44px] px-3 rounded-xl bg-slate-200 text-slate-800 text-sm font-semibold"
            >
              خروج
            </button>
          </div>

          <div className="flex gap-2 overflow-x-auto pb-1">
            {isOnline && pendingCount > 0 && (
              <button
                type="button"
                onClick={() => void syncNow()}
                className="min-h-[44px] px-3 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-sm font-semibold whitespace-nowrap"
              >
                مزامنة الآن
              </button>
            )}
            <button type="button" onClick={onOpenAgeFilter} className={menuButton}>
              فلترة حسب العمر
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExport()}
              className={`${menuButton} disabled:opacity-60`}
            >
              {exporting ? 'جاري التجهيز...' : 'تصدير Excel'}
            </button>
            {isAdmin && (
              <>
                <button type="button" onClick={() => setShowImport(true)} className={menuButton}>
                  استيراد العائلات
                </button>
                <button type="button" onClick={() => setShowMembersImport(true)} className={menuButton}>
                  استيراد الأفراد
                </button>
                <button type="button" onClick={onOpenDelegates} className={menuButton}>
                  المناديب والمساعدون
                </button>
                <button
                  type="button"
                  disabled={backingUp}
                  onClick={() => void handleBackup()}
                  className={`${menuButton} disabled:opacity-60`}
                >
                  {backingUp ? 'جاري التجهيز...' : 'نسخة احتياطية كاملة'}
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {toast && (
        <div className="fixed top-24 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-xl text-sm shadow-lg max-w-[92vw] text-center">
          {toast}
        </div>
      )}

      <main className="max-w-4xl mx-auto p-4 space-y-3">
        {isAdmin && families.length > 0 && (backupDays === null || backupDays >= BACKUP_REMINDER_DAYS) && (
          <div className="p-3 rounded-xl bg-sky-50 border border-sky-300 text-sky-900 text-sm leading-6">
            {backupDays === null
              ? 'لم تأخذ أي نسخة احتياطية من هذا الجهاز بعد.'
              : `مرّ ${backupDays} يوماً على آخر نسخة احتياطية.`}{' '}
            خذ نسخة الآن واحفظها خارج الجوال (واتساب لنفسك أو الكمبيوتر).
            <button
              type="button"
              disabled={backingUp}
              onClick={() => void handleBackup()}
              className="mr-2 min-h-[40px] px-3 rounded-lg bg-white border border-sky-400 font-semibold disabled:opacity-60"
            >
              نسخة احتياطية الآن
            </button>
          </div>
        )}

        {stuck.length > 0 && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-sm leading-6">
            تعذّرت مزامنة <strong>{stuck.length}</strong> عملية. السبب:{' '}
            <strong>{stuck[0].last_error ?? 'غير معروف'}</strong>
            {isAdmin && (
              <button
                type="button"
                onClick={() => void handleDiscardStuck()}
                className="mr-2 min-h-[40px] px-3 rounded-lg bg-white border border-amber-400 font-semibold"
              >
                حذف العالق
              </button>
            )}
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="search"
            value={filters.query}
            onChange={(e) => setFilter('query', e.target.value)}
            placeholder="بحث بالاسم، الهوية، الخيمة، رقم العائلة، الجوال، السكن، أو اسم أحد الأفراد..."
            className="flex-1 min-h-[48px] px-4 rounded-xl border border-slate-300 bg-white text-base"
          />
          <select
            value={filters.status}
            onChange={(e) => setFilter('status', e.target.value as FamilyFilters['status'])}
            className="min-h-[48px] px-3 rounded-xl border border-slate-300 bg-white font-semibold"
          >
            <option value="active">المقيمة فقط</option>
            <option value="left_camp">المغادرة</option>
            <option value="all">الكل</option>
          </select>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="min-h-[48px] px-4 rounded-xl border border-slate-300 bg-white font-semibold whitespace-nowrap"
          >
            فلترة متقدمة{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </button>
        </div>

        {showFilters && (
          <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <TextFilter label="السكن الأصلي" value={filters.residence} onChange={(v) => setFilter('residence', v)} />
              <TextFilter label="رقم الخيمة" value={filters.tent} onChange={(v) => setFilter('tent', v)} />
              <TextFilter label="عدد الأفراد من" numeric value={filters.membersMin} onChange={(v) => setFilter('membersMin', v)} />
              <TextFilter label="عدد الأفراد إلى" numeric value={filters.membersMax} onChange={(v) => setFilter('membersMax', v)} />
              <TriFilter label="رقم الجوال" yes="مسجل" no="غير مسجل" value={filters.hasPhone} onChange={(v) => setFilter('hasPhone', v)} />
              <TriFilter label="رقم الهوية" yes="مسجل" no="ناقص" value={filters.hasNationalId} onChange={(v) => setFilter('hasNationalId', v)} />
              <TriFilter label="بيانات الأفراد" yes="مكتملة" no="ناقصة" value={filters.membersComplete} onChange={(v) => setFilter('membersComplete', v)} />
            </div>

            <div className="border-t border-slate-100 pt-3">
              <p className="text-sm font-bold mb-2">عائلات فيها فرد عمره بين</p>
              <div className="grid grid-cols-2 gap-3">
                <TextFilter label="من (سنة)" numeric value={filters.memberAgeFrom} onChange={(v) => setFilter('memberAgeFrom', v)} />
                <TextFilter label="إلى (سنة)" numeric value={filters.memberAgeTo} onChange={(v) => setFilter('memberAgeTo', v)} />
              </div>
            </div>

            <div className="border-t border-slate-100 pt-3">
              <p className="text-sm font-bold mb-2">عائلات لم تستلم مساعدة من نوع معيّن</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">نوع المساعدة</label>
                  <select
                    value={filters.aidCategory}
                    onChange={(e) => setFilter('aidCategory', e.target.value as AidCategory | '')}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white"
                  >
                    <option value="">بدون</option>
                    {(Object.keys(CATEGORY_LABELS) as AidCategory[]).map((c) => (
                      <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
                    ))}
                  </select>
                </div>
                <TextFilter
                  label="لم تستلم منذ (يوم)"
                  numeric
                  value={filters.notReceivedDays}
                  onChange={(v) => setFilter('notReceivedDays', v)}
                />
              </div>
              <p className="text-xs text-slate-500 mt-1">
                اكتب 0 لإظهار من لم تستلم هذا النوع أبداً أو لم تستلمه اليوم.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setFilters({ ...DEFAULT_FILTERS, status: filters.status, query: filters.query })}
              className="min-h-[44px] px-4 rounded-xl bg-slate-100 font-semibold text-sm"
            >
              مسح الفلاتر المتقدمة
            </button>
          </div>
        )}

        <p className="text-sm text-slate-600">
          النتائج: <strong>{filtered.length}</strong> من {families.length} عائلة. التصدير يشمل النتائج الظاهرة فقط.
        </p>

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
                  onClick={() => void openEdit(family)}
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
          onClick={openAdd}
          className="fixed bottom-5 left-5 z-30 min-h-[56px] px-6 rounded-2xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-base shadow-xl"
        >
          + إضافة عائلة
        </button>
      )}

      {showForm && (
        <FamilyFormModal
          initial={editingFamily}
          initialMembers={editingMembers}
          existingFamilies={families}
          nextFamilyNumber={nextFamilyNumber}
          onClose={() => setShowForm(false)}
          onSave={handleSaveFamily}
        />
      )}

      {showImport && (
        <CsvImportModal onClose={() => setShowImport(false)} onImportRows={handleImportRows} />
      )}

      {showMembersImport && (
        <MembersImportModal
          onClose={() => setShowMembersImport(false)}
          onImportRows={handleImportMembers}
        />
      )}
    </div>
  );
}

function TextFilter({
  label,
  value,
  onChange,
  numeric = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  numeric?: boolean;
}) {
  return (
    <div>
      <label className="block text-xs font-semibold mb-1">{label}</label>
      <input
        type="text"
        inputMode={numeric ? 'numeric' : 'text'}
        value={value}
        onChange={(e) => onChange(numeric ? e.target.value.replace(/[^0-9]/g, '') : e.target.value)}
        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300"
      />
    </div>
  );
}

function TriFilter({
  label,
  yes,
  no,
  value,
  onChange,
}: {
  label: string;
  yes: string;
  no: string;
  value: Tri;
  onChange: (v: Tri) => void;
}) {
  return (
    <div>
      <label className="block text-xs font-semibold mb-1">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as Tri)}
        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white"
      >
        <option value="all">الكل</option>
        <option value="yes">{yes}</option>
        <option value="no">{no}</option>
      </select>
    </div>
  );
}
