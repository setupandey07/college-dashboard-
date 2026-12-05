import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { fetchCurrentIdentity } from '../services/api/authService';
import { AuthenticatedIdentityResponse, AuthSessionState } from '../types/api';

interface SessionAuthContextValue {
  authState: AuthSessionState;
  identity: AuthenticatedIdentityResponse | null;
  token: string | null;
  authError: string | null;
  verifyAndSetToken: (rawToken: string) => Promise<void>;
  clearSession: () => void;
  hasPermission: (permission: string) => boolean;
}

const SessionAuthContext = createContext<SessionAuthContextValue | undefined>(undefined);

export const SessionAuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Store signed Bearer token in memory only (zero secrets persisted to localStorage)
  const [token, setToken] = useState<string | null>(null);
  const [identity, setIdentity] = useState<AuthenticatedIdentityResponse | null>(null);
  const [authState, setAuthState] = useState<AuthSessionState>('unauthenticated');
  const [authError, setAuthError] = useState<string | null>(null);

  const clearSession = useCallback(() => {
    setToken(null);
    setIdentity(null);
    setAuthState('unauthenticated');
    setAuthError(null);
  }, []);

  const verifyAndSetToken = useCallback(async (rawToken: string) => {
    const trimmed = rawToken.trim();
    if (!trimmed) {
      clearSession();
      setAuthState('error');
      setAuthError('Enter a signed Bearer token issued by the authentication provider.');
      return;
    }

    setAuthState('verifying');
    setAuthError(null);
    try {
      const verified = await fetchCurrentIdentity(trimmed);
      setToken(trimmed);
      setIdentity(verified);
      setAuthState('authenticated');
      setAuthError(null);
    } catch (err: unknown) {
      setToken(null);
      setIdentity(null);
      setAuthState('error');
      setAuthError(err instanceof Error ? err.message : 'Token verification failed.');
    }
  }, [clearSession]);

  const hasPermission = useCallback(
    (permission: string) => Boolean(identity && identity.permissions.includes(permission)),
    [identity]
  );

  const value = useMemo<SessionAuthContextValue>(
    () => ({
      authState,
      identity,
      token,
      authError,
      verifyAndSetToken,
      clearSession,
      hasPermission
    }),
    [authState, identity, token, authError, verifyAndSetToken, clearSession, hasPermission]
  );

  return <SessionAuthContext.Provider value={value}>{children}</SessionAuthContext.Provider>;
};

export function useSessionAuth(): SessionAuthContextValue {
  const ctx = useContext(SessionAuthContext);
  if (!ctx) {
    throw new Error('useSessionAuth must be used inside SessionAuthProvider.');
  }
  return ctx;
}
