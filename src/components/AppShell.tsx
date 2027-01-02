import type { ReactNode } from 'react';
import { APP_SUBTITLE, CAMP_NAME } from '../config';
import { useOnline, usePendingCount } from '../lib/hooks';
import { Icon, type IconName } from './Icon';

export type ShellTab = 'families' | 'aid' | 'ages' | 'more';

const TABS: Array<{ key: ShellTab; label: string; icon: IconName }> = [
  { key: 'families', label: 'العائلات', icon: 'users' },
  { key: 'aid', label: 'المساعدات', icon: 'box' },
  { key: 'ages', label: 'فلترة الأفراد', icon: 'filter' },
  { key: 'more', label: 'المزيد', icon: 'more' },
];

interface AppShellProps {
  tab: ShellTab;
  onTab: (tab: ShellTab) => void;
  userName: string;
  children: ReactNode;
}

export function AppShell({ tab, onTab, userName, children }: AppShellProps) {
  const online = useOnline();
  const pending = usePendingCount();
  const initial = userName.trim().charAt(0) || '؟';

  return (
    <div dir="rtl" className="min-h-screen pb-28">
      <header className="print:hidden camp-banner text-white">
        <div className="max-w-3xl mx-auto px-4 pt-4 pb-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center">
                  <Icon name="tent" className="w-5 h-5" />
                </span>
                <h1 className="text-xl font-extrabold leading-none">{CAMP_NAME}</h1>
              </div>
              <p className="text-xs text-white/80 mt-2">{APP_SUBTITLE}</p>
            </div>
            <div className="flex flex-col items-end gap-2">
              <span
                className="w-10 h-10 rounded-full bg-saffron-500 text-slate-900 font-extrabold text-lg flex items-center justify-center"
                title={userName}
              >
                {initial}
              </span>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-bold">
            <span
              className={`chip ${online ? 'bg-white/15 text-white' : 'bg-saffron-500 text-slate-900'}`}
            >
              <span className={`w-2 h-2 rounded-full ${online ? 'bg-emerald-300' : 'bg-slate-900'}`} />
              {online ? 'متصل بالإنترنت' : 'وضع عدم الاتصال: كل شيء يُحفظ على الجهاز'}
            </span>
            {pending > 0 && (
              <span className="chip bg-white/15 text-white">
                <Icon name="clock" className="w-3.5 h-3.5" />
                {pending} بانتظار الإرسال
              </span>
            )}
          </div>
        </div>
      </header>

      <div className="max-w-3xl mx-auto">{children}</div>

      <nav
        aria-label="التنقل الرئيسي"
        className="print:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 shadow-[0_-6px_20px_-12px_rgba(27,25,21,0.35)]"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div className="max-w-3xl mx-auto grid grid-cols-4">
          {TABS.map((t) => {
            const active = t.key === tab;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => onTab(t.key)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-1 min-h-[64px] text-[0.72rem] font-bold ${
                  active ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {active && <span className="absolute top-0 inset-x-6 h-1 rounded-b-full bg-emerald-700" />}
                <span className={`px-4 py-1 rounded-full ${active ? 'bg-emerald-50' : ''}`}>
                  <Icon name={t.icon} className="w-6 h-6" />
                </span>
                {t.label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
