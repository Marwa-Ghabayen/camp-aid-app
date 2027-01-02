import { useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { APP_SUBTITLE, CAMP_NAME } from '../config';
import { Icon } from '../components/Icon';

interface LoginPageProps {
  onSuccess: () => void;
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const { error: authError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    setLoading(false);
    if (authError) {
      setError('تعذر تسجيل الدخول. تأكد من البريد الإلكتروني وكلمة المرور.');
      return;
    }
    onSuccess();
  }

  return (
    <div dir="rtl" className="min-h-screen flex flex-col">
      <div className="camp-banner text-white px-6 pt-14 pb-16 text-center">
        <span className="w-16 h-16 mx-auto rounded-2xl bg-white/15 flex items-center justify-center mb-4">
          <Icon name="tent" className="w-9 h-9" />
        </span>
        <h1 className="text-3xl font-extrabold">{CAMP_NAME}</h1>
        <p className="text-white/85 mt-2 font-semibold">{APP_SUBTITLE}</p>
      </div>

      <div className="flex-1 px-4 -mt-8">
        <div className="card max-w-md mx-auto p-6">
          <h2 className="text-lg font-extrabold mb-1">تسجيل الدخول</h2>
          <p className="text-sm text-slate-600 mb-5 leading-6">
            الدخول مخصص للمندوبين المعتمدين فقط. إن لم يكن لديك حساب فاطلب من المندوب المسؤول إضافتك.
          </p>

          {error && (
            <div role="alert" className="mb-4 p-3 rounded-xl bg-red-50 text-red-700 text-sm font-semibold border border-red-200">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="label" htmlFor="login-email">البريد الإلكتروني</label>
              <input
                id="login-email"
                type="email"
                required
                dir="ltr"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="field"
                placeholder="delegate@camp.org"
              />
            </div>
            <div>
              <label className="label" htmlFor="login-password">كلمة المرور</label>
              <input
                id="login-password"
                type="password"
                required
                dir="ltr"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="field"
                placeholder="••••••••"
              />
            </div>
            <button type="submit" disabled={loading} className="btn btn-primary w-full !min-h-[54px] text-base">
              {loading ? 'جاري الدخول...' : 'تسجيل الدخول'}
            </button>
          </form>
        </div>
        <p className="text-center text-xs text-slate-500 mt-4 pb-6">البيانات سرية وتُستخدم لأغراض التوزيع فقط.</p>
      </div>
    </div>
  );
}
