import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { liveQuery } from 'dexie';
import { db } from '../db/dexie';
import { todayIso } from '../lib/age';
import { loadAidHistory, type AidHistoryRow } from '../lib/aidHistory';
import { recordQuickAid } from '../lib/repository';
import { isPersonTarget, memberMatchesTarget, targetLabel } from '../lib/aidTargets';
import { RELATION_LABELS, isCounted } from '../lib/people';
import { CATEGORY_LABELS, type AidCategory, type AidItem, type Family, type FamilyMember } from '../types/domain';
import { Modal } from './ui';

interface RecordAidModalProps {
  family: Family;
  userId: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const CATEGORIES = Object.keys(CATEGORY_LABELS) as AidCategory[];
const RECENT_DAYS = 7;
const inputClass = 'field';

function daysAgo(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const then = new Date(y, m - 1, d).getTime();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((today - then) / 86400000);
}

export function RecordAidModal({ family, userId, onClose, onSaved }: RecordAidModalProps) {
  const [openBatches, setOpenBatches] = useState<AidItem[]>([]);
  const [history, setHistory] = useState<AidHistoryRow[]>([]);
  const [batchId, setBatchId] = useState('');
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [memberId, setMemberId] = useState('');
  const [category, setCategory] = useState<AidCategory>('food');
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('طرد');
  const [date, setDate] = useState(todayIso());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sub = liveQuery(() => db.aidItems.where('status').equals('open').toArray()).subscribe({
      next: (rows) => setOpenBatches([...rows].sort((a, b) => b.received_date.localeCompare(a.received_date))),
    });
    void loadAidHistory(family.id).then((res) => setHistory(res.rows));
    void db.members.where('family_id').equals(family.id).toArray().then(setMembers);
    return () => sub.unsubscribe();
  }, [family.id]);

  const batch = openBatches.find((b) => b.id === batchId) ?? null;
  const personBatch = isPersonTarget(batch);
  const living = members.filter(isCounted);
  const eligible = personBatch && batch ? living.filter((m) => memberMatchesTarget(m, batch)) : living;
  const beneficiaryId = personBatch ? (eligible.find((m) => m.id === memberId)?.id ?? eligible[0]?.id ?? '') : memberId;
  const effectiveCategory = batch ? batch.category : category;

  function chooseBatch(id: string) {
    setBatchId(id);
    setMemberId('');
    const b = openBatches.find((x) => x.id === id);
    if (b) {
      setCategory(b.category);
      setName(b.name);
      setUnit(b.unit);
      const base = Number(b.per_family_quantity ?? 1);
      setQuantity(String(b.distribution_mode === 'per_member' ? base * family.members_count : base));
    }
  }

  const recent = useMemo(
    () =>
      history.find(
        (h) => h.category === effectiveCategory && h.date && daysAgo(h.date) >= 0 && daysAgo(h.date) < RECENT_DAYS
      ),
    [history, effectiveCategory]
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const qty = Number(quantity);
    if (personBatch && !beneficiaryId) {
      setError('لا يوجد في هذه الأسرة فرد يطابق شروط هذه الدفعة.');
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setError('اكتب كمية أكبر من صفر.');
      return;
    }
    if (date > todayIso()) {
      setError('تاريخ الاستلام لا يمكن أن يكون في المستقبل.');
      return;
    }
    setSaving(true);
    try {
      const result = await recordQuickAid({
        familyId: family.id,
        memberId: beneficiaryId || undefined,
        userId,
        quantity: qty,
        date,
        aidItemId: batch?.id,
        category,
        name: name.trim() || CATEGORY_LABELS[category],
        unit: unit.trim() || 'طرد',
      });
      onSaved(
        result === 'updated'
          ? 'كانت العائلة مسجلة بهذه المساعدة، فتم تحديث التسجيل.'
          : 'تم تسجيل الاستلام في سجل المساعدات.'
      );
      onClose();
    } catch {
      setError('تعذر حفظ التسجيل.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="تسجيل استلام مساعدة" onClose={onClose}>
      <p className="text-sm text-slate-600 mb-3">
        العائلة: <strong>#{family.family_number} {family.head_name}</strong>
      </p>

      {recent && (
        <div className="mb-3 p-3 rounded-xl bg-saffron-50 border border-saffron-300 text-saffron-700 text-sm font-bold">
          تنبيه: استلمت هذه العائلة من نفس الصنف ({recent.type}) قبل {daysAgo(recent.date)} أيام ({recent.date}).
        </div>
      )}
      {error && <div role="alert" className="mb-3 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm font-semibold">{error}</div>}

      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className="label" htmlFor="rec-batch">الدفعة</label>
          <select id="rec-batch" value={batchId} onChange={(e) => chooseBatch(e.target.value)} className={inputClass}>
            <option value="">تسجيل سريع (دون دفعة محددة)</option>
            {openBatches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} — {b.received_date}
              </option>
            ))}
          </select>
        </div>

        {batch && (
          <p className="text-xs text-slate-600 -mt-1">المستفيدون من هذه الدفعة: <strong>{targetLabel(batch)}</strong></p>
        )}

        <div>
          <label className="label" htmlFor="rec-who">المستفيد</label>
          <select
            id="rec-who"
            className={inputClass}
            value={beneficiaryId}
            onChange={(e) => setMemberId(e.target.value)}
          >
            {!personBatch && <option value="">الأسرة كلها</option>}
            {eligible.map((m) => (
              <option key={m.id} value={m.id}>
                {m.full_name}{m.relation ? ` (${RELATION_LABELS[m.relation]})` : ''}
              </option>
            ))}
          </select>
          {personBatch && eligible.length === 0 && (
            <p className="text-xs text-red-700 font-semibold mt-1">لا يوجد في هذه الأسرة فرد يطابق شروط هذه الدفعة.</p>
          )}
        </div>

        {!batch && (
          <>
            <div>
              <label className="label" htmlFor="rec-cat">نوع المساعدة</label>
              <select id="rec-cat" value={category} onChange={(e) => setCategory(e.target.value as AidCategory)} className={inputClass}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="rec-name">اسم المساعدة (اختياري)</label>
              <input
                id="rec-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="مثال: طرد غذائي، كسوة شتاء"
                className={inputClass}
              />
            </div>
          </>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="rec-qty">الكمية</label>
            <input
              id="rec-qty"
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="label" htmlFor="rec-unit">الوحدة</label>
            <input
              id="rec-unit"
              type="text"
              value={unit}
              disabled={Boolean(batch)}
              onChange={(e) => setUnit(e.target.value)}
              className={`${inputClass} disabled:bg-slate-100`}
            />
          </div>
        </div>

        <div>
          <label className="label" htmlFor="rec-date">تاريخ الاستلام</label>
          <input id="rec-date" type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </div>

        <button type="submit" disabled={saving} className="btn btn-primary w-full !min-h-[54px] text-base">
          {saving ? 'جاري الحفظ...' : 'تسجيل الاستلام'}
        </button>
      </form>
    </Modal>
  );
}
