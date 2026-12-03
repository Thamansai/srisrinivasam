import { useCallback, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabaseConfigError } from '../lib/supabase.ts';
import { authService } from '../services/auth.service.ts';
import type { UserProfile } from '../types/database.types.ts';

export interface AuthState {
  configured: boolean;
  configError: string | null;
  loading: boolean;
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  passwordRecoveryMode: boolean;
  schemaMissing: boolean;
}

export function useAuth() {
  const [state, setState] = useState<AuthState>({
    configured: isSupabaseConfigured,
    configError: supabaseConfigError,
    loading: isSupabaseConfigured,
    session: null,
    user: null,
    profile: null,
    passwordRecoveryMode: false,
    schemaMissing: false,
  });

  const loadProfileSafe = useCallback(async (session: Session | null) => {
    if (!session) {
      setState((prev) => ({
        ...prev,
        loading: false,
        session: null,
        user: null,
        profile: null,
        schemaMissing: false,
      }));
      return;
    }

    try {
      const profile = await authService.getMyProfile();
      setState((prev) => ({
        ...prev,
        loading: false,
        session,
        user: session.user,
        profile,
        schemaMissing: profile === null,
      }));
    } catch {
      setState((prev) => ({
        ...prev,
        loading: false,
        session,
        user: session.user,
        profile: null,
      }));
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) return;

    let mounted = true;
    authService
      .getSession()
      .then((session) => {
        if (mounted) loadProfileSafe(session);
      })
      .catch(() => {
        if (mounted) {
          setState((prev) => ({ ...prev, loading: false }));
        }
      });

    const sub = authService.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === 'PASSWORD_RECOVERY') {
        setState((prev) => ({ ...prev, passwordRecoveryMode: true }));
      }
      loadProfileSafe(session);
    });

    return () => {
      mounted = false;
      sub.unsubscribe();
    };
  }, [loadProfileSafe]);

  const signIn = async (email: string, password: string) => {
    const { session } = await authService.signIn(email, password);
    await loadProfileSafe(session);
  };

  const signOut = async () => {
    await authService.signOut();
    setState((prev) => ({
      ...prev,
      session: null,
      user: null,
      profile: null,
      passwordRecoveryMode: false,
    }));
  };

  const refreshProfile = async () => {
    const session = await authService.getSession();
    await loadProfileSafe(session);
  };

  const clearRecoveryMode = () => {
    setState((prev) => ({ ...prev, passwordRecoveryMode: false }));
  };

  return {
    ...state,
    signIn,
    signOut,
    refreshProfile,
    clearRecoveryMode,
    sendPasswordReset: authService.sendPasswordReset,
    updatePassword: authService.updatePassword,
    updateProfile: async (patch: { full_name?: string; phone?: string; organization_name?: string }) => {
      const updated = await authService.updateMyProfile(patch);
      setState((prev) => ({ ...prev, profile: updated }));
      return updated;
    },
  };
}
