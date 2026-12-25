import { useMemo, useState, type FormEvent } from 'react';
import type { Family, FamilyMember, FamilyStatus } from '../types/domain';
import type { FamilyFormData, MemberFormData } from '../lib/repository';
import { calcAge, formatAge, todayIso } from '../lib/age';
import { digitsOnly, isValidNationalId, NATIONAL_ID_LENGTH } from '../lib/digits';
import { uuid } from '../lib/uuid';

interface FamilyFormModalProps {
  initial?: Family | null;
  initialMembers?: FamilyMember[];
  existingFamilies: Family[];
  nextFamilyNumber: number;
  onClose: () => void;
  onSave: (data: FamilyFormData, members: MemberFormData[]) => Promise<void>;
}

interface MemberDraft {
  id: string;
  full_name: string;
  national_id: string;
  birth_date: string;
}

const inputClass = 'w-full min-h-[48px] px-3 rounded-xl border border-slate-300';

export function FamilyFormModal({
  initial,
  initialMembers = [],
  existingFamilies,
  nextFamilyNumber,
  onClose,
  onSave,
}: FamilyFormModalProps) {
  const [familyNumber, setFamilyNumber] = useState(initial?.family_number ?? nextFamilyNumber);
  const [headName, setHeadName] = useState(initial?.head_name ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [nationalId, setNationalId] = useState(initial?.national_id ?? '');
  const [residence, setResidence] = useState(initial?.original_residence ?? '');
  const [tentNumber, setTentNumber] = useState(initial?.tent_number ?? '');
  const [membersCount, setMembersCount] = useState(initial?.members_count ?? 4);
  const [status, setStatus] = useState<FamilyStatus>(initial?.status ?? 'active');
  const [note, setNote] = useState(initial?.note ?? '');
  const [members, setMembers] = useState<MemberDraft[]>(
    [...initialMembers]
      .sort((a, b) => (a.birth_date ?? '9999').localeCompare(b.birth_date ?? '9999'))
      .map((m) => ({
        id: m.id,
        full_name: m.full_name,
        national_id: m.national_id ?? '',
        birth_date: m.birth_date ?? '',
      }))
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const today = todayIso();

  const duplicateWarning = useMemo(() => {
    const normalizedName = headName.trim();
    const normalizedPhone = phone.trim();
    if (!normalizedName && !normalizedPhone && !nationalId) return null;

    const match = existingFamilies.find((f) => {
      if (initial && f.id === initial.id) return false;
      const sameName = normalizedName && f.head_name.trim() === normalizedName;
      const samePhone = normalizedPhone && (f.phone ?? '').trim() === normalizedPhone;
      const sameId = nationalId.length === NATIONAL_ID_LENGTH && f.national_id === nationalId;
      return Boolean(sameName || samePhone || sameId);
    });
    return match
      ? `تنبيه تكرار: توجد عائلة مسجلة بنفس الاسم أو الجوال أو الهوية (${match.head_name} - خيمة ${match.tent_number})`
      : null;
  }, [headName, phone, nationalId, existingFamilies, initial]);

  function updateMember(id: string, patch: Partial<MemberDraft>) {
    setMembers((list) => list.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }

  function addMember(prefill?: Partial<MemberDraft>) {
    setMembers((list) => [
      ...list,
      { id: uuid(), full_name: '', national_id: '', birth_date: '', ...prefill },
    ]);
  }

  function addHeadAsMember() {
    if (!headName.trim()) {
      setError('اكتب اسم رب الأسرة أولاً ثم أضفه إلى القائمة.');
      return;
    }
    setError(null);
    addMember({ full_name: headName.trim(), national_id: nationalId });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!headName.trim() || !tentNumber.trim()) {
      setError('يرجى إدخال اسم رب الأسرة ورقم الخيمة.');
      return;
    }
    if (nationalId && !isValidNationalId(nationalId)) {
      setError(`رقم هوية رب الأسرة يجب أن يتكون من ${NATIONAL_ID_LENGTH} أرقام.`);
      return;
    }

    const filled = members.filter((m) => m.full_name.trim() || m.national_id || m.birth_date);
    const seenIds = new Set<string>();
    for (const [i, m] of filled.entries()) {
      const label = `الفرد رقم ${i + 1}`;
      if (!m.full_name.trim()) {
        setError(`${label}: الاسم مطلوب.`);
        return;
      }
      if (m.national_id && !isValidNationalId(m.national_id)) {
        setError(`${label} (${m.full_name.trim()}): رقم الهوية يجب أن يتكون من ${NATIONAL_ID_LENGTH} أرقام.`);
        return;
      }
      if (m.national_id) {
        if (seenIds.has(m.national_id)) {
          setError(`${label} (${m.full_name.trim()}): رقم الهوية مكرر في القائمة.`);
          return;
        }
        seenIds.add(m.national_id);
      }
      if (m.birth_date && m.birth_date > today) {
        setError(`${label} (${m.full_name.trim()}): تاريخ الميلاد في المستقبل.`);
        return;
      }
    }

    setSaving(true);
    try {
      await onSave(
        {
          id: initial?.id ?? uuid(),
          family_number: Number(familyNumber),
          head_name: headName.trim(),
          phone: phone.trim() || null,
          id_last4: nationalId ? nationalId.slice(-4) : (initial?.id_last4 ?? null),
          national_id: nationalId || null,
          original_residence: residence.trim() || null,
          tent_number: tentNumber.trim(),
          members_count: filled.length > 0 ? filled.length : Math.max(1, membersCount),
          status,
          note: note.trim() || null,
        },
        filled.map((m) => ({
          id: m.id,
          full_name: m.full_name.trim(),
          national_id: m.national_id || null,
          birth_date: m.birth_date || null,
        }))
      );
      onClose();
    } catch (err) {
      setError(
        err instanceof Error && err.message === 'DUPLICATE_NUMBER'
          ? 'رقم العائلة التسلسلي مستخدم لعائلة أخرى. غيّر الرقم.'
          : 'تعذر حفظ بيانات العائلة.'
      );
    } finally {
      setSaving(false);
    }
  }

  const listedCount = members.filter((m) => m.full_name.trim() || m.national_id || m.birth_date).length;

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
                className={`${inputClass} bg-slate-50`}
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
                className={inputClass}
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
              className={inputClass}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-semibold mb-1">
                رقم الهوية ({NATIONAL_ID_LENGTH} أرقام)
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={NATIONAL_ID_LENGTH}
                value={nationalId}
                onChange={(e) => setNationalId(digitsOnly(e.target.value, NATIONAL_ID_LENGTH))}
                placeholder="400123456"
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-sm font-semibold mb-1">رقم الجوال</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0599..."
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">السكن الأصلي</label>
            <input
              type="text"
              value={residence}
              onChange={(e) => setResidence(e.target.value)}
              placeholder="مثال: حي الشجاعية - غزة"
              className={inputClass}
            />
          </div>

          <div className="border border-slate-200 rounded-2xl p-3 space-y-3 bg-slate-50">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-slate-900">أفراد الأسرة ({listedCount})</h3>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={addHeadAsMember}
                  className="min-h-[44px] px-3 rounded-xl bg-white border border-slate-300 text-sm font-semibold"
                >
                  + رب الأسرة
                </button>
                <button
                  type="button"
                  onClick={() => addMember()}
                  className="min-h-[44px] px-3 rounded-xl bg-emerald-700 text-white text-sm font-semibold"
                >
                  + فرد
                </button>
              </div>
            </div>
            <p className="text-xs text-slate-600">
              أضف كل أفراد الأسرة بما فيهم رب الأسرة. العمر يُحسب تلقائياً من تاريخ الميلاد.
            </p>

            {members.map((m, index) => (
              <div key={m.id} className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-700">الفرد {index + 1}</span>
                  <button
                    type="button"
                    onClick={() => setMembers((list) => list.filter((x) => x.id !== m.id))}
                    className="min-h-[40px] px-3 rounded-lg bg-red-50 text-red-700 text-sm font-semibold"
                  >
                    حذف
                  </button>
                </div>
                <input
                  type="text"
                  value={m.full_name}
                  onChange={(e) => updateMember(m.id, { full_name: e.target.value })}
                  placeholder="الاسم الرباعي"
                  className={inputClass}
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={NATIONAL_ID_LENGTH}
                    value={m.national_id}
                    onChange={(e) =>
                      updateMember(m.id, { national_id: digitsOnly(e.target.value, NATIONAL_ID_LENGTH) })
                    }
                    placeholder="رقم الهوية"
                    className={inputClass}
                  />
                  <input
                    type="date"
                    max={today}
                    value={m.birth_date}
                    onChange={(e) => updateMember(m.id, { birth_date: e.target.value })}
                    aria-label="تاريخ الميلاد"
                    className={inputClass}
                  />
                </div>
                <p className="text-xs text-slate-600">
                  العمر: <strong>{formatAge(calcAge(m.birth_date))}</strong>
                </p>
              </div>
            ))}
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">عدد الأفراد</label>
            {listedCount > 0 ? (
              <p className="min-h-[48px] flex items-center px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm">
                <strong className="text-lg ml-2">{listedCount}</strong> محسوب تلقائياً من قائمة الأفراد
              </p>
            ) : (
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
            )}
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">الحالة</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as FamilyStatus)}
              className={`${inputClass} bg-white`}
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
