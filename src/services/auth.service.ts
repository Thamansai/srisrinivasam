import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import { requireSupabase, supabase } from '../lib/supabase.ts';
import type { UserProfile } from '../types/database.types.ts';

export const authService = {
  async getSession(): Promise<Session | null> {
    if (!supabase) return null;
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    return data.session;
  },

  onAuthStateChange(callback: (event: AuthChangeEvent, session: Session | null) => void) {
    if (!supabase) {
      return { unsubscribe: () => {} };
    }
    const { data } = supabase.auth.onAuthStateChange(callback);
    return data.subscription;
  },

  async signIn(email: string, password: string): Promise<{ user: User; session: Session }> {
    const client = requireSupabase();
    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) throw new Error(error.message);
    if (!data.user || !data.session) {
      throw new Error('Authentication did not return an active session.');
    }
    return { user: data.user, session: data.session };
  },

  async signOut(): Promise<void> {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) throw new Error(error.message);
  },

  async sendPasswordReset(email: string): Promise<void> {
    const client = requireSupabase();
    const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
    const { error } = await client.auth.resetPasswordForEmail(email.trim(), {
      redirectTo,
    });
    if (error) throw new Error(error.message);
  },

  async updatePassword(newPassword: string): Promise<void> {
    const client = requireSupabase();
    const { error } = await client.auth.updateUser({ password: newPassword });
    if (error) throw new Error(error.message);
  },

  async getMyProfile(): Promise<UserProfile | null> {
    const client = requireSupabase();
    const { data: userRes } = await client.auth.getUser();
    if (!userRes.user) return null;

    const { data, error } = await client
      .from('profiles')
      .select('*')
      .eq('id', userRes.user.id)
      .maybeSingle();

    if (error) {
      // Allow graceful handling if migration 0001 has not been executed yet
      if (error.code === '42P01' || error.code === 'PGRST205') {
        return null;
      }
      throw new Error(error.message);
    }
    return data;
  },

  async updateMyProfile(patch: {
    full_name?: string;
    phone?: string;
    organization_name?: string;
  }): Promise<UserProfile> {
    const client = requireSupabase();
    const { data: userRes } = await client.auth.getUser();
    if (!userRes.user) throw new Error('Not signed in.');

    const { data, error } = await client
      .from('profiles')
      .update({
        full_name: patch.full_name,
        phone: patch.phone,
        organization_name: patch.organization_name,
      })
      .eq('id', userRes.user.id)
      .select()
      .single();

    if (error) throw new Error(error.message);
    return data;
  },
};
