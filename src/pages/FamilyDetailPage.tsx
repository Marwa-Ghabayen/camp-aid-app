import { useEffect, useMemo, useState } from 'react';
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
import {
  deleteFamily,
  saveFamilyWithMembers,
  setFamilyStatus,
  summarizeFamilyData,
  syncAll,
  type FamilyDeletionSummary,
  type FamilyFormData,
  type MemberFormData,
} from '../lib/repository';
import {
  HEAD_ROLE_LABELS,
  MARITAL_LABELS,
  RELATION_LABELS,
  findHeadMember,
  guardianOf,
  hasCondition,
  healthText,
  isCounted,
  isOrphan,
  memberStatusLabel,
  needsGuardian,
  orphanLabel,
} from '../lib/people';
import { CATEGORY_LABELS, type AidCategory, type Family, type FamilyMember } from '../types/domain';
import { CAMP_NAME } from '../config';
import { RecordAidModal } from '../components/RecordAidModal';
import { FamilyFormModal } from '../components/FamilyFormModal';
import { Icon } from '../components/Icon';
import { Chip, EmptyState, IconButton, Modal, PageHeader, Section, Tabs, Toast } from '../components/ui';

interface FamilyDetailPageProps {
  family: Family;
  canEdit: boolean;
  isAdmin: boolean;
  userId: string;
  onBack: () => void;
}

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5 border-b border-slate-100 last:border-0">
      <span className="text-sm text-slate-500 shrink-0">{label}</span>
      <span className="text-sm font-bold text-slate-900 text-left">{children}</span>
    </div>
  );
}

function DeleteFamilyModal({
  family,
  onClose,
  onLeft,
  onDeleted,
}: {
  family: Family;
  onClose: () => void;
  onLeft: () => void;
  onDeleted: () => void;
}) {
  const [summary, setSummary] = useState<FamilyDeletionSummary | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void summarizeFamilyData(family.id).then(setSummary);
  }, [family.id]);

  return (
    <Modal title="إخراج العائلة من المخيم" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-slate-700 leading-7">
          العائلة: <strong>#{family.family_number} {family.head_name}</strong>
        </p>

        <div className="card p-4 space-y-2 !border-emerald-200">
          <h3 className="font-extrabold text-emerald-800">الخيار الموصى به: نقلها إلى "غادرت المخيم"</h3>
          <p className="text-sm text-slate-600 leading-6">
            تختفي من قوائم التوزيع والإحصاءات لكن يبقى سجلها وسجل مساعداتها محفوظاً، ويمكن إرجاعها لاحقاً.
          </p>
          <button
            type="button"
            disabled={busy || family.status === 'left_camp'}
            onClick={async () => {
              setBusy(true);
              await setFamilyStatus(family.id, 'left_camp');
              onLeft();
            }}
            className="btn btn-primary w-full"
          >
            {family.status === 'left_camp' ? 'العائلة مسجلة كمغادرة بالفعل' : 'نقلها إلى المغادرين'}
          </button>
        </div>

        <div className="card p-4 space-y-3 !border-red-200">
          <h3 className="font-extrabold text-red-700">الحذف النهائي</h3>
          <p className="text-sm text-slate-600 leading-6">
            يحذف العائلة نهائياً
            {summary
              ? ` مع ${summary.members} فرداً و${summary.distributions + summary.baselines} سجل مساعدة`
              : ''}
            ، من هذا الجهاز ومن السيرفر ومن أجهزة بقية المناديب. لا يمكن التراجع.
          </p>
          <label className="flex items-start gap-2.5 text-sm font-bold">
            <input type="checkbox" className="w-5 h-5 mt-0.5 accent-red-600" checked={sure} onChange={(e) => setSure(e.target.checked)} />
            أفهم أن الحذف نهائي ولا يمكن استرجاعه
          </label>
          <button
            type="button"
            disabled={!sure || busy}
            onClick={async () => {
              setBusy(true);
              await deleteFamily(family.id);
              onDeleted();
            }}
            className="btn w-full bg-red-600 text-white"
          >
            <Icon name="trash" className="w-5 h-5" />
            حذف العائلة نهائياً
          </button>
        </div>
      </div>
    </Modal>
  );
}

type DetailTab = 'data' | 'members' | 'aid';

export function FamilyDetailPage({ family: initialFamily, canEdit, isAdmin, userId, onBack }: FamilyDetailPageProps) {
  const [tab, setTab] = useState<DetailTab>('data');
  const [showDelete, setShowDelete] = useState(false);
  const [family, setFamily] = useState<Family>(initialFamily);
  const [allFamilies, setAllFamilies] = useState<Family[]>([]);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [history, setHistory] = useState<AidHistoryRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [aidLabel, setAidLabel] = useState('طرد غذائي');
  const [exporting, setExporting] = useState(false);
  const [showRecord, setShowRecord] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 4000);
  };

  useEffect(() => {
    const subs = [
      liveQuery(() => db.families.get(initialFamily.id)).subscribe({ next: (f) => f && setFamily(f) }),
      liveQuery(() => db.families.toArray()).subscribe({ next: setAllFamilies }),
      liveQuery(() => db.members.where('family_id').equals(initialFamily.id).toArray()).subscribe({
        next: setMembers,
        error: () => setMembers([]),
      }),
    ];
    return () => subs.forEach((s) => s.unsubscribe());
  }, [initialFamily.id]);

  // Reads from this device, so it also works offline and refreshes right after a new record.
  useEffect(() => {
    setHistoryLoading(true);
    const sub = liveQuery(() => loadAidHistory(initialFamily.id)).subscribe({
      next: (res) => {
        setHistory(res.rows);
        setHistoryLoading(false);
      },
      error: () => setHistoryLoading(false),
    });
    return () => sub.unsubscribe();
  }, [initialFamily.id]);

  const head = useMemo(
    () => findHeadMember(members, { name: family.head_name, nationalId: family.national_id ?? null }),
    [members, family.head_name, family.national_id]
  );

  const sortedMembers = useMemo(() => {
    const rank = (m: FamilyMember) =>
      m.id === head?.id ? 0 : m.relation === 'wife' || m.relation === 'husband' ? 1 : 2;
    return [...members].sort(
      (a, b) => rank(a) - rank(b) || (a.birth_date ?? '9999').localeCompare(b.birth_date ?? '9999')
    );
  }, [members, head]);

  const orphanTotal = useMemo(() => members.filter((m) => isCounted(m) && isOrphan(m)).length, [members]);
  const conditionTotal = useMemo(() => members.filter((m) => isCounted(m) && hasCondition(m)).length, [members]);

  const lastByCategory = useMemo(() => {
    const map = new Map<AidCategory, string>();
    for (const h of history) {
      if (h.date && (!map.get(h.category) || h.date > (map.get(h.category) as string))) map.set(h.category, h.date);
    }
    return [...map.entries()].sort((a, b) => b[1].localeCompare(a[1]));
  }, [history]);

  async function handleExport() {
    setExporting(true);
    try {
      await downloadWorkbook(`family-${family.family_number}-${exportDateStamp()}`, [
        familiesSheet([family], history, members),
        membersSheet([family], members),
        aidSheet([family], history),
      ]);
    } finally {
      setExporting(false);
    }
  }

  async function handleSaveEdit(data: FamilyFormData, memberList: MemberFormData[]) {
    await saveFamilyWithMembers(data, memberList);
    if (navigator.onLine) await syncAll();
    notify('تم حفظ التعديلات.');
  }

  return (
    <div dir="rtl" className="min-h-screen pb-28">
      <PageHeader
        title={`#${family.family_number} — ${family.head_name}`}
        subtitle={CAMP_NAME}
        onBack={onBack}
        actions={
          <>
            {canEdit && <IconButton icon="edit" label="تعديل البيانات" onClick={() => setShowEdit(true)} />}
            <IconButton icon="download" label="تصدير Excel" disabled={exporting} onClick={() => void handleExport()} />
          </>
        }
      />

      {toast && <Toast text={toast} />}
      {showRecord && (
        <RecordAidModal
          family={family}
          userId={userId}
          onClose={() => setShowRecord(false)}
          onSaved={notify}
        />
      )}
      {showDelete && (
        <DeleteFamilyModal
          family={family}
          onClose={() => setShowDelete(false)}
          onLeft={() => {
            setShowDelete(false);
            notify('تم نقل العائلة إلى المغادرين.');
          }}
          onDeleted={onBack}
        />
      )}
      {showEdit && (
        <FamilyFormModal
          initial={family}
          initialMembers={members}
          existingFamilies={allFamilies}
          nextFamilyNumber={family.family_number}
          onClose={() => setShowEdit(false)}
          onSave={handleSaveEdit}
        />
      )}

      <main className="max-w-3xl mx-auto px-4 py-4 space-y-3.5">
        {/* ---- hero ---- */}
        <section className="card p-4 space-y-3">
          <div className="flex items-center gap-3">
            <span className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-700 font-extrabold text-2xl flex items-center justify-center">
              {family.family_number}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-lg font-extrabold leading-tight">{family.head_name}</div>
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                <Chip icon="tent">خيمة {family.tent_number}</Chip>
                <Chip icon="users">{family.members_count} أفراد</Chip>
                <Chip tone={family.status === 'active' ? 'green' : 'red'}>
                  {family.status === 'active' ? 'مقيمة في المخيم' : 'غادرت المخيم'}
                </Chip>
                {orphanTotal > 0 && <Chip tone="blue" icon="heart">أيتام: {orphanTotal}</Chip>}
                {conditionTotal > 0 && <Chip tone="amber" icon="alert">حالات خاصة: {conditionTotal}</Chip>}
              </div>
            </div>
          </div>
          {canEdit && (
            <button type="button" onClick={() => setShowRecord(true)} className="btn btn-primary w-full !min-h-[56px] text-base">
              <Icon name="box" className="w-6 h-6" />
              تسجيل استلام مساعدة
            </button>
          )}
        </section>

        {members.some((m) => needsGuardian(m, members, family)) && (
          <div role="alert" className="card p-3.5 flex items-start gap-3 !border-red-300 !bg-red-50">
            <Icon name="alert" className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
            <p className="text-sm font-bold text-red-700 leading-6">
              في الأسرة يتيم أبوين بلا كفيل مسجل. حدّد الكفيل من زر التعديل.
            </p>
          </div>
        )}

        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { key: 'data', label: 'البيانات' },
            { key: 'members', label: `الأفراد (${members.filter(isCounted).length})` },
            { key: 'aid', label: `المساعدات (${history.length})` },
          ]}
        />

        {/* ---- tab: data ---- */}
        {tab === 'data' && (
          <>
            <section className="card p-4">
              <InfoRow label="رقم الهوية">
                <span dir="ltr">{family.national_id ?? '—'}</span>
                {!family.national_id && family.id_last4 && (
                  <span className="block text-xs text-slate-500 font-semibold">محفوظ سابقاً: آخر 4 أرقام {family.id_last4}</span>
                )}
              </InfoRow>
              <InfoRow label="تاريخ الميلاد">
                {head?.birth_date ? (
                  <>
                    <span dir="ltr">{head.birth_date}</span> ({formatAge(calcAge(head.birth_date))})
                  </>
                ) : (
                  '—'
                )}
              </InfoRow>
              <InfoRow label="الحالة الاجتماعية">
                {family.head_marital_status ? MARITAL_LABELS[family.head_marital_status] : '—'}
              </InfoRow>
              <InfoRow label="صفة رب الأسرة">{family.head_role ? HEAD_ROLE_LABELS[family.head_role] : '—'}</InfoRow>
              <InfoRow label="الحالة الصحية">{head && hasCondition(head) ? healthText(head) : 'لا يوجد'}</InfoRow>
              <InfoRow label="السكن الأصلي">{family.original_residence ?? '—'}</InfoRow>
              <InfoRow label="الجوال">
                {family.phone ? (
                  <a href={`tel:${family.phone}`} dir="ltr" className="text-emerald-700 underline">
                    {family.phone}
                  </a>
                ) : (
                  'غير مسجل'
                )}
              </InfoRow>
              {family.note && <InfoRow label="ملاحظة">{family.note}</InfoRow>}
            </section>

            {family.phone && (
              <Section title="إشعار العائلة" icon="phone">
                <label className="label" htmlFor="aid-label">اسم المساعدة في الرسالة</label>
                <input
                  id="aid-label"
                  className="field mb-3"
                  value={aidLabel}
                  onChange={(e) => setAidLabel(e.target.value)}
                  placeholder="مثال: طرد غذائي أو حليب أطفال"
                />
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => openWhatsAppAidNotice(family, aidLabel)} className="btn btn-primary">
                    واتساب
                  </button>
                  <button type="button" onClick={() => openSmsAidNotice(family, aidLabel)} className="btn bg-slate-800 text-white">
                    رسالة SMS
                  </button>
                </div>
                <p className="text-xs text-slate-500 mt-2">يفتح تطبيق الهاتف بالرسالة جاهزة، وتضغط أنت "إرسال".</p>
              </Section>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowDelete(true)}
                className="btn w-full btn-danger-soft !min-h-[52px]"
              >
                <Icon name="trash" className="w-5 h-5" />
                حذف العائلة أو إخراجها من المخيم
              </button>
            )}
          </>
        )}

        {/* ---- tab: members ---- */}
        {tab === 'members' &&
          (sortedMembers.length === 0 ? (
            <EmptyState
              icon="users"
              title="لم تُسجَّل بيانات أفراد هذه الأسرة بعد"
              hint={canEdit ? 'اضغط على أيقونة التعديل في الأعلى لإضافتهم.' : undefined}
            />
          ) : (
            <div className="space-y-2">
              {sortedMembers.map((m) => {
                const counted = isCounted(m);
                const isHead = m.id === head?.id;
                const guardian = isOrphan(m) && counted ? guardianOf(m, members, family) : null;
                return (
                  <div
                    key={m.id}
                    className={`rounded-2xl border p-3 ${counted ? 'bg-white border-slate-200' : 'bg-slate-100 border-slate-300'}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-extrabold truncate">{m.full_name}</div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          <span dir="ltr">{m.birth_date ?? 'بلا تاريخ ميلاد'}</span>
                          {m.birth_date && <> • {formatAge(calcAge(m.birth_date))}</>}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1 justify-end shrink-0">
                        <Chip tone={isHead ? 'green' : 'gray'}>
                          {isHead ? 'رب الأسرة' : m.relation ? RELATION_LABELS[m.relation] : 'فرد'}
                        </Chip>
                        {!counted && (
                          <Chip tone="amber">{memberStatusLabel(m.member_status ?? 'with_family', m.relation)}</Chip>
                        )}
                      </div>
                    </div>
                    {(isOrphan(m) || hasCondition(m)) && counted && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {isOrphan(m) && (
                          <Chip tone="blue" icon="heart">{orphanLabel(m.orphan_status ?? 'none', m.relation)}</Chip>
                        )}
                        {guardian && (
                          <Chip tone="green" icon="shield">
                            الكفيل: {guardian.kind === 'head' ? `رب الأسرة (${guardian.name})` : guardian.name}
                            {guardian.kind === 'external' && guardian.phone ? ` • ${guardian.phone}` : ''}
                          </Chip>
                        )}
                        {isOrphan(m) && !guardian && m.orphan_status === 'both' && (
                          <Chip tone="red" icon="alert">بلا كفيل</Chip>
                        )}
                        {hasCondition(m) && <Chip tone="amber" icon="alert">{healthText(m)}</Chip>}
                      </div>
                    )}
                    {history.filter((r) => r.member_id === m.id).length > 0 && (
                      <div className="mt-2">
                        <Chip tone="green" icon="box">
                          استلم مساعدات باسمه: {history.filter((r) => r.member_id === m.id).length}
                        </Chip>
                      </div>
                    )}
                    {m.national_id && (
                      <div className="text-xs text-slate-600 mt-1.5">
                        الهوية: <span dir="ltr" className="font-bold">{m.national_id}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}

        {/* ---- tab: aid ---- */}
        {tab === 'aid' && (
          <>
            {lastByCategory.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {lastByCategory.map(([cat, date]) => (
                  <Chip key={cat} tone="green">
                    آخر {CATEGORY_LABELS[cat]}: {date}
                  </Chip>
                ))}
              </div>
            )}
            {historyLoading ? (
              <p className="text-sm text-slate-500">جاري التحميل...</p>
            ) : history.length === 0 ? (
              <EmptyState
                icon="box"
                title="لا توجد مساعدات مسجلة لهذه العائلة بعد"
                hint='سجّل الاستلام من زر "تسجيل استلام مساعدة" أو من قسم "المساعدات".'
              />
            ) : (
              <div className="space-y-2">
                {history.map((h) => (
                  <div key={h.id} className="card flex items-center gap-3 p-3">
                    <span className="shrink-0 w-11 h-11 rounded-xl bg-saffron-100 text-saffron-700 flex items-center justify-center">
                      <Icon name="box" className="w-5 h-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-extrabold truncate">{h.name || h.type}</div>
                      <div className="text-xs text-slate-600">
                        {h.type} • <span dir="ltr">{h.date || '—'}</span>
                        {h.quantity ? ` • ${h.quantity}` : ''}
                        {h.beneficiary ? ` • المستفيد: ${h.beneficiary}` : ''}
                      </div>
                    </div>
                    <Chip tone={h.source === 'توزيع' ? 'green' : 'gray'}>{h.source}</Chip>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
