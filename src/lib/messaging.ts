import type { Family } from '../types/domain';
import { CAMP_NAME } from '../config';

export function normalizePhoneForWhatsApp(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('972') || digits.startsWith('970')) return digits;
  if (digits.startsWith('05')) return `972${digits.slice(1)}`;
  return digits;
}

export function buildAidNotificationMessage(family: Family, aidLabel = 'مساعدة إغاثية'): string {
  return `مرحباً ${family.head_name}، نُعلمكم من إدارة ${CAMP_NAME} بتوفر (${aidLabel}) للعائلة رقم #${family.family_number} في خيمة ${family.tent_number}. يرجى التوجه لنقطة التوزيع مع إثبات الهوية.`;
}

export function openWhatsAppAidNotice(family: Family, aidLabel?: string): void {
  if (!family.phone) return;
  const waPhone = normalizePhoneForWhatsApp(family.phone);
  const text = encodeURIComponent(buildAidNotificationMessage(family, aidLabel));
  window.open(`https://wa.me/${waPhone}?text=${text}`, '_blank', 'noopener,noreferrer');
}

export function openSmsAidNotice(family: Family, aidLabel?: string): void {
  if (!family.phone) return;
  const digits = family.phone.replace(/\D/g, '');
  const text = encodeURIComponent(buildAidNotificationMessage(family, aidLabel));
  window.location.href = `sms:${digits}?body=${text}`;
}
