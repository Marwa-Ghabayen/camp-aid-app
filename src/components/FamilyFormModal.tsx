import { useMemo, useState, type FormEvent } from 'react';
import { calculateAge, type Family, type FamilyMember, type FamilyStatus } from '../types/domain';
import { normalizeDigits } from '../lib/excelFamilies';

interface FamilyFormModalProps {
  initial?: Family | null;
  existingFamilies: Family[];
  nextFamilyNumber: number;
  currentDelegateName?: string;
  onClose: () => void;
  onSave: (data: Omit<Family, 'created_at' | 'updated_at'>) => Promise<void>;
}

export function FamilyFormModal({
  initial,
  existingFamilies,
  nextFamilyNumber,
  currentDelegateName,
  onClose,
  onSave,
}: FamilyFormModalProps) {
  const [familyNumber, setFamilyNumber] = useState(initial?.family_number ?? nextFamilyNumber);
  const [headName, setHeadName] = useState(initial?.head_name ?? '');
  const [nationalId, setNationalId] = useState(initial?.national_id ?? initial?.id_last4 ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [tentNumber, setTentNumber] = useState(initial?.tent_number ?? '');
  const [originalResidence, setOriginalResidence] = useState(initial?.original_residence ?? '');
  const [delegateName, setDelegateName] = useState(
    initial?.delegate_name ?? currentDelegateName ?? ''
  );
  const [membersCount, setMembersCount] = useState(initial?.members_count ?? 4);
  const [members, setMembers] = useState<FamilyMember[]>(initial?.members ?? []);
  const [status, setStatus] = useState<FamilyStatus>(initial?.status ?? 'active');
  const [note, setNote] = useState(initial?.note ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const duplicateWarning = useMemo(() => {
    const normalizedName = headName.trim();
    const normalizedId = normalizeDigits(nationalId).replace(/\D/g, '');
    const normalizedPhone = normalizeDigits(phone).trim();
    if (!normalizedName && !normalizedId && !normalizedPhone) return null;

    const match = existingFamilies.find((f) => {
      if (initial && f.id === initial.id) return false;
      const sameId =
        normalizedId &&
        (f.national_id ?? '').replace(/\D/g, '') === normalizedId;
      const sameName = normalizedName && f.head_name.trim() === normalizedName;
      const samePhone = normalizedPhone && (f.phone ?? '').trim() === normalizedPhone;
      return Boolean(sameId || sameName || samePhone);
    });
    return match
      ? `تنبيه تكرار: توجد عائلة مسجلة مسبقاً (${match.head_name} - خيمة ${match.tent_number})`
      : null;
  }, [headName, nationalId, phone, existingFamilies, initial]);

  function addMember() {
    setMembers((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        full_name: '',
        national_id: '',
        birth_date: '',
        relation: 'فرد أسرة',
      },
    ]);
  }

  function updateMember(id: string, patch: Partial<FamilyMember>) {
    setMembers((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }

  function removeMember(id: string) {
    setMembers((prev) => prev.filter((m) => m.id !== id));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!headName.trim() || !tentNumber.trim()) {
      setError('يرجى إدخال اسم رب الأسرة ورقم الخيمة.');
      return;
    }

    const cleanId = normalizeDigits(nationalId).replace(/\D/g, '');
    if (cleanId && cleanId.length < 7) {
      setError('يرجى إدخال رقم الهوية كاملاً (7 أرقام على الأقل).');
      return;
    }

    const cleanedMembers = members
      .map((m) => ({
        ...m,
        full_name: m.full_name.trim(),
        national_id: normalizeDigits(m.national_id).replace(/\D/g, ''),
        birth_date: normalizeDigits(m.birth_date).trim(),
      }))
      .filter((m) => m.full_name || m.national_id || m.birth_date);

    setSaving(true);
    try {
      await onSave({
        id: initial?.id ?? crypto.randomUUID(),
        family_number: Number(familyNumber),
        head_name: headName.trim(),
        national_id: cleanId || null,
        id_last4: cleanId ? cleanId.slice(-4) : null,
        phone: normalizeDigits(phone).trim() || null,
        tent_number: tentNumber.trim(),
        original_residence: originalResidence.trim() || null,
        delegate_name: delegateName.trim() || null,
        members_count: Math.max(1, membersCount, cleanedMembers.length),
        members: cleanedMembers,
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
      <div className="bg-white w-full max-w-2xl rounded-2xl p-5 max-h-[92vh] overflow-y-auto">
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

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
            <div>
              <label className="block text-sm font-semibold mb-1">رقم الهوية الكامل *</label>
              <input
                type="text"
                inputMode="numeric"
                value={nationalId}
                onChange={(e) => setNationalId(normalizeDigits(e.target.value).replace(/\D/g, ''))}
                placeholder="مثال: 901234567"
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-semibold mb-1">السكن الأصلي *</label>
              <input
                type="text"
                required
                value={originalResidence}
                onChange={(e) => setOriginalResidence(e.target.value)}
                placeholder="مثال: غزة - الشجاعية / خان يونس"
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold mb-1">اسم المندوب المسؤول</label>
              <input
                type="text"
                value={delegateName}
                onChange={(e) => setDelegateName(e.target.value)}
                placeholder="مثال: أبو أحمد"
                className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
          </div>

          <div>
            <label className="block text-sm font-semibold mb-1">عدد الأفراد الإجمالي</label>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMembersCount((c) => Math.max(1, c - 1))}
                className="w-12 h-12 rounded-xl bg-slate-200 text-2xl font-bold"
              >
                -
              </button>
              <span className="text-xl font-bold min-w-[3rem] text-center">{membersCount}</span>
              <button
                type="button"
                onClick={() => setMembersCount((c) => c + 1)}
                className="w-12 h-12 rounded-xl bg-slate-200 text-2xl font-bold"
              >
                +
              </button>
            </div>
          </div>

          <div className="border border-slate-200 rounded-2xl p-3 space-y-3 bg-slate-50">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-800 text-sm">
                بيانات أفراد الأسرة ({members.length}) — يُحسب العمر تلقائياً
              </h3>
              <button
                type="button"
                onClick={addMember}
                className="min-h-[40px] px-3 rounded-xl bg-emerald-700 text-white text-xs font-bold"
              >
                + إضافة فرد
              </button>
            </div>

            {members.map((m, idx) => {
              const age = calculateAge(m.birth_date);
              return (
                <div
                  key={m.id}
                  className="bg-white border border-slate-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
                >
                  <div className="sm:col-span-4">
                    <label className="block text-xs font-semibold mb-1">الاسم #{idx + 1}</label>
                    <input
                      type="text"
                      value={m.full_name}
                      onChange={(e) => updateMember(m.id, { full_name: e.target.value })}
                      placeholder="الاسم الرباعي"
                      className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-semibold mb-1">رقم الهوية</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={m.national_id}
                      onChange={(e) =>
                        updateMember(m.id, {
                          national_id: normalizeDigits(e.target.value).replace(/\D/g, ''),
                        })
                      }
                      placeholder="الهوية"
                      className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-semibold mb-1">تاريخ الميلاد</label>
                    <input
                      type="date"
                      value={m.birth_date}
                      onChange={(e) => updateMember(m.id, { birth_date: e.target.value })}
                      className="w-full min-h-[40px] px-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                  <div className="sm:col-span-2 flex items-center justify-between gap-1">
                    <span className="text-xs font-bold text-emerald-800 bg-emerald-50 px-2 py-1.5 rounded-lg">
                      {age !== null ? `${age} س` : '—'}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeMember(m.id)}
                      className="px-2 py-1.5 rounded-lg bg-red-50 text-red-700 text-xs font-bold"
                    >
                      حذف
                    </button>
                  </div>
                </div>
              );
            })}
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
