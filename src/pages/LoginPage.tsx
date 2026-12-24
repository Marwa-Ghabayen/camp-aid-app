import { useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { CAMP_NAME } from '../types/domain';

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
    <div dir="rtl" className="min-h-screen flex items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-md p-6 border border-slate-200">
        <div className="inline-block text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full mb-2">
          {CAMP_NAME}
        </div>
        <h1 className="text-2xl font-bold text-slate-900 mb-1">توزيع مساعدات المخيم</h1>
        <p className="text-sm text-slate-600 mb-6">
          الدخول مخصص للمندوبين والمسؤولين المعتمدين فقط.
        </p>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-red-50 text-red-700 text-sm border border-red-200">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">
              البريد الإلكتروني
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300 text-base"
              placeholder="delegate@camp.org"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">
              كلمة المرور
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-slate-300 text-base"
              placeholder="••••••••"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[52px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-base disabled:opacity-60"
          >
            {loading ? 'جاري الدخول...' : 'تسجيل الدخول'}
          </button>
        </form>
      </div>
    </div>
  );
}
