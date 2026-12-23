import { useEffect, useState } from 'react';
import { db } from '../db/dexie';
import { supabase } from '../lib/supabase';
import { openSmsAidNotice, openWhatsAppAidNotice } from '../lib/messaging';
import { CATEGORY_LABELS, type BaselineReceipt, type Family } from '../types/domain';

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

  return (
    <div dir="rtl" className="min-h-screen bg-slate-100 p-4">
      <div className="max-w-2xl mx-auto space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[48px] px-4 rounded-xl bg-white border border-slate-300 font-semibold"
        >
          ← العودة إلى العائلات
        </button>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-2">
          <h1 className="text-2xl font-bold">
            #{family.family_number} — {family.head_name}
          </h1>
          <p className="text-slate-700">رقم الخيمة: <strong>{family.tent_number}</strong></p>
          <p className="text-slate-700">عدد الأفراد: <strong>{family.members_count}</strong></p>
          <p className="text-slate-700">الجوال: <strong>{family.phone ?? 'غير مسجل'}</strong></p>
          <p className="text-slate-700">آخر 4 أرقام للهوية: <strong>{family.id_last4 ?? '—'}</strong></p>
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
          <h2 className="text-lg font-bold mb-3">سجل الاستلام حسب الصنف</h2>
          {history.length === 0 ? (
            <p className="text-slate-500 text-sm">لا يوجد سجل استلام مسجل لهذه العائلة بعد.</p>
          ) : (
            <ul className="divide-y">
              {history.map((h) => (
                <li key={h.id} className="py-3 flex items-center justify-between text-sm">
                  <div>
                    <span className="font-bold">{h.category}</span>
                    <span className="text-slate-500 mr-2">({h.source})</span>
                  </div>
                  <div className="text-slate-700">
                    {h.quantity ? `${h.quantity} • ` : ''}
                    {h.date}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
