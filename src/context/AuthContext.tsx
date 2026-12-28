'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  sendPasswordResetEmail,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from '@/lib/firebase/config';
import { startRealtimeSync } from '@/lib/db/syncEngine';
import type { PortalRole } from '@/types/partnerSchema';

export interface AuthState {
  user: User | null;
  role: PortalRole | null;
  partnerOrgId: string | null;
  loading: boolean;
  isHQ: boolean;
  isPartner: boolean;
  signInEmail: (email: string, password: string) => Promise<void>;
  signInGoogle: () => Promise<void>;
  sendResetLink: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshClaims: () => Promise<{ role: PortalRole | null; partnerOrgId: string | null }>;
}

const VALID_ROLES = new Set<PortalRole>([
  'super_admin',
  'finance_admin',
  'partner_ops',
  'partner_admin',
  'partner_member',
  'client_referrer',
]);

const AuthContext = createContext<AuthState>({
  user: null,
  role: null,
  partnerOrgId: null,
  loading: true,
  isHQ: false,
  isPartner: false,
  signInEmail: async () => {},
  signInGoogle: async () => {},
  sendResetLink: async () => {},
  signOut: async () => {},
  refreshClaims: async () => ({ role: null, partnerOrgId: null }),
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<PortalRole | null>(null);
  const [partnerOrgId, setPartnerOrgId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const extractClaims = useCallback(async (fbUser: User, forceRefresh = false) => {
    const tokenResult = await fbUser.getIdTokenResult(forceRefresh);
    const rawRole = tokenResult.claims.role as string | undefined;
    const rawOrg = tokenResult.claims.partnerOrgId as string | undefined;

    const validRole = rawRole && VALID_ROLES.has(rawRole as PortalRole)
      ? (rawRole as PortalRole)
      : null;
    const validOrg = typeof rawOrg === 'string' && rawOrg.trim().length > 0 ? rawOrg : null;

    setRole(validRole);
    setPartnerOrgId(validOrg);
    return { role: validRole, partnerOrgId: validOrg };
  }, []);

  useEffect(() => {
    let stopSync: (() => void) | null = null;

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (stopSync) {
        stopSync();
        stopSync = null;
      }

      if (!fbUser) {
        setUser(null);
        setRole(null);
        setPartnerOrgId(null);
        setLoading(false);
        return;
      }

      setUser(fbUser);
      try {
        const claims = await extractClaims(fbUser, false);
        if (claims.role && claims.partnerOrgId) {
          stopSync = startRealtimeSync({
            uid: fbUser.uid,
            role: claims.role,
            partnerOrgId: claims.partnerOrgId,
          });
        }
      } catch (err) {
        console.error('Failed to read custom claims:', err);
      } finally {
        setLoading(false);
      }
    });

    return () => {
      unsubscribe();
      if (stopSync) stopSync();
    };
  }, [extractClaims]);

  const signInEmail = async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  };

  const signInGoogle = async () => {
    await signInWithPopup(auth, googleProvider);
  };

  const sendResetLink = async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  };

  const signOut = async () => {
    await firebaseSignOut(auth);
  };

  const refreshClaims = async () => {
    if (!auth.currentUser) return { role: null, partnerOrgId: null };
    return extractClaims(auth.currentUser, true);
  };

  const isHQ = role === 'super_admin' || role === 'finance_admin' || role === 'partner_ops';
  const isPartner =
    role === 'partner_admin' || role === 'partner_member' || role === 'client_referrer';

  return (
    <AuthContext.Provider
      value={{
        user,
        role,
        partnerOrgId,
        loading,
        isHQ,
        isPartner,
        signInEmail,
        signInGoogle,
        sendResetLink,
        signOut,
        refreshClaims,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
