import { useEffect, useState, type FormEvent } from 'react';
import { db, enqueueSync } from '../db/dexie';
import { supabase } from '../lib/supabase';
import {
  DEFAULT_PERMISSIONS_BY_ROLE,
  ROLE_LABELS,
  type Profile,
  type StaffPermissions,
  type UserRole,
} from '../types/domain';

interface StaffManagementModalProps {
  currentProfile: Profile;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function StaffManagementModal({
  currentProfile,
  onClose,
  onNotify,
}: StaffManagementModalProps) {
  const [staff, setStaff] = useState<Profile[]>([]);
  const [fullName, setFullName] = useState('');
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<UserRole>('assistant');
  const [perms, setPerms] = useState<StaffPermissions>(DEFAULT_PERMISSIONS_BY_ROLE.assistant);
  const [saving, setSaving] = useState(false);

  async function loadStaff() {
    if (navigator.onLine) {
      const { data } = await supabase
        .from('profiles')
        .select('id, full_name, role, is_active, permissions')
        .order('full_name');
      if (data) {
        const list = data as Profile[];
        setStaff(list);
        await db.profiles.bulkPut(list);
        return;
      }
    }
    setStaff(await db.profiles.toArray());
  }

  useEffect(() => {
    void loadStaff();
  }, []);

  function handleRoleChange(nextRole: UserRole) {
    setRole(nextRole);
    setPerms({ ...DEFAULT_PERMISSIONS_BY_ROLE[nextRole] });
  }

  async function handleAddOrUpdate(e: FormEvent) {
    e.preventDefault();
    const cleanId = userId.trim();
    if (!fullName.trim() || !cleanId) return;
    setSaving(true);
    try {
      const profileRecord: Profile = {
        id: cleanId,
        full_name: fullName.trim(),
        role,
        is_active: true,
        permissions: perms,
      };
      await db.profiles.put(profileRecord);
      await enqueueSync('profiles', 'upsert', profileRecord as unknown as Record<string, unknown>);
      if (navigator.onLine) {
        await supabase.from('profiles').upsert(profileRecord, { onConflict: 'id' });
      }
      setFullName('');
      setUserId('');
      await loadStaff();
      onNotify('تم حفظ صلاحيات المسؤول/المساعد.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(member: Profile) {
    if (member.id === currentProfile.id) return;
    const updated: Profile = { ...member, is_active: !member.is_active };
    await db.profiles.put(updated);
    if (navigator.onLine) {
      await supabase.from('profiles').update({ is_active: updated.is_active }).eq('id', member.id);
    }
    await loadStaff();
    onNotify('تم تحديث حالة الحساب.');
  }

  return (
    <div dir="rtl" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-2xl rounded-2xl p-5 max-h-[90vh] overflow-y-auto space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold">إدارة المسؤولين والمساعدين والصلاحيات</h2>
            <p className="text-xs text-slate-600">
              ملاحظة: يجب إنشاء حساب البريد أولاً من Supabase Auth ثم ربط UUID الخاص به هنا.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-3 rounded-xl bg-slate-100 font-semibold"
          >
            إغلاق
          </button>
        </div>

        <form onSubmit={handleAddOrUpdate} className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="اسم المسؤول / المساعد"
              className="min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-sm"
            />
            <input
              type="text"
              required
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              placeholder="Auth User UUID"
              className="min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-sm"
            />
            <select
              value={role}
              onChange={(e) => handleRoleChange(e.target.value as UserRole)}
              className="min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-sm"
            >
              <option value="admin">{ROLE_LABELS.admin}</option>
              <option value="assistant">{ROLE_LABELS.assistant}</option>
              <option value="viewer">{ROLE_LABELS.viewer}</option>
            </select>
          </div>

          <div className="flex flex-wrap gap-4 text-xs font-semibold text-slate-700">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={perms.can_edit_families}
                onChange={(e) => setPerms((p) => ({ ...p, can_edit_families: e.target.checked }))}
              />
              تعديل العائلات
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={perms.can_import_export}
                onChange={(e) => setPerms((p) => ({ ...p, can_import_export: e.target.checked }))}
              />
              استيراد وتصدير Excel
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={perms.can_backup}
                onChange={(e) => setPerms((p) => ({ ...p, can_backup: e.target.checked }))}
              />
              نسخ احتياطي كامل
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={perms.can_manage_staff}
                onChange={(e) => setPerms((p) => ({ ...p, can_manage_staff: e.target.checked }))}
              />
              إدارة الصلاحيات
            </label>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] px-5 rounded-xl bg-emerald-700 text-white font-bold text-sm"
          >
            {saving ? 'جاري الحفظ...' : 'حفظ / ربط الحساب'}
          </button>
        </form>

        <div className="divide-y border rounded-xl">
          {staff.map((s) => (
            <div key={s.id} className="p-3 flex items-center justify-between gap-2 text-sm">
              <div>
                <div className="font-bold">{s.full_name}</div>
                <div className="text-xs text-slate-500">
                  {ROLE_LABELS[s.role]} • {s.is_active ? 'نشط' : 'موقوف'}
                </div>
              </div>
              {s.id !== currentProfile.id && (
                <button
                  type="button"
                  onClick={() => void toggleActive(s)}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold"
                >
                  {s.is_active ? 'إيقاف' : 'تفعيل'}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
