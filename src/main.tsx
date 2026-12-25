import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { getConfigIssues, supabaseConfigured } from './lib/supabase';
import './index.css';

function ConfigError() {
  const issues = getConfigIssues();
  return (
    <div dir="rtl" className="min-h-screen flex items-center justify-center p-4 bg-slate-100">
      <div className="max-w-md w-full bg-white rounded-2xl shadow p-6 space-y-4">
        <h1 className="text-xl font-extrabold text-red-700">إعدادات الاتصال غير صحيحة</h1>
        <p className="leading-7">
          الموقع يعمل، لكن المتغيرات التالية في هذا النشر فيها مشكلة. صحّحها في Vercel
          (Settings ← Environment Variables) ثم اعمل Redeploy:
        </p>
        <ul className="space-y-3">
          {issues.map((issue) => (
            <li key={issue.variable} className="bg-slate-100 rounded-lg p-3">
              <code dir="ltr" className="block text-sm font-bold">
                {issue.variable}
              </code>
              <span className="block mt-1 leading-7">{issue.message}</span>
            </li>
          ))}
        </ul>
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
