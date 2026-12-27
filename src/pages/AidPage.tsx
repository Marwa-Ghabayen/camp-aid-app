import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { liveQuery } from 'dexie';
import { db } from '../db/dexie';
import { todayIso } from '../lib/age';
import { saveAidItem } from '../lib/repository';
import {
  CATEGORY_LABELS,
  type AidCategory,
  type AidItem,
  type Distribution,
  type DistributionMode,
} from '../types/domain';
import { Icon } from '../components/Icon';
import { Chip, EmptyState, Modal } from '../components/ui';

interface AidPageProps {
  canEdit: boolean;
  onOpenBatch: (id: string) => void;
}

const CATEGORIES = Object.keys(CATEGORY_LABELS) as AidCategory[];
const QUICK_NOTE = 'تسجيل سريع من صفحة العائلة';

function BatchFormModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<AidCategory>('food');
  const [total, setTotal] = useState('');
  const [unit, setUnit] = useState('طرد');
  const [perFamily, setPerFamily] = useState('1');
  const [mode, setMode] = useState<DistributionMode>('equal');
  const [donor, setDonor] = useState('');
  const [date, setDate] = useState(todayIso());
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const totalQty = Number(total);
    const perQty = Number(perFamily);
    if (!name.trim()) return setError('اكتب اسم الدفعة، مثل: طرود غذائية - كانون الأول.');
    if (!Number.isFinite(totalQty) || totalQty <= 0) return setError('اكتب إجمالي الكمية الواصلة (أكبر من صفر).');
    if (!Number.isFinite(perQty) || perQty <= 0) return setError('اكتب كمية كل عائلة (أكبر من صفر).');
    setSaving(true);
    try {
      const item = await saveAidItem({
        name,
        category,
        total_quantity: totalQty,
        unit,
        received_date: date,
        donor: donor || null,
        distribution_mode: mode,
        per_family_quantity: perQty,
        notes: notes || null,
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
            <label className="label" htmlFor="b-per">كمية كل عائلة *</label>
            <input id="b-per" type="number" inputMode="decimal" min="0" step="any" className="field" value={perFamily} onChange={(e) => setPerFamily(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="b-mode">طريقة التوزيع</label>
            <select id="b-mode" className="field" value={mode} onChange={(e) => setMode(e.target.value as DistributionMode)}>
              <option value="equal">بالتساوي لكل عائلة</option>
              <option value="per_member">حسب عدد الأفراد</option>
            </select>
          </div>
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

export function AidPage({ canEdit, onOpenBatch }: AidPageProps) {
  const [items, setItems] = useState<AidItem[]>([]);
  const [dists, setDists] = useState<Distribution[]>([]);
  const [activeFamilies, setActiveFamilies] = useState(0);
  const [showForm, setShowForm] = useState(false);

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

  const sorted = useMemo(
    () =>
      [...items].sort(
        (a, b) =>
          Number(a.notes === QUICK_NOTE) - Number(b.notes === QUICK_NOTE) ||
          b.received_date.localeCompare(a.received_date)
      ),
    [items]
  );

  return (
    <div className="px-4 py-4 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-extrabold">المساعدات ({items.length})</h2>
        {canEdit && (
          <button type="button" onClick={() => setShowForm(true)} className="btn btn-primary">
            <Icon name="plus" className="w-5 h-5" />
            دفعة جديدة
          </button>
        )}
      </div>

      <div className="card p-4 !bg-emerald-50 !border-emerald-200">
        <h3 className="font-extrabold text-emerald-800 mb-2">كيف تسجّل أن العائلات استلمت؟</h3>
        <ol className="space-y-1.5 text-sm text-emerald-900 leading-6 list-decimal pr-5">
          <li>اضغط <strong>"دفعة جديدة"</strong> وحدّد النوع والكمية (مثل: طرود غذائية).</li>
          <li>تظهر قائمة كل العائلات. أمام كل عائلة اضغط <strong>"✔ تم الاستلام"</strong>.</li>
          <li>أو اكتب أرقام العائلات التي استلمت دفعة واحدة، مثل: <strong dir="ltr">1, 5, 7-12</strong>.</li>
          <li>يظهر الاستلام تلقائياً في سجل كل عائلة، ويمكنك تصدير الكشف أو طباعته.</li>
        </ol>
      </div>

      {sorted.length === 0 && (
        <EmptyState
          icon="box"
          title="لا توجد دفعات بعد"
          hint={canEdit ? 'عند وصول مساعدة جديدة اضغط "دفعة جديدة" لتبدأ التوزيع.' : undefined}
        />
      )}

      <div className="space-y-2.5">
        {sorted.map((item) => {
          const received = receivedByItem.get(item.id) ?? 0;
          const quick = item.notes === QUICK_NOTE;
          const total = quick ? received : Math.max(activeFamilies, received);
          const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
          return (
            <button key={item.id} type="button" onClick={() => onOpenBatch(item.id)} className="w-full text-right card p-4 space-y-3">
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
                </span>
                {quick ? <Chip>تسجيل سريع</Chip> : <Chip tone={item.status === 'open' ? 'green' : 'gray'}>{item.status === 'open' ? 'مفتوحة' : 'مغلقة'}</Chip>}
              </div>
              <div>
                <div className="flex justify-between text-sm font-bold mb-1.5">
                  <span>{quick ? `سُجّل استلام ${received} عائلة` : `استلم ${received} من ${total} عائلة`}</span>
                  {!quick && <span className="text-emerald-700">{pct}%</span>}
                </div>
                {!quick && (
                  <div className="h-2.5 rounded-full bg-slate-200 overflow-hidden">
                    <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {showForm && (
        <BatchFormModal
          onClose={() => setShowForm(false)}
          onCreated={(id) => {
            setShowForm(false);
            onOpenBatch(id);
          }}
        />
      )}
    </div>
  );
}
