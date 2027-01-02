import { useCallback, useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { db } from '../db/dexie';
import { calcAge, formatAge } from '../lib/age';
import { loadAidHistory, type AidHistoryRow } from '../lib/aidHistory';
import { ZERO_UUID, isPersonTarget, memberMatchesTarget, targetLabel } from '../lib/aidTargets';
import { downloadWorkbook, exportDateStamp } from '../lib/exportExcel';
import { parseFamilyNumbers } from '../lib/numbersInput';
import { HEALTH_LABELS, RELATION_LABELS, hasCondition, healthText, isOrphan, orphanLabel } from '../lib/people';
import {
  defaultQuantityFor,
  defaultQuantityForPerson,
  setAidItemStatus,
  setDistribution,
} from '../lib/repository';
import { CATEGORY_LABELS, type AidItem, type Distribution, type Family, type FamilyMember } from '../types/domain';
import { CAMP_NAME } from '../config';
import { Icon } from './Icon';
import { Chip, Collapsible, EmptyState, Tabs, Toast } from './ui';

interface DistributionViewProps {
  itemId: string;
  canEdit: boolean;
  userId: string;
}

type Tab = 'pending' | 'received' | 'skipped' | 'all';

interface Entry {
  key: string;
  family: Family;
  member?: FamilyMember;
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

export function DistributionView({ itemId, canEdit, userId }: DistributionViewProps) {
  const [item, setItem] = useState<AidItem | undefined>();
  const [families, setFamilies] = useState<Family[]>([]);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [dists, setDists] = useState<Distribution[]>([]);
  const [history, setHistory] = useState<AidHistoryRow[]>([]);
  const [tab, setTab] = useState<Tab>('pending');
  const [query, setQuery] = useState('');
  const [numbersText, setNumbersText] = useState('');
  const [quickOpen, setQuickOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);

  useEffect(() => {
    const subs = [
      liveQuery(() => db.aidItems.get(itemId)).subscribe({ next: setItem }),
      liveQuery(() => db.families.toArray()).subscribe({ next: setFamilies }),
      liveQuery(() => db.members.toArray()).subscribe({ next: setMembers }),
      liveQuery(() => db.distributions.where('aid_item_id').equals(itemId).toArray()).subscribe({ next: setDists }),
      liveQuery(() => loadAidHistory()).subscribe({ next: (r) => setHistory(r.rows) }),
    ];
    return () => subs.forEach((s) => s.unsubscribe());
  }, [itemId]);

  const showToast = useCallback((text: string, undo?: () => void) => {
    setToast({ text, undo });
    window.setTimeout(() => setToast(null), undo ? 9000 : 3500);
  }, []);

  const person = isPersonTarget(item);

  const entries: Entry[] = useMemo(() => {
    if (!item) return [];
    const familyById = new Map(families.map((f) => [f.id, f]));
    const lastByKey = new Map<string, string>();
    for (const row of history) {
      if (row.category !== item.category || row.aid_item_id === item.id || !row.date) continue;
      const key = person ? (row.member_id ?? '') : row.family_id;
      if (!key) continue;
      const prev = lastByKey.get(key);
      if (!prev || row.date > prev) lastByKey.set(key, row.date);
    }
    const stateOf = (d: Distribution | undefined): Entry['state'] =>
      d?.status === 'received' ? 'received' : d?.status === 'skipped' ? 'skipped' : 'pending';

    if (!person) {
      const byFamily = new Map(dists.filter((d) => !d.member_id || d.member_id === ZERO_UUID).map((d) => [d.family_id, d]));
      return families
        .filter((f) => f.status === 'active' || byFamily.get(f.id)?.status === 'received')
        .map((family) => {
          const dist = byFamily.get(family.id);
          return {
            key: family.id,
            family,
            dist,
            state: stateOf(dist),
            last: lastByKey.get(family.id),
            quantity: dist && dist.status !== 'planned' ? Number(dist.quantity) : defaultQuantityFor(item, family),
          };
        });
    }

    const byMember = new Map(dists.filter((d) => d.member_id && d.member_id !== ZERO_UUID).map((d) => [d.member_id as string, d]));
    const today = new Date();
    const out: Entry[] = [];
    for (const m of members) {
      const family = familyById.get(m.family_id);
      if (!family) continue;
      const dist = byMember.get(m.id);
      const eligible = family.status === 'active' && memberMatchesTarget(m, item, today);
      if (!eligible && !dist) continue;
      out.push({
        key: m.id,
        family,
        member: m,
        dist,
        state: stateOf(dist),
        last: lastByKey.get(m.id),
        quantity: dist && dist.status !== 'planned' ? Number(dist.quantity) : defaultQuantityForPerson(item),
      });
    }
    return out;
  }, [item, person, families, members, dists, history]);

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
        (e.member?.full_name ?? '').toLowerCase().includes(q) ||
        e.family.head_name.toLowerCase().includes(q) ||
        e.family.tent_number.toLowerCase().includes(q) ||
        String(e.family.family_number).includes(q) ||
        (e.family.phone ?? '').includes(q)
      );
    });
    return list.sort((a, b) => {
      if (tab === 'received') return (b.dist?.received_at ?? '').localeCompare(a.dist?.received_at ?? '');
      if (!person && a.last !== b.last) {
        // rotation: never received this type first, then the longest wait
        if (!a.last) return -1;
        if (!b.last) return 1;
        return a.last.localeCompare(b.last);
      }
      return (
        a.family.family_number - b.family.family_number ||
        (a.member?.full_name ?? '').localeCompare(b.member?.full_name ?? '')
      );
    });
  }, [entries, tab, query, person]);

  const typed = useMemo(() => {
    const { numbers, invalid } = parseFamilyNumbers(numbersText);
    const known = new Set(entries.map((e) => e.family.family_number));
    const allFamilyNumbers = new Set(families.filter((f) => f.status === 'active').map((f) => f.family_number));
    const toMark = entries.filter((e) => e.state !== 'received' && numbers.includes(e.family.family_number));
    const unknown = numbers.filter((n) => !allFamilyNumbers.has(n));
    const noRecipients = numbers.filter((n) => allFamilyNumbers.has(n) && !known.has(n));
    return { toMark, unknown, noRecipients, invalid, any: numbers.length > 0 || invalid.length > 0 };
  }, [numbersText, entries, families]);

  if (!item) return <p className="p-6 text-slate-600">جاري تحميل الدفعة...</p>;

  const closed = item.status === 'closed';
  const active = canEdit && !closed;
  const total = Number(item.total_quantity);
  const remaining = total - receivedQty;
  const pct = counts.all > 0 ? Math.min(100, Math.round((counts.received / counts.all) * 100)) : 0;
  const unitWord = person ? 'مستفيد' : 'عائلة';
  const nameOf = (e: Entry) => e.member?.full_name ?? e.family.head_name;

  async function mark(entry: Entry, status: 'received' | 'skipped' | 'planned', reason?: string | null) {
    await setDistribution({
      aidItemId: (item as AidItem).id,
      familyId: entry.family.id,
      memberId: entry.member?.id,
      status,
      quantity: entry.quantity,
      userId,
      skipReason: reason ?? null,
    });
  }

  async function markReceived(entry: Entry) {
    if (!item) return;
    if (remaining < entry.quantity) {
      const ok = window.confirm(
        `الكمية المتبقية (${remaining} ${item.unit}) لا تكفي (${entry.quantity}). هل تريد المتابعة؟`
      );
      if (!ok) return;
    }
    const before = entry.state;
    const prevReason = entry.dist?.skip_reason ?? null;
    await mark(entry, 'received');
    showToast(`تم تسجيل استلام ${nameOf(entry)}`, () => {
      void mark(entry, before === 'skipped' ? 'skipped' : 'planned', prevReason);
      setToast(null);
    });
  }

  async function markSkipped(entry: Entry) {
    const reason = window.prompt('سبب عدم الاستلام (اختياري):', '');
    if (reason === null) return;
    await mark(entry, 'skipped', reason);
    showToast(`تم تسجيل "لم يحضر": ${nameOf(entry)}`);
  }

  async function undo(entry: Entry) {
    await mark(entry, 'planned');
    showToast('تم التراجع.');
  }

  async function markTyped() {
    if (typed.toMark.length === 0) return;
    const need = typed.toMark.reduce((s, e) => s + e.quantity, 0);
    if (remaining < need) {
      const ok = window.confirm(
        `الكمية المتبقية (${remaining} ${(item as AidItem).unit}) لا تكفي لـ ${typed.toMark.length} ${unitWord} (تحتاج ${need}). هل تريد المتابعة؟`
      );
      if (!ok) return;
    }
    for (const e of typed.toMark) await mark(e, 'received');
    setNumbersText('');
    showToast(`تم تسجيل استلام ${typed.toMark.length} ${unitWord}.`);
  }

  async function handleExport() {
    const rows = [...entries]
      .sort((a, b) => a.family.family_number - b.family.family_number)
      .map((e) => [
        e.family.family_number,
        e.family.head_name,
        e.member ? e.member.full_name : 'الأسرة كلها',
        e.family.tent_number,
        e.family.phone ?? '',
        e.state === 'received' ? 'استلم' : e.state === 'skipped' ? 'لم يحضر' : 'لم يستلم',
        e.state === 'received' ? e.quantity : '',
        e.state === 'received' ? timeLabel(e.dist?.received_at ?? null) : '',
        e.dist?.skip_reason ?? '',
      ]);
    await downloadWorkbook(`distribution-${exportDateStamp()}`, [
      {
        name: 'كشف التوزيع',
        header: ['رقم العائلة', 'رب الأسرة', 'المستفيد', 'الخيمة', 'الجوال', 'الحالة', 'الكمية', 'وقت الاستلام', 'سبب عدم الاستلام'],
        widths: [11, 26, 26, 10, 14, 12, 10, 18, 24],
        rows,
      },
    ]);
  }

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: 'pending', label: `لم يستلم (${counts.pending})` },
    { key: 'received', label: `استلم (${counts.received})` },
    { key: 'skipped', label: `لم يحضر (${counts.skipped})` },
    { key: 'all', label: `الكل (${counts.all})` },
  ];

  return (
    <div className="space-y-3">
      <div className="print:hidden space-y-3">
        {/* ---- summary ---- */}
        <div className="card p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-extrabold text-lg truncate">{item.name || CATEGORY_LABELS[item.category]}</h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {CATEGORY_LABELS[item.category]} • {item.received_date}
                {item.donor ? ` • ${item.donor}` : ''}
              </p>
              <div className="flex flex-wrap gap-1.5 mt-2">
                <Chip tone={person ? 'blue' : 'green'} icon={person ? 'heart' : 'users'}>{targetLabel(item)}</Chip>
                <Chip>
                  لكل {person ? 'مستفيد' : 'عائلة'}: {Number(item.per_family_quantity ?? 1)} {item.unit}
                  {!person && item.distribution_mode === 'per_member' ? ' × عدد الأفراد' : ''}
                </Chip>
              </div>
            </div>
            <div className="flex gap-2 shrink-0">
              <button type="button" aria-label="طباعة الكشف" onClick={() => window.print()} className="w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center">
                <Icon name="print" />
              </button>
              <button type="button" aria-label="تصدير Excel" onClick={() => void handleExport()} className="w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center">
                <Icon name="download" />
              </button>
            </div>
          </div>

          <div className="flex items-end justify-between gap-2">
            <div className="text-3xl font-extrabold text-emerald-700 leading-none">
              {counts.received}
              <span className="text-base text-slate-500 font-bold"> / {counts.all} {unitWord}</span>
            </div>
            <Chip tone={remaining < 0 ? 'red' : remaining === 0 ? 'amber' : 'blue'}>
              المتبقي {remaining} من {total} {item.unit}
            </Chip>
          </div>
          <div className="h-3 rounded-full bg-slate-200 overflow-hidden">
            <div className="h-full bg-emerald-600 rounded-full transition-all" style={{ width: `${pct}%` }} />
          </div>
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

        {/* ---- quick numbers ---- */}
        {active && (
          <Collapsible
            title="تسجيل سريع بأرقام العائلات"
            summary="اكتب أرقام العائلات التي استلمت دفعة واحدة"
            open={quickOpen}
            onToggle={() => setQuickOpen((v) => !v)}
          >
            <div className="space-y-3">
            <textarea
              rows={2}
              dir="ltr"
              className="field !py-3 !min-h-[68px] text-center text-lg font-bold"
              value={numbersText}
              onChange={(e) => setNumbersText(e.target.value)}
              placeholder="مثال: 1, 5, 7-12"
              aria-label="أرقام العائلات"
            />
            {typed.any && (
              <div className="text-sm leading-7 space-y-1">
                {typed.toMark.length > 0 && (
                  <p className="font-bold text-emerald-800">
                    سيتم تسجيل استلام {typed.toMark.length} {unitWord}:{' '}
                    <span className="font-semibold text-slate-700">
                      {typed.toMark.map((e) => nameOf(e)).join('، ')}
                    </span>
                  </p>
                )}
                {typed.noRecipients.length > 0 && (
                  <p className="text-slate-600">لا مستفيدين في الأسر: {typed.noRecipients.join('، ')}</p>
                )}
                {typed.unknown.length > 0 && (
                  <p className="text-red-700 font-semibold">أرقام غير موجودة بين العائلات المقيمة: {typed.unknown.join('، ')}</p>
                )}
                {typed.invalid.length > 0 && <p className="text-red-700 font-semibold">غير مفهوم: {typed.invalid.join('، ')}</p>}
              </div>
            )}
            <button
              type="button"
              disabled={typed.toMark.length === 0}
              onClick={() => void markTyped()}
              className="btn btn-primary w-full !min-h-[52px]"
            >
              <Icon name="check" className="w-5 h-5" />
              {typed.toMark.length > 0 ? `تسجيل استلام ${typed.toMark.length} ${unitWord}` : 'تسجيل الاستلام'}
            </button>
            </div>
          </Collapsible>
        )}

        {/* ---- search + tabs ---- */}
        <div className="relative">
          <Icon name="search" className="w-5 h-5 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث بالاسم أو الخيمة أو رقم العائلة..."
            aria-label="بحث في الكشف"
            className="field !pr-11"
          />
        </div>
        <div className="overflow-x-auto -mx-1 px-1">
          <div className="min-w-[340px]">
            <Tabs value={tab} onChange={setTab} items={tabs.map((t) => ({ key: t.key, label: t.label }))} />
          </div>
        </div>

        {/* ---- checklist ---- */}
        <div className="space-y-2">
          {visible.map((e) => {
            const days = e.last ? daysSince(e.last) : null;
            const recent = days !== null && days < RECENT_DAYS;
            const m = e.member;
            return (
              <div key={e.key} className="card p-3 flex items-center gap-3">
                <span className="shrink-0 w-11 h-11 rounded-xl bg-emerald-50 text-emerald-700 font-extrabold flex items-center justify-center">
                  {e.family.family_number}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-extrabold truncate">{nameOf(e)}</div>
                  <div className="text-xs text-slate-600 truncate">
                    {m ? (
                      <>
                        {m.relation ? `${RELATION_LABELS[m.relation]} • ` : ''}
                        {formatAge(calcAge(m.birth_date))} • أسرة {e.family.head_name} • خيمة {e.family.tent_number}
                      </>
                    ) : (
                      <>
                        خيمة {e.family.tent_number} • {e.family.members_count} أفراد • {e.quantity} {item.unit}
                      </>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {m && isOrphan(m) && <Chip tone="blue" icon="heart">{orphanLabel(m.orphan_status ?? 'none', m.relation)}</Chip>}
                    {m && hasCondition(m) && <Chip tone="amber">{healthText(m) || HEALTH_LABELS[m.health_status ?? 'none']}</Chip>}
                    {recent ? (
                      <Chip tone="amber" icon="alert">استلم قبل {days} أيام</Chip>
                    ) : !e.last && !person ? (
                      <span className="text-[0.7rem] font-bold text-slate-500">لم تستلم من قبل</span>
                    ) : null}
                    {e.state === 'received' && (
                      <span className="text-[0.7rem] font-bold text-emerald-700">{timeLabel(e.dist?.received_at ?? null)}</span>
                    )}
                    {e.state === 'skipped' && (
                      <span className="text-[0.7rem] font-bold text-red-700">لم يحضر{e.dist?.skip_reason ? `: ${e.dist.skip_reason}` : ''}</span>
                    )}
                  </div>
                </div>

                {active && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {e.state === 'pending' && (
                      <>
                        <button
                          type="button"
                          aria-label={`تسجيل لم يحضر: ${nameOf(e)}`}
                          onClick={() => void markSkipped(e)}
                          className="w-10 h-12 rounded-xl text-slate-400 hover:bg-slate-100 flex items-center justify-center"
                        >
                          <Icon name="more" />
                        </button>
                        <button
                          type="button"
                          aria-pressed={false}
                          onClick={() => void markReceived(e)}
                          className="btn btn-soft !min-h-[50px] min-w-[104px] !px-3"
                        >
                          <span className="w-5 h-5 rounded-full border-2 border-slate-400" />
                          لم يستلم
                        </button>
                      </>
                    )}
                    {e.state === 'received' && (
                      <button
                        type="button"
                        aria-pressed
                        onClick={() => {
                          if (window.confirm(`إلغاء تسجيل استلام ${nameOf(e)}؟`)) void undo(e);
                        }}
                        className="btn btn-primary !min-h-[50px] min-w-[104px] !px-3"
                      >
                        <Icon name="check" className="w-5 h-5" />
                        استلم
                      </button>
                    )}
                    {e.state === 'skipped' && (
                      <button type="button" onClick={() => void markReceived(e)} className="btn !min-h-[50px] min-w-[104px] !px-3 bg-red-50 text-red-700">
                        لم يحضر
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {visible.length === 0 && (
            <EmptyState
              icon="users"
              title={counts.all === 0 ? 'لا يوجد مستفيدون لهذه الدفعة بعد' : 'لا توجد أسماء في هذا القسم'}
              hint={counts.all === 0 && person ? 'أضف بيانات الأفراد (اليتم أو الحالة الصحية أو تاريخ الميلاد) في العائلات لتظهر هنا.' : undefined}
            />
          )}
        </div>

        {canEdit && (
          <button
            type="button"
            onClick={() => void setAidItemStatus(item.id, closed ? 'open' : 'closed')}
            className="btn btn-soft w-full !min-h-[46px]"
          >
            {closed ? 'إعادة فتح الدفعة' : 'إغلاق الدفعة (انتهى التوزيع)'}
          </button>
        )}

        {toast && <Toast text={toast.text} action={toast.undo ? { label: 'تراجع', onClick: toast.undo } : undefined} />}
      </div>

      {/* ---------- print sheet (signature list) ---------- */}
      <div className="hidden print:block p-4 text-black">
        <h1 className="text-xl font-bold mb-1">{CAMP_NAME} — كشف توزيع</h1>
        <p className="mb-3 text-sm">
          {item.name || CATEGORY_LABELS[item.category]} • {CATEGORY_LABELS[item.category]} • {item.received_date} • {targetLabel(item)}
        </p>
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr>
              {['م', 'رقم العائلة', person ? 'المستفيد' : 'اسم رب الأسرة', 'الخيمة', 'الجوال', 'الكمية', 'التوقيع / الملاحظات'].map((h) => (
                <th key={h} className="border border-black p-1 text-right">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...entries]
              .sort((a, b) => a.family.family_number - b.family.family_number)
              .map((e, i) => (
                <tr key={e.key}>
                  <td className="border border-black p-1">{i + 1}</td>
                  <td className="border border-black p-1">{e.family.family_number}</td>
                  <td className="border border-black p-1">{nameOf(e)}</td>
                  <td className="border border-black p-1">{e.family.tent_number}</td>
                  <td className="border border-black p-1">{e.family.phone ?? ''}</td>
                  <td className="border border-black p-1">{e.quantity} {item.unit}</td>
                  <td className="border border-black p-1 w-40">
                    {e.state === 'received' ? '✔ استلم' : e.state === 'skipped' ? 'لم يحضر' : ''}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
