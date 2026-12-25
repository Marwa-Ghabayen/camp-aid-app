import { useState, type ChangeEvent } from 'react';
import { parseFamiliesCsv, type ParsedFamilyRow } from '../lib/csvFamilies';
import { downloadFamilyTemplate } from '../lib/templates';
import { FAMILY_SHEET_NAMES, fileToCsvText } from '../lib/tableFile';

interface CsvImportModalProps {
  onClose: () => void;
  onImportRows: (rows: ParsedFamilyRow[]) => Promise<void>;
}

export function CsvImportModal({ onClose, onImportRows }: CsvImportModalProps) {
  const [rows, setRows] = useState<ParsedFamilyRow[]>([]);
  const [importing, setImporting] = useState(false);

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    try {
      setRows(parseFamiliesCsv(await fileToCsvText(file, FAMILY_SHEET_NAMES)));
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
      await onImportRows(validRows);
      onClose();
    } finally {
      setImporting(false);
    }
  }

  return (
    <div dir="rtl" className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-2xl rounded-2xl p-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-bold">استيراد العائلات من Excel</h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[48px] px-3 rounded-xl bg-slate-100 font-semibold"
          >
            إغلاق
          </button>
        </div>

        <p className="text-sm text-slate-600 mb-3 leading-6">
          حمّل القالب، واملأه بعائلات المخيم في Excel، ثم اختره هنا. الأعمدة: رقم العائلة، الاسم،
          الجوال، <strong>رقم الهوية (9 أرقام)</strong>، <strong>السكن الأصلي</strong>، الخيمة، عدد الأفراد.
          اجعل عمودَي الجوال والهوية بصيغة نص حتى لا تُحذف الأصفار.
        </p>

        <div className="flex flex-wrap gap-3 mb-4">
          <button
            type="button"
            onClick={() => void downloadFamilyTemplate()}
            className="min-h-[48px] px-4 rounded-xl bg-slate-800 text-white font-semibold"
          >
            تحميل قالب Excel الجاهز
          </button>
          <label className="min-h-[48px] px-4 rounded-xl border border-slate-300 flex items-center cursor-pointer font-semibold">
            اختيار ملف Excel
            <input type="file" accept=".xlsx,.xls,.csv,text/csv" onChange={handleFileChange} className="hidden" />
          </label>
        </div>

        {rows.length > 0 && (
          <>
            <p className="text-sm text-slate-700 mb-3">
              الإجمالي: <strong>{rows.length}</strong> | صالحة للاستيراد:{' '}
              <strong className="text-emerald-700">{validRows.length}</strong> | بها أخطاء:{' '}
              <strong className="text-red-700">{rows.length - validRows.length}</strong>
            </p>

            <div className="border rounded-xl overflow-x-auto mb-4">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="p-2">سطر</th>
                    <th className="p-2">رقم</th>
                    <th className="p-2">الاسم</th>
                    <th className="p-2">الخيمة</th>
                    <th className="p-2">الحالة / أخطاء</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.rowNumber} className="border-t">
                      <td className="p-2">{r.rowNumber}</td>
                      <td className="p-2">{r.family_number}</td>
                      <td className="p-2">{r.head_name || '—'}</td>
                      <td className="p-2">{r.tent_number || '—'}</td>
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
              {importing ? 'جاري الاستيراد...' : `اعتماد وحفظ ${validRows.length} عائلة`}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
