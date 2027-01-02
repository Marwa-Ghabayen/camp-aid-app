import { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { db } from '../db/dexie';
import {
  calcAge,
  formatAge,
  memberMatchesFilter,
  type AgeFilter,
  type AgeFilterMode,
} from '../lib/age';
import { downloadWorkbook, exportDateStamp } from '../lib/exportExcel';
import {
  HEALTH_LABELS,
  RELATION_LABELS,
  guardianOf,
  hasCondition,
  healthText,
  isCounted,
  isOrphan,
  memberStatusLabel,
  needsGuardian,
  orphanLabel,
} from '../lib/people';
import { normalizeDigits } from '../lib/digits';
import { memberMatchesHealth, memberMatchesOrphan, type HealthFilter, type OrphanFilter } from '../lib/familyFilters';
import type { Family, FamilyMember } from '../types/domain';
import { Icon } from '../components/Icon';
import { Chip, ChipGroup, Collapsible, EmptyState, Tabs } from '../components/ui';

type Kind = 'any' | 'exact' | 'between' | 'min' | 'max';

const KINDS: Array<{ key: Kind; label: string }> = [
  { key: 'any', label: 'كل الأعمار' },
  { key: 'exact', label: 'قيمة محددة' },
  { key: 'between', label: 'بين قيمتين' },
  { key: 'min', label: 'أكبر من أو يساوي' },
  { key: 'max', label: 'أصغر من أو يساوي' },
];

const ORPHAN_OPTIONS: Array<{ key: OrphanFilter; label: string }> = [
  { key: 'all', label: 'الكل' },
  { key: 'any', label: 'أي يتيم' },
  { key: 'father', label: 'يتيم الأب' },
  { key: 'mother', label: 'يتيم الأم' },
  { key: 'both', label: 'يتيم الأبوين' },
  { key: 'no_guardian', label: 'بلا كفيل' },
];

const HEALTH_OPTIONS: Array<{ key: HealthFilter; label: string }> = [
  { key: 'all', label: 'الكل' },
  { key: 'any', label: 'أي حالة' },
  { key: 'chronic', label: 'مرض مزمن' },
  { key: 'disability', label: 'إعاقة' },
  { key: 'special', label: 'حالة خاصة' },
];

const PRESETS: Array<{ label: string; from: number; to: number | null }> = [
  { label: 'رضّع (0-1)', from: 0, to: 1 },
  { label: '2 - 5 سنوات', from: 2, to: 5 },
  { label: '1 - 10 سنوات', from: 1, to: 10 },
  { label: '6 - 12 سنة', from: 6, to: 12 },
  { label: '13 - 17 سنة', from: 13, to: 17 },
  { label: '60 فأكثر', from: 60, to: null },
];

function toNumber(value: string): number | null {
  const t = normalizeDigits(value).trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function describeAge(mode: AgeFilterMode, kind: Kind, a: number | null, b: number | null): string {
  const year = mode === 'birthYear';
  if (kind === 'any') return 'كل الأعمار';
  if (kind === 'exact' && a != null) return year ? `مواليد سنة ${a} فقط` : `عمر ${a} سنة بالضبط`;
  if (kind === 'between' && a != null && b != null) return year ? `مواليد من ${a} إلى ${b}` : `من ${a} إلى ${b} سنة`;
  if (kind === 'min' && a != null) return year ? `مواليد ${a} وما بعد` : `عمر ${a} سنة فأكثر`;
  if (kind === 'max' && a != null) return year ? `مواليد ${a} وما قبل` : `عمر ${a} سنة فأقل`;
  return 'اكتب القيمة';
}

export function AgeFilterPage() {
  const [families, setFamilies] = useState<Family[]>([]);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [mode, setMode] = useState<AgeFilterMode>('age');
  const [kind, setKind] = useState<Kind>('between');
  const [a, setA] = useState('1');
  const [b, setB] = useState('10');
  const [orphan, setOrphan] = useState<OrphanFilter>('all');
  const [health, setHealth] = useState<HealthFilter>('all');
  const [onlyActive, setOnlyActive] = useState(true);
  const [includeAbsent, setIncludeAbsent] = useState(false);
  const [view, setView] = useState<'people' | 'families'>('people');
  const [exporting, setExporting] = useState(false);
  const [open, setOpen] = useState({ age: true, orphan: false, health: false, opts: false });

  useEffect(() => {
    const s1 = liveQuery(() => db.families.toArray()).subscribe({ next: setFamilies });
    const s2 = liveQuery(() => db.members.toArray()).subscribe({ next: setMembers });
    return () => {
      s1.unsubscribe();
      s2.unsubscribe();
    };
  }, []);

  const numA = toNumber(a);
  const numB = toNumber(b);

  const filter: AgeFilter | null = useMemo(() => {
    if (kind === 'any') return null;
    if (kind === 'exact') return numA == null ? null : { mode, from: numA, to: numA };
    if (kind === 'between') return numA == null && numB == null ? null : { mode, from: numA, to: numB };
    if (kind === 'min') return numA == null ? null : { mode, from: numA, to: null };
    return numA == null ? null : { mode, from: null, to: numA };
  }, [kind, mode, numA, numB]);

  const familyById = useMemo(() => new Map(families.map((f) => [f.id, f])), [families]);

  const membersByFamily = useMemo(() => {
    const map = new Map<string, FamilyMember[]>();
    for (const m of members) map.set(m.family_id, [...(map.get(m.family_id) ?? []), m]);
    return map;
  }, [members]);

  const scoped = useMemo(
    () =>
      members.filter((m) => {
        const f = familyById.get(m.family_id);
        if (!f) return false;
        if (onlyActive && f.status !== 'active') return false;
        if (!includeAbsent && !isCounted(m)) return false;
        return true;
      }),
    [members, familyById, onlyActive, includeAbsent]
  );

  const withoutBirth = scoped.filter((m) => !m.birth_date).length;
  const anyRule = filter !== null || orphan !== 'all' || health !== 'all';

  const matches = useMemo(() => {
    if (!anyRule) return [];
    const today = new Date();
    return scoped
      .filter((m) => {
        if (filter && !memberMatchesFilter(m.birth_date, filter, today)) return false;
        if (!memberMatchesHealth(m, health)) return false;
        const fam = familyById.get(m.family_id);
        return fam ? memberMatchesOrphan(m, orphan, membersByFamily.get(m.family_id) ?? [], fam) : false;
      })
      .sort((x, y) => {
        const fx = familyById.get(x.family_id)?.family_number ?? 0;
        const fy = familyById.get(y.family_id)?.family_number ?? 0;
        return fx - fy || (x.birth_date ?? '').localeCompare(y.birth_date ?? '');
      });
  }, [scoped, filter, orphan, health, anyRule, familyById, membersByFamily]);

  const perFamily = useMemo(() => {
    const map = new Map<string, FamilyMember[]>();
    for (const m of matches) map.set(m.family_id, [...(map.get(m.family_id) ?? []), m]);
    return [...map.entries()]
      .map(([familyId, list]) => ({ family: familyById.get(familyId)!, list }))
      .filter((x) => x.family)
      .sort((p, q) => p.family.family_number - q.family.family_number);
  }, [matches, familyById]);

  const ageSummary = describeAge(mode, kind, numA, kind === 'between' ? numB : null);
  const orphanSummary = ORPHAN_OPTIONS.find((o) => o.key === orphan)?.label ?? '';
  const healthSummary = HEALTH_OPTIONS.find((o) => o.key === health)?.label ?? '';
  const activeParts = [
    kind !== 'any' ? ageSummary : null,
    orphan !== 'all' ? orphanSummary : null,
    health !== 'all' ? healthSummary : null,
  ].filter(Boolean) as string[];

  async function handleExport() {
    setExporting(true);
    try {
      await downloadWorkbook(`filter-${exportDateStamp()}`, [
        {
          name: 'الأفراد المطابقون',
          header: ['رقم العائلة', 'رب الأسرة', 'الخيمة', 'الجوال', 'صلة القرابة', 'اسم الفرد', 'رقم هوية الفرد', 'تاريخ الميلاد', 'العمر', 'حالة اليتم', 'الكفيل', 'جوال الكفيل', 'الحالة الصحية', 'تفاصيل الحالة'],
          widths: [11, 24, 10, 14, 12, 26, 14, 14, 16, 16, 22, 14, 16, 22],
          rows: matches.map((m) => {
            const f = familyById.get(m.family_id)!;
            const g = isOrphan(m) ? guardianOf(m, membersByFamily.get(m.family_id) ?? [], f) : null;
            return [
              f.family_number,
              f.head_name,
              f.tent_number,
              f.phone ?? '',
              m.relation ? RELATION_LABELS[m.relation] : '',
              m.full_name,
              m.national_id ?? '',
              m.birth_date ?? '',
              formatAge(calcAge(m.birth_date)),
              isOrphan(m) ? orphanLabel(m.orphan_status ?? 'none', m.relation) : '',
              g ? (g.kind === 'head' ? 'رب الأسرة' : g.name) : m.orphan_status === 'both' ? 'بلا كفيل' : '',
              g?.kind === 'external' ? (g.phone ?? '') : '',
              hasCondition(m) ? HEALTH_LABELS[m.health_status ?? 'none'] : '',
              m.health_note ?? '',
            ];
          }),
        },
        {
          name: 'ملخص العائلات',
          header: ['رقم العائلة', 'رب الأسرة', 'الخيمة', 'الجوال', 'عدد المستفيدين', 'الأسماء'],
          widths: [11, 24, 10, 14, 14, 50],
          rows: perFamily.map(({ family, list }) => [
            family.family_number,
            family.head_name,
            family.tent_number,
            family.phone ?? '',
            list.length,
            list.map((m) => m.full_name).join('، '),
          ]),
        },
      ]);
    } finally {
      setExporting(false);
    }
  }

  const unitLabel = mode === 'age' ? 'العمر (سنوات)' : 'سنة الميلاد';
  const toggle = (k: keyof typeof open) => setOpen((o) => ({ ...o, [k]: !o[k] }));

  return (
    <div className="px-4 py-4 space-y-3.5">
      <div>
        <h2 className="text-xl font-extrabold">فلترة الأفراد</h2>
        <p className="text-sm text-slate-600 mt-1 leading-6">
          اختر الفئة المطلوبة (عمر، يتم، مرض...) وستظهر الأسماء مع عائلاتها فوراً.
        </p>
      </div>

      {/* ---- sticky result bar ---- */}
      <div className="sticky top-2 z-20 card p-3 !bg-emerald-700 !border-emerald-700 text-white shadow-lg">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-extrabold leading-none">{matches.length}</span>
              <span className="text-sm text-white/85">فرد من {perFamily.length} عائلة</span>
            </div>
            <div className="text-xs text-white/75 mt-1 truncate">
              {activeParts.length > 0 ? activeParts.join(' • ') : 'لم تحدد فلتراً بعد'}
            </div>
          </div>
          <button
            type="button"
            disabled={exporting || matches.length === 0}
            onClick={() => void handleExport()}
            className="btn bg-white text-emerald-800 shrink-0"
          >
            <Icon name="download" className="w-5 h-5" />
            {exporting ? '...' : 'تصدير'}
          </button>
        </div>
      </div>

      {/* ---- age ---- */}
      <Collapsible title="العمر أو سنة الميلاد" summary={ageSummary} open={open.age} onToggle={() => toggle('age')}>
        <Tabs
          value={mode}
          onChange={(m) => {
            setMode(m);
            setA('');
            setB('');
          }}
          items={[
            { key: 'age', label: 'حسب العمر' },
            { key: 'birthYear', label: 'حسب سنة الميلاد' },
          ]}
        />
        <ChipGroup value={kind} onChange={setKind} options={KINDS} />
        {kind !== 'any' && (
          <div className={`grid gap-3 ${kind === 'between' ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <div>
              <label className="label" htmlFor="age-a">{kind === 'between' ? `من (${unitLabel})` : unitLabel}</label>
              <input
                id="age-a"
                type="number"
                inputMode="numeric"
                className="field text-lg font-bold"
                value={a}
                onChange={(e) => setA(e.target.value)}
                placeholder={mode === 'age' ? '1' : '1990'}
              />
            </div>
            {kind === 'between' && (
              <div>
                <label className="label" htmlFor="age-b">إلى ({unitLabel})</label>
                <input
                  id="age-b"
                  type="number"
                  inputMode="numeric"
                  className="field text-lg font-bold"
                  value={b}
                  onChange={(e) => setB(e.target.value)}
                  placeholder={mode === 'age' ? '10' : '2000'}
                />
              </div>
            )}
          </div>
        )}
        {mode === 'age' && (
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  if (p.to == null) {
                    setKind('min');
                    setA(String(p.from));
                  } else {
                    setKind('between');
                    setA(String(p.from));
                    setB(String(p.to));
                  }
                }}
                className="chip bg-slate-100 text-slate-700 border border-slate-200 !min-h-[38px] !px-3.5"
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
      </Collapsible>

      {/* ---- orphans ---- */}
      <Collapsible title="اليتم" summary={orphanSummary} open={open.orphan} onToggle={() => toggle('orphan')}>
        <ChipGroup value={orphan} onChange={setOrphan} options={ORPHAN_OPTIONS} />
      </Collapsible>

      {/* ---- health ---- */}
      <Collapsible title="مرض مزمن أو حالة خاصة" summary={healthSummary} open={open.health} onToggle={() => toggle('health')}>
        <ChipGroup value={health} onChange={setHealth} options={HEALTH_OPTIONS} />
      </Collapsible>

      <Collapsible
        title="خيارات"
        summary={`${onlyActive ? 'المقيمة فقط' : 'كل العائلات'}${includeAbsent ? ' • مع الغائبين' : ''}`}
        open={open.opts}
        onToggle={() => toggle('opts')}
      >
        <label className="flex items-center gap-2.5 text-sm font-bold">
          <input type="checkbox" className="w-5 h-5 accent-emerald-700" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} />
          العائلات المقيمة في المخيم فقط
        </label>
        <label className="flex items-center gap-2.5 text-sm font-bold">
          <input type="checkbox" className="w-5 h-5 accent-emerald-700" checked={includeAbsent} onChange={(e) => setIncludeAbsent(e.target.checked)} />
          تضمين المتوفين والمطلقين والمسافرين
        </label>
      </Collapsible>

      {withoutBirth > 0 && filter && (
        <p className="text-xs text-saffron-700 font-semibold leading-5">
          تنبيه: {withoutBirth} فرداً بلا تاريخ ميلاد ولم يُحتسبوا في فلتر العمر. أكمل بياناتهم من "تعديل" العائلة.
        </p>
      )}

      {/* ---- results ---- */}
      <Tabs
        value={view}
        onChange={setView}
        items={[
          { key: 'people', label: 'قائمة الأفراد' },
          { key: 'families', label: 'حسب العائلة' },
        ]}
      />

      {matches.length === 0 ? (
        <EmptyState
          icon="filter"
          title={anyRule ? 'لا توجد نتائج مطابقة' : 'اختر فلتراً لتظهر النتائج'}
          hint={anyRule ? 'جرّب تغيير القيمة.' : members.length === 0 ? 'لا توجد بيانات أفراد بعد. أضفهم من نموذج العائلة.' : undefined}
        />
      ) : view === 'people' ? (
        <div className="space-y-2">
          {matches.map((m) => {
            const f = familyById.get(m.family_id)!;
            const list = membersByFamily.get(m.family_id) ?? [];
            const g = isOrphan(m) ? guardianOf(m, list, f) : null;
            return (
              <div key={m.id} className="card p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-extrabold truncate">{m.full_name}</div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {m.relation ? `${RELATION_LABELS[m.relation]} • ` : ''}
                      <span dir="ltr">{m.birth_date ?? '—'}</span> • {formatAge(calcAge(m.birth_date))}
                    </div>
                  </div>
                  {!isCounted(m) && <Chip tone="gray">{memberStatusLabel(m.member_status ?? 'with_family', m.relation)}</Chip>}
                </div>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {isOrphan(m) && <Chip tone="blue" icon="heart">{orphanLabel(m.orphan_status ?? 'none', m.relation)}</Chip>}
                  {g && (
                    <Chip tone="green" icon="shield">
                      الكفيل: {g.name}{g.kind === 'head' ? ' (رب الأسرة)' : ''}
                      {g.kind === 'external' && g.phone ? ` ${g.phone}` : ''}
                    </Chip>
                  )}
                  {needsGuardian(m, list, f) && <Chip tone="red" icon="alert">بلا كفيل</Chip>}
                  {hasCondition(m) && <Chip tone="amber" icon="alert">{healthText(m)}</Chip>}
                  <Chip icon="users">العائلة: #{f.family_number} {f.head_name}</Chip>
                  <Chip icon="tent">خيمة {f.tent_number}</Chip>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2">
          {perFamily.map(({ family, list }) => (
            <div key={family.id} className="card p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="font-extrabold truncate">#{family.family_number} {family.head_name}</div>
                <Chip tone="green">{list.length}</Chip>
              </div>
              <div className="text-xs text-slate-600 mt-1">خيمة {family.tent_number}</div>
              <div className="text-sm mt-1.5 leading-6">{list.map((m) => m.full_name).join('، ')}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
