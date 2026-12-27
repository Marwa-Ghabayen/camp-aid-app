import { useMemo, useState, type FormEvent } from 'react';
import type {
  Family,
  FamilyMember,
  FamilyStatus,
  GuardianKind,
  HeadRole,
  MaritalStatus,
  MemberRelation,
  MemberStatus,
  OrphanStatus,
} from '../types/domain';
import type { FamilyFormData, MemberFormData } from '../lib/repository';
import { calcAge, formatAge, todayIso } from '../lib/age';
import { digitsOnly, isValidNationalId, NATIONAL_ID_LENGTH } from '../lib/digits';
import {
  HEAD_ROLE_LABELS,
  MARITAL_LABELS,
  MEMBER_STATUSES,
  ORPHAN_STATUSES,
  RELATION_LABELS,
  findHeadMember,
  canBeOrphan,
  headMemberId,
  memberStatusLabel,
  orphanLabel,
} from '../lib/people';
import { uuid } from '../lib/uuid';
import { Icon } from './Icon';
import { Modal } from './ui';

interface FamilyFormModalProps {
  initial?: Family | null;
  initialMembers?: FamilyMember[];
  existingFamilies: Family[];
  nextFamilyNumber: number;
  onClose: () => void;
  onSave: (data: FamilyFormData, members: MemberFormData[]) => Promise<void>;
}

interface MemberDraft {
  id: string;
  relation: MemberRelation;
  full_name: string;
  national_id: string;
  birth_date: string;
  member_status: MemberStatus;
  orphan_status: OrphanStatus;
  guardian_kind: GuardianKind | '';
  guardian_member_id: string;
  guardian_name: string;
  guardian_phone: string;
}

function guardianChoice(m: MemberDraft): string {
  if (m.guardian_kind === 'head') return 'head';
  if (m.guardian_kind === 'member' && m.guardian_member_id) return `m:${m.guardian_member_id}`;
  if (m.guardian_kind === 'external') return 'external';
  return 'none';
}

const OTHER_RELATIONS = (Object.keys(RELATION_LABELS) as MemberRelation[]).filter((r) => r !== 'head');
const RELATION_ORDER: MemberRelation[] = ['wife', 'husband', 'son', 'daughter', 'father', 'mother'];

function sortDrafts(list: MemberDraft[]): MemberDraft[] {
  const rank = (r: MemberRelation) => {
    const i = RELATION_ORDER.indexOf(r);
    return i === -1 ? 99 : i < 2 ? 0 : 1;
  };
  return [...list].sort(
    (a, b) => rank(a.relation) - rank(b.relation) || (a.birth_date || '9999').localeCompare(b.birth_date || '9999')
  );
}

export function FamilyFormModal({
  initial,
  initialMembers = [],
  existingFamilies,
  nextFamilyNumber,
  onClose,
  onSave,
}: FamilyFormModalProps) {
  const [familyId] = useState(() => initial?.id ?? uuid());
  const headRow = useMemo(
    () =>
      initial
        ? findHeadMember(initialMembers, { name: initial.head_name, nationalId: initial.national_id ?? null })
        : undefined,
    [initial, initialMembers]
  );

  const [familyNumber, setFamilyNumber] = useState(initial?.family_number ?? nextFamilyNumber);
  const [headName, setHeadName] = useState(initial?.head_name ?? '');
  const [nationalId, setNationalId] = useState(initial?.national_id ?? '');
  const [headBirth, setHeadBirth] = useState(headRow?.birth_date ?? '');
  const [marital, setMarital] = useState<MaritalStatus | ''>(initial?.head_marital_status ?? '');
  const [headRole, setHeadRole] = useState<HeadRole | ''>(initial?.head_role ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [residence, setResidence] = useState(initial?.original_residence ?? '');
  const [tentNumber, setTentNumber] = useState(initial?.tent_number ?? '');
  const [status, setStatus] = useState<FamilyStatus>(initial?.status ?? 'active');
  const [note, setNote] = useState(initial?.note ?? '');
  const [members, setMembers] = useState<MemberDraft[]>(() =>
    sortDrafts(
      initialMembers
        .filter((m) => m.id !== headRow?.id)
        .map((m) => ({
          id: m.id,
          relation: (m.relation && m.relation !== 'head' ? m.relation : 'other') as MemberRelation,
          full_name: m.full_name,
          national_id: m.national_id ?? '',
          birth_date: m.birth_date ?? '',
          member_status: m.member_status ?? 'with_family',
          orphan_status: m.orphan_status ?? 'none',
          guardian_kind: m.guardian_kind ?? '',
          guardian_member_id: m.guardian_member_id ?? '',
          guardian_name: m.guardian_name ?? '',
          guardian_phone: m.guardian_phone ?? '',
        }))
    )
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const today = todayIso();

  const duplicateWarning = useMemo(() => {
    const normalizedName = headName.trim();
    const normalizedPhone = phone.trim();
    if (!normalizedName && !normalizedPhone && !nationalId) return null;
    const match = existingFamilies.find((f) => {
      if (initial && f.id === initial.id) return false;
      const sameName = normalizedName && f.head_name.trim() === normalizedName;
      const samePhone = normalizedPhone && (f.phone ?? '').trim() === normalizedPhone;
      const sameId = nationalId.length === NATIONAL_ID_LENGTH && f.national_id === nationalId;
      return Boolean(sameName || samePhone || sameId);
    });
    return match
      ? `تنبيه تكرار: توجد عائلة مسجلة بنفس الاسم أو الجوال أو الهوية (${match.head_name} - خيمة ${match.tent_number})`
      : null;
  }, [headName, phone, nationalId, existingFamilies, initial]);

  const filled = members.filter((m) => m.full_name.trim() || m.national_id || m.birth_date);
  const currentCount = 1 + filled.filter((m) => m.member_status === 'with_family').length;
  const orphanCount = filled.filter((m) => m.orphan_status !== 'none' && m.member_status === 'with_family').length;
  const hasSpouse = filled.some((m) => m.relation === 'wife' || m.relation === 'husband');

  function addMember(relation: MemberRelation) {
    setMembers((list) => [
      ...list,
      {
        id: uuid(),
        relation,
        full_name: '',
        national_id: '',
        birth_date: '',
        member_status: 'with_family',
        orphan_status: 'none',
        guardian_kind: '',
        guardian_member_id: '',
        guardian_name: '',
        guardian_phone: '',
      },
    ]);
  }

  function updateMember(id: string, patch: Partial<MemberDraft>) {
    setMembers((list) => list.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }

  function setOrphan(id: string, status: OrphanStatus) {
    setMembers((list) =>
      list.map((m) => {
        if (m.id !== id) return m;
        if (status === 'none') {
          return { ...m, orphan_status: 'none', guardian_kind: '', guardian_member_id: '', guardian_name: '', guardian_phone: '' };
        }
        // an orphan of both parents must have a guardian: default to the head of the family
        const needsDefault = status === 'both' && !m.guardian_kind;
        return { ...m, orphan_status: status, guardian_kind: needsDefault ? 'head' : m.guardian_kind };
      })
    );
  }

  function setGuardian(id: string, choice: string) {
    setMembers((list) =>
      list.map((m) => {
        if (m.id !== id) return m;
        if (choice === 'head') return { ...m, guardian_kind: 'head', guardian_member_id: '', guardian_name: '', guardian_phone: '' };
        if (choice === 'external') return { ...m, guardian_kind: 'external', guardian_member_id: '' };
        if (choice.startsWith('m:')) {
          return { ...m, guardian_kind: 'member', guardian_member_id: choice.slice(2), guardian_name: '', guardian_phone: '' };
        }
        return { ...m, guardian_kind: '', guardian_member_id: '', guardian_name: '', guardian_phone: '' };
      })
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!headName.trim() || !tentNumber.trim()) {
      setError('يرجى إدخال اسم رب الأسرة ورقم الخيمة.');
      return;
    }
    if (nationalId && !isValidNationalId(nationalId)) {
      setError(`رقم هوية رب الأسرة يجب أن يتكون من ${NATIONAL_ID_LENGTH} أرقام.`);
      return;
    }
    if (headBirth && headBirth > today) {
      setError('تاريخ ميلاد رب الأسرة في المستقبل.');
      return;
    }

    const seenIds = new Set<string>(nationalId ? [nationalId] : []);
    for (const [i, m] of filled.entries()) {
      const label = `${RELATION_LABELS[m.relation]} (الفرد ${i + 1})`;
      if (!m.full_name.trim()) {
        setError(`${label}: الاسم مطلوب.`);
        return;
      }
      if (m.national_id && !isValidNationalId(m.national_id)) {
        setError(`${label} - ${m.full_name.trim()}: رقم الهوية يجب أن يتكون من ${NATIONAL_ID_LENGTH} أرقام.`);
        return;
      }
      if (m.national_id) {
        if (seenIds.has(m.national_id)) {
          setError(`${label} - ${m.full_name.trim()}: رقم الهوية مكرر.`);
          return;
        }
        seenIds.add(m.national_id);
      }
      if (m.birth_date && m.birth_date > today) {
        setError(`${label} - ${m.full_name.trim()}: تاريخ الميلاد في المستقبل.`);
        return;
      }
      if (m.orphan_status === 'both' && m.member_status === 'with_family') {
        const hasGuardian =
          m.guardian_kind === 'head' ||
          (m.guardian_kind === 'member' && filled.some((x) => x.id === m.guardian_member_id && x.id !== m.id)) ||
          (m.guardian_kind === 'external' && m.guardian_name.trim() !== '');
        if (!hasGuardian) {
          setError(`${label} - ${m.full_name.trim()}: يتيم الأبوين ويجب تحديد كفيل له (رب الأسرة أو فرد آخر أو كفيل من خارج الأسرة).`);
          return;
        }
      }
    }

    setSaving(true);
    try {
      const headMember: MemberFormData = {
        id: headRow?.id ?? headMemberId(familyId),
        full_name: headName.trim(),
        national_id: nationalId || null,
        birth_date: headBirth || null,
        relation: 'head',
        member_status: 'with_family',
        orphan_status: 'none',
        guardian_kind: null,
        guardian_member_id: null,
        guardian_name: null,
        guardian_phone: null,
      };
      await onSave(
        {
          id: familyId,
          family_number: Number(familyNumber),
          head_name: headName.trim(),
          phone: phone.trim() || null,
          id_last4: nationalId ? nationalId.slice(-4) : (initial?.id_last4 ?? null),
          national_id: nationalId || null,
          original_residence: residence.trim() || null,
          head_marital_status: marital || null,
          head_role: headRole || null,
          tent_number: tentNumber.trim(),
          members_count: currentCount,
          status,
          note: note.trim() || null,
        },
        [
          headMember,
          ...filled.map((m) => ({
            id: m.id,
            full_name: m.full_name.trim(),
            national_id: m.national_id || null,
            birth_date: m.birth_date || null,
            relation: m.relation,
            member_status: m.member_status,
            orphan_status: m.orphan_status,
            guardian_kind: m.orphan_status === 'none' ? null : m.guardian_kind || null,
            guardian_member_id:
              m.orphan_status !== 'none' && m.guardian_kind === 'member' ? m.guardian_member_id || null : null,
            guardian_name:
              m.orphan_status !== 'none' && m.guardian_kind === 'external' ? m.guardian_name.trim() || null : null,
            guardian_phone:
              m.orphan_status !== 'none' && m.guardian_kind === 'external' ? m.guardian_phone.trim() || null : null,
          })),
        ]
      );
      onClose();
    } catch (err) {
      setError(
        err instanceof Error && err.message === 'DUPLICATE_NUMBER'
          ? 'رقم العائلة التسلسلي مستخدم لعائلة أخرى. غيّر الرقم.'
          : 'تعذر حفظ بيانات العائلة.'
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={initial ? 'تعديل بيانات عائلة' : 'إضافة عائلة جديدة'} onClose={onClose}>
      {duplicateWarning && (
        <div className="mb-3 p-3 rounded-xl bg-saffron-50 border border-saffron-300 text-saffron-700 text-sm font-bold">
          {duplicateWarning}
        </div>
      )}
      {error && (
        <div role="alert" className="mb-3 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm font-semibold">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* ---------------- head of family ---------------- */}
        <section className="card p-4 space-y-3">
          <h3 className="font-extrabold flex items-center gap-2">
            <Icon name="idCard" className="w-5 h-5 text-emerald-700" />
            رب الأسرة
          </h3>
          <div>
            <label className="label" htmlFor="head-name">الاسم الرباعي *</label>
            <input id="head-name" className="field" required value={headName} onChange={(e) => setHeadName(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="head-id">رقم الهوية ({NATIONAL_ID_LENGTH} أرقام)</label>
              <input
                id="head-id"
                className="field"
                inputMode="numeric"
                maxLength={NATIONAL_ID_LENGTH}
                value={nationalId}
                onChange={(e) => setNationalId(digitsOnly(e.target.value, NATIONAL_ID_LENGTH))}
                placeholder="400123456"
              />
            </div>
            <div>
              <label className="label" htmlFor="head-birth">تاريخ الميلاد</label>
              <input id="head-birth" type="date" max={today} className="field" value={headBirth} onChange={(e) => setHeadBirth(e.target.value)} />
            </div>
          </div>
          {headBirth && (
            <p className="text-xs text-slate-600">
              العمر: <strong>{formatAge(calcAge(headBirth))}</strong>
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="head-marital">الحالة الاجتماعية</label>
              <select id="head-marital" className="field" value={marital} onChange={(e) => setMarital(e.target.value as MaritalStatus | '')}>
                <option value="">— غير محدد —</option>
                {(Object.keys(MARITAL_LABELS) as MaritalStatus[]).map((k) => (
                  <option key={k} value={k}>{MARITAL_LABELS[k]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="head-phone">رقم الجوال</label>
              <input id="head-phone" type="tel" className="field" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0599..." />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="head-role">صفة رب الأسرة (من يعيل الأسرة؟)</label>
            <select id="head-role" className="field" value={headRole} onChange={(e) => setHeadRole(e.target.value as HeadRole | '')}>
              <option value="">— غير محدد —</option>
              {(Object.keys(HEAD_ROLE_LABELS) as HeadRole[]).map((k) => (
                <option key={k} value={k}>{HEAD_ROLE_LABELS[k]}</option>
              ))}
            </select>
            <p className="text-xs text-slate-500 mt-1 leading-5">
              رب الأسرة ليس بالضرورة الأب: قد يكون الأم أو الجد أو العم أو كفيلاً لأيتام.
            </p>
          </div>
        </section>

        {/* ---------------- housing ---------------- */}
        <section className="card p-4 space-y-3">
          <h3 className="font-extrabold flex items-center gap-2">
            <Icon name="pin" className="w-5 h-5 text-emerald-700" />
            السكن
          </h3>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="fam-no">رقم العائلة التسلسلي</label>
              <input
                id="fam-no"
                type="number"
                min={1}
                disabled={Boolean(initial)}
                className="field disabled:bg-slate-100"
                value={familyNumber}
                onChange={(e) => setFamilyNumber(Number(e.target.value))}
              />
            </div>
            <div>
              <label className="label" htmlFor="tent">رقم الخيمة *</label>
              <input id="tent" className="field" required value={tentNumber} onChange={(e) => setTentNumber(e.target.value)} placeholder="مثال: A-12" />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="residence">السكن الأصلي</label>
            <input id="residence" className="field" value={residence} onChange={(e) => setResidence(e.target.value)} placeholder="مثال: حي الشجاعية - غزة" />
          </div>
        </section>

        {/* ---------------- members ---------------- */}
        <section className="card p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-extrabold flex items-center gap-2">
              <Icon name="users" className="w-5 h-5 text-emerald-700" />
              أفراد الأسرة
            </h3>
            <span className="flex flex-wrap gap-1.5 justify-end">
              <span className="chip bg-emerald-100 text-emerald-800">العدد الحالي: {currentCount}</span>
              {orphanCount > 0 && <span className="chip bg-sky-100 text-sky-800">أيتام: {orphanCount}</span>}
            </span>
          </div>
          <p className="text-xs text-slate-600 leading-5">
            رب الأسرة محسوب تلقائياً. أضف الزوجة والأبناء وبقية الأفراد. من كان متوفى أو مطلقاً أو خارج المخيم
            يُسجَّل بحالته ولا يُحسب في العدد.
          </p>

          {marital === 'married' && !hasSpouse && (
            <button
              type="button"
              onClick={() => addMember('wife')}
              className="w-full text-right p-3 rounded-xl bg-saffron-50 border border-saffron-300 text-saffron-700 text-sm font-bold"
            >
              رب الأسرة متزوج ولم تُضف بيانات الزوجة بعد. اضغط لإضافتها.
            </button>
          )}

          <div className="grid grid-cols-4 gap-2">
            {(
              [
                ['wife', '+ زوجة'],
                ['son', '+ ابن'],
                ['daughter', '+ ابنة'],
                ['other', '+ آخر'],
              ] as const
            ).map(([rel, label]) => (
              <button key={rel} type="button" onClick={() => addMember(rel)} className="btn btn-soft !px-1 !min-h-[46px] text-sm">
                {label}
              </button>
            ))}
          </div>

          {members.map((m) => {
            const inactive = m.member_status !== 'with_family';
            return (
              <div
                key={m.id}
                className={`rounded-2xl border p-3 space-y-2 ${
                  inactive ? 'bg-slate-100 border-slate-300' : 'bg-white border-slate-200'
                }`}
              >
                <div className="flex gap-2">
                  <select
                    aria-label="صلة القرابة"
                    className="field !min-h-[46px] flex-1 font-bold"
                    value={m.relation}
                    onChange={(e) => {
                      const relation = e.target.value as MemberRelation;
                      updateMember(m.id, { relation });
                      if (!canBeOrphan(relation)) setOrphan(m.id, 'none');
                    }}
                  >
                    {OTHER_RELATIONS.map((r) => (
                      <option key={r} value={r}>{RELATION_LABELS[r]}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    aria-label="حذف الفرد"
                    onClick={() => setMembers((list) => list.filter((x) => x.id !== m.id))}
                    className="shrink-0 w-12 h-[46px] rounded-xl btn-danger-soft flex items-center justify-center"
                  >
                    <Icon name="trash" />
                  </button>
                </div>
                <input
                  className="field !min-h-[46px]"
                  value={m.full_name}
                  onChange={(e) => updateMember(m.id, { full_name: e.target.value })}
                  placeholder="الاسم الرباعي"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    className="field !min-h-[46px]"
                    inputMode="numeric"
                    maxLength={NATIONAL_ID_LENGTH}
                    value={m.national_id}
                    onChange={(e) => updateMember(m.id, { national_id: digitsOnly(e.target.value, NATIONAL_ID_LENGTH) })}
                    placeholder="رقم الهوية"
                  />
                  <input
                    type="date"
                    max={today}
                    aria-label="تاريخ الميلاد"
                    className="field !min-h-[46px]"
                    value={m.birth_date}
                    onChange={(e) => updateMember(m.id, { birth_date: e.target.value })}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <select
                    aria-label="حالة الفرد"
                    className="field !min-h-[44px] !w-auto flex-1"
                    value={m.member_status}
                    onChange={(e) => updateMember(m.id, { member_status: e.target.value as MemberStatus })}
                  >
                    {MEMBER_STATUSES.map((s) => (
                      <option key={s} value={s}>{memberStatusLabel(s, m.relation)}</option>
                    ))}
                  </select>
                  <span className="text-xs text-slate-600 shrink-0">
                    العمر: <strong>{formatAge(calcAge(m.birth_date))}</strong>
                  </span>
                </div>
                {canBeOrphan(m.relation) && !inactive && (
                  <div className="rounded-xl bg-sky-50 border border-sky-200 p-2.5 space-y-2">
                    <label className="label !mb-0 text-sky-900" htmlFor={`orphan-${m.id}`}>حالة اليتم</label>
                    <select
                      id={`orphan-${m.id}`}
                      className="field !min-h-[44px]"
                      value={m.orphan_status}
                      onChange={(e) => setOrphan(m.id, e.target.value as OrphanStatus)}
                    >
                      {ORPHAN_STATUSES.map((o) => (
                        <option key={o} value={o}>{orphanLabel(o, m.relation)}</option>
                      ))}
                    </select>
                    {m.orphan_status !== 'none' && (
                      <>
                        <label className="label !mb-0 text-sky-900" htmlFor={`guardian-${m.id}`}>
                          الكفيل {m.orphan_status === 'both' ? '(مطلوب)' : '(اختياري)'}
                        </label>
                        <select
                          id={`guardian-${m.id}`}
                          className="field !min-h-[44px]"
                          value={guardianChoice(m)}
                          onChange={(e) => setGuardian(m.id, e.target.value)}
                        >
                          {m.orphan_status !== 'both' && <option value="none">— لا يوجد (أحد الوالدين يرعاه) —</option>}
                          {m.orphan_status === 'both' && guardianChoice(m) === 'none' && (
                            <option value="none">— اختر الكفيل —</option>
                          )}
                          <option value="head">رب الأسرة{headName.trim() ? ` (${headName.trim()})` : ''}</option>
                          {filled
                            .filter((x) => x.id !== m.id && x.member_status === 'with_family')
                            .map((x) => (
                              <option key={x.id} value={`m:${x.id}`}>
                                {RELATION_LABELS[x.relation]}: {x.full_name.trim() || 'بلا اسم'}
                              </option>
                            ))}
                          <option value="external">كفيل من خارج الأسرة</option>
                        </select>
                        {m.guardian_kind === 'external' && (
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              className="field !min-h-[44px]"
                              placeholder="اسم الكفيل"
                              value={m.guardian_name}
                              onChange={(e) => updateMember(m.id, { guardian_name: e.target.value })}
                            />
                            <input
                              className="field !min-h-[44px]"
                              type="tel"
                              placeholder="جوال الكفيل"
                              value={m.guardian_phone}
                              onChange={(e) => updateMember(m.id, { guardian_phone: e.target.value })}
                            />
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
                {inactive && <p className="text-xs text-slate-600">لا يُحسب هذا الفرد في عدد أفراد الأسرة.</p>}
              </div>
            );
          })}
        </section>

        <section className="card p-4 space-y-3">
          <div>
            <label className="label" htmlFor="fam-status">حالة العائلة</label>
            <select id="fam-status" className="field" value={status} onChange={(e) => setStatus(e.target.value as FamilyStatus)}>
              <option value="active">مقيمة في المخيم</option>
              <option value="left_camp">غادرت المخيم</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="fam-note">ملاحظة (اختياري)</label>
            <textarea id="fam-note" rows={2} className="field !py-3 !min-h-[80px]" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </section>

        <div className="sticky bottom-0 -mx-5 px-5 pt-3 pb-4 bg-slate-50/95 backdrop-blur border-t border-slate-200">
          <button type="submit" disabled={saving} className="btn btn-primary w-full !min-h-[54px] text-base">
            <Icon name="check" className="w-5 h-5" />
            {saving ? 'جاري الحفظ...' : 'حفظ بيانات العائلة'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
