import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { liveQuery } from 'dexie';
import { db } from '../db/dexie';
import { supabase } from '../lib/supabase';
import {
  BACKUP_REMINDER_DAYS,
  createExcelBackup,
  createJsonBackup,
  daysSinceBackup,
  restoreFromJson,
} from '../lib/backup';
import {
  importFamilies,
  importMembers,
  syncAll,
  type MembersImportResult,
} from '../lib/repository';
import { discardStuckItems } from '../lib/syncEngine';
import { useOnline, usePendingCount } from '../lib/hooks';
import type { ParsedFamilyRow, ParsedMemberRow } from '../lib/csvFamilies';
import { ROLE_LABELS, type Profile, type SyncQueueItem } from '../types/domain';
import { CsvImportModal } from '../components/CsvImportModal';
import { MembersImportModal } from '../components/MembersImportModal';
import { Icon, type IconName } from '../components/Icon';
import { Chip, Modal, Section, Toast } from '../components/ui';

interface MorePageProps {
  profile: Profile;
  isAdmin: boolean;
  onOpenDelegates: () => void;
  onLogout: () => void;
}

function ActionRow({
  icon,
  title,
  desc,
  onClick,
  disabled,
  tone = 'normal',
}: {
  icon: IconName;
  title: string;
  desc?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: 'normal' | 'danger';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="w-full flex items-center gap-3 text-right p-3 rounded-2xl hover:bg-slate-50 disabled:opacity-60 min-h-[64px]"
    >
      <span
        className={`shrink-0 w-11 h-11 rounded-xl flex items-center justify-center ${
          tone === 'danger' ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'
        }`}
      >
        <Icon name={icon} className="w-5.5 h-5.5" />
      </span>
      <span className="flex-1 min-w-0">
        <span className="block font-bold text-slate-900">{title}</span>
        {desc && <span className="block text-xs text-slate-600 mt-0.5 leading-5">{desc}</span>}
      </span>
      <Icon name="chevronLeft" className="w-5 h-5 text-slate-400 shrink-0" />
    </button>
  );
}

export function MorePage({ profile, isAdmin, onOpenDelegates, onLogout }: MorePageProps) {
  const online = useOnline();
  const pending = usePendingCount();
  const [queue, setQueue] = useState<SyncQueueItem[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showFamiliesImport, setShowFamiliesImport] = useState(false);
  const [showMembersImport, setShowMembersImport] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [backupDays, setBackupDays] = useState<number | null>(daysSinceBackup());
  const restoreInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const sub = liveQuery(() => db.syncQueue.toArray()).subscribe({ next: setQueue });
    return () => sub.unsubscribe();
  }, []);

  const stuck = queue.filter((i) => (i.retries ?? 0) >= 3);

  function notify(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(null), 5000);
  }

  async function run(name: string, job: () => Promise<void>) {
    setBusy(name);
    try {
      await job();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'حدث خطأ غير متوقع.');
    } finally {
      setBusy(null);
    }
  }

  const syncNow = () =>
    run('sync', async () => {
      if (!navigator.onLine) return notify('لا يوجد اتصال بالإنترنت الآن. سيتم الإرسال تلقائياً عند عودته.');
      const { synced, failed } = await syncAll();
      notify(failed > 0 ? `أُرسلت ${synced} وتبقّى ${failed} بانتظار المحاولة.` : 'كل شيء متزامن مع السيرفر.');
    });

  const excelBackup = () =>
    run('excel', async () => {
      const r = await createExcelBackup();
      setBackupDays(0);
      notify(
        r.kind === 'xlsx'
          ? `تم تنزيل النسخة المفصلة: ${r.families} عائلة، ${r.members} فرداً، ${r.batches} دفعة، ${r.distributions} سجل توزيع.`
          : 'تعذر تحميل مكتبة Excel، فتم تنزيل ورقة العائلات بصيغة CSV.'
      );
    });

  const jsonBackup = () =>
    run('json', async () => {
      const r = await createJsonBackup();
      setBackupDays(0);
      notify(`تم تنزيل النسخة الكاملة (${r.families} عائلة، ${r.members} فرداً). احفظها خارج الجوال.`);
    });

  function handleRestoreFile(file: File | undefined) {
    if (!file) return;
    if (
      !window.confirm(
        'سيتم إدخال كل بيانات هذه النسخة إلى النظام، وتحديث أي سجل موجود بنفس المعرّف. هل تريد المتابعة؟'
      )
    ) {
      if (restoreInput.current) restoreInput.current.value = '';
      return;
    }
    void run('restore', async () => {
      const r = await restoreFromJson(file);
      if (navigator.onLine) await syncAll();
      notify(
        `تم الاسترجاع: ${r.families} عائلة، ${r.members} فرداً، ${r.batches} دفعة، ${r.distributions} سجل توزيع.`
      );
    }).finally(() => {
      if (restoreInput.current) restoreInput.current.value = '';
    });
  }

  async function handleImportFamilies(rows: ParsedFamilyRow[]) {
    const n = await importFamilies(rows);
    if (navigator.onLine) await syncAll();
    notify(`تم استيراد ${n} عائلة.`);
  }

  async function handleImportMembers(rows: ParsedMemberRow[]): Promise<MembersImportResult> {
    const result = await importMembers(rows);
    if (navigator.onLine) await syncAll();
    return result;
  }

  async function discard() {
    if (
      !window.confirm(
        'سيتم حذف العمليات العالقة من طابور الإرسال. تبقى البيانات على هذا الجهاز لكنها لن تُرسل للسيرفر. متابعة؟'
      )
    )
      return;
    const n = await discardStuckItems();
    notify(`تم حذف ${n} عملية عالقة.`);
  }

  const backupLate = backupDays === null || backupDays >= BACKUP_REMINDER_DAYS;

  return (
    <div className="px-4 py-5 space-y-4">
      <div className="card p-4 flex items-center gap-3">
        <span className="w-12 h-12 rounded-full bg-saffron-500 text-slate-900 font-extrabold text-xl flex items-center justify-center">
          {profile.full_name.trim().charAt(0) || '؟'}
        </span>
        <div className="flex-1 min-w-0">
          <div className="font-extrabold truncate">{profile.full_name}</div>
          <div className="text-xs text-slate-600">{ROLE_LABELS[profile.role]}</div>
        </div>
        <Chip tone={online ? 'green' : 'amber'}>{online ? 'متصل' : 'بدون إنترنت'}</Chip>
      </div>

      <Section title="المزامنة" icon="refresh">
        <p className="text-sm text-slate-700 leading-6 mb-2">
          {pending === 0
            ? 'كل البيانات محفوظة على السيرفر.'
            : `${pending} تغيير محفوظ على هذا الجهاز وبانتظار الإرسال.`}
        </p>
        {stuck.length > 0 && (
          <div className="p-3 rounded-xl bg-saffron-50 border border-saffron-300 text-saffron-700 text-sm leading-6 mb-2">
            تعذّرت مزامنة {stuck.length} عملية. السبب: <strong>{stuck[0].last_error ?? 'غير معروف'}</strong>
            {isAdmin && (
              <button type="button" onClick={() => void discard()} className="btn btn-soft !min-h-[40px] mr-2">
                حذف العالق
              </button>
            )}
          </div>
        )}
        <ActionRow
          icon="refresh"
          title="مزامنة الآن"
          desc="إرسال التغييرات وجلب تعديلات المندوبين الآخرين"
          onClick={() => void syncNow()}
          disabled={busy === 'sync'}
        />
      </Section>

      <Section title="النسخ الاحتياطي" icon="database">
        <div
          className={`p-3 rounded-xl text-sm leading-6 mb-2 ${
            backupLate ? 'bg-saffron-50 border border-saffron-300 text-saffron-700' : 'bg-emerald-50 text-emerald-800'
          }`}
        >
          {backupDays === null
            ? 'لم تأخذ أي نسخة احتياطية من هذا الجهاز بعد.'
            : backupDays === 0
              ? 'آخر نسخة احتياطية: اليوم.'
              : `آخر نسخة احتياطية قبل ${backupDays} يوماً.`}{' '}
          يُنصح بنسخة كل {BACKUP_REMINDER_DAYS} أيام، وحفظها خارج الجوال.
        </div>
        <ActionRow
          icon="download"
          title="نسخة مفصلة (Excel)"
          desc="العائلات وكل فرد (القرابة والحالة) والدفعات وسجل التوزيع. للقراءة والطباعة وإعادة الاستيراد."
          onClick={() => void excelBackup()}
          disabled={busy === 'excel'}
        />
        <ActionRow
          icon="database"
          title="نسخة كاملة للاسترجاع (JSON)"
          desc="نسخة دقيقة من كل السجلات يمكن إرجاعها للنظام كما هي."
          onClick={() => void jsonBackup()}
          disabled={busy === 'json'}
        />
        {isAdmin && (
          <>
            <ActionRow
              icon="upload"
              title="استرجاع من نسخة كاملة (JSON)"
              desc="يُدخل بيانات ملف النسخة الكاملة إلى النظام."
              onClick={() => restoreInput.current?.click()}
              disabled={busy === 'restore'}
            />
            <input
              ref={restoreInput}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => handleRestoreFile(e.target.files?.[0])}
            />
          </>
        )}
      </Section>

      {isAdmin && (
        <Section title="استيراد من Excel" icon="upload">
          <ActionRow
            icon="users"
            title="استيراد العائلات"
            desc="رقم العائلة، رب الأسرة، الهوية، السكن الأصلي، الخيمة... (قالب جاهز)"
            onClick={() => setShowFamiliesImport(true)}
          />
          <ActionRow
            icon="userPlus"
            title="استيراد الأفراد"
            desc="الزوجة والأبناء وغيرهم، مع القرابة وتاريخ الميلاد والحالة"
            onClick={() => setShowMembersImport(true)}
          />
        </Section>
      )}

      <Section title="الحساب والإدارة" icon="shield">
        {isAdmin && (
          <ActionRow
            icon="shield"
            title="المناديب والمساعدون"
            desc="إضافة حسابات وتحديد الصلاحيات"
            onClick={onOpenDelegates}
          />
        )}
        <ActionRow icon="key" title="تغيير كلمة مروري" onClick={() => setShowPassword(true)} />
        <ActionRow icon="logout" title="تسجيل الخروج" tone="danger" onClick={onLogout} />
      </Section>

      <p className="text-center text-xs text-slate-500 pb-2">
        البيانات سرية وتُستخدم لأغراض التوزيع فقط.
      </p>

      {toast && <Toast text={toast} />}

      {showFamiliesImport && (
        <CsvImportModal onClose={() => setShowFamiliesImport(false)} onImportRows={handleImportFamilies} />
      )}
      {showMembersImport && (
        <MembersImportModal onClose={() => setShowMembersImport(false)} onImportRows={handleImportMembers} />
      )}
      {showPassword && (
        <PasswordModal
          onClose={() => setShowPassword(false)}
          onDone={(msg) => {
            setShowPassword(false);
            notify(msg);
          }}
        />
      )}
    </div>
  );
}

function PasswordModal({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < 6) return setError('كلمة المرور يجب ألا تقل عن 6 أحرف.');
    setSaving(true);
    const { error: err } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (err) return setError('تعذر تغيير كلمة المرور. تأكد من الاتصال بالإنترنت.');
    onDone('تم تغيير كلمة مرورك.');
  }

  return (
    <Modal title="تغيير كلمة المرور" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>}
        <input
          type="password"
          dir="ltr"
          className="field"
          placeholder="كلمة المرور الجديدة"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <button type="submit" disabled={saving} className="btn btn-primary w-full">
          {saving ? 'جاري الحفظ...' : 'حفظ كلمة المرور'}
        </button>
      </form>
    </Modal>
  );
}
