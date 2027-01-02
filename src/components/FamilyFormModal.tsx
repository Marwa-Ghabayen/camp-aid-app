import { useMemo, useState } from 'react';
import type {
  Family,
  FamilyMember,
  FamilyStatus,
  GuardianKind,
  HeadRole,
  HealthStatus,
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
  HEALTH_LABELS,
  HEALTH_STATUSES,
  MARITAL_LABELS,
  MEMBER_STATUSES,
  ORPHAN_STATUSES,
  RELATION_LABELS,
  findHeadMember,
  headMemberId,
  memberStatusLabel,
  orphanEligible,
  orphanLabel,
} from '../lib/people';
import { uuid } from '../lib/uuid';
import { Icon } from './Icon';
import { Chip, Modal } from './ui';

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
  health_status: HealthStatus;
  health_note: string;
}

const STEPS = ['رب الأسرة', 'السكن', 'الأفراد', 'مراجعة وحفظ'];
const OTHER_RELATIONS = (Object.keys(RELATION_LABELS) as MemberRelation[]).filter((r) => r !== 'head');
const RELATION_ORDER: MemberRelation[] = ['wife', 'husband', 'son', 'daughter', 'father', 'mother'];

function guardianChoice(m: MemberDraft): string {
  if (m.guardian_kind === 'head') return 'head';
  if (m.guardian_kind === 'member' && m.guardian_member_id) return `m:${m.guardian_member_id}`;
  if (m.guardian_kind === 'external') return 'external';
  return 'none';
}

function sortDrafts(list: MemberDraft[]): MemberDraft[] {
  const rank = (r: MemberRelation) => {
    const i = RELATION_ORDER.indexOf(r);
    return i === -1 ? 99 : i < 2 ? 0 : 1;
  };
  return [...list].sort(
    (a, b) => rank(a.relation) - rank(b.relation) || (a.birth_date || '9999').localeCompare(b.birth_date || '9999')
  );
}

function HealthFields({
  status,
  note,
  onStatus,
  onNote,
  idPrefix,
}: {
  status: HealthStatus;
  note: string;
  onStatus: (s: HealthStatus) => void;
  onNote: (n: string) => void;
  idPrefix: string;
}) {
  return (
    <div className="rounded-xl bg-saffron-50 border border-saffron-100 p-2.5 space-y-2">
      <label className="label !mb-0 text-saffron-700" htmlFor={`${idPrefix}-health`}>
        مرض مزمن أو حالة خاصة؟
      </label>
      <select
        id={`${idPrefix}-health`}
        className="field !min-h-[44px]"
        value={status}
        onChange={(e) => onStatus(e.target.value as HealthStatus)}
      >
        {HEALTH_STATUSES.map((h) => (
          <option key={h} value={h}>{HEALTH_LABELS[h]}</option>
        ))}
      </select>
      {status !== 'none' && (
        <input
          className="field !min-h-[44px]"
          value={note}
          onChange={(e) => onNote(e.target.value)}
          placeholder="اذكرها: مثل سكري، ضغط، شلل، حالة نفسية..."
          aria-label="تفاصيل الحالة"
        />
      )}
    </div>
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

  const [step, setStep] = useState(0);
  const [familyNumber, setFamilyNumber] = useState(initial?.family_number ?? nextFamilyNumber);
  const [headName, setHeadName] = useState(initial?.head_name ?? '');
  const [nationalId, setNationalId] = useState(initial?.national_id ?? '');
  const [headBirth, setHeadBirth] = useState(headRow?.birth_date ?? '');
  const [marital, setMarital] = useState<MaritalStatus | ''>(initial?.head_marital_status ?? '');
  const [headRole, setHeadRole] = useState<HeadRole | ''>(initial?.head_role ?? '');
  const [headHealth, setHeadHealth] = useState<HealthStatus>(headRow?.health_status ?? 'none');
  const [headHealthNote, setHeadHealthNote] = useState(headRow?.health_note ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [residence, setResidence] = useState(initial?.original_residence ?? '');
  const [tentNumber, setTentNumber] = useState(initial?.tent_number ?? '');
  const [status, setStatus] = useState<FamilyStatus>(initial?.status ?? 'active');
  const [note, setNote] = useState(initial?.note ?? '');
  const [openMember, setOpenMember] = useState<string | null>(null);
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
          health_status: m.health_status ?? 'none',
          health_note: m.health_note ?? '',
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
  const living = filled.filter((m) => m.member_status === 'with_family');
  const currentCount = 1 + living.length;
  const orphanCount = living.filter((m) => m.orphan_status !== 'none').length;
  const conditionCount =
    living.filter((m) => m.health_status !== 'none').length + (headHealth !== 'none' ? 1 : 0);
  const absentCount = filled.length - living.length;
  const noBirthCount = living.filter((m) => !m.birth_date).length + (headBirth ? 0 : 1);
  const hasSpouse = filled.some((m) => m.relation === 'wife' || m.relation === 'husband');

  function addMember(relation: MemberRelation) {
    const id = uuid();
    // a sponsored / adopted child is an orphan in the family's care: guardian = head of the family
    const ward = relation === 'ward';
    setMembers((list) => [
      ...list,
      {
        id,
        relation,
        full_name: '',
        national_id: '',
        birth_date: '',
        member_status: 'with_family',
        orphan_status: ward ? 'both' : 'none',
        guardian_kind: ward ? 'head' : '',
        guardian_member_id: '',
        guardian_name: '',
        guardian_phone: '',
        health_status: 'none',
        health_note: '',
      },
    ]);
    setOpenMember(id);
  }

  function updateMember(id: string, patch: Partial<MemberDraft>) {
    setMembers((list) => list.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }

  function setOrphan(id: string, orphan: OrphanStatus) {
    setMembers((list) =>
      list.map((m) => {
        if (m.id !== id) return m;
        if (orphan === 'none') {
          return { ...m, orphan_status: 'none', guardian_kind: '', guardian_member_id: '', guardian_name: '', guardian_phone: '' };
        }
        // an orphan of both parents must have a guardian: default to the head of the family
        const needsDefault = orphan === 'both' && !m.guardian_kind;
        return { ...m, orphan_status: orphan, guardian_kind: needsDefault ? 'head' : m.guardian_kind };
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

  function validateHead(): string | null {
    if (!headName.trim()) return 'اكتب اسم رب الأسرة.';
    if (nationalId && !isValidNationalId(nationalId)) return `رقم هوية رب الأسرة يجب أن يتكون من ${NATIONAL_ID_LENGTH} أرقام.`;
    if (headBirth && headBirth > today) return 'تاريخ ميلاد رب الأسرة في المستقبل.';
    return null;
  }

  function validateHousing(): string | null {
    if (!tentNumber.trim()) return 'اكتب رقم الخيمة.';
    if (!Number.isFinite(Number(familyNumber)) || Number(familyNumber) < 1) return 'رقم العائلة غير صحيح.';
    return null;
  }

  function validateMembers(): string | null {
    const seenIds = new Set<string>(nationalId ? [nationalId] : []);
    for (const [i, m] of filled.entries()) {
      const label = `${RELATION_LABELS[m.relation]} (الفرد ${i + 1})`;
      if (!m.full_name.trim()) {
        setOpenMember(m.id);
        return `${label}: الاسم مطلوب.`;
      }
      if (m.national_id && !isValidNationalId(m.national_id)) {
        setOpenMember(m.id);
        return `${label} - ${m.full_name.trim()}: رقم الهوية يجب أن يتكون من ${NATIONAL_ID_LENGTH} أرقام.`;
      }
      if (m.national_id) {
        if (seenIds.has(m.national_id)) {
          setOpenMember(m.id);
          return `${label} - ${m.full_name.trim()}: رقم الهوية مكرر.`;
        }
        seenIds.add(m.national_id);
      }
      if (m.birth_date && m.birth_date > today) {
        setOpenMember(m.id);
        return `${label} - ${m.full_name.trim()}: تاريخ الميلاد في المستقبل.`;
      }
      if (m.orphan_status === 'both' && m.member_status === 'with_family') {
        const hasGuardian =
          m.guardian_kind === 'head' ||
          (m.guardian_kind === 'member' && filled.some((x) => x.id === m.guardian_member_id && x.id !== m.id)) ||
          (m.guardian_kind === 'external' && m.guardian_name.trim() !== '');
        if (!hasGuardian) {
          setOpenMember(m.id);
          return `${label} - ${m.full_name.trim()}: يتيم الأبوين ويجب تحديد كفيل له (رب الأسرة أو فرد آخر أو كفيل من خارج الأسرة).`;
        }
      }
    }
    return null;
  }

  const validators = [validateHead, validateHousing, validateMembers];

  function goTo(target: number) {
    setError(null);
    if (target > step) {
      for (let i = step; i < target && i < validators.length; i++) {
        const problem = validators[i]();
        if (problem) {
          setStep(i);
          setError(problem);
          return;
        }
      }
    }
    setStep(target);
  }

  async function handleSave() {
    setError(null);
    for (let i = 0; i < validators.length; i++) {
      const problem = validators[i]();
      if (problem) {
        setStep(i);
        setError(problem);
        return;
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
        health_status: headHealth,
        health_note: headHealth === 'none' ? null : headHealthNote.trim() || null,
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
            health_status: m.health_status,
            health_note: m.health_status === 'none' ? null : m.health_note.trim() || null,
          })),
        ]
      );
      onClose();
    } catch (err) {
      setError(
        err instanceof Error && err.message === 'DUPLICATE_NUMBER'
          ? 'رقم العائلة التسلسلي مستخدم لعائلة أخرى. غيّره من خطوة "السكن".'
          : 'تعذر حفظ بيانات العائلة.'
      );
    } finally {
      setSaving(false);
    }
  }

  const isLast = step === STEPS.length - 1;

  return (
    <Modal title={initial ? 'تعديل بيانات عائلة' : 'إضافة عائلة جديدة'} onClose={onClose}>
      {/* ---------------- stepper ---------------- */}
      <ol className="flex items-start justify-between gap-1 mb-5" aria-label="خطوات الإدخال">
        {STEPS.map((label, i) => {
          const done = i < step;
          const current = i === step;
          return (
            <li key={label} className="flex-1 min-w-0">
              <button
                type="button"
                onClick={() => goTo(i)}
                aria-current={current ? 'step' : undefined}
                className="w-full flex flex-col items-center gap-1.5"
              >
                <span
                  className={`w-9 h-9 rounded-full flex items-center justify-center text-sm font-extrabold transition-colors ${
                    current
                      ? 'bg-emerald-700 text-white shadow-md'
                      : done
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {done ? <Icon name="check" className="w-4.5 h-4.5" /> : i + 1}
                </span>
                <span className={`text-[0.7rem] font-bold leading-tight text-center ${current ? 'text-emerald-800' : 'text-slate-500'}`}>
                  {label}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {duplicateWarning && step === 0 && (
        <div className="mb-3 p-3 rounded-xl bg-saffron-50 border border-saffron-300 text-saffron-700 text-sm font-bold">
          {duplicateWarning}
        </div>
      )}
      {error && (
        <div role="alert" className="mb-3 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm font-semibold leading-6">
          {error}
        </div>
      )}

      <div className="space-y-4">
        {/* ---------------- step 1: head ---------------- */}
        {step === 0 && (
          <section className="space-y-3" aria-label="رب الأسرة">
            <div>
              <label className="label" htmlFor="head-name">الاسم الرباعي *</label>
              <input id="head-name" className="field" value={headName} onChange={(e) => setHeadName(e.target.value)} />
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
                ليس بالضرورة الأب: قد يكون الأم أو الجد أو العم أو كفيلاً لأيتام.
              </p>
            </div>
            <HealthFields
              idPrefix="head"
              status={headHealth}
              note={headHealthNote}
              onStatus={setHeadHealth}
              onNote={setHeadHealthNote}
            />
          </section>
        )}

        {/* ---------------- step 2: housing ---------------- */}
        {step === 1 && (
          <section className="space-y-3" aria-label="السكن">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="tent">رقم الخيمة *</label>
                <input id="tent" className="field" value={tentNumber} onChange={(e) => setTentNumber(e.target.value)} placeholder="مثال: A-12" />
              </div>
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
            </div>
            <div>
              <label className="label" htmlFor="residence">السكن الأصلي</label>
              <input id="residence" className="field" value={residence} onChange={(e) => setResidence(e.target.value)} placeholder="مثال: حي الشجاعية - غزة" />
            </div>
          </section>
        )}

        {/* ---------------- step 3: members ---------------- */}
        {step === 2 && (
          <section className="space-y-3" aria-label="أفراد الأسرة">
            <div className="flex flex-wrap items-center gap-1.5">
              <Chip tone="green">العدد الحالي: {currentCount}</Chip>
              {orphanCount > 0 && <Chip tone="blue" icon="heart">أيتام: {orphanCount}</Chip>}
              {conditionCount > 0 && <Chip tone="amber" icon="alert">حالات خاصة: {conditionCount}</Chip>}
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

            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['wife', '+ زوجة'],
                  ['son', '+ ابن'],
                  ['daughter', '+ ابنة'],
                  ['ward', '+ طفل مكفول'],
                  ['other', '+ فرد آخر'],
                ] as const
              ).map(([rel, label]) => (
                <button key={rel} type="button" onClick={() => addMember(rel)} className="btn btn-soft !px-1 !min-h-[46px] text-sm">
                  {label}
                </button>
              ))}
            </div>
            <p className="text-[0.72rem] text-slate-500 leading-5 -mt-1">
              "طفل مكفول" لطفل يتيم ترعاه الأسرة وليس ابنها: يُسجَّل يتيماً وكفيله رب الأسرة، وتظهر مساعداته باسمه.
            </p>

            {members.length === 0 && (
              <p className="text-center text-sm text-slate-500 py-4">لم تُضف أفراداً بعد.</p>
            )}

            {members.map((m) => {
              const open = openMember === m.id;
              const inactive = m.member_status !== 'with_family';
              const age = calcAge(m.birth_date);
              return (
                <div key={m.id} className={`rounded-2xl border ${inactive ? 'bg-slate-100 border-slate-300' : 'bg-white border-slate-200'}`}>
                  <button
                    type="button"
                    onClick={() => setOpenMember(open ? null : m.id)}
                    aria-expanded={open}
                    className="w-full p-3 text-right flex items-center gap-3 min-h-[60px]"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-extrabold truncate">{m.full_name.trim() || 'فرد جديد'}</span>
                      <span className="flex flex-wrap gap-1.5 mt-1">
                        <Chip tone="gray">{RELATION_LABELS[m.relation]}</Chip>
                        {age && <Chip>{formatAge(age)}</Chip>}
                        {inactive && <Chip tone="amber">{memberStatusLabel(m.member_status, m.relation)}</Chip>}
                        {m.orphan_status !== 'none' && <Chip tone="blue" icon="heart">{orphanLabel(m.orphan_status, m.relation)}</Chip>}
                        {m.health_status !== 'none' && <Chip tone="amber" icon="alert">{HEALTH_LABELS[m.health_status]}</Chip>}
                      </span>
                    </span>
                    <Icon name="chevronLeft" className={`w-5 h-5 text-slate-400 shrink-0 transition-transform ${open ? '-rotate-90' : ''}`} />
                  </button>

                  {open && (
                    <div className="px-3 pb-3 space-y-2.5 border-t border-slate-100 pt-3">
                      <div className="flex gap-2">
                        <select
                          aria-label="صلة القرابة"
                          className="field !min-h-[46px] flex-1 font-bold"
                          value={m.relation}
                          onChange={(e) => {
                            const relation = e.target.value as MemberRelation;
                            updateMember(m.id, { relation });
                            if (!orphanEligible({ relation, birth_date: m.birth_date }) && m.orphan_status !== 'none') {
                              setOrphan(m.id, 'none');
                            }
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
                      <select
                        aria-label="حالة الفرد"
                        className="field !min-h-[44px]"
                        value={m.member_status}
                        onChange={(e) => updateMember(m.id, { member_status: e.target.value as MemberStatus })}
                      >
                        {MEMBER_STATUSES.map((s) => (
                          <option key={s} value={s}>{memberStatusLabel(s, m.relation)}</option>
                        ))}
                      </select>
                      {inactive && <p className="text-xs text-slate-600">لا يُحسب هذا الفرد في عدد أفراد الأسرة.</p>}

                      {!inactive && (
                        <HealthFields
                          idPrefix={`m-${m.id}`}
                          status={m.health_status}
                          note={m.health_note}
                          onStatus={(s) => updateMember(m.id, { health_status: s })}
                          onNote={(n) => updateMember(m.id, { health_note: n })}
                        />
                      )}

                      {/* orphan option: only for minors who are children / siblings / grandchildren */}
                      {!inactive && m.orphan_status === 'none' && orphanEligible(m) && (
                        <button
                          type="button"
                          onClick={() => setOrphan(m.id, 'father')}
                          className="btn btn-soft !min-h-[42px] w-full text-sm"
                        >
                          <Icon name="heart" className="w-4 h-4" />
                          هذا الطفل يتيم؟ حدّد حالة اليتم
                        </button>
                      )}
                      {!inactive && m.orphan_status !== 'none' && (
                        <div className="rounded-xl bg-sky-50 border border-sky-200 p-2.5 space-y-2">
                          <label className="label !mb-0 text-sky-900" htmlFor={`orphan-${m.id}`}>حالة اليتم</label>
                          <select
                            id={`orphan-${m.id}`}
                            className="field !min-h-[44px]"
                            value={m.orphan_status}
                            onChange={(e) => setOrphan(m.id, e.target.value as OrphanStatus)}
                          >
                            {ORPHAN_STATUSES.map((o) => (
                              <option key={o} value={o}>{o === 'none' ? 'ليس يتيماً (إلغاء)' : orphanLabel(o, m.relation)}</option>
                            ))}
                          </select>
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
                            {m.orphan_status === 'both' && guardianChoice(m) === 'none' && <option value="none">— اختر الكفيل —</option>}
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
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        )}

        {/* ---------------- step 4: review ---------------- */}
        {step === 3 && (
          <section className="space-y-3" aria-label="مراجعة وحفظ">
            <div className="card p-4 space-y-2">
              <div className="font-extrabold text-lg">{headName.trim() || '—'}</div>
              <div className="flex flex-wrap gap-1.5">
                <Chip icon="tent">خيمة {tentNumber || '—'}</Chip>
                {headRole && <Chip tone="green">{HEAD_ROLE_LABELS[headRole]}</Chip>}
                {marital && <Chip>{MARITAL_LABELS[marital]}</Chip>}
                {residence.trim() && <Chip icon="pin">{residence.trim()}</Chip>}
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1">
                <div className="rounded-xl bg-emerald-50 text-emerald-800 text-center py-2.5">
                  <div className="text-xl font-extrabold">{currentCount}</div>
                  <div className="text-[0.7rem] font-bold">أفراد</div>
                </div>
                <div className="rounded-xl bg-sky-50 text-sky-800 text-center py-2.5">
                  <div className="text-xl font-extrabold">{orphanCount}</div>
                  <div className="text-[0.7rem] font-bold">أيتام</div>
                </div>
                <div className="rounded-xl bg-saffron-50 text-saffron-700 text-center py-2.5">
                  <div className="text-xl font-extrabold">{conditionCount}</div>
                  <div className="text-[0.7rem] font-bold">حالات خاصة</div>
                </div>
              </div>
              {absentCount > 0 && (
                <p className="text-xs text-slate-600">{absentCount} فرد مسجلون كمتوفين أو مطلقين أو خارج المخيم (غير محسوبين).</p>
              )}
              {(noBirthCount > 0 || !nationalId) && (
                <p className="text-xs text-saffron-700 font-semibold leading-5">
                  {!nationalId && 'رقم هوية رب الأسرة غير مسجل. '}
                  {noBirthCount > 0 && `${noBirthCount} فرد بلا تاريخ ميلاد ولن يظهروا في فلترة العمر.`}
                </p>
              )}
            </div>
            <div>
              <label className="label" htmlFor="fam-status">حالة العائلة</label>
              <select id="fam-status" className="field" value={status} onChange={(e) => setStatus(e.target.value as FamilyStatus)}>
                <option value="active">مقيمة في المخيم</option>
                <option value="left_camp">غادرت المخيم</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="fam-note">ملاحظة (اختياري)</label>
              <textarea id="fam-note" rows={3} className="field !py-3 !min-h-[90px]" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </section>
        )}
      </div>

      <div className="sticky bottom-0 -mx-5 -mb-5 mt-5 px-5 pt-3 pb-4 bg-slate-50/95 backdrop-blur border-t border-slate-200 flex gap-2">
        {step > 0 && (
          <button type="button" onClick={() => goTo(step - 1)} className="btn btn-soft !min-h-[54px]">
            السابق
          </button>
        )}
        {!isLast ? (
          <button type="button" onClick={() => goTo(step + 1)} className="btn btn-primary flex-1 !min-h-[54px] text-base">
            التالي
          </button>
        ) : (
          <button type="button" disabled={saving} onClick={() => void handleSave()} className="btn btn-primary flex-1 !min-h-[54px] text-base">
            <Icon name="check" className="w-5 h-5" />
            {saving ? 'جاري الحفظ...' : 'حفظ بيانات العائلة'}
          </button>
        )}
      </div>
    </Modal>
  );
}
