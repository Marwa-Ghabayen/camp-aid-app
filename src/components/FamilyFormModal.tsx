import { useMemo, useState, type FormEvent } from 'react';
import type { Family, FamilyStatus } from '../types/domain';

interface FamilyFormModalProps {
  initial?: Family | null;
  existingFamilies: Family[];
  nextFamilyNumber: number;
  onClose: () => void;
  onSave: (data: Omit<Family, 'created_at' | 'updated_at'>) => Promise<void>;
}

export function FamilyFormModal({
  initial,
  existingFamilies,
  nextFamilyNumber,
  onClose,
  onSave,
}: FamilyFormModalProps) {
  const [familyNumber, setFamilyNumber] = useState(
    initial?.family_number ?? nextFamilyNumber
  );
  const [headName, setHeadName] = useState(initial?.head_name ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [idLast4, setIdLast4] = useState(initial?.id_last4 ?? '');
  const [tentNumber, setTentNumber] = useState(initial?.tent_number ?? '');
  const [membersCount, setMembersCount] = useState(initial?.members_count ?? 4);
  const [status, setStatus] = useState<FamilyStatus>(initial?.status ?? 'active');
  const [note, setNote] = useState(initial?.note ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const duplicateWarning = useMemo(() => {
    const normalizedName = headName.trim();
    const normalizedPhone = phone.trim();
    if (!normalizedName && !normalizedPhone) return null;

    const match = existingFamilies.find((f) => {
      if (initial && f.id === initial.id) return false;
      const sameName = normalizedName && f.head_name.trim() === normalizedName;
      const samePhone = normalizedPhone && (f.phone ?? '').trim() === normalizedPhone;
      return Boolean(sameName || samePhone);
    });
    return match
      ? `تنبيه تكرار: توجد عائلة مسجلة بنفس الاسم أو الجوال (${match.head_name} - خيمة ${match.tent_number})`
      : null;
  }, [headName, phone, existingFamilies, initial]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!headName.trim() || !tentNumber.trim()) {
      setError('يرجى إدخال اسم رب الأسرة ورقم الخيمة.');
      return;
    }
    const cleanLast4 = idLast4.replace(/\D/g, '');
    if (cleanLast4 && cleanLast4.length !== 4) {
      setError('آخر 4 أرقام من الهوية يجب أن تتكون من 4 أرقام فقط.');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        id: initial?.id ?? crypto.randomUUID(),
        family_number: Number(familyNumber),
        head_name: headName.trim(),
        phone: phone.trim() || null,
        id_last4: cleanLast4 || null,
        tent_number: tentNumber.trim(),
        members_count: Math.max(1, membersCount),
        status,
        note: note.trim() || null,
      });
      onClose();
    } catch {
      setError('تعذر حفظ بيانات العائلة.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div dir="rtl" className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-2 sm:p-4">
      <div className="bg-white w-full max-w-lg rounded-2xl p-5 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-bold text-slate-900">
            {initial ? 'تعديل بيانات عائلة' : 'إضافة عائلة جديدة'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[48px] px-3 rounded-xl bg-slate-100 text-slate-700 font-semibold"
          >
            إغلاق
          </button>
        </div>

        {duplicateWarning && (
          <div className="mb-3 p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-sm font-semibold">
            {duplicateWarning}
          </div>
        )}

        {error && (
          <div className="mb-3 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-semibold mb-1">رقم العائلة التسلسلي</label>
              <input
                type="number"
                min={1}
                disabled={Boolean(initial)}
                value={familyNumber}
                onChange={(e) => setFamilyNumber(Number(e.target.value))}
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300 bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold mb-1">رقم الخيمة *</label>
              <input
                type="text"
                required
                value={tentNumber}
                onChange={(e) => setTentNumber(e.target.value)}
                placeholder="مثال: A-12"
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">اسم رب الأسرة *</label>
            <input
              type="text"
              required
              value={headName}
              onChange={(e) => setHeadName(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-semibold mb-1">رقم الجوال</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0599..."
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold mb-1">آخر 4 أرقام من الهوية</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={idLast4}
                onChange={(e) => setIdLast4(e.target.value.replace(/\D/g, ''))}
                placeholder="1234"
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">عدد الأفراد</label>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMembersCount((c) => Math.max(1, c - 1))}
                className="w-12 h-12 rounded-xl bg-slate-200 text-2xl font-bold"
                aria-label="تقليل عدد الأفراد"
              >
                -
              </button>
              <span className="text-xl font-bold min-w-[3rem] text-center">{membersCount}</span>
              <button
                type="button"
                onClick={() => setMembersCount((c) => c + 1)}
                className="w-12 h-12 rounded-xl bg-slate-200 text-2xl font-bold"
                aria-label="زيادة عدد الأفراد"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">الحالة</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as FamilyStatus)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300 bg-white"
            >
              <option value="active">مقيمة في المخيم</option>
              <option value="left_camp">غادرت المخيم</option>
            </select>
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">ملاحظة (اختياري)</label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full p-3 rounded-xl border border-slate-300"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[52px] rounded-xl bg-emerald-700 text-white font-bold text-base disabled:opacity-60"
          >
            {saving ? 'جاري الحفظ...' : 'حفظ البيانات'}
          </button>
        </form>
      </div>
    </div>
  );
}
