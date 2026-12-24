import { useEffect, useState } from 'react';
import { db } from '../db/dexie';
import { supabase } from '../lib/supabase';
import { openSmsAidNotice, openWhatsAppAidNotice } from '../lib/messaging';
import {
  CAMP_NAME,
  CATEGORY_LABELS,
  calculateAge,
  type BaselineReceipt,
  type Family,
} from '../types/domain';

interface FamilyDetailPageProps {
  family: Family;
  onBack: () => void;
}

interface ReceiptHistoryRow {
  id: string;
  source: 'توزيع' | 'استيراد سابق';
  category: string;
  date: string;
  quantity?: string;
}

export function FamilyDetailPage({ family, onBack }: FamilyDetailPageProps) {
  const [history, setHistory] = useState<ReceiptHistoryRow[]>([]);
  const [aidLabel, setAidLabel] = useState('طرد غذائي');

  useEffect(() => {
    async function loadHistory() {
      const rows: ReceiptHistoryRow[] = [];

      const baselines: BaselineReceipt[] = await db.baselineReceipts
        .where('family_id')
        .equals(family.id)
        .toArray();

      for (const b of baselines) {
        rows.push({
          id: b.id,
          source: 'استيراد سابق',
          category: CATEGORY_LABELS[b.category],
          date: b.last_received_at.slice(0, 10),
        });
      }

      if (navigator.onLine) {
        const { data } = await supabase
          .from('distributions')
          .select('id, quantity, received_at, status, aid_items(name, category, unit)')
          .eq('family_id', family.id)
          .eq('status', 'received');

        if (data) {
          for (const d of data as unknown as Array<{
            id: string;
            quantity: number;
            received_at: string | null;
            aid_items?: { category?: keyof typeof CATEGORY_LABELS; unit?: string };
          }>) {
            const catKey = d.aid_items?.category ?? 'other';
            rows.push({
              id: d.id,
              source: 'توزيع',
              category: CATEGORY_LABELS[catKey],
              date: (d.received_at ?? '').slice(0, 10),
              quantity: `${d.quantity} ${d.aid_items?.unit ?? ''}`,
            });
          }
        }
      }

      rows.sort((a, b) => b.date.localeCompare(a.date));
      setHistory(rows);
    }

    void loadHistory();
  }, [family.id]);

  const fullNationalId = family.national_id ?? family.id_last4 ?? 'غير مسجل';

  return (
    <div dir="rtl" className="min-h-screen bg-slate-100 p-4">
      <div className="max-w-3xl mx-auto space-y-4">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[48px] px-4 rounded-xl bg-white border border-slate-300 font-semibold"
          >
            ← العودة إلى العائلات
          </button>
          <span className="text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-full">
            {CAMP_NAME}
          </span>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-2">
          <h1 className="text-2xl font-bold">
            #{family.family_number} — {family.head_name}
          </h1>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm text-slate-700 pt-1">
            <p>رقم الهوية الكامل: <strong>{fullNationalId}</strong></p>
            <p>الجوال: <strong>{family.phone ?? 'غير مسجل'}</strong></p>
            <p>رقم الخيمة: <strong>{family.tent_number}</strong></p>
            <p>السكن الأصلي: <strong>{family.original_residence ?? 'غير مسجل'}</strong></p>
            <p>المندوب: <strong>{family.delegate_name ?? 'غير محدد'}</strong></p>
            <p>عدد الأفراد: <strong>{family.members_count}</strong></p>
            <p>
              الحالة: <strong>{family.status === 'active' ? 'مقيمة في المخيم' : 'غادرت المخيم'}</strong>
            </p>
          </div>
          {family.note && <p className="text-slate-600 text-sm pt-1">ملاحظة: {family.note}</p>}

          {family.phone && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <label className="block text-sm font-semibold text-slate-700">
                إشعار استلام مساعدة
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
          <h2 className="text-lg font-bold mb-3">
            أفراد الأسرة ({family.members?.length ?? 0})
          </h2>
          {!family.members || family.members.length === 0 ? (
            <p className="text-slate-500 text-sm">لا توجد تفاصيل أفراد مسجلة بعد.</p>
          ) : (
            <div className="overflow-x-auto border rounded-xl">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="p-2.5">الاسم</th>
                    <th className="p-2.5">رقم الهوية</th>
                    <th className="p-2.5">تاريخ الميلاد</th>
                    <th className="p-2.5">العمر</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {family.members.map((m) => (
                    <tr key={m.id}>
                      <td className="p-2.5 font-semibold">{m.full_name}</td>
                      <td className="p-2.5">{m.national_id || '—'}</td>
                      <td className="p-2.5">{m.birth_date || '—'}</td>
                      <td className="p-2.5 font-bold text-emerald-800">
                        {calculateAge(m.birth_date) !== null ? `${calculateAge(m.birth_date)} سنة` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200">
          <h2 className="text-lg font-bold mb-3">سجل المساعدات الكامل للعائلة</h2>
          {history.length === 0 ? (
            <p className="text-slate-500 text-sm">لا يوجد سجل استلام مسجل لهذه العائلة بعد.</p>
          ) : (
            <div className="overflow-x-auto border rounded-xl">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="p-2.5">التاريخ</th>
                    <th className="p-2.5">نوع المساعدة / الصنف</th>
                    <th className="p-2.5">الكمية</th>
                    <th className="p-2.5">المصدر</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {history.map((h) => (
                    <tr key={h.id}>
                      <td className="p-2.5">{h.date || '—'}</td>
                      <td className="p-2.5 font-bold">{h.category}</td>
                      <td className="p-2.5">{h.quantity || '—'}</td>
                      <td className="p-2.5 text-slate-600">{h.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
