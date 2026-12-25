export const NATIONAL_ID_LENGTH = 9;

export function normalizeDigits(input: string): string {
  return input
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function digitsOnly(input: string, max = 30): string {
  return normalizeDigits(input).replace(/\D/g, '').slice(0, max);
}

export function isValidNationalId(value: string): boolean {
  return /^[0-9]{9}$/.test(value);
}
