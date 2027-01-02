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
  memberMatchesHealth,
  memberMatchesOrphan,
  type HealthFilter,
  type OrphanFilter,
  type Tri,
} from '../lib/familyFilters';
import { BACKUP_REMINDER_DAYS, daysSinceBackup } from '../lib/backup';
import { hasCondition, healthText, isCounted, isOrphan, needsGuardian, orphanLabel } from '../lib/people';
import { memberMatchesFilter } from '../lib/age';
import { calcAge, formatAge } from '../lib/age';
import { CATEGORY_LABELS, type AidCategory, type Family, type FamilyMember, type SyncQueueItem } from '../types/domain';
import { FamilyFormModal } from '../components/FamilyFormModal';
import { Icon } from '../components/Icon';
import { Chip, EmptyState, Modal, Toast } from '../components/ui';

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
  id,
  label,
  value,
  onChange,
  yes,
  no,
}: {
  id: string;
  label: string;
  value: Tri;
  onChange: (v: Tri) => void;
  yes: string;
  no: string;
}) {
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <select id={id} className="field" value={value} onChange={(e) => onChange(e.target.value as Tri)}>
        <option value="all">الكل</option>
        <option value="yes">{yes}</option>
        <option value="no">{no}</option>
      </select>
    </div>
  );
}

function FilterGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card p-4 space-y-3">
      <h3 className="font-extrabold text-slate-900">{title}</h3>
      {children}
    </section>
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

  const membersByFamily = useMemo(() => {
    const map = new Map<string, FamilyMember[]>();
    for (const m of members) map.set(m.family_id, [...(map.get(m.family_id) ?? []), m]);
    return map;
  }, [members]);

  // WHO matched the person-level filters (so the orphan is shown, not just the family's head)
  const ageFrom = filters.memberAgeFrom.trim() === '' ? null : Number(filters.memberAgeFrom);
  const ageTo = filters.memberAgeTo.trim() === '' ? null : Number(filters.memberAgeTo);
  const personRules = filters.orphans !== 'all' || filters.health !== 'all' || ageFrom !== null || ageTo !== null;
  const matchedMembers = useCallback(
    (family: Family): FamilyMember[] => {
      if (!personRules) return [];
      const all = membersByFamily.get(family.id) ?? [];
      return all.filter(isCounted).filter((m) => {
        if (filters.orphans !== 'all' && memberMatchesOrphan(m, filters.orphans, all, family)) return true;
        if (filters.health !== 'all' && memberMatchesHealth(m, filters.health)) return true;
        if ((ageFrom !== null || ageTo !== null) && memberMatchesFilter(m.birth_date, { mode: 'age', from: ageFrom, to: ageTo })) return true;
        return false;
      });
    },
    [personRules, membersByFamily, filters.orphans, filters.health, ageFrom, ageTo]
  );

  // per-family numbers shown as chips (only people currently living with the family)
  const info = useMemo(() => {
    const byFamily = new Map<string, FamilyMember[]>();
    for (const m of members) byFamily.set(m.family_id, [...(byFamily.get(m.family_id) ?? []), m]);
    const out = new Map<string, { orphans: number; noGuardian: number; conditions: number; incomplete: boolean }>();
    for (const f of families) {
      const list = byFamily.get(f.id) ?? [];
      const counted = list.filter(isCounted);
      out.set(f.id, {
        orphans: counted.filter(isOrphan).length,
        noGuardian: counted.filter((m) => needsGuardian(m, list, f)).length,
        conditions: counted.filter(hasCondition).length,
        incomplete: !f.national_id || counted.some((m) => !m.birth_date),
      });
    }
    return out;
  }, [families, members]);

  const stats = useMemo(() => {
    const active = families.filter((f) => f.status === 'active');
    const sum = (pick: (i: NonNullable<ReturnType<typeof info.get>>) => number) =>
      active.reduce((n, f) => n + pick(info.get(f.id) ?? { orphans: 0, noGuardian: 0, conditions: 0, incomplete: false }), 0);
    return {
      families: active.length,
      persons: active.reduce((n, f) => n + f.members_count, 0),
      orphans: sum((i) => i.orphans),
      noGuardian: sum((i) => i.noGuardian),
      conditions: sum((i) => i.conditions),
      noAid: active.filter((f) => !lastAid.has(f.id)).length,
      incomplete: active.filter((f) => info.get(f.id)?.incomplete).length,
      left: families.length - active.length,
    };
  }, [families, info, lastAid]);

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

  // ---- one-tap quick filters (each toggles one rule, the sheet has the detailed ones)
  const quick: Array<{ key: string; label: string; count: number; on: boolean; toggle: () => void }> = [
    {
      key: 'orphans',
      label: 'أيتام',
      count: stats.orphans,
      on: filters.orphans !== 'all',
      toggle: () => set('orphans', filters.orphans === 'all' ? 'any' : 'all'),
    },
    {
      key: 'health',
      label: 'حالات خاصة',
      count: stats.conditions,
      on: filters.health !== 'all',
      toggle: () => set('health', filters.health === 'all' ? 'any' : 'all'),
    },
    {
      key: 'noaid',
      label: 'بلا مساعدة',
      count: stats.noAid,
      on: filters.noAid,
      toggle: () => set('noAid', !filters.noAid),
    },
    {
      key: 'incomplete',
      label: 'بيانات ناقصة',
      count: stats.incomplete,
      on: filters.incomplete,
      toggle: () => set('incomplete', !filters.incomplete),
    },
    {
      key: 'left',
      label: 'المغادرة',
      count: stats.left,
      on: filters.status === 'left_camp',
      toggle: () => set('status', filters.status === 'left_camp' ? 'active' : 'left_camp'),
    },
  ];

  const alerts: Array<{ key: string; tone: 'red' | 'amber'; text: string; action: () => void }> = [];
  if (stats.noGuardian > 0) {
    alerts.push({
      key: 'guardian',
      tone: 'red',
      text: `${stats.noGuardian} يتيم أبوين بلا كفيل مسجل`,
      action: () => setFilters({ ...DEFAULT_FILTERS, orphans: 'no_guardian' }),
    });
  }
  if (stuck.length > 0) {
    alerts.push({ key: 'stuck', tone: 'red', text: `تعذّرت مزامنة ${stuck.length} عملية`, action: onOpenMore });
  }
  if (backupLate) {
    alerts.push({
      key: 'backup',
      tone: 'amber',
      text: backupDays === null ? 'لم تأخذ نسخة احتياطية بعد' : `مرّ ${backupDays} يوماً على آخر نسخة احتياطية`,
      action: onOpenMore,
    });
  }

  return (
    <div className="px-4 py-4 space-y-3.5 pb-8">
      {/* ---- compact summary ---- */}
      <div className="card px-2 py-3 grid grid-cols-4 divide-x divide-x-reverse divide-slate-200">
        {[
          { n: stats.families, l: 'عائلة' },
          { n: stats.persons, l: 'فرد' },
          { n: stats.orphans, l: 'يتيم' },
          { n: stats.conditions, l: 'حالة خاصة' },
        ].map((s) => (
          <div key={s.l} className="text-center">
            <div className="text-xl font-extrabold text-emerald-800 leading-none">{s.n}</div>
            <div className="text-[0.7rem] font-bold text-slate-500 mt-1.5">{s.l}</div>
          </div>
        ))}
      </div>

      {alerts.length > 0 && (
        <div className="space-y-1.5">
          {alerts.map((a) => (
            <button
              key={a.key}
              type="button"
              onClick={a.action}
              className={`w-full flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-right text-sm font-bold ${
                a.tone === 'red'
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-saffron-50 border-saffron-300 text-saffron-700'
              }`}
            >
              <Icon name={a.key === 'backup' ? 'database' : 'alert'} className="w-5 h-5 shrink-0" />
              <span className="flex-1">{a.text}</span>
              <Icon name="chevronLeft" className="w-4 h-4 opacity-60" />
            </button>
          ))}
        </div>
      )}

      {/* ---- search + filters ---- */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Icon name="search" className="w-5 h-5 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={filters.query}
            onChange={(e) => set('query', e.target.value)}
            placeholder="ابحث عن عائلة أو فرد..."
            aria-label="بحث"
            className="field !pr-11"
          />
        </div>
        <button
          type="button"
          onClick={() => setShowFilters(true)}
          aria-label="فلترة متقدمة"
          className={`btn relative !px-4 ${activeFilterCount ? 'btn-primary' : 'btn-soft'}`}
        >
          <Icon name="filter" className="w-5 h-5" />
          <span className="hidden min-[400px]:inline">فلترة</span>
          {activeFilterCount > 0 && (
            <span className="absolute -top-2 -left-2 w-6 h-6 rounded-full bg-saffron-500 text-slate-900 text-xs font-extrabold flex items-center justify-center">
              {activeFilterCount}
            </span>
          )}
        </button>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1" role="group" aria-label="فلاتر سريعة">
        {quick.map((q) => (
          <button
            key={q.key}
            type="button"
            aria-pressed={q.on}
            onClick={q.toggle}
            className={`btn !min-h-[40px] !px-3.5 text-sm shrink-0 ${q.on ? 'btn-primary' : 'btn-soft'}`}
          >
            {q.label}
            <span className={`text-xs font-extrabold px-1.5 py-0.5 rounded-full ${q.on ? 'bg-white/20' : 'bg-slate-100 text-slate-600'}`}>
              {q.count}
            </span>
          </button>
        ))}
        {activeFilterCount > 0 && (
          <button
            type="button"
            onClick={() => setFilters(DEFAULT_FILTERS)}
            className="btn !min-h-[40px] !px-3.5 text-sm shrink-0 bg-red-50 text-red-700"
          >
            <Icon name="x" className="w-4 h-4" />
            مسح الفلاتر
          </button>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 pt-1">
        <h2 className="text-sm font-extrabold text-slate-700">
          {filtered.length === families.length ? `كل العائلات (${families.length})` : `النتائج: ${filtered.length} من ${families.length}`}
        </h2>
        <button type="button" disabled={exporting || filtered.length === 0} onClick={() => void handleExport()} className="btn btn-soft !min-h-[40px] text-sm">
          <Icon name="download" className="w-4.5 h-4.5" />
          {exporting ? 'جاري...' : 'تصدير Excel'}
        </button>
      </div>

      <div className="space-y-2.5">
        {filtered.map((family) => {
          const aid = lastAid.get(family.id);
          const fi = info.get(family.id);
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
                    {(fi?.orphans ?? 0) > 0 && <Chip tone="blue" icon="heart">أيتام: {fi?.orphans}</Chip>}
                    {(fi?.conditions ?? 0) > 0 && <Chip tone="amber" icon="alert">حالات خاصة: {fi?.conditions}</Chip>}
                    {(fi?.noGuardian ?? 0) > 0 && <Chip tone="red" icon="alert">يتيم بلا كفيل</Chip>}
                    {aid ? (
                      <Chip tone="green" icon="box">{aid.type} {daysAgoLabel(aid.date)}</Chip>
                    ) : (
                      <Chip icon="box">بلا مساعدة مسجلة</Chip>
                    )}
                  </span>
                  {personRules && (
                    <span className="block mt-2 space-y-1">
                      {matchedMembers(family).map((m) => (
                        <span key={m.id} className="block rounded-lg bg-sky-50 px-2.5 py-1.5 text-xs font-bold text-sky-900 leading-5">
                          {m.full_name}
                          <span className="font-semibold text-sky-800">
                            {m.birth_date ? ` • ${formatAge(calcAge(m.birth_date))}` : ''}
                            {isOrphan(m) ? ` • ${orphanLabel(m.orphan_status ?? 'none', m.relation)}` : ''}
                            {hasCondition(m) ? ` • ${healthText(m)}` : ''}
                          </span>
                        </span>
                      ))}
                    </span>
                  )}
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
                  ? 'اضغط زر "+" لإضافة عائلة، أو استورد العائلات من Excel من قسم "المزيد".'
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
          aria-label="إضافة عائلة"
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

      {showFilters && (
        <Modal title="فلترة العائلات" onClose={() => setShowFilters(false)}>
          <div className="space-y-3">
            <FilterGroup title="السكن">
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="label" htmlFor="f-res">السكن الأصلي</label>
                  <input id="f-res" className="field" value={filters.residence} onChange={(e) => set('residence', e.target.value)} placeholder="مثال: الشجاعية" />
                </div>
                <div className="col-span-2">
                  <label className="label" htmlFor="f-tent">رقم الخيمة</label>
                  <input id="f-tent" className="field" value={filters.tent} onChange={(e) => set('tent', e.target.value)} placeholder="مثال: A-" />
                </div>
              </div>
            </FilterGroup>

            <FilterGroup title="بيانات الأسرة">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="f-min">أفراد من</label>
                  <input id="f-min" type="number" inputMode="numeric" className="field" value={filters.membersMin} onChange={(e) => set('membersMin', e.target.value)} />
                </div>
                <div>
                  <label className="label" htmlFor="f-max">إلى</label>
                  <input id="f-max" type="number" inputMode="numeric" className="field" value={filters.membersMax} onChange={(e) => set('membersMax', e.target.value)} />
                </div>
                <TriSelect id="f-phone" label="رقم الجوال" value={filters.hasPhone} onChange={(v) => set('hasPhone', v)} yes="لديها جوال" no="بلا جوال" />
                <TriSelect id="f-nid" label="رقم الهوية" value={filters.hasNationalId} onChange={(v) => set('hasNationalId', v)} yes="مسجلة" no="ناقصة" />
                <div className="col-span-2">
                  <TriSelect id="f-complete" label="بيانات الأفراد" value={filters.membersComplete} onChange={(v) => set('membersComplete', v)} yes="مكتملة (بتواريخ ميلاد)" no="ناقصة" />
                </div>
              </div>
            </FilterGroup>

            <FilterGroup title="الأفراد والحالات">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="f-age-from">فيها فرد عمره من</label>
                  <input id="f-age-from" type="number" inputMode="numeric" className="field" value={filters.memberAgeFrom} onChange={(e) => set('memberAgeFrom', e.target.value)} placeholder="اختياري" />
                </div>
                <div>
                  <label className="label" htmlFor="f-age-to">إلى (سنة)</label>
                  <input id="f-age-to" type="number" inputMode="numeric" className="field" value={filters.memberAgeTo} onChange={(e) => set('memberAgeTo', e.target.value)} placeholder="اختياري" />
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
                <div className="col-span-2">
                  <label className="label" htmlFor="f-health">الحالة الصحية</label>
                  <select id="f-health" className="field" value={filters.health} onChange={(e) => set('health', e.target.value as HealthFilter)}>
                    <option value="all">الكل</option>
                    <option value="any">فيها فرد بحالة خاصة أو مرض</option>
                    <option value="chronic">فيها مرض مزمن</option>
                    <option value="disability">فيها إعاقة</option>
                    <option value="special">فيها حالة خاصة</option>
                  </select>
                </div>
              </div>
            </FilterGroup>

            <FilterGroup title="المساعدات">
              <div className="grid grid-cols-2 gap-3">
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
            </FilterGroup>
          </div>

          <div className="sticky bottom-0 -mx-5 -mb-5 mt-4 px-5 pt-3 pb-4 bg-slate-50/95 backdrop-blur border-t border-slate-200 flex gap-2">
            <button type="button" className="btn btn-soft !min-h-[54px]" onClick={() => setFilters({ ...DEFAULT_FILTERS, status: filters.status })}>
              إعادة ضبط
            </button>
            <button type="button" className="btn btn-primary flex-1 !min-h-[54px] text-base" onClick={() => setShowFilters(false)}>
              عرض النتائج ({filtered.length})
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
