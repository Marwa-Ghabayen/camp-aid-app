import { useCallback, useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { db } from '../db/dexie';
import { loadAidHistory, type AidHistoryRow } from '../lib/aidHistory';
import { downloadWorkbook, exportDateStamp } from '../lib/exportExcel';
import { parseFamilyNumbers } from '../lib/numbersInput';
import { defaultQuantityFor, setAidItemStatus, setDistribution } from '../lib/repository';
import { CATEGORY_LABELS, type AidItem, type Distribution, type Family } from '../types/domain';
import { CAMP_NAME } from '../config';
import { Icon } from '../components/Icon';
import { Chip, EmptyState, IconButton, PageHeader, Toast } from '../components/ui';

interface DistributionPageProps {
  itemId: string;
  canEdit: boolean;
  userId: string;
  onBack: () => void;
}

type Tab = 'pending' | 'received' | 'skipped' | 'all';

interface Entry {
  family: Family;
  dist: Distribution | undefined;
  state: 'pending' | 'received' | 'skipped';
  last: string | undefined;
  quantity: number;
}

const RECENT_DAYS = 7;

function daysSince(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((today - new Date(y, m - 1, d).getTime()) / 86400000);
}

function timeLabel(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function DistributionPage({ itemId, canEdit, userId, onBack }: DistributionPageProps) {
  const [item, setItem] = useState<AidItem | undefined>();
  const [families, setFamilies] = useState<Family[]>([]);
  const [dists, setDists] = useState<Distribution[]>([]);
  const [history, setHistory] = useState<AidHistoryRow[]>([]);
  const [tab, setTab] = useState<Tab>('pending');
  const [query, setQuery] = useState('');
  const [numbersText, setNumbersText] = useState('');
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);

  useEffect(() => {
    const subs = [
      liveQuery(() => db.aidItems.get(itemId)).subscribe({ next: setItem }),
      liveQuery(() => db.families.toArray()).subscribe({ next: setFamilies }),
      liveQuery(() => db.distributions.where('aid_item_id').equals(itemId).toArray()).subscribe({ next: setDists }),
      liveQuery(() => loadAidHistory()).subscribe({ next: (r) => setHistory(r.rows) }),
    ];
    return () => subs.forEach((s) => s.unsubscribe());
  }, [itemId]);

  const showToast = useCallback((text: string, undo?: () => void) => {
    setToast({ text, undo });
    window.setTimeout(() => setToast(null), undo ? 9000 : 3500);
  }, []);

  const entries: Entry[] = useMemo(() => {
    if (!item) return [];
    const distByFamily = new Map(dists.map((d) => [d.family_id, d]));
    const lastByFamily = new Map<string, string>();
    for (const row of history) {
      if (row.category !== item.category || row.aid_item_id === item.id || !row.date) continue;
      const prev = lastByFamily.get(row.family_id);
      if (!prev || row.date > prev) lastByFamily.set(row.family_id, row.date);
    }
    return families
      .filter((f) => f.status === 'active' || distByFamily.get(f.id)?.status === 'received')
      .map((family) => {
        const dist = distByFamily.get(family.id);
        const state: Entry['state'] =
          dist?.status === 'received' ? 'received' : dist?.status === 'skipped' ? 'skipped' : 'pending';
        return {
          family,
          dist,
          state,
          last: lastByFamily.get(family.id),
          quantity: dist && dist.status !== 'planned' ? Number(dist.quantity) : defaultQuantityFor(item, family),
        };
      });
  }, [item, families, dists, history]);

  const counts = useMemo(
    () => ({
      pending: entries.filter((e) => e.state === 'pending').length,
      received: entries.filter((e) => e.state === 'received').length,
      skipped: entries.filter((e) => e.state === 'skipped').length,
      all: entries.length,
    }),
    [entries]
  );

  const receivedQty = useMemo(
    () => entries.filter((e) => e.state === 'received').reduce((sum, e) => sum + e.quantity, 0),
    [entries]
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = entries.filter((e) => {
      if (tab !== 'all' && e.state !== tab) return false;
      if (!q) return true;
      return (
        e.family.head_name.toLowerCase().includes(q) ||
        e.family.tent_number.toLowerCase().includes(q) ||
        String(e.family.family_number).includes(q) ||
        (e.family.phone ?? '').includes(q)
      );
    });
    // Rotation: families that never received this type, then the longest wait, come first.
    return list.sort((a, b) => {
      if (tab === 'received') return (b.dist?.received_at ?? '').localeCompare(a.dist?.received_at ?? '');
      if (a.last !== b.last) {
        if (!a.last) return -1;
        if (!b.last) return 1;
        return a.last.localeCompare(b.last);
      }
      return a.family.family_number - b.family.family_number;
    });
  }, [entries, tab, query]);

  const typed = useMemo(() => {
    const { numbers, invalid } = parseFamilyNumbers(numbersText);
    const byNumber = new Map(entries.map((e) => [e.family.family_number, e]));
    const toMark: Entry[] = [];
    const already: number[] = [];
    const unknown: number[] = [];
    for (const n of numbers) {
      const e = byNumber.get(n);
      if (!e) unknown.push(n);
      else if (e.state === 'received') already.push(n);
      else toMark.push(e);
    }
    return { toMark, already, unknown, invalid, any: numbers.length > 0 || invalid.length > 0 };
  }, [numbersText, entries]);

  if (!item) {
    return (
      <div dir="rtl" className="min-h-screen">
        <PageHeader title="الدفعة" onBack={onBack} />
        <p className="p-6 text-slate-600">جاري تحميل الدفعة...</p>
      </div>
    );
  }

  const closed = item.status === 'closed';
  const active = canEdit && !closed;
  const total = Number(item.total_quantity);
  const remaining = total - receivedQty;
  const pct = counts.all > 0 ? Math.min(100, Math.round((counts.received / counts.all) * 100)) : 0;

  async function markReceived(entry: Entry) {
    if (!item) return;
    if (remaining < entry.quantity) {
      const ok = window.confirm(
        `الكمية المتبقية (${remaining} ${item.unit}) لا تكفي لهذه العائلة (${entry.quantity}). هل تريد المتابعة؟`
      );
      if (!ok) return;
    }
    const wasState = entry.state;
    const prev = entry.dist;
    await setDistribution({
      aidItemId: item.id,
      familyId: entry.family.id,
      status: 'received',
      quantity: entry.quantity,
      userId,
    });
    showToast(`تم تسجيل استلام ${entry.family.head_name}`, () => {
      void setDistribution({
        aidItemId: item.id,
        familyId: entry.family.id,
        status: wasState === 'skipped' ? 'skipped' : 'planned',
        quantity: entry.quantity,
        userId,
        skipReason: prev?.skip_reason ?? null,
      });
      setToast(null);
    });
  }

  async function markSkipped(entry: Entry) {
    if (!item) return;
    const reason = window.prompt('سبب عدم الاستلام (اختياري):', '');
    if (reason === null) return;
    await setDistribution({
      aidItemId: item.id,
      familyId: entry.family.id,
      status: 'skipped',
      quantity: entry.quantity,
      userId,
      skipReason: reason,
    });
    showToast(`تم تسجيل "لم تحضر" للعائلة ${entry.family.head_name}`);
  }

  async function undo(entry: Entry) {
    if (!item) return;
    await setDistribution({
      aidItemId: item.id,
      familyId: entry.family.id,
      status: 'planned',
      quantity: entry.quantity,
      userId,
    });
    showToast('تم التراجع.');
  }

  async function markTyped() {
    if (!item || typed.toMark.length === 0) return;
    const need = typed.toMark.reduce((s, e) => s + e.quantity, 0);
    if (remaining < need) {
      const ok = window.confirm(
        `الكمية المتبقية (${remaining} ${item.unit}) لا تكفي لـ ${typed.toMark.length} عائلة (تحتاج ${need}). هل تريد المتابعة؟`
      );
      if (!ok) return;
    }
    for (const e of typed.toMark) {
      await setDistribution({
        aidItemId: item.id,
        familyId: e.family.id,
        status: 'received',
        quantity: e.quantity,
        userId,
      });
    }
    setNumbersText('');
    showToast(`تم تسجيل استلام ${typed.toMark.length} عائلة.`);
  }

  async function handleExport() {
    if (!item) return;
    const rows = [...entries]
      .sort((a, b) => a.family.family_number - b.family.family_number)
      .map((e) => [
        e.family.family_number,
        e.family.head_name,
        e.family.tent_number,
        e.family.phone ?? '',
        e.family.members_count,
        e.state === 'received' ? 'استلمت' : e.state === 'skipped' ? 'لم تحضر' : 'لم تستلم',
        e.state === 'received' ? e.quantity : '',
        e.state === 'received' ? timeLabel(e.dist?.received_at ?? null) : '',
        e.dist?.skip_reason ?? '',
      ]);
    await downloadWorkbook(`distribution-${exportDateStamp()}`, [
      {
        name: 'كشف التوزيع',
        header: ['رقم العائلة', 'رب الأسرة', 'الخيمة', 'الجوال', 'عدد الأفراد', 'الحالة', 'الكمية', 'وقت الاستلام', 'سبب عدم الاستلام'],
        widths: [11, 26, 10, 14, 11, 12, 10, 18, 24],
        rows,
      },
    ]);
  }

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: 'pending', label: `لم يستلم (${counts.pending})` },
    { key: 'received', label: `استلم (${counts.received})` },
    { key: 'skipped', label: `لم تحضر (${counts.skipped})` },
    { key: 'all', label: `الكل (${counts.all})` },
  ];

  return (
    <div dir="rtl" className="min-h-screen pb-28">
      <div className="print:hidden">
        <PageHeader
          title={item.name || CATEGORY_LABELS[item.category]}
          subtitle={`${CATEGORY_LABELS[item.category]} • ${item.received_date}${item.donor ? ` • ${item.donor}` : ''}`}
          onBack={onBack}
          actions={
            <>
              <IconButton icon="print" label="طباعة الكشف" onClick={() => window.print()} />
              <IconButton icon="download" label="تصدير Excel" onClick={() => void handleExport()} />
            </>
          }
        />

        <main className="max-w-3xl mx-auto px-4 py-4 space-y-3">
          <div className="card p-4 space-y-3">
            <div className="flex items-end justify-between gap-2">
              <div>
                <div className="text-3xl font-extrabold text-emerald-700 leading-none">
                  {counts.received}
                  <span className="text-base text-slate-500 font-bold"> / {counts.all} عائلة</span>
                </div>
                <div className="text-xs text-slate-600 mt-1">
                  لكل عائلة: {Number(item.per_family_quantity ?? 1)} {item.unit}
                  {item.distribution_mode === 'per_member' ? ' × عدد الأفراد' : ''}
                </div>
              </div>
              <Chip tone={remaining < 0 ? 'red' : remaining === 0 ? 'amber' : 'blue'}>
                المتبقي {remaining} من {total} {item.unit}
              </Chip>
            </div>
            <div className="h-3.5 rounded-full bg-slate-200 overflow-hidden">
              <div className="h-full bg-emerald-600 rounded-full transition-all" style={{ width: `${pct}%` }} />
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => void setAidItemStatus(item.id, closed ? 'open' : 'closed')}
                className="btn btn-soft w-full !min-h-[44px]"
              >
                {closed ? 'إعادة فتح الدفعة' : 'إغلاق الدفعة'}
              </button>
            )}
          </div>

          {closed && (
            <div className="p-3 rounded-xl bg-slate-200 text-slate-800 text-sm font-semibold">
              هذه الدفعة مغلقة، ولا يمكن تسجيل استلام جديد حتى تعيد فتحها.
            </div>
          )}
          {!canEdit && (
            <div className="p-3 rounded-xl bg-saffron-50 border border-saffron-300 text-saffron-700 text-sm font-semibold">
              صلاحيتك للعرض فقط، فلا يمكنك تسجيل الاستلام.
            </div>
          )}

          {active && (
            <div className="card p-4 space-y-3 !border-emerald-200">
              <h3 className="font-extrabold flex items-center gap-2">
                <Icon name="list" className="w-5 h-5 text-emerald-700" />
                تسجيل سريع بأرقام العائلات
              </h3>
              <textarea
                rows={2}
                dir="ltr"
                className="field !py-3 !min-h-[72px] text-center text-lg font-bold"
                value={numbersText}
                onChange={(e) => setNumbersText(e.target.value)}
                placeholder="مثال: 1, 5, 7-12"
                aria-label="أرقام العائلات"
              />
              {typed.any && (
                <div className="text-sm leading-7 space-y-1">
                  {typed.toMark.length > 0 && (
                    <p className="font-bold text-emerald-800">
                      سيتم تسجيل استلام {typed.toMark.length} عائلة:{' '}
                      <span className="font-semibold text-slate-700">
                        {typed.toMark.map((e) => `${e.family.family_number} ${e.family.head_name}`).join('، ')}
                      </span>
                    </p>
                  )}
                  {typed.already.length > 0 && (
                    <p className="text-slate-600">مسجلة مسبقاً (تُتجاهل): {typed.already.join('، ')}</p>
                  )}
                  {typed.unknown.length > 0 && (
                    <p className="text-red-700 font-semibold">
                      أرقام غير موجودة بين العائلات المقيمة: {typed.unknown.join('، ')}
                    </p>
                  )}
                  {typed.invalid.length > 0 && (
                    <p className="text-red-700 font-semibold">غير مفهوم: {typed.invalid.join('، ')}</p>
                  )}
                </div>
              )}
              <button
                type="button"
                disabled={typed.toMark.length === 0}
                onClick={() => void markTyped()}
                className="btn btn-primary w-full !min-h-[52px]"
              >
                <Icon name="check" className="w-5 h-5" />
                {typed.toMark.length > 0 ? `تسجيل استلام ${typed.toMark.length} عائلة` : 'تسجيل الاستلام'}
              </button>
            </div>
          )}

          <div className="relative">
            <Icon name="search" className="w-5 h-5 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث بالاسم أو الخيمة أو رقم العائلة أو الجوال..."
              className="field !pr-11"
            />
          </div>

          <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`btn !min-h-[44px] text-sm ${tab === t.key ? 'btn-primary' : 'btn-soft'}`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'pending' && (
            <p className="text-xs text-slate-600">
              الترتيب بالدور: من لم تستلم هذا الصنف من قبل أولاً، ثم الأقدم استلاماً.
            </p>
          )}

          <div className="space-y-2.5">
            {visible.map((e) => {
              const days = e.last ? daysSince(e.last) : null;
              const recent = days !== null && days < RECENT_DAYS;
              return (
                <div key={e.family.id} className="card p-3.5 space-y-3">
                  <div className="flex items-start gap-3">
                    <span className="shrink-0 w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 font-extrabold text-lg flex items-center justify-center">
                      {e.family.family_number}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-extrabold truncate">{e.family.head_name}</div>
                      <div className="flex flex-wrap gap-1.5 mt-1">
                        <Chip icon="tent">خيمة {e.family.tent_number}</Chip>
                        <Chip icon="users">{e.family.members_count} أفراد</Chip>
                        <Chip tone="blue">
                          {e.quantity} {item.unit}
                        </Chip>
                      </div>
                      <div className={`text-xs mt-1.5 font-bold ${recent ? 'text-saffron-700' : 'text-slate-500'}`}>
                        {e.last
                          ? `آخر استلام من هذا الصنف: قبل ${days} يوماً (${e.last})${recent ? ' ⚠' : ''}`
                          : 'لم تستلم من هذا الصنف من قبل'}
                      </div>
                      {e.state === 'received' && (
                        <div className="text-xs text-emerald-700 font-bold mt-1">✔ استلمت {timeLabel(e.dist?.received_at ?? null)}</div>
                      )}
                      {e.state === 'skipped' && (
                        <div className="text-xs text-red-700 font-bold mt-1">
                          لم تحضر{e.dist?.skip_reason ? `: ${e.dist.skip_reason}` : ''}
                        </div>
                      )}
                    </div>
                  </div>

                  {active && e.state === 'pending' && (
                    <div className="flex gap-2">
                      <button type="button" onClick={() => void markReceived(e)} className="btn btn-primary flex-1 !min-h-[58px] text-lg">
                        <Icon name="check" className="w-6 h-6" />
                        تم الاستلام
                      </button>
                      <button type="button" onClick={() => void markSkipped(e)} className="btn btn-soft !min-h-[58px]">
                        لم تحضر
                      </button>
                    </div>
                  )}
                  {active && e.state === 'skipped' && (
                    <div className="flex gap-2">
                      <button type="button" onClick={() => void markReceived(e)} className="btn btn-primary flex-1 !min-h-[54px]">
                        <Icon name="check" className="w-5 h-5" />
                        تم الاستلام
                      </button>
                      <button type="button" onClick={() => void undo(e)} className="btn btn-soft !min-h-[54px]">
                        تراجع
                      </button>
                    </div>
                  )}
                  {active && e.state === 'received' && (
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`إلغاء تسجيل استلام ${e.family.head_name}؟`)) void undo(e);
                      }}
                      className="btn btn-soft w-full !min-h-[46px]"
                    >
                      <Icon name="undo" className="w-4.5 h-4.5" />
                      تراجع عن الاستلام
                    </button>
                  )}
                </div>
              );
            })}
            {visible.length === 0 && <EmptyState icon="users" title="لا توجد عائلات في هذا القسم" />}
          </div>
        </main>

        {toast && <Toast text={toast.text} action={toast.undo ? { label: 'تراجع', onClick: toast.undo } : undefined} />}
      </div>

      {/* ---------- print sheet (signature list) ---------- */}
      <div className="hidden print:block p-4 text-black">
        <h1 className="text-xl font-bold mb-1">{CAMP_NAME} — كشف توزيع</h1>
        <p className="mb-3 text-sm">
          {item.name || CATEGORY_LABELS[item.category]} • {CATEGORY_LABELS[item.category]} • {item.received_date}
          {item.donor ? ` • ${item.donor}` : ''}
        </p>
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr>
              {['م', 'رقم العائلة', 'اسم رب الأسرة', 'الخيمة', 'الجوال', 'الأفراد', 'الكمية', 'التوقيع / الملاحظات'].map((h) => (
                <th key={h} className="border border-black p-1 text-right">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...entries]
              .sort((a, b) => a.family.family_number - b.family.family_number)
              .map((e, i) => (
                <tr key={e.family.id}>
                  <td className="border border-black p-1">{i + 1}</td>
                  <td className="border border-black p-1">{e.family.family_number}</td>
                  <td className="border border-black p-1">{e.family.head_name}</td>
                  <td className="border border-black p-1">{e.family.tent_number}</td>
                  <td className="border border-black p-1">{e.family.phone ?? ''}</td>
                  <td className="border border-black p-1">{e.family.members_count}</td>
                  <td className="border border-black p-1">{e.quantity} {item.unit}</td>
                  <td className="border border-black p-1 w-40">
                    {e.state === 'received' ? '✔ استلمت' : e.state === 'skipped' ? 'لم تحضر' : ''}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
