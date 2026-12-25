export type UserRole = 'admin' | 'assistant' | 'viewer';
export type FamilyStatus = 'active' | 'left_camp';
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
  entity: 'families' | 'category_baseline_receipts' | 'family_members';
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
