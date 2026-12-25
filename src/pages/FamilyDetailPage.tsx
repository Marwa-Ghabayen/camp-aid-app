import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { db } from '../db/dexie';
import { openSmsAidNotice, openWhatsAppAidNotice } from '../lib/messaging';
import { calcAge, formatAge } from '../lib/age';
import { loadAidHistory, type AidHistoryRow } from '../lib/aidHistory';
import {
  aidSheet,
  downloadWorkbook,
  exportDateStamp,
  familiesSheet,
  membersSheet,
} from '../lib/exportExcel';
import type { Family, FamilyMember } from '../types/domain';
import { CAMP_NAME } from '../config';

interface FamilyDetailPageProps {
  family: Family;
  onBack: () => void;
}

export function FamilyDetailPage({ family, onBack }: FamilyDetailPageProps) {
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [history, setHistory] = useState<AidHistoryRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [distributionsLoaded, setDistributionsLoaded] = useState(false);
  const [aidLabel, setAidLabel] = useState('طرد غذائي');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const sub = liveQuery(() => db.members.where('family_id').equals(family.id).toArray()).subscribe({
      next: (rows) =>
        setMembers(
          [...rows].sort((a, b) => (a.birth_date ?? '9999').localeCompare(b.birth_date ?? '9999'))
        ),
      error: () => setMembers([]),
    });
    return () => sub.unsubscribe();
  }, [family.id]);

  useEffect(() => {
    let cancelled = false;
    setHistoryLoading(true);
    void loadAidHistory(family.id).then((res) => {
      if (cancelled) return;
      setHistory(res.rows);
      setDistributionsLoaded(res.distributionsLoaded);
      setHistoryLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [family.id]);

  async function handleExport() {
    setExporting(true);
    try {
      await downloadWorkbook(`family-${family.family_number}-${exportDateStamp()}`, [
        familiesSheet([family], history),
        membersSheet([family], members),
        aidSheet([family], history),
      ]);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div dir="rtl" className="min-h-screen bg-slate-100 p-4">
      <div className="max-w-2xl mx-auto space-y-4">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[48px] px-4 rounded-xl bg-white border border-slate-300 font-semibold"
          >
            ← العودة إلى العائلات
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExport()}
            className="min-h-[48px] px-4 rounded-xl bg-white border border-slate-300 font-semibold disabled:opacity-60"
          >
            {exporting ? 'جاري التجهيز...' : 'تصدير Excel'}
          </button>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-2">
          <p className="text-sm font-extrabold text-emerald-800">{CAMP_NAME}</p>
          <h1 className="text-2xl font-bold">
            #{family.family_number} — {family.head_name}
          </h1>
          <p className="text-slate-700">
            رقم الهوية: <strong dir="ltr">{family.national_id ?? '—'}</strong>
            {!family.national_id && family.id_last4 && (
              <span className="text-slate-500 text-sm"> (محفوظ سابقاً: آخر 4 أرقام {family.id_last4})</span>
            )}
          </p>
          <p className="text-slate-700">السكن الأصلي: <strong>{family.original_residence ?? '—'}</strong></p>
          <p className="text-slate-700">رقم الخيمة: <strong>{family.tent_number}</strong></p>
          <p className="text-slate-700">عدد الأفراد: <strong>{family.members_count}</strong></p>
          <p className="text-slate-700">الجوال: <strong>{family.phone ?? 'غير مسجل'}</strong></p>
          <p className="text-slate-700">
            الحالة: <strong>{family.status === 'active' ? 'مقيمة في المخيم' : 'غادرت المخيم'}</strong>
          </p>
          {family.note && <p className="text-slate-600">ملاحظة: {family.note}</p>}

          {family.phone && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <label className="block text-sm font-semibold text-slate-700">
                إشعار استلام مساعدة (يفتح تطبيق الهاتف بالرسالة الجاهزة)
              </label>
              <input
                type="text"
                value={aidLabel}
                onChange={(e) => setAidLabel(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 text-sm"
                placeholder="مثال: طرد غذائي أو حليب أطفال"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => openWhatsAppAidNotice(family, aidLabel)}
                  className="min-h-[46px] px-4 rounded-xl bg-emerald-700 text-white font-semibold text-sm"
                >
                  إرسال عبر واتساب
                </button>
                <button
                  type="button"
                  onClick={() => openSmsAidNotice(family, aidLabel)}
                  className="min-h-[46px] px-4 rounded-xl bg-slate-800 text-white font-semibold text-sm"
                >
                  إرسال SMS
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200">
          <h2 className="text-lg font-bold mb-3">أفراد الأسرة ({members.length})</h2>
          {members.length === 0 ? (
            <p className="text-slate-500 text-sm">
              لم تُسجَّل بيانات أفراد هذه الأسرة بعد. اضغط "تعديل" من قائمة العائلات لإضافتهم.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="p-2">#</th>
                    <th className="p-2">الاسم</th>
                    <th className="p-2">رقم الهوية</th>
                    <th className="p-2">تاريخ الميلاد</th>
                    <th className="p-2">العمر</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((m, i) => (
                    <tr key={m.id} className="border-t">
                      <td className="p-2">{i + 1}</td>
                      <td className="p-2 font-semibold">{m.full_name}</td>
                      <td className="p-2" dir="ltr">{m.national_id ?? '—'}</td>
                      <td className="p-2" dir="ltr">{m.birth_date ?? '—'}</td>
                      <td className="p-2">{formatAge(calcAge(m.birth_date))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200">
          <h2 className="text-lg font-bold mb-3">سجل المساعدات ({history.length})</h2>
          {historyLoading ? (
            <p className="text-slate-500 text-sm">جاري التحميل...</p>
          ) : history.length === 0 ? (
            <p className="text-slate-500 text-sm">لا توجد مساعدات مسجلة لهذه العائلة بعد.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="p-2">التاريخ</th>
                    <th className="p-2">النوع</th>
                    <th className="p-2">المساعدة</th>
                    <th className="p-2">الكمية</th>
                    <th className="p-2">المصدر</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.id} className="border-t">
                      <td className="p-2" dir="ltr">{h.date || '—'}</td>
                      <td className="p-2 font-semibold">{h.type}</td>
                      <td className="p-2">{h.name || '—'}</td>
                      <td className="p-2">{h.quantity || '—'}</td>
                      <td className="p-2 text-slate-500">{h.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!historyLoading && !distributionsLoaded && (
            <p className="text-xs text-amber-700 mt-3">
              لا يوجد اتصال بالإنترنت، فالمعروض هو السجل المحفوظ على هذا الجهاز فقط. أعد فتح الصفحة عند توفر الاتصال لعرض كل التوزيعات.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
