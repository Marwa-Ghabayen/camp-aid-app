import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { liveQuery } from 'dexie';
import { db } from '../db/dexie';
import { todayIso } from '../lib/age';
import { TARGET_LABELS, isPersonTarget, targetLabel } from '../lib/aidTargets';
import { saveAidItem } from '../lib/repository';
import {
  CATEGORY_LABELS,
  type AidCategory,
  type AidItem,
  type AidTarget,
  type Distribution,
  type DistributionMode,
} from '../types/domain';
import { DistributionView } from '../components/DistributionView';
import { Icon } from '../components/Icon';
import { Chip, EmptyState, Modal, Tabs } from '../components/ui';

interface AidPageProps {
  canEdit: boolean;
  userId: string;
}

const CATEGORIES = Object.keys(CATEGORY_LABELS) as AidCategory[];
const TARGETS = Object.keys(TARGET_LABELS) as AidTarget[];
const QUICK_NOTE = 'تسجيل سريع من صفحة العائلة';

function BatchFormModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<AidCategory>('food');
  const [target, setTarget] = useState<AidTarget>('families');
  const [ageFrom, setAgeFrom] = useState('');
  const [ageTo, setAgeTo] = useState('');
  const [total, setTotal] = useState('');
  const [unit, setUnit] = useState('طرد');
  const [perFamily, setPerFamily] = useState('1');
  const [mode, setMode] = useState<DistributionMode>('equal');
  const [donor, setDonor] = useState('');
  const [date, setDate] = useState(todayIso());
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const person = isPersonTarget({ target });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const totalQty = Number(total);
    const perQty = Number(perFamily);
    if (!name.trim()) return setError('اكتب اسم الدفعة، مثل: طرود غذائية - كانون الأول.');
    if (!Number.isFinite(totalQty) || totalQty <= 0) return setError('اكتب إجمالي الكمية الواصلة (أكبر من صفر).');
    if (!Number.isFinite(perQty) || perQty <= 0) return setError(`اكتب كمية كل ${person ? 'مستفيد' : 'عائلة'} (أكبر من صفر).`);
    const from = ageFrom.trim() === '' ? null : Math.trunc(Number(ageFrom));
    const to = ageTo.trim() === '' ? null : Math.trunc(Number(ageTo));
    if (target === 'age' && from === null && to === null) return setError('حدّد العمر "من" أو "إلى" للفئة العمرية.');
    if ((from !== null && !Number.isFinite(from)) || (to !== null && !Number.isFinite(to))) return setError('العمر غير صحيح.');
    setSaving(true);
    try {
      const item = await saveAidItem({
        name,
        category,
        total_quantity: totalQty,
        unit,
        received_date: date,
        donor: donor || null,
        distribution_mode: person ? 'equal' : mode,
        per_family_quantity: perQty,
        notes: notes || null,
        target,
        target_age_from: target === 'age' ? from : null,
        target_age_to: target === 'age' ? to : null,
      });
      onCreated(item.id);
    } catch {
      setError('تعذر حفظ الدفعة.');
      setSaving(false);
    }
  }

  return (
    <Modal title="دفعة مساعدات جديدة" onClose={onClose}>
      {error && <div role="alert" className="mb-3 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm font-semibold">{error}</div>}
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className="label" htmlFor="b-name">اسم الدفعة *</label>
          <input id="b-name" className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="مثال: طرود غذائية - كانون الأول" />
        </div>
        <div>
          <label className="label" htmlFor="b-cat">نوع المساعدة</label>
          <select id="b-cat" className="field" value={category} onChange={(e) => setCategory(e.target.value as AidCategory)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
            ))}
          </select>
        </div>

        <div className="rounded-2xl bg-sky-50 border border-sky-200 p-3 space-y-2.5">
          <label className="label !mb-0 text-sky-900" htmlFor="b-target">لمن تُوزَّع هذه المساعدة؟</label>
          <select id="b-target" className="field" value={target} onChange={(e) => setTarget(e.target.value as AidTarget)}>
            {TARGETS.map((t) => (
              <option key={t} value={t}>{TARGET_LABELS[t]}</option>
            ))}
          </select>
          {target === 'age' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="b-age-from">من عمر (سنة)</label>
                <input id="b-age-from" type="number" inputMode="numeric" className="field" value={ageFrom} onChange={(e) => setAgeFrom(e.target.value)} placeholder="مثال: 1" />
              </div>
              <div>
                <label className="label" htmlFor="b-age-to">إلى عمر (سنة)</label>
                <input id="b-age-to" type="number" inputMode="numeric" className="field" value={ageTo} onChange={(e) => setAgeTo(e.target.value)} placeholder="مثال: 10" />
              </div>
            </div>
          )}
          <p className="text-xs text-sky-900 leading-5">
            {person
              ? 'سيُعرض في الكشف الأفراد المطابقون فقط، ويُسجَّل الاستلام باسم كل فرد ويظهر في سجله.'
              : 'سيُعرض في الكشف كل العائلات المقيمة، ويُسجَّل الاستلام لكل عائلة.'}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="b-total">إجمالي الكمية الواصلة *</label>
            <input id="b-total" type="number" inputMode="decimal" min="0" step="any" className="field" value={total} onChange={(e) => setTotal(e.target.value)} placeholder="مثال: 120" />
          </div>
          <div>
            <label className="label" htmlFor="b-unit">الوحدة</label>
            <input id="b-unit" className="field" value={unit} onChange={(e) => setUnit(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="b-per">كمية كل {person ? 'مستفيد' : 'عائلة'} *</label>
            <input id="b-per" type="number" inputMode="decimal" min="0" step="any" className="field" value={perFamily} onChange={(e) => setPerFamily(e.target.value)} />
          </div>
          {!person && (
            <div>
              <label className="label" htmlFor="b-mode">طريقة التوزيع</label>
              <select id="b-mode" className="field" value={mode} onChange={(e) => setMode(e.target.value as DistributionMode)}>
                <option value="equal">بالتساوي لكل عائلة</option>
                <option value="per_member">حسب عدد الأفراد</option>
              </select>
            </div>
          )}
          <div>
            <label className="label" htmlFor="b-date">تاريخ الوصول</label>
            <input id="b-date" type="date" max={todayIso()} className="field" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="b-donor">الجهة المانحة</label>
            <input id="b-donor" className="field" value={donor} onChange={(e) => setDonor(e.target.value)} />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="b-notes">ملاحظات</label>
          <textarea id="b-notes" rows={2} className="field !py-3 !min-h-[80px]" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <button type="submit" disabled={saving} className="btn btn-primary w-full !min-h-[54px] text-base">
          {saving ? 'جاري الحفظ...' : 'حفظ وبدء التوزيع'}
        </button>
      </form>
    </Modal>
  );
}

export function AidPage({ canEdit, userId }: AidPageProps) {
  const [items, setItems] = useState<AidItem[]>([]);
  const [dists, setDists] = useState<Distribution[]>([]);
  const [activeFamilies, setActiveFamilies] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [view, setView] = useState<'dist' | 'batches'>('dist');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    const subs = [
      liveQuery(() => db.aidItems.toArray()).subscribe({ next: setItems }),
      liveQuery(() => db.distributions.toArray()).subscribe({ next: setDists }),
      liveQuery(() => db.families.where('status').equals('active').count()).subscribe({ next: setActiveFamilies }),
    ];
    return () => subs.forEach((s) => s.unsubscribe());
  }, []);

  const receivedByItem = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of dists) {
      if (d.status === 'received') map.set(d.aid_item_id, (map.get(d.aid_item_id) ?? 0) + 1);
    }
    return map;
  }, [dists]);

  const planned = useMemo(
    () =>
      items
        .filter((i) => i.notes !== QUICK_NOTE)
        .sort(
          (a, b) =>
            Number(a.status === 'closed') - Number(b.status === 'closed') ||
            b.received_date.localeCompare(a.received_date) ||
            b.created_at.localeCompare(a.created_at)
        ),
    [items]
  );
  const quickBatches = useMemo(() => items.filter((i) => i.notes === QUICK_NOTE), [items]);

  const selected = planned.find((i) => i.id === selectedId) ?? planned[0];

  return (
    <div className="px-4 py-4 space-y-3.5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-extrabold">المساعدات</h2>
        {canEdit && (
          <button type="button" onClick={() => setShowForm(true)} className="btn btn-primary">
            <Icon name="plus" className="w-5 h-5" />
            دفعة جديدة
          </button>
        )}
      </div>

      <Tabs
        value={view}
        onChange={setView}
        items={[
          { key: 'dist', label: 'التوزيع والتسجيل' },
          { key: 'batches', label: `كل الدفعات (${items.length})` },
        ]}
      />

      {view === 'dist' && (
        <>
          {planned.length === 0 ? (
            <>
              <div className="card p-4 !bg-emerald-50 !border-emerald-200">
                <h3 className="font-extrabold text-emerald-800 mb-2">كيف تسجّل أن العائلات استلمت؟</h3>
                <ol className="space-y-1.5 text-sm text-emerald-900 leading-6 list-decimal pr-5">
                  <li>اضغط <strong>"دفعة جديدة"</strong> وحدّد النوع والكمية، ولمن تُوزَّع (كل العائلات، أو الأيتام، أو ذوو الحالات الخاصة...).</li>
                  <li>تظهر مباشرة هنا قائمة الأسماء، وأمام كل اسم زر <strong>"لم يستلم"</strong> تضغطه فيصبح <strong>"استلم"</strong>.</li>
                  <li>أو اكتب أرقام العائلات التي استلمت دفعة واحدة، مثل: <strong dir="ltr">1, 5, 7-12</strong>.</li>
                </ol>
              </div>
              <EmptyState icon="box" title="لا توجد دفعات بعد" hint={canEdit ? 'عند وصول مساعدة جديدة اضغط "دفعة جديدة".' : undefined} />
            </>
          ) : (
            <>
              <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1" role="group" aria-label="اختيار الدفعة">
                {planned.map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    aria-pressed={selected?.id === i.id}
                    onClick={() => setSelectedId(i.id)}
                    className={`btn !min-h-[46px] !px-4 text-sm shrink-0 max-w-[70vw] ${selected?.id === i.id ? 'btn-primary' : 'btn-soft'}`}
                  >
                    <span className="truncate">{i.name || CATEGORY_LABELS[i.category]}</span>
                    {i.status === 'closed' && <span className="text-xs opacity-70">(مغلقة)</span>}
                  </button>
                ))}
              </div>
              {selected && <DistributionView key={selected.id} itemId={selected.id} canEdit={canEdit} userId={userId} />}
            </>
          )}
        </>
      )}

      {view === 'batches' && (
        <div className="space-y-2.5">
          {items.length === 0 && <EmptyState icon="box" title="لا توجد دفعات بعد" />}
          {[...planned, ...quickBatches].map((item) => {
            const received = receivedByItem.get(item.id) ?? 0;
            const quick = item.notes === QUICK_NOTE;
            const person = isPersonTarget(item);
            const total = quick || person ? received : Math.max(activeFamilies, received);
            const pct = !quick && !person && total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (!quick) {
                    setSelectedId(item.id);
                    setView('dist');
                  }
                }}
                className="w-full text-right card p-4 space-y-3"
              >
                <div className="flex items-start gap-3">
                  <span className="shrink-0 w-12 h-12 rounded-2xl bg-saffron-100 text-saffron-700 flex items-center justify-center">
                    <Icon name="box" className="w-6 h-6" />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block font-extrabold truncate">{item.name || CATEGORY_LABELS[item.category]}</span>
                    <span className="block text-xs text-slate-600 mt-0.5">
                      {CATEGORY_LABELS[item.category]} • {item.received_date}
                      {item.donor ? ` • ${item.donor}` : ''}
                    </span>
                    <span className="flex flex-wrap gap-1.5 mt-1.5">
                      {!quick && <Chip tone={person ? 'blue' : 'green'} icon={person ? 'heart' : 'users'}>{targetLabel(item)}</Chip>}
                      {quick ? <Chip>تسجيل سريع</Chip> : <Chip tone={item.status === 'open' ? 'green' : 'gray'}>{item.status === 'open' ? 'مفتوحة' : 'مغلقة'}</Chip>}
                    </span>
                  </span>
                </div>
                <div>
                  <div className="flex justify-between text-sm font-bold mb-1.5">
                    <span>
                      {quick || person
                        ? `سُجّل استلام ${received} ${person ? 'مستفيد' : 'عائلة'}`
                        : `استلم ${received} من ${total} عائلة`}
                    </span>
                    {!quick && !person && <span className="text-emerald-700">{pct}%</span>}
                  </div>
                  {!quick && !person && (
                    <div className="h-2.5 rounded-full bg-slate-200 overflow-hidden">
                      <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {showForm && (
        <BatchFormModal
          onClose={() => setShowForm(false)}
          onCreated={(id) => {
            setShowForm(false);
            setSelectedId(id);
            setView('dist');
          }}
        />
      )}
    </div>
  );
}
