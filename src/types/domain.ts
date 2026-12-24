export const CAMP_NAME = 'مخيم رشاد الشوا';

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

export interface StaffPermissions {
  can_edit_families: boolean;
  can_import_export: boolean;
  can_manage_staff: boolean;
  can_backup: boolean;
}

export interface Profile {
  id: string;
  full_name: string;
  email?: string | null;
  role: UserRole;
  is_active: boolean;
  permissions?: StaffPermissions;
}

export interface FamilyMember {
  id: string;
  full_name: string;
  national_id: string;
  birth_date: string; // YYYY-MM-DD
  relation?: string;
}

export interface Family {
  id: string;
  family_number: number;
  head_name: string;
  national_id: string | null;
  phone: string | null;
  id_last4: string | null;
  tent_number: string;
  original_residence: string | null;
  delegate_name: string | null;
  members_count: number;
  members: FamilyMember[];
  note: string | null;
  status: FamilyStatus;
  created_at: string;
  updated_at: string;
  created_by?: string | null;
}

export interface BaselineReceipt {
  id: string;
  family_id: string;
  category: AidCategory;
  last_received_at: string;
}

export interface SyncQueueItem {
  id: string;
  entity: 'families' | 'category_baseline_receipts' | 'profiles';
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

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'مسؤول عام (Admin)',
  assistant: 'مساعد / مندوب بصلاحيات محدودة',
  viewer: 'مشاهد فقط',
};

export const DEFAULT_PERMISSIONS_BY_ROLE: Record<UserRole, StaffPermissions> = {
  admin: {
    can_edit_families: true,
    can_import_export: true,
    can_manage_staff: true,
    can_backup: true,
  },
  assistant: {
    can_edit_families: true,
    can_import_export: true,
    can_manage_staff: false,
    can_backup: false,
  },
  viewer: {
    can_edit_families: false,
    can_import_export: false,
    can_manage_staff: false,
    can_backup: false,
  },
};

export function calculateAge(birthDate: string, referenceDate = new Date()): number | null {
  if (!birthDate) return null;
  const parsed = new Date(`${birthDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  let age = referenceDate.getFullYear() - parsed.getFullYear();
  const monthDiff = referenceDate.getMonth() - parsed.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && referenceDate.getDate() < parsed.getDate())) {
    age--;
  }
  return Math.max(0, age);
}
