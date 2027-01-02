export type UserRole = 'admin' | 'assistant' | 'viewer';
export type FamilyStatus = 'active' | 'left_camp';
export type MaritalStatus = 'married' | 'widowed' | 'divorced' | 'single' | 'separated';
export type MemberRelation =
  | 'head'
  | 'wife'
  | 'husband'
  | 'son'
  | 'daughter'
  | 'father'
  | 'mother'
  | 'brother'
  | 'sister'
  | 'grandfather'
  | 'grandmother'
  | 'grandchild'
  | 'ward'
  | 'other';
export type MemberStatus = 'with_family' | 'deceased' | 'divorced' | 'away';
export type HeadRole =
  | 'father'
  | 'mother'
  | 'grandfather'
  | 'grandmother'
  | 'uncle'
  | 'aunt'
  | 'brother'
  | 'sister'
  | 'guardian'
  | 'other';
export type OrphanStatus = 'none' | 'father' | 'mother' | 'both';
export type HealthStatus = 'none' | 'chronic' | 'disability' | 'special';
export type GuardianKind = 'head' | 'member' | 'external';
export type AidCategory =
  | 'food'
  | 'blankets'
  | 'baby_milk'
  | 'medicine'
  | 'hygiene'
  | 'clothes'
  | 'other';

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'مندوب (صلاحيات كاملة)',
  assistant: 'مساعد (إضافة وتعديل العائلات)',
  viewer: 'مشاهد (قراءة فقط)',
};

export interface Profile {
  id: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
  email?: string | null;
  created_at?: string;
}

export interface Family {
  id: string;
  family_number: number;
  head_name: string;
  phone: string | null;
  /** Legacy field kept for old records; new records derive it from national_id. */
  id_last4: string | null;
  national_id?: string | null;
  original_residence?: string | null;
  head_marital_status?: MaritalStatus | null;
  head_role?: HeadRole | null;
  tent_number: string;
  members_count: number;
  note: string | null;
  status: FamilyStatus;
  created_at: string;
  updated_at: string;
}

export interface FamilyMember {
  id: string;
  family_id: string;
  full_name: string;
  national_id: string | null;
  /** YYYY-MM-DD */
  birth_date: string | null;
  relation?: MemberRelation | null;
  member_status?: MemberStatus;
  orphan_status?: OrphanStatus;
  /** مرض مزمن / إعاقة / حالة خاصة، مع تفاصيلها في health_note */
  health_status?: HealthStatus;
  health_note?: string | null;
  guardian_kind?: GuardianKind | null;
  /** Another member of the same family (soft reference, no foreign key). */
  guardian_member_id?: string | null;
  guardian_name?: string | null;
  guardian_phone?: string | null;
  created_at: string;
  updated_at: string;
}

export interface BaselineReceipt {
  id: string;
  family_id: string;
  category: AidCategory;
  last_received_at: string;
}

export interface SyncQueueItem {
  id: string;
  entity: 'families' | 'category_baseline_receipts' | 'family_members' | 'aid_items' | 'distributions';
  action: 'upsert' | 'delete';
  payload: Record<string, unknown>;
  created_at: string;
  retries: number;
  last_error?: string;
}

export const CATEGORY_LABELS: Record<AidCategory, string> = {
  food: 'غذاء',
  blankets: 'بطانيات',
  baby_milk: 'حليب أطفال',
  medicine: 'أدوية',
  hygiene: 'نظافة',
  clothes: 'ملابس',
  other: 'أخرى',
};

export type DistributionMode = 'equal' | 'per_member';

/** لمن تُوزَّع الدفعة: كل العائلات، أو أفراد بعينهم (أيتام، حالات خاصة، فئة عمرية). */
export type AidTarget =
  | 'families'
  | 'orphans'
  | 'health_any'
  | 'health_chronic'
  | 'health_disability'
  | 'health_special'
  | 'age';
export type DistributionStatus = 'planned' | 'received' | 'skipped';

/** A batch of aid (e.g. "طرود غذائية - كانون الأول"). */
export interface AidItem {
  id: string;
  name: string;
  category: AidCategory;
  total_quantity: number;
  unit: string;
  /** YYYY-MM-DD */
  received_date: string;
  donor: string | null;
  distribution_mode: DistributionMode;
  per_family_quantity: number | null;
  target?: AidTarget;
  target_age_from?: number | null;
  target_age_to?: number | null;
  status: 'open' | 'closed';
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** One family's share of one batch. Only `received` rows count as aid history. */
export interface Distribution {
  id: string;
  aid_item_id: string;
  family_id: string;
  /** الفرد المستفيد. الصفر (أو غيابه) = استلام للأسرة كلها. */
  member_id?: string;
  quantity: number;
  status: DistributionStatus;
  received_at: string | null;
  confirmed_by: string | null;
  skip_reason: string | null;
  updated_at: string;
}
