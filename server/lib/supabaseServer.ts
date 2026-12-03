import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { Database } from '../../src/types/database.types.ts';

function normalizeUrl(raw: string | undefined): string {
  const t = (raw ?? '').trim();
  if (!t || t.includes('your-project-ref')) return '';
  if (t.startsWith('https://') || t.startsWith('http://')) return t.replace(/\/+$/, '');
  if (/^[a-z0-9]{15,30}$/i.test(t)) return `https://${t}.supabase.co`;
  return t;
}

export function getServerSupabaseConfig(): { url: string; anonKey: string } {
  const url = normalizeUrl(
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  );
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!url || !anonKey || anonKey === 'YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY') {
    throw new Error('Supabase server environment variables (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) are not configured.');
  }
  return { url, anonKey };
}

/**
 * Creates a user-scoped Supabase client using the caller's Bearer JWT.
 * PostgreSQL RLS policies remain 100% active on every query and RPC.
 */
export function createSupabaseForToken(accessToken: string): SupabaseClient<Database> {
  const { url, anonKey } = getServerSupabaseConfig();
  return createClient<Database>(url, anonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export async function verifyBearerUser(authHeader: string | undefined): Promise<{
  user: User;
  token: string;
  sb: SupabaseClient<Database>;
}> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('Missing or invalid Authorization Bearer token.');
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new Error('Empty Authorization Bearer token.');
  }
  const sb = createSupabaseForToken(token);
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) {
    throw new Error('Invalid or expired Supabase session. Please sign in again.');
  }
  return { user: data.user, token, sb };
}
