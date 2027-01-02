import { useState, type ChangeEvent } from 'react';
import { parseMembersCsv, type ParsedMemberRow } from '../lib/csvFamilies';
import { downloadMembersTemplate } from '../lib/templates';
import { MEMBER_SHEET_NAMES, fileToCsvText } from '../lib/tableFile';
import type { MembersImportResult } from '../lib/repository';

interface MembersImportModalProps {
  onClose: () => void;
  onImportRows: (rows: ParsedMemberRow[]) => Promise<MembersImportResult>;
}

export function MembersImportModal({ onClose, onImportRows }: MembersImportModalProps) {
  const [rows, setRows] = useState<ParsedMemberRow[]>([]);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<MembersImportResult | null>(null);

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setResult(null);
    try {
      setRows(parseMembersCsv(await fileToCsvText(file, MEMBER_SHEET_NAMES)));
    } catch {
      setRows([]);
      window.alert('تعذرت قراءة الملف. تأكد أنه ملف Excel (.xlsx) أو CSV سليم.');
    } finally {
      input.value = ''; // lets the same file be chosen again
    }
  }

  const validRows = rows.filter((r) => r.errors.length === 0);

  async function handleConfirm() {
    if (validRows.length === 0) return;
    setImporting(true);
    try {
      setResult(await onImportRows(validRows));
      setRows([]);
    } finally {
      setImporting(false);
    }
  }

  return (
    <div dir="rtl" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-2xl rounded-2xl p-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xl font-bold">استيراد أفراد الأسر من Excel</h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[48px] px-3 rounded-xl bg-slate-100 font-semibold"
          >
            إغلاق
          </button>
        </div>

        <p className="text-sm text-slate-600 mb-3 leading-6">
          كل سطر = فرد واحد، ويُربط بعائلته عبر <strong>رقم العائلة</strong> (يجب أن تكون العائلات
          مستوردة أولاً). أضف كل الأفراد بمن فيهم رب الأسرة. تكرار الاستيراد آمن: الأفراد الموجودون
          لا يُضافون مرة ثانية.
        </p>

        <div className="flex flex-wrap gap-3 mb-4">
          <button
            type="button"
            onClick={() => void downloadMembersTemplate()}
            className="min-h-[48px] px-4 rounded-xl bg-slate-800 text-white font-semibold"
          >
            تحميل قالب الأفراد
          </button>
          <label className="min-h-[48px] px-4 rounded-xl border border-slate-300 flex items-center cursor-pointer font-semibold">
            اختيار ملف Excel
            <input type="file" accept=".xlsx,.xls,.csv,text/csv" onChange={handleFileChange} className="hidden" />
          </label>
        </div>

        {result && (
          <div className="mb-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm leading-7">
            تمت إضافة <strong>{result.added}</strong> فرداً{result.updated > 0 && <> وتحديث <strong>{result.updated}</strong></>}.
            {result.duplicates > 0 && <> تم تجاهل {result.duplicates} مكرر.</>}
            {result.unknownFamily > 0 && (
              <> لم تُوجد عائلة لـ {result.unknownFamily} سطراً (تأكد من رقم العائلة).</>
            )}
          </div>
        )}

        {rows.length > 0 && (
          <>
            <p className="text-sm text-slate-700 mb-3">
              الإجمالي: <strong>{rows.length}</strong> | صالحة:{' '}
              <strong className="text-emerald-700">{validRows.length}</strong> | بها أخطاء:{' '}
              <strong className="text-red-700">{rows.length - validRows.length}</strong>
            </p>

            <div className="border rounded-xl overflow-x-auto mb-4 max-h-72">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-100 sticky top-0">
                  <tr>
                    <th className="p-2">سطر</th>
                    <th className="p-2">العائلة</th>
                    <th className="p-2">الاسم</th>
                    <th className="p-2">الميلاد</th>
                    <th className="p-2">الحالة / أخطاء</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.rowNumber} className="border-t">
                      <td className="p-2">{r.rowNumber}</td>
                      <td className="p-2">{r.family_number || '—'}</td>
                      <td className="p-2">{r.full_name || '—'}</td>
                      <td className="p-2" dir="ltr">{r.birth_date ?? '—'}</td>
                      <td className="p-2">
                        {r.errors.length === 0 ? (
                          <span className="text-emerald-700 font-semibold">جاهز</span>
                        ) : (
                          <span className="text-red-700">{r.errors.join('، ')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <button
              type="button"
              disabled={validRows.length === 0 || importing}
              onClick={handleConfirm}
              className="w-full min-h-[52px] rounded-xl bg-emerald-700 text-white font-bold disabled:opacity-50"
            >
              {importing ? 'جاري الاستيراد...' : `اعتماد وحفظ ${validRows.length} فرداً`}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
