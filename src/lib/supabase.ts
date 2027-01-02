import { createClient } from '@supabase/supabase-js';

const url = String(import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const key = String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

export interface ConfigIssue {
  variable: 'VITE_SUPABASE_URL' | 'VITE_SUPABASE_ANON_KEY';
  message: string;
}

function jwtRole(token: string): string | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    return (JSON.parse(json) as { role?: string }).role ?? null;
  } catch {
    return null;
  }
}

export function getConfigIssues(): ConfigIssue[] {
  const issues: ConfigIssue[] = [];

  if (!url) {
    issues.push({
      variable: 'VITE_SUPABASE_URL',
      message: 'غير موجود أو فارغ في هذا النشر.',
    });
  } else if (/^["']|["']$/.test(url)) {
    issues.push({
      variable: 'VITE_SUPABASE_URL',
      message: 'القيمة محاطة بعلامات اقتباس. احذفها وأعد النشر.',
    });
  } else if (!/^https?:\/\//.test(url)) {
    issues.push({
      variable: 'VITE_SUPABASE_URL',
      message: `يجب أن يبدأ بـ https:// . القيمة الحالية تبدأ بـ: ${url.slice(0, 12)}`,
    });
  } else if (url.includes('/rest/') || url.includes('/auth/')) {
    issues.push({
      variable: 'VITE_SUPABASE_URL',
      message: 'يجب أن يكون العنوان الرئيسي فقط (https://xxxx.supabase.co) دون أي مسار بعده.',
    });
  }

  if (!key) {
    issues.push({
      variable: 'VITE_SUPABASE_ANON_KEY',
      message: 'غير موجود أو فارغ في هذا النشر.',
    });
  } else if (/^["']|["']$/.test(key)) {
    issues.push({
      variable: 'VITE_SUPABASE_ANON_KEY',
      message: 'القيمة محاطة بعلامات اقتباس. احذفها وأعد النشر.',
    });
  } else if (key.includes('your_key_here')) {
    issues.push({
      variable: 'VITE_SUPABASE_ANON_KEY',
      message: 'هذه قيمة تجريبية من ملف .env.example. ضع المفتاح الحقيقي.',
    });
  } else if (key.startsWith('sb_secret_') || jwtRole(key) === 'service_role') {
    issues.push({
      variable: 'VITE_SUPABASE_ANON_KEY',
      message:
        'هذا مفتاح سري (secret / service_role) ولا يجوز وضعه في الموقع. استخدم المفتاح العام (anon / publishable)، وغيّر المفتاح السري من Supabase لأنه أصبح مكشوفاً.',
    });
  }

  return issues;
}

export const supabaseConfigured = getConfigIssues().length === 0;

// Never throw at import time: a bad variable must show a clear message, not a blank page.
export const supabase = createClient(
  supabaseConfigured ? url : 'https://missing-config.invalid',
  supabaseConfigured ? key : 'missing-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: supabaseConfigured,
    },
  }
);

/**
 * A separate client that never touches the logged-in session.
 * Used by the admin to create another delegate's account without being logged out.
 */
export function createIsolatedClient() {
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'camp-aid-isolated-auth',
    },
  });
}
