import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { supabaseConfigured } from './lib/supabase';
import './index.css';

function ConfigError() {
  return (
    <div dir="rtl" className="min-h-screen flex items-center justify-center p-4 bg-slate-100">
      <div className="max-w-md w-full bg-white rounded-2xl shadow p-6 space-y-3">
        <h1 className="text-xl font-extrabold text-red-700">إعدادات الاتصال ناقصة</h1>
        <p className="leading-7">
          الموقع يعمل، لكنه لا يعرف عنوان قاعدة البيانات. أضف المتغيرين التاليين في إعدادات
          Vercel (Settings ← Environment Variables) ثم اعمل Redeploy:
        </p>
        <pre dir="ltr" className="bg-slate-100 rounded-lg p-3 text-sm overflow-x-auto">
{`VITE_SUPABASE_URL
VITE_SUPABASE_ANON_KEY`}
        </pre>
      </div>
    </div>
  );
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div dir="rtl" className="min-h-screen flex items-center justify-center p-4 bg-slate-100">
          <div className="max-w-md w-full bg-white rounded-2xl shadow p-6 space-y-3">
            <h1 className="text-xl font-extrabold text-red-700">حدث خطأ غير متوقع</h1>
            <pre dir="ltr" className="bg-slate-100 rounded-lg p-3 text-sm whitespace-pre-wrap">
              {this.state.error.message}
            </pre>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[48px] px-5 rounded-xl bg-emerald-700 text-white font-semibold"
            >
              إعادة تحميل الصفحة
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {supabaseConfigured ? (
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    ) : (
      <ConfigError />
    )}
  </StrictMode>
);
