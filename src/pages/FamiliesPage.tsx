import { useCallback, useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { db } from '../db/dexie';
import {
  saveFamilyWithMembers,
  syncAll,
  type FamilyFormData,
  type MemberFormData,
} from '../lib/repository';
import { loadAidHistory, type AidHistoryRow } from '../lib/aidHistory';
import {
  aidSheet,
  downloadWorkbook,
  exportDateStamp,
  familiesSheet,
  membersSheet,
} from '../lib/exportExcel';
import {
  applyFamilyFilters,
  countActiveFilters,
  DEFAULT_FILTERS,
  type FamilyFilters,
  type OrphanFilter,
  type Tri,
} from '../lib/familyFilters';
import { BACKUP_REMINDER_DAYS, daysSinceBackup } from '../lib/backup';
import { isCounted, isOrphan, needsGuardian } from '../lib/people';
import { CATEGORY_LABELS, type AidCategory, type Family, type FamilyMember, type SyncQueueItem } from '../types/domain';
import { FamilyFormModal } from '../components/FamilyFormModal';
import { Icon } from '../components/Icon';
import { Chip, EmptyState, Stat, Toast } from '../components/ui';

interface FamiliesPageProps {
  canEdit: boolean;
  isAdmin: boolean;
  onSelectFamily: (family: Family) => void;
  onOpenMore: () => void;
}

const CATEGORIES = Object.keys(CATEGORY_LABELS) as AidCategory[];

function daysAgoLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const n = Math.round((today - new Date(y, m - 1, d).getTime()) / 86400000);
  if (n <= 0) return 'اليوم';
  if (n === 1) return 'أمس';
  if (n === 2) return 'قبل يومين';
  if (n <= 10) return `قبل ${n} أيام`;
  return `قبل ${n} يوماً`;
}

function TriSelect({
  label,
  value,
  onChange,
  yes,
  no,
}: {
  label: string;
  value: Tri;
  onChange: (v: Tri) => void;
  yes: string;
  no: string;
}) {
  return (
    <div>
      <label className="label">{label}</label>
      <select className="field" value={value} onChange={(e) => onChange(e.target.value as Tri)}>
        <option value="all">الكل</option>
        <option value="yes">{yes}</option>
        <option value="no">{no}</option>
      </select>
    </div>
  );
}

export function FamiliesPage({ canEdit, isAdmin, onSelectFamily, onOpenMore }: FamiliesPageProps) {
  const [families, setFamilies] = useState<Family[]>([]);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [queue, setQueue] = useState<SyncQueueItem[]>([]);
  const [aidRows, setAidRows] = useState<AidHistoryRow[]>([]);
  const [filters, setFilters] = useState<FamilyFilters>(DEFAULT_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [editingFamily, setEditingFamily] = useState<Family | null>(null);
  const [editingMembers, setEditingMembers] = useState<FamilyMember[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 4500);
  }, []);

  useEffect(() => {
    const subs = [
      liveQuery(() => db.families.orderBy('family_number').toArray()).subscribe({ next: setFamilies }),
      liveQuery(() => db.members.toArray()).subscribe({ next: setMembers }),
      liveQuery(() => db.syncQueue.toArray()).subscribe({ next: setQueue }),
      liveQuery(() => loadAidHistory()).subscribe({ next: (r) => setAidRows(r.rows) }),
    ];
    return () => subs.forEach((s) => s.unsubscribe());
  }, []);

  const stuck = useMemo(() => queue.filter((i) => (i.retries ?? 0) >= 3), [queue]);
  const set = <K extends keyof FamilyFilters>(key: K, value: FamilyFilters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));

  const filtered = useMemo(
    () => applyFamilyFilters(families, members, aidRows, filters),
    [families, members, aidRows, filters]
  );

  const lastAid = useMemo(() => {
    const map = new Map<string, AidHistoryRow>();
    for (const row of aidRows) {
      if (!row.date) continue;
      const prev = map.get(row.family_id);
      if (!prev || row.date > prev.date) map.set(row.family_id, row);
    }
    return map;
  }, [aidRows]);

  // orphans per family (only people currently living with the family)
  const orphanInfo = useMemo(() => {
    const byFamily = new Map<string, FamilyMember[]>();
    for (const m of members) byFamily.set(m.family_id, [...(byFamily.get(m.family_id) ?? []), m]);
    const out = new Map<string, { count: number; noGuardian: number }>();
    for (const f of families) {
      const list = byFamily.get(f.id) ?? [];
      const counted = list.filter(isCounted);
      const orphans = counted.filter(isOrphan);
      if (orphans.length > 0) {
        out.set(f.id, {
          count: orphans.length,
          noGuardian: counted.filter((m) => needsGuardian(m, list, f)).length,
        });
      }
    }
    return out;
  }, [families, members]);

  const stats = useMemo(() => {
    const active = families.filter((f) => f.status === 'active');
    return {
      families: active.length,
      persons: active.reduce((sum, f) => sum + f.members_count, 0),
      orphans: active.reduce((sum, f) => sum + (orphanInfo.get(f.id)?.count ?? 0), 0),
      noGuardian: active.reduce((sum, f) => sum + (orphanInfo.get(f.id)?.noGuardian ?? 0), 0),
      noAid: active.filter((f) => !lastAid.has(f.id)).length,
    };
  }, [families, lastAid, orphanInfo]);

  const nextFamilyNumber = useMemo(
    () => families.reduce((max, f) => Math.max(max, f.family_number), 0) + 1,
    [families]
  );

  const activeFilterCount = countActiveFilters(filters);
  const backupDays = daysSinceBackup();
  const backupLate = isAdmin && families.length > 0 && (backupDays === null || backupDays >= BACKUP_REMINDER_DAYS);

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
      notify('تم الحفظ على الجهاز وسيُرسل تلقائياً عند عودة الإنترنت.');
    }
  }

  async function handleExport() {
    setExporting(true);
    try {
      const ids = new Set(filtered.map((f) => f.id));
      const fm = members.filter((m) => ids.has(m.family_id));
      const kind = await downloadWorkbook(`families-${exportDateStamp()}`, [
        familiesSheet(filtered, aidRows, members),
        membersSheet(filtered, fm),
        aidSheet(filtered, aidRows),
      ]);
      notify(
        kind === 'xlsx'
          ? `تم تصدير ${filtered.length} عائلة إلى Excel.`
          : 'تعذر تحميل مكتبة Excel، فتم تصدير ورقة العائلات بصيغة CSV.'
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="px-4 py-4 space-y-3 pb-8">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <Stat value={stats.families} label="عائلة مقيمة" />
        <Stat value={stats.persons} label="فرد" tone="blue" />
        <Stat value={stats.orphans} label="يتيم" tone="blue" />
        <Stat value={stats.noAid} label="بلا مساعدة مسجلة" tone="amber" />
      </div>

      {stats.noGuardian > 0 && (
        <button
          type="button"
          onClick={() => {
            set('orphans', 'no_guardian');
            setShowFilters(true);
          }}
          className="w-full text-right card p-3 flex items-center gap-3 !border-red-300 !bg-red-50"
        >
          <Icon name="alert" className="w-6 h-6 text-red-600 shrink-0" />
          <span className="text-sm font-bold text-red-700 leading-6">
            {stats.noGuardian} من الأيتام (يتيم الأبوين) بلا كفيل مسجل. اضغط لعرض أسرهم واستكمال البيانات.
          </span>
        </button>
      )}

      {backupLate && (
        <button
          type="button"
          onClick={onOpenMore}
          className="w-full text-right card p-3 flex items-center gap-3 !border-saffron-300 !bg-saffron-50"
        >
          <Icon name="database" className="w-6 h-6 text-saffron-700 shrink-0" />
          <span className="text-sm font-bold text-saffron-700 leading-6">
            {backupDays === null
              ? 'لم تأخذ نسخة احتياطية بعد.'
              : `مرّ ${backupDays} يوماً على آخر نسخة احتياطية.`}{' '}
            اضغط لأخذ نسخة الآن.
          </span>
        </button>
      )}

      {stuck.length > 0 && (
        <button
          type="button"
          onClick={onOpenMore}
          className="w-full text-right card p-3 flex items-center gap-3 !border-red-300 !bg-red-50"
        >
          <Icon name="alert" className="w-6 h-6 text-red-600 shrink-0" />
          <span className="text-sm font-bold text-red-700 leading-6">
            تعذّرت مزامنة {stuck.length} عملية ({stuck[0].last_error ?? 'سبب غير معروف'}). اضغط للتفاصيل.
          </span>
        </button>
      )}

      <div className="flex gap-2">
        <div className="relative flex-1">
          <Icon name="search" className="w-5 h-5 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={filters.query}
            onChange={(e) => set('query', e.target.value)}
            placeholder="ابحث عن عائلة أو فرد..."
            className="field !pr-11"
          />
        </div>
        <button
          type="button"
          onClick={() => setShowFilters((v) => !v)}
          aria-expanded={showFilters}
          className={`btn relative ${showFilters || activeFilterCount ? 'btn-primary' : 'btn-soft'}`}
        >
          <Icon name="filter" className="w-5 h-5" />
          فلترة متقدمة
          {activeFilterCount > 0 && (
            <span className="absolute -top-2 -left-2 w-6 h-6 rounded-full bg-saffron-500 text-slate-900 text-xs font-extrabold flex items-center justify-center">
              {activeFilterCount}
            </span>
          )}
        </button>
      </div>

      <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-slate-200">
        {(
          [
            ['active', 'المقيمة'],
            ['left_camp', 'المغادرة'],
            ['all', 'الكل'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => set('status', key)}
            className={`min-h-[42px] rounded-xl text-sm font-bold ${
              filters.status === key ? 'bg-white shadow text-emerald-800' : 'text-slate-600'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {showFilters && (
        <div className="card p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="label" htmlFor="f-res">السكن الأصلي</label>
              <input id="f-res" className="field" value={filters.residence} onChange={(e) => set('residence', e.target.value)} placeholder="مثال: الشجاعية" />
            </div>
            <div>
              <label className="label" htmlFor="f-tent">رقم الخيمة</label>
              <input id="f-tent" className="field" value={filters.tent} onChange={(e) => set('tent', e.target.value)} placeholder="مثال: A-" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label" htmlFor="f-min">أفراد من</label>
                <input id="f-min" type="number" inputMode="numeric" className="field" value={filters.membersMin} onChange={(e) => set('membersMin', e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="f-max">إلى</label>
                <input id="f-max" type="number" inputMode="numeric" className="field" value={filters.membersMax} onChange={(e) => set('membersMax', e.target.value)} />
              </div>
            </div>
            <TriSelect label="رقم الجوال" value={filters.hasPhone} onChange={(v) => set('hasPhone', v)} yes="لديها جوال" no="بلا جوال" />
            <TriSelect label="رقم الهوية" value={filters.hasNationalId} onChange={(v) => set('hasNationalId', v)} yes="مسجلة" no="ناقصة" />
            <div className="col-span-2">
              <TriSelect label="بيانات الأفراد" value={filters.membersComplete} onChange={(v) => set('membersComplete', v)} yes="مكتملة (بتواريخ ميلاد)" no="ناقصة" />
            </div>
            <div className="grid grid-cols-2 gap-2 col-span-2">
              <div>
                <label className="label" htmlFor="f-age-from">فيها فرد عمره من</label>
                <input id="f-age-from" type="number" inputMode="numeric" className="field" value={filters.memberAgeFrom} onChange={(e) => set('memberAgeFrom', e.target.value)} placeholder="اختياري" />
              </div>
              <div>
                <label className="label" htmlFor="f-age-to">إلى (سنة)</label>
                <input id="f-age-to" type="number" inputMode="numeric" className="field" value={filters.memberAgeTo} onChange={(e) => set('memberAgeTo', e.target.value)} placeholder="اختياري" />
              </div>
            </div>
            <div className="col-span-2">
              <label className="label" htmlFor="f-orph">الأيتام</label>
              <select id="f-orph" className="field" value={filters.orphans} onChange={(e) => set('orphans', e.target.value as OrphanFilter)}>
                <option value="all">الكل</option>
                <option value="any">أسر فيها أيتام</option>
                <option value="father">فيها يتيم الأب</option>
                <option value="mother">فيها يتيم الأم</option>
                <option value="both">فيها يتيم الأبوين</option>
                <option value="no_guardian">يتيم أبوين بلا كفيل</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="f-aid">صنف المساعدة</label>
              <select id="f-aid" className="field" value={filters.aidCategory} onChange={(e) => set('aidCategory', e.target.value as AidCategory | '')}>
                <option value="">— بدون —</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="f-days">لم تستلمه منذ (أيام)</label>
              <input id="f-days" type="number" inputMode="numeric" className="field" value={filters.notReceivedDays} onChange={(e) => set('notReceivedDays', e.target.value)} placeholder="مثال: 30" />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <p className="text-sm font-bold text-slate-700">
              النتائج: {filtered.length} من {families.length}
            </p>
            <button type="button" className="btn btn-soft !min-h-[42px]" onClick={() => setFilters({ ...DEFAULT_FILTERS, status: filters.status })}>
              إعادة ضبط
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-bold text-slate-600">
          {filtered.length === families.length ? `${families.length} عائلة` : `${filtered.length} من ${families.length} عائلة`}
        </p>
        <button type="button" disabled={exporting || filtered.length === 0} onClick={() => void handleExport()} className="btn btn-soft !min-h-[42px]">
          <Icon name="download" className="w-4.5 h-4.5" />
          {exporting ? 'جاري التجهيز...' : 'تصدير Excel'}
        </button>
      </div>

      <div className="space-y-2.5">
        {filtered.map((family) => {
          const aid = lastAid.get(family.id);
          return (
            <div key={family.id} className="card p-3 flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectFamily(family)}
                className="flex-1 min-w-0 flex items-center gap-3 text-right min-h-[68px]"
              >
                <span className="shrink-0 w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 font-extrabold text-lg flex items-center justify-center">
                  {family.family_number}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-extrabold text-slate-900 truncate">{family.head_name}</span>
                  <span className="flex flex-wrap gap-1.5 mt-1">
                    <Chip icon="tent">خيمة {family.tent_number}</Chip>
                    <Chip icon="users">{family.members_count} أفراد</Chip>
                    {family.status === 'left_camp' && <Chip tone="red">غادرت</Chip>}
                    {orphanInfo.get(family.id) && (
                      <Chip tone="blue" icon="heart">
                        أيتام: {orphanInfo.get(family.id)?.count}
                      </Chip>
                    )}
                    {(orphanInfo.get(family.id)?.noGuardian ?? 0) > 0 && (
                      <Chip tone="red" icon="alert">يتيم بلا كفيل</Chip>
                    )}
                    {aid ? (
                      <Chip tone="green" icon="box">
                        {aid.type} {daysAgoLabel(aid.date)}
                      </Chip>
                    ) : (
                      <Chip tone="amber" icon="alert">بلا مساعدة مسجلة</Chip>
                    )}
                  </span>
                </span>
              </button>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => void openEdit(family)}
                  aria-label={`تعديل ${family.head_name}`}
                  className="shrink-0 w-12 h-12 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center"
                >
                  <Icon name="edit" />
                </button>
              )}
            </div>
          );
        })}

        {filtered.length === 0 && (
          <EmptyState
            icon="users"
            title={families.length === 0 ? 'لا توجد عائلات بعد' : 'لا توجد نتائج مطابقة'}
            hint={
              families.length === 0
                ? canEdit
                  ? 'اضغط "إضافة عائلة"، أو استورد العائلات من Excel من قسم "المزيد".'
                  : undefined
                : 'جرّب تغيير البحث أو الفلاتر.'
            }
          />
        )}
      </div>

      {canEdit && (
        <button
          type="button"
          onClick={openAdd}
          className="btn btn-primary fixed bottom-24 left-4 z-30 !min-h-[58px] !px-6 !rounded-2xl text-base shadow-xl"
        >
          <Icon name="plus" className="w-6 h-6" />
          إضافة عائلة
        </button>
      )}

      {toast && <Toast text={toast} />}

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
    </div>
  );
}
