// src/lib/utils/adminApi.ts — Zero-Cost 1-Click User CRUD & JWT Claims Bridge (Spark Free Tier)

import { auth } from '@/lib/firebase/config';
import type { PortalRole } from '@/types/partnerSchema';

export interface AuthAdminUserRecord {
  uid: string;
  email: string;
  displayName: string;
  phoneNumber?: string;
  disabled: boolean;
  role: PortalRole | null;
  partnerOrgId: string | null;
  createdAt?: number;
  lastLoginAt?: number;
}

export function getAdminApiEndpoint(): string {
  return (
    process.env.NEXT_PUBLIC_ADMIN_API_URL?.trim() ||
    process.env.NEXT_PUBLIC_DRIVE_UPLOAD_URL?.trim() ||
    ''
  );
}

export function isAdminApiConfigured(): boolean {
  return Boolean(getAdminApiEndpoint());
}

async function callAdminWorker<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const endpoint = getAdminApiEndpoint();
  if (!endpoint) {
    throw new Error(
      'Admin Automation URL is not configured yet. Deploy gas/PortalAdminWorker.gs as a Web App and set NEXT_PUBLIC_ADMIN_API_URL in Cloudflare Pages.'
    );
  }

  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Active Super Admin session required.');
  }

  const idToken = await currentUser.getIdToken();

  // text/plain avoids CORS OPTIONS preflight for Google Apps Script Web Apps
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action,
      idToken,
      ...payload,
    }),
  });

  const data = (await resp.json()) as T & { ok?: boolean; error?: string };
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || `Admin action ${action} failed.`);
  }

  return data;
}

export async function adminListAuthUsers(): Promise<AuthAdminUserRecord[]> {
  const res = await callAdminWorker<{ users: AuthAdminUserRecord[] }>('LIST_USERS');
  return res.users || [];
}

export async function adminCreateUser(input: {
  fullName: string;
  email: string;
  password: string;
  phoneE164?: string;
  role: PortalRole;
  partnerOrgId: string;
}): Promise<{ uid: string; email: string; role: PortalRole; partnerOrgId: string }> {
  return callAdminWorker('CREATE_USER', input);
}

export async function adminUpdateUser(input: {
  uid: string;
  fullName?: string;
  email?: string;
  password?: string;
  phoneE164?: string;
  role?: PortalRole;
  partnerOrgId?: string;
  disabled?: boolean;
}): Promise<{ uid: string }> {
  return callAdminWorker('UPDATE_USER', input);
}

export async function adminToggleUserDisabled(input: {
  uid: string;
  disabled: boolean;
}): Promise<{ uid: string; disabled: boolean }> {
  return callAdminWorker('TOGGLE_DISABLE', input);
}

export async function adminSoftDeleteUser(input: {
  uid: string;
}): Promise<{ uid: string }> {
  return callAdminWorker('SOFT_DELETE_USER', input);
}
