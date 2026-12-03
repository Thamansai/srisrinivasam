import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../types/database.types.ts';

function normalizeSupabaseUrl(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed.includes('your-project-ref')) return '';
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed.replace(/\/+$/, '');
  }
  // Support bare Supabase project reference ID (e.g. cbvnivwxjtgagioqfhxc)
  if (/^[a-z0-9]{15,30}$/i.test(trimmed)) {
    return `https://${trimmed}.supabase.co`;
  }
  return trimmed;
}

interface RuntimePublicEnv {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
}

const runtimeEnv = (typeof window !== 'undefined'
  ? (window as unknown as { __PUBLIC_ENV__?: RuntimePublicEnv }).__PUBLIC_ENV__
  : undefined);

const rawUrl =
  (runtimeEnv?.VITE_SUPABASE_URL || undefined) ??
  (import.meta.env.VITE_SUPABASE_URL as string | undefined) ??
  (import.meta.env.NEXT_PUBLIC_SUPABASE_URL as string | undefined);
const rawAnonKey =
  (runtimeEnv?.VITE_SUPABASE_ANON_KEY || undefined) ??
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ??
  (import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string | undefined);

export const supabaseUrl = normalizeSupabaseUrl(rawUrl);
const supabaseAnonKey = (rawAnonKey ?? '').trim();

const hasPlaceholderKey =
  !supabaseAnonKey || supabaseAnonKey === 'YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY';

export const isSupabaseConfigured = Boolean(supabaseUrl && !hasPlaceholderKey);

export const supabaseConfigError = !supabaseUrl
  ? 'VITE_SUPABASE_URL is missing. Set it to your Supabase project URL (e.g. https://cbvnivwxjtgagioqfhxc.supabase.co).'
  : hasPlaceholderKey
    ? 'VITE_SUPABASE_ANON_KEY is missing. Set it to your Supabase publishable / anon key in Settings > Secrets or .env.'
    : null;

export const supabase: SupabaseClient<Database> | null = isSupabaseConfigured
  ? createClient<Database>(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'aqualedger_supabase_auth',
      },
    })
  : null;

export function requireSupabase(): SupabaseClient<Database> {
  if (!supabase) {
    throw new Error(supabaseConfigError || 'Supabase client is not configured.');
  }
  return supabase;
}

export async function getAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function checkSupabaseConnection(): Promise<{ ok: boolean; message: string }> {
  if (!supabase) {
    return { ok: false, message: supabaseConfigError || 'Supabase environment variables not configured.' };
  }
  try {
    const [authRes, restRes] = await Promise.all([
      fetch(`${supabaseUrl}/auth/v1/health`, {
        headers: { apikey: supabaseAnonKey },
      }),
      fetch(`${supabaseUrl}/rest/v1/products?select=id&limit=1`, {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${supabaseAnonKey}`,
        },
      }),
    ]);

    if (!authRes.ok) {
      return { ok: false, message: `Supabase Auth endpoint responded with HTTP ${authRes.status}.` };
    }

    const restText = await restRes.text().catch(() => '');
    if (restRes.status === 404 || restText.includes('PGRST205') || restText.includes('does not exist')) {
      return {
        ok: false,
        message:
          'Connected to Supabase Auth, but PostgreSQL tables are not created yet. Run supabase/ALL_IN_ONE_SETUP.sql in your Supabase SQL Editor.',
      };
    }

    return { ok: true, message: 'Connected to Supabase Auth & PostgreSQL database.' };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Unable to reach Supabase host.',
    };
  }
}
