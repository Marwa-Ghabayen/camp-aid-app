import { createClient } from '@supabase/supabase-js';

const rawUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const rawKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();

// true only when both variables exist and the URL looks valid.
export const supabaseConfigured = Boolean(rawUrl && rawKey && /^https?:\/\//.test(rawUrl));

// Never throw at import time: a missing variable must show a clear message, not a blank page.
export const supabase = createClient(
  supabaseConfigured ? (rawUrl as string) : 'https://missing-config.invalid',
  supabaseConfigured ? (rawKey as string) : 'missing-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: supabaseConfigured,
    },
  }
);
