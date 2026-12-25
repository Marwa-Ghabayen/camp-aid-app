import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { createIsolatedClient, supabase } from '../lib/supabase';
import { ROLE_LABELS, type Profile, type UserRole } from '../types/domain';

interface DelegatesPageProps {
  currentUser: Profile;
  onBack: () => void;
}

const inputClass = 'w-full min-h-[48px] px-3 rounded-xl border border-slate-300';

function friendlyError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('already registered') || m.includes('already been registered'))
    return 'هذا البريد مسجل مسبقاً.';
  if (m.includes('signups not allowed') || m.includes('signup is disabled') || m.includes('signup_disabled'))
    return 'التسجيل مغلق في Supabase. فعّل خيار "Allow new users to sign up" من إعدادات Authentication.';
  if (m.includes('password')) return 'كلمة المرور قصيرة جداً (6 أحرف على الأقل).';
  if (m.includes('rate limit') || m.includes('too many'))
    return 'محاولات كثيرة، انتظر دقائق ثم أعد المحاولة.';
  if (m.includes('invalid') && m.includes('email')) return 'البريد الإلكتروني غير صالح.';
  return message;
}

function randomPassword(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(10);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

export function DelegatesPage({ currentUser, onBack }: DelegatesPageProps) {
  const [users, setUsers] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('assistant');
  const [creating, setCreating] = useState(false);
  const [createdInfo, setCreatedInfo] = useState<{ email: string; password: string } | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  const notify = useCallback((text: string, kind: 'ok' | 'error' = 'ok') => {
    setToast({ text, kind });
    setTimeout(() => setToast(null), 5000);
  }, []);

  const load = useCallback(async () => {
    if (!navigator.onLine) {
      setLoadError('إدارة المستخدمين تحتاج اتصالاً بالإنترنت.');
      setLoading(false);
      return;
    }
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, email, role, is_active, created_at')
      .order('created_at', { ascending: true });
    if (error) {
      setLoadError(friendlyError(error.message));
    } else {
      setLoadError(null);
      setUsers((data ?? []) as Profile[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function updateUser(id: string, patch: Partial<Pick<Profile, 'role' | 'is_active'>>) {
    const { error } = await supabase.from('profiles').update(patch).eq('id', id);
    if (error) {
      notify(friendlyError(error.message), 'error');
      return;
    }
    notify('تم تحديث الصلاحيات.');
    await load();
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setCreatedInfo(null);
    const name = fullName.trim();
    const mail = email.trim().toLowerCase();
    if (!name || !mail) {
      notify('أدخل الاسم والبريد الإلكتروني.', 'error');
      return;
    }
    if (password.length < 6) {
      notify('كلمة المرور يجب ألا تقل عن 6 أحرف.', 'error');
      return;
    }

    setCreating(true);
    try {
      // A separate client is used so the current admin stays logged in.
      const isolated = createIsolatedClient();
      const { data, error } = await isolated.auth.signUp({
        email: mail,
        password,
        options: { data: { full_name: name } },
      });
      if (error) {
        notify(friendlyError(error.message), 'error');
        return;
      }
      const user = data.user;
      if (!user || (user.identities && user.identities.length === 0)) {
        notify('هذا البريد مسجل مسبقاً.', 'error');
        return;
      }

      const { error: profileError } = await supabase
        .from('profiles')
        .upsert({ id: user.id, full_name: name, email: mail, role, is_active: true }, { onConflict: 'id' });
      if (profileError) {
        notify(friendlyError(profileError.message), 'error');
        return;
      }

      setCreatedInfo({ email: mail, password });
      setFullName('');
      setEmail('');
      setPassword('');
      notify(
        data.session
          ? 'تم إنشاء الحساب وتفعيله.'
          : 'تم إنشاء الحساب. إن لم يستطع الدخول، أوقف خيار "Confirm email" في Supabase.'
      );
      await load();
    } finally {
      setCreating(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    if (newPassword.length < 6) {
      notify('كلمة المرور يجب ألا تقل عن 6 أحرف.', 'error');
      return;
    }
    setChangingPassword(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setChangingPassword(false);
    if (error) {
      notify(friendlyError(error.message), 'error');
      return;
    }
    setNewPassword('');
    notify('تم تغيير كلمة مرورك.');
  }

  return (
    <div dir="rtl" className="min-h-screen bg-slate-100 p-4 pb-16">
      <div className="max-w-2xl mx-auto space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[48px] px-4 rounded-xl bg-white border border-slate-300 font-semibold"
        >
          ← العودة إلى العائلات
        </button>

        {toast && (
          <div
            className={`p-3 rounded-xl text-sm font-semibold border ${
              toast.kind === 'ok'
                ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                : 'bg-red-50 text-red-800 border-red-200'
            }`}
          >
            {toast.text}
          </div>
        )}

        <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-3">
          <h1 className="text-xl font-bold">المناديب والمساعدون</h1>
          <p className="text-sm text-slate-600 leading-6">
            <strong>مندوب:</strong> كل الصلاحيات وإدارة المستخدمين والاستيراد. <strong>مساعد:</strong> يرى كل
            البيانات ويضيف العائلات ويعدّلها فقط. <strong>مشاهد:</strong> قراءة فقط.
          </p>

          {loading && <p className="text-slate-500 text-sm">جاري التحميل...</p>}
          {loadError && <p className="text-red-700 text-sm">{loadError}</p>}

          <ul className="divide-y">
            {users.map((u) => {
              const isSelf = u.id === currentUser.id;
              return (
                <li key={u.id} className="py-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold">
                        {u.full_name} {isSelf && <span className="text-xs text-slate-500">(أنت)</span>}
                      </div>
                      <div className="text-xs text-slate-500" dir="ltr">{u.email ?? ''}</div>
                    </div>
                    <span
                      className={`text-xs font-bold px-2 py-1 rounded-full ${
                        u.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {u.is_active ? 'مفعّل' : 'بانتظار الاعتماد / معطّل'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={u.role}
                      disabled={isSelf}
                      onChange={(e) => void updateUser(u.id, { role: e.target.value as UserRole })}
                      className="min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white text-sm disabled:bg-slate-100"
                    >
                      {(Object.keys(ROLE_LABELS) as UserRole[]).map((r) => (
                        <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                      ))}
                    </select>
                    {!isSelf && (
                      <button
                        type="button"
                        onClick={() => void updateUser(u.id, { is_active: !u.is_active })}
                        className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold ${
                          u.is_active ? 'bg-red-50 text-red-700' : 'bg-emerald-700 text-white'
                        }`}
                      >
                        {u.is_active ? 'تعطيل' : 'تفعيل'}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <form onSubmit={handleCreate} className="bg-white rounded-2xl p-5 border border-slate-200 space-y-3">
          <h2 className="text-lg font-bold">إضافة مندوب أو مساعد</h2>
          <input
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="الاسم"
            className={inputClass}
          />
          <input
            type="email"
            dir="ltr"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="البريد الإلكتروني"
            className={inputClass}
          />
          <div className="flex gap-2">
            <input
              type="text"
              dir="ltr"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="كلمة المرور (6 أحرف فأكثر)"
              className={inputClass}
            />
            <button
              type="button"
              onClick={() => setPassword(randomPassword())}
              className="shrink-0 min-h-[48px] px-3 rounded-xl bg-slate-100 border border-slate-300 text-sm font-semibold"
            >
              توليد
            </button>
          </div>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
            className={`${inputClass} bg-white`}
          >
            {(Object.keys(ROLE_LABELS) as UserRole[]).map((r) => (
              <option key={r} value={r}>{ROLE_LABELS[r]}</option>
            ))}
          </select>
          <button
            type="submit"
            disabled={creating}
            className="w-full min-h-[52px] rounded-xl bg-emerald-700 text-white font-bold disabled:opacity-60"
          >
            {creating ? 'جاري الإنشاء...' : 'إنشاء الحساب'}
          </button>
          {createdInfo && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-sm leading-7">
              سلّم هذه البيانات للمستخدم (ولن تظهر مرة أخرى):
              <div dir="ltr" className="font-mono">{createdInfo.email}</div>
              <div dir="ltr" className="font-mono">{createdInfo.password}</div>
            </div>
          )}
        </form>

        <form onSubmit={handleChangePassword} className="bg-white rounded-2xl p-5 border border-slate-200 space-y-3">
          <h2 className="text-lg font-bold">تغيير كلمة مروري</h2>
          <input
            type="password"
            dir="ltr"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="كلمة المرور الجديدة"
            className={inputClass}
          />
          <button
            type="submit"
            disabled={changingPassword}
            className="w-full min-h-[48px] rounded-xl bg-slate-800 text-white font-semibold disabled:opacity-60"
          >
            {changingPassword ? 'جاري الحفظ...' : 'تغيير كلمة المرور'}
          </button>
        </form>
      </div>
    </div>
  );
}
