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
import type { Family, FamilyMember } from '../types/domain';

interface AgeFilterPageProps {
  onBack: () => void;
}

const PRESETS: Array<{ label: string; from: number; to: number }> = [
  { label: 'رضّع (0-1)', from: 0, to: 1 },
  { label: '2 - 5 سنوات', from: 2, to: 5 },
  { label: '1 - 10 سنوات', from: 1, to: 10 },
  { label: '6 - 12 سنة', from: 6, to: 12 },
  { label: '13 - 17 سنة', from: 13, to: 17 },
  { label: '60 فأكثر', from: 60, to: 120 },
];

function toNumber(value: string): number | null {
  const n = Number(value.trim());
  return value.trim() === '' || !Number.isFinite(n) ? null : Math.trunc(n);
}

export function AgeFilterPage({ onBack }: AgeFilterPageProps) {
  const [families, setFamilies] = useState<Family[]>([]);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [mode, setMode] = useState<AgeFilterMode>('age');
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState('10');
  const [onlyActive, setOnlyActive] = useState(true);
  const [view, setView] = useState<'people' | 'families'>('people');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const a = liveQuery(() => db.families.toArray()).subscribe({ next: setFamilies });
    const b = liveQuery(() => db.members.toArray()).subscribe({ next: setMembers });
    return () => {
      a.unsubscribe();
      b.unsubscribe();
    };
  }, []);

  const filter: AgeFilter = useMemo(
    () => ({ mode, from: toNumber(from), to: toNumber(to) }),
    [mode, from, to]
  );

  const familyById = useMemo(() => new Map(families.map((f) => [f.id, f])), [families]);

  const scopedMembers = useMemo(
    () =>
      members.filter((m) => {
        const f = familyById.get(m.family_id);
        return f ? !onlyActive || f.status === 'active' : false;
      }),
    [members, familyById, onlyActive]
  );

  const withoutBirth = scopedMembers.filter((m) => !m.birth_date).length;

  const matches = useMemo(() => {
    const today = new Date();
    return scopedMembers
      .filter((m) => memberMatchesFilter(m.birth_date, filter, today))
      .sort((a, b) => {
        const fa = familyById.get(a.family_id)?.family_number ?? 0;
        const fb = familyById.get(b.family_id)?.family_number ?? 0;
        return fa - fb || (a.birth_date ?? '').localeCompare(b.birth_date ?? '');
      });
  }, [scopedMembers, filter, familyById]);

  const perFamily = useMemo(() => {
    const map = new Map<string, FamilyMember[]>();
    for (const m of matches) map.set(m.family_id, [...(map.get(m.family_id) ?? []), m]);
    return [...map.entries()]
      .map(([familyId, list]) => ({ family: familyById.get(familyId)!, list }))
      .filter((x) => x.family)
      .sort((a, b) => a.family.family_number - b.family.family_number);
  }, [matches, familyById]);

  async function handleExport() {
    setExporting(true);
    try {
      await downloadWorkbook(`filter-${exportDateStamp()}`, [
        {
          name: 'الأفراد المطابقون',
          header: ['رقم العائلة', 'رب الأسرة', 'الخيمة', 'الجوال', 'اسم الفرد', 'رقم هوية الفرد', 'تاريخ الميلاد', 'العمر'],
          widths: [11, 24, 10, 14, 26, 14, 14, 16],
          rows: matches.map((m) => {
            const f = familyById.get(m.family_id)!;
            return [
              f.family_number,
              f.head_name,
              f.tent_number,
              f.phone ?? '',
              m.full_name,
              m.national_id ?? '',
              m.birth_date ?? '',
              formatAge(calcAge(m.birth_date)),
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

  const label = mode === 'age' ? 'العمر (بالسنوات)' : 'سنة الميلاد';

  return (
    <div dir="rtl" className="min-h-screen bg-slate-100 p-4 pb-16">
      <div className="max-w-3xl mx-auto space-y-4">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[48px] px-4 rounded-xl bg-white border border-slate-300 font-semibold"
          >
            ← العودة إلى العائلات
          </button>
          <button
            type="button"
            disabled={exporting || matches.length === 0}
            onClick={() => void handleExport()}
            className="min-h-[48px] px-4 rounded-xl bg-emerald-700 text-white font-semibold disabled:opacity-50"
          >
            {exporting ? 'جاري التجهيز...' : 'تصدير النتيجة Excel'}
          </button>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-4">
          <h1 className="text-xl font-bold">فلترة الأفراد حسب العمر</h1>
          <p className="text-sm text-slate-600 leading-6">
            مفيد عند وصول كسوة أو ألعاب أو حليب لفئة عمرية. يُحسب العمر بالسنوات الكاملة، فمن عمره
            10 سنوات و11 شهراً يُحسب 10.
          </p>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setMode('age')}
              className={`flex-1 min-h-[48px] rounded-xl font-semibold border ${
                mode === 'age' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-300'
              }`}
            >
              حسب العمر
            </button>
            <button
              type="button"
              onClick={() => setMode('birthYear')}
              className={`flex-1 min-h-[48px] rounded-xl font-semibold border ${
                mode === 'birthYear' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-300'
              }`}
            >
              حسب سنة الميلاد
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-semibold mb-1">من ({label})</label>
              <input
                type="number"
                inputMode="numeric"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                placeholder={mode === 'age' ? '1' : '2010'}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold mb-1">إلى ({label})</label>
              <input
                type="number"
                inputMode="numeric"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder={mode === 'age' ? '10' : '2014'}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300"
              />
            </div>
          </div>

          {mode === 'age' && (
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setFrom(String(p.from));
                    setTo(String(p.to));
                  }}
                  className="min-h-[40px] px-3 rounded-full bg-slate-100 border border-slate-200 text-sm font-semibold"
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}

          <label className="flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={onlyActive}
              onChange={(e) => setOnlyActive(e.target.checked)}
              className="w-5 h-5"
            />
            العائلات المقيمة في المخيم فقط
          </label>
        </div>

        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-emerald-950">
          <p className="text-lg font-bold">
            النتيجة: {matches.length} فرد من {perFamily.length} عائلة
          </p>
          {withoutBirth > 0 && (
            <p className="text-sm mt-1 text-amber-800">
              تنبيه: {withoutBirth} فرداً بلا تاريخ ميلاد ولم يُحتسبوا. أكمل بياناتهم من "تعديل" العائلة.
            </p>
          )}
          {members.length === 0 && (
            <p className="text-sm mt-1 text-amber-800">
              لا توجد بيانات أفراد بعد. أضفهم من نموذج العائلة أو استوردهم من ملف CSV.
            </p>
          )}
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setView('people')}
            className={`flex-1 min-h-[44px] rounded-xl font-semibold border ${
              view === 'people' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-300'
            }`}
          >
            قائمة الأفراد
          </button>
          <button
            type="button"
            onClick={() => setView('families')}
            className={`flex-1 min-h-[44px] rounded-xl font-semibold border ${
              view === 'families' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-300'
            }`}
          >
            حسب العائلة
          </button>
        </div>

        <div className="bg-white rounded-2xl p-3 border border-slate-200 overflow-x-auto">
          {matches.length === 0 ? (
            <p className="p-4 text-center text-slate-500 text-sm">لا توجد نتائج مطابقة.</p>
          ) : view === 'people' ? (
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-100">
                <tr>
                  <th className="p-2">الفرد</th>
                  <th className="p-2">العمر</th>
                  <th className="p-2">الميلاد</th>
                  <th className="p-2">العائلة</th>
                  <th className="p-2">الخيمة</th>
                </tr>
              </thead>
              <tbody>
                {matches.map((m) => {
                  const f = familyById.get(m.family_id)!;
                  return (
                    <tr key={m.id} className="border-t">
                      <td className="p-2 font-semibold">{m.full_name}</td>
                      <td className="p-2">{formatAge(calcAge(m.birth_date))}</td>
                      <td className="p-2" dir="ltr">{m.birth_date}</td>
                      <td className="p-2">#{f.family_number} {f.head_name}</td>
                      <td className="p-2">{f.tent_number}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-100">
                <tr>
                  <th className="p-2">العائلة</th>
                  <th className="p-2">الخيمة</th>
                  <th className="p-2">العدد</th>
                  <th className="p-2">الأسماء</th>
                </tr>
              </thead>
              <tbody>
                {perFamily.map(({ family, list }) => (
                  <tr key={family.id} className="border-t align-top">
                    <td className="p-2 font-semibold">#{family.family_number} {family.head_name}</td>
                    <td className="p-2">{family.tent_number}</td>
                    <td className="p-2 font-bold">{list.length}</td>
                    <td className="p-2">{list.map((m) => m.full_name).join('، ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
