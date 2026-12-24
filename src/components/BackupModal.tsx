import { useState } from 'react';
import { db } from '../db/dexie';
import { supabase } from '../lib/supabase';
import { CAMP_NAME, type BaselineReceipt, type Family, type Profile } from '../types/domain';
import {
  downloadFullBackupJson,
  getBackupSettings,
  setBackupIntervalDays,
  type FullBackupPayload,
} from '../lib/excelFamilies';

interface BackupModalProps {
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function BackupModal({ onClose, onNotify }: BackupModalProps) {
  const initialSettings = getBackupSettings();
  const [intervalDays, setIntervalDays] = useState(initialSettings.intervalDays);
  const [busy, setBusy] = useState(false);

  async function handleExportBackup() {
    setBusy(true);
    try {
      setBackupIntervalDays(intervalDays);
      let families: Family[] = await db.families.toArray();
      let baselines: BaselineReceipt[] = await db.baselineReceipts.toArray();
      let profiles: Profile[] = await db.profiles.toArray();

      if (navigator.onLine) {
        const [famRes, baseRes, profRes] = await Promise.all([
          supabase.from('families').select('*'),
          supabase.from('category_baseline_receipts').select('*'),
          supabase.from('profiles').select('id, full_name, role, is_active, permissions'),
        ]);
        if (famRes.data) families = famRes.data as Family[];
        if (baseRes.data) baselines = baseRes.data as BaselineReceipt[];
        if (profRes.data) profiles = profRes.data as Profile[];
      }

      const payload: FullBackupPayload = {
        version: 2,
        camp_name: CAMP_NAME,
        exported_at: new Date().toISOString(),
        families,
        baseline_receipts: baselines,
        profiles,
      };
      downloadFullBackupJson(payload);
      onNotify('تم إنشاء وتحميل النسخة الاحتياطية الكاملة.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreFile(file: File) {
    setBusy(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<FullBackupPayload>;
      if (!Array.isArray(parsed.families)) {
        onNotify('ملف النسخة الاحتياطية غير صالح.');
        return;
      }
      await db.families.bulkPut(parsed.families);
      if (Array.isArray(parsed.baseline_receipts)) {
        await db.baselineReceipts.bulkPut(parsed.baseline_receipts);
      }
      if (Array.isArray(parsed.profiles)) {
        await db.profiles.bulkPut(parsed.profiles);
      }
      onNotify(`تمت استعادة ${parsed.families.length} عائلة محلياً.`);
      onClose();
    } catch {
      onNotify('تعذر قراءة ملف النسخة الاحتياطية.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div dir="rtl" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-lg rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold">النسخ الاحتياطي الدوري الكامل</h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-3 rounded-xl bg-slate-100 font-semibold"
          >
            إغلاق
          </button>
        </div>

        <p className="text-sm text-slate-600">
          آخر نسخة: <strong>{initialSettings.lastBackupAt ? initialSettings.lastBackupAt.slice(0, 10) : 'لم يتم بعد'}</strong>
          {initialSettings.isDue && (
            <span className="mr-2 text-amber-700 font-bold">• حان موعد أخذ نسخة جديدة</span>
          )}
        </p>

        <div>
          <label className="block text-sm font-semibold mb-1">فترة التذكير بالنسخ الاحتياطي (بالأيام)</label>
          <select
            value={intervalDays}
            onChange={(e) => setIntervalDays(Number(e.target.value))}
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white"
          >
            <option value={1}>كل يوم</option>
            <option value={3}>كل 3 أيام</option>
            <option value={7}>كل أسبوع (7 أيام)</option>
            <option value={14}>كل أسبوعين</option>
            <option value={30}>كل شهر (30 يوم)</option>
          </select>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExportBackup()}
            className="flex-1 min-h-[48px] px-4 rounded-xl bg-emerald-700 text-white font-bold text-sm"
          >
            تحميل نسخة احتياطية كاملة (JSON)
          </button>

          <label className="flex-1 min-h-[48px] px-4 rounded-xl border border-slate-300 flex items-center justify-center cursor-pointer font-bold text-sm">
            استعادة نسخة
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleRestoreFile(file);
              }}
              className="hidden"
            />
          </label>
        </div>
      </div>
    </div>
  );
}
