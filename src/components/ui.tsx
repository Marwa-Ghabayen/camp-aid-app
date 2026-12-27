import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

/** Sticky page header for inner screens: back arrow + title + optional actions. */
export function PageHeader({
  title,
  subtitle,
  onBack,
  actions,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  actions?: ReactNode;
}) {
  return (
    <header className="print:hidden camp-banner text-white sticky top-0 z-30 shadow-md">
      <div className="max-w-3xl mx-auto px-4 py-3 flex items-center gap-3">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="رجوع"
            className="shrink-0 w-11 h-11 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center"
          >
            <Icon name="arrowRight" className="w-6 h-6" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-extrabold leading-tight truncate">{title}</h1>
          {subtitle && <p className="text-xs text-white/80 truncate">{subtitle}</p>}
        </div>
        {actions && <div className="shrink-0 flex items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

export function IconButton({
  icon,
  label,
  onClick,
  disabled,
  tone = 'light',
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: 'light' | 'dark';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`w-11 h-11 rounded-xl flex items-center justify-center disabled:opacity-50 ${
        tone === 'light' ? 'bg-white/15 hover:bg-white/25 text-white' : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
      }`}
    >
      <Icon name={icon} />
    </button>
  );
}

type Tone = 'green' | 'amber' | 'red' | 'gray' | 'blue';

const TONES: Record<Tone, string> = {
  green: 'bg-emerald-100 text-emerald-800',
  amber: 'bg-saffron-100 text-saffron-700',
  red: 'bg-red-100 text-red-700',
  gray: 'bg-slate-200 text-slate-700',
  blue: 'bg-sky-100 text-sky-800',
};

export function Chip({ tone = 'gray', icon, children }: { tone?: Tone; icon?: IconName; children: ReactNode }) {
  return (
    <span className={`chip ${TONES[tone]}`}>
      {icon && <Icon name={icon} className="w-3.5 h-3.5" />}
      {children}
    </span>
  );
}

export function Section({
  title,
  icon,
  action,
  children,
}: {
  title: string;
  icon?: IconName;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="card p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
          {icon && (
            <span className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <Icon name={icon} className="w-4.5 h-4.5" />
            </span>
          )}
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Stat({ value, label, tone = 'green' }: { value: ReactNode; label: string; tone?: 'green' | 'amber' | 'blue' }) {
  const bg = tone === 'green' ? 'bg-emerald-50 text-emerald-800' : tone === 'amber' ? 'bg-saffron-50 text-saffron-700' : 'bg-sky-50 text-sky-800';
  return (
    <div className={`rounded-2xl px-3 py-3 text-center ${bg}`}>
      <div className="text-2xl font-extrabold leading-none">{value}</div>
      <div className="text-[0.72rem] font-bold mt-1.5 opacity-90">{label}</div>
    </div>
  );
}

export function EmptyState({ icon, title, hint }: { icon: IconName; title: string; hint?: string }) {
  return (
    <div className="card p-8 text-center">
      <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center">
        <Icon name={icon} className="w-7 h-7" />
      </div>
      <p className="font-bold text-slate-800">{title}</p>
      {hint && <p className="text-sm text-slate-600 mt-1 leading-6">{hint}</p>}
    </div>
  );
}

/** Slide-up sheet / centered dialog used by every form. */
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div dir="rtl" className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-slate-50 w-full max-w-lg rounded-t-3xl sm:rounded-3xl max-h-[94vh] overflow-y-auto shadow-2xl">
        <div className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur px-5 pt-4 pb-3 flex items-center justify-between border-b border-slate-200">
          <h2 className="text-lg font-extrabold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-11 h-11 rounded-xl bg-slate-200 hover:bg-slate-300 flex items-center justify-center"
          >
            <Icon name="x" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function Toast({ text, action }: { text: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[60] bg-slate-900 text-white pl-4 pr-5 py-3 rounded-2xl text-sm shadow-xl max-w-[92vw] flex items-center gap-3 print:hidden">
      <span className="leading-6">{text}</span>
      {action && (
        <button type="button" onClick={action.onClick} className="btn bg-white text-slate-900 !min-h-[40px] !px-3">
          {action.label}
        </button>
      )}
    </div>
  );
}
