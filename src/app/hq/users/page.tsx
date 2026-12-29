'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { collection, doc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { sendPasswordResetEmail } from 'firebase/auth';
import {
  Search,
  UserPlus,
  RefreshCw,
  Edit3,
  KeyRound,
  Ban,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Eye,
  EyeOff,
  Wand2,
  ShieldCheck,
  RotateCcw,
  FileText,
  Mail,
} from 'lucide-react';
import { AppShell, SideDrawer } from '@/components/shell/AppShell';
import { SearchableSelect, type SelectOption } from '@/components/ui/SearchableSelect';
import {
  DateRangeFilter,
  EMPTY_DATE_RANGE,
  isEpochInDateRange,
  type DateRangeValue,
} from '@/components/ui/DateRangeFilter';
import { RecordDetailModal } from '@/components/ui/RecordDetailModal';
import { useAuth } from '@/context/AuthContext';
import { auth, db } from '@/lib/firebase/config';
import { localDb } from '@/lib/db/dexie';
import {
  adminCreateUser,
  adminListAuthUsers,
  adminSoftDeleteUser,
  adminToggleUserDisabled,
  adminUpdateUser,
  isAdminApiConfigured,
  type AuthAdminUserRecord,
} from '@/lib/utils/adminApi';
import { formatPhoneE164 } from '@/lib/utils/lockKey';
import { appendAuditLog } from '@/lib/utils/auditLog';
import { formatDateIST, formatDateTimeIST } from '@/lib/utils/format';
import type { PartnerUserDoc, PortalRole } from '@/types/partnerSchema';

interface UnifiedUserRow {
  uid: string;
  full_name: string;
  email: string;
  phone_e164: string;
  role: PortalRole | null;
  partnerOrgId: string | null;
  status: 'INVITED' | 'ACTIVE' | 'SUSPENDED';
  disabled: boolean;
  isDeleted: boolean;
  claimsMinted: boolean;
  createdAt: number;
  updatedAt: number;
  lastLoginAt?: number;
  source: 'BOTH' | 'AUTH_ONLY' | 'FIRESTORE_ONLY';
}

const ROLE_OPTIONS: SelectOption[] = [
  { value: 'super_admin', label: 'Founder / Super Admin (L3)', sublabel: 'Full HQ + User CRUD + Batch Release' },
  { value: 'finance_admin', label: 'Finance Admin / CA (L2)', sublabel: 'KYC Vault + Invoices + TDS + UTR' },
  { value: 'partner_ops', label: 'Partner Ops (L1)', sublabel: 'Pipeline + Conflicts + L1 KYC' },
  { value: 'partner_admin', label: 'Partner Admin (Org Owner)', sublabel: 'Own Org Deals + Ledger + Team' },
  { value: 'partner_member', label: 'Partner Member (Sales Rep)', sublabel: 'Own Deals Only (Zero INR Access)' },
  { value: 'client_referrer', label: 'Client Referrer', sublabel: 'Warm Intros + 10k Credit / P3 Bonus' },
];

const ROLE_FILTER_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Roles' },
  ...ROLE_OPTIONS,
  { value: 'UNASSIGNED', label: 'Missing / Unassigned Role' },
];

const STATUS_FILTER_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INVITED', label: 'Invited / Pending' },
  { value: 'SUSPENDED', label: 'Suspended / Disabled' },
];

const CLAIMS_FILTER_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Claims States' },
  { value: 'MINTED', label: 'Claims Minted (Ready)' },
  { value: 'MISSING', label: 'Needs Claims Minting' },
];

function generateStrongPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#';
  let out = 'Awf@';
  for (let i = 0; i < 8; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export default function HQUsersManagementPage() {
  const { user, role } = useAuth();
  const partners = useLiveQuery(async () => (localDb ? localDb.partners.toArray() : []), [], []);

  const [fsUsers, setFsUsers] = useState<PartnerUserDoc[]>([]);
  const [authUsers, setAuthUsers] = useState<AuthAdminUserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [orgFilter, setOrgFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [claimsFilter, setClaimsFilter] = useState('ALL');
  const [showArchived, setShowArchived] = useState(false);
  const [dateRange, setDateRange] = useState<DateRangeValue>(EMPTY_DATE_RANGE);

  // Create / Edit User Drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UnifiedUserRow | null>(null);
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [formRole, setFormRole] = useState<PortalRole>('partner_admin');
  const [formOrgId, setFormOrgId] = useState('AWF_LLP_HQ');

  // Detail & Logs Modal
  const [inspectUser, setInspectUser] = useState<UnifiedUserRow | null>(null);

  const adminApiReady = isAdminApiConfigured();
  const isFounder = role === 'super_admin';

  const orgOptions: SelectOption[] = useMemo(() => {
    const list: SelectOption[] = [
      { value: 'AWF_LLP_HQ', label: 'AWF_LLP_HQ (Internal HQ Staff)', sublabel: 'DHHANASHRI AUTOWORKFLOW LLP' },
    ];
    partners
      .filter((p) => !p.isDeleted)
      .sort((a, b) => a.org_name.localeCompare(b.org_name))
      .forEach((p) => {
        list.push({
          value: p.id,
          label: `${p.org_name} (${p.partner_code})`,
          sublabel: `${p.city} • ${p.current_tier}`,
        });
      });
    return list;
  }, [partners]);

  const orgFilterOptions: SelectOption[] = useMemo(
    () => [{ value: 'ALL', label: 'All Organizations' }, ...orgOptions],
    [orgOptions]
  );

  const orgNameMap = useMemo(() => {
    const m = new Map<string, string>();
    m.set('AWF_LLP_HQ', 'AUTOWORKFLOW HQ');
    partners.forEach((p) => m.set(p.id, `${p.org_name} (${p.partner_code})`));
    return m;
  }, [partners]);

  const loadAllUsers = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, 'partner_users'));
      setFsUsers(snap.docs.map((d) => d.data() as PartnerUserDoc));

      if (adminApiReady && isFounder) {
        try {
          const liveAuth = await adminListAuthUsers();
          setAuthUsers(liveAuth);
        } catch (err: unknown) {
          setFeedback({
            type: 'err',
            msg:
              err instanceof Error
                ? `Auth Sync Note: ${err.message}`
                : 'Could not reach Admin Auth worker.',
          });
        }
      }
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to load users.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAllUsers();
  }, [adminApiReady, isFounder]);

  // Merge Firestore partner_users + Live Firebase Auth users into one clean table
  const unifiedUsers: UnifiedUserRow[] = useMemo(() => {
    const map = new Map<string, UnifiedUserRow>();

    for (const fu of fsUsers) {
      map.set(fu.uid || fu.id, {
        uid: fu.uid || fu.id,
        full_name: fu.full_name || fu.email,
        email: fu.email,
        phone_e164: fu.phone_e164 || '',
        role: fu.role || null,
        partnerOrgId: fu.partnerOrgId || null,
        status: fu.status || 'INVITED',
        disabled: fu.status === 'SUSPENDED',
        isDeleted: Boolean(fu.isDeleted),
        claimsMinted: false,
        createdAt: fu.createdAt || 0,
        updatedAt: fu.updatedAt || fu.createdAt || 0,
        lastLoginAt: fu.last_login_at,
        source: 'FIRESTORE_ONLY',
      });
    }

    for (const au of authUsers) {
      const existing = map.get(au.uid);
      const claimsMinted = Boolean(au.role && au.partnerOrgId);
      if (existing) {
        map.set(au.uid, {
          ...existing,
          full_name: au.displayName || existing.full_name,
          email: au.email || existing.email,
          role: au.role || existing.role,
          partnerOrgId: au.partnerOrgId || existing.partnerOrgId,
          disabled: au.disabled,
          status: au.disabled ? 'SUSPENDED' : claimsMinted ? 'ACTIVE' : existing.status,
          claimsMinted,
          createdAt: existing.createdAt || au.createdAt || 0,
          lastLoginAt: au.lastLoginAt || existing.lastLoginAt,
          source: 'BOTH',
        });
      } else {
        map.set(au.uid, {
          uid: au.uid,
          full_name: au.displayName || au.email.split('@')[0] || au.uid,
          email: au.email,
          phone_e164: au.phoneNumber || '',
          role: au.role,
          partnerOrgId: au.partnerOrgId,
          status: au.disabled ? 'SUSPENDED' : claimsMinted ? 'ACTIVE' : 'INVITED',
          disabled: au.disabled,
          isDeleted: false,
          claimsMinted,
          createdAt: au.createdAt || 0,
          updatedAt: au.lastLoginAt || au.createdAt || 0,
          lastLoginAt: au.lastLoginAt,
          source: 'AUTH_ONLY',
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }, [fsUsers, authUsers]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return unifiedUsers.filter((u) => {
      if (!showArchived && u.isDeleted) return false;
      if (q) {
        const orgLabel = u.partnerOrgId ? orgNameMap.get(u.partnerOrgId) || u.partnerOrgId : '';
        const hay = `${u.full_name} ${u.email} ${u.phone_e164} ${u.uid} ${u.role || ''} ${orgLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (roleFilter === 'UNASSIGNED' && u.role) return false;
      if (roleFilter !== 'ALL' && roleFilter !== 'UNASSIGNED' && u.role !== roleFilter) return false;
      if (orgFilter !== 'ALL' && u.partnerOrgId !== orgFilter) return false;
      if (statusFilter !== 'ALL' && u.status !== statusFilter) return false;
      if (claimsFilter === 'MINTED' && !u.claimsMinted) return false;
      if (claimsFilter === 'MISSING' && u.claimsMinted) return false;
      if (!isEpochInDateRange(u.createdAt || u.updatedAt, dateRange)) return false;
      return true;
    });
  }, [unifiedUsers, showArchived, search, roleFilter, orgFilter, statusFilter, claimsFilter, dateRange, orgNameMap]);

  const clearAllFilters = () => {
    setSearch('');
    setRoleFilter('ALL');
    setOrgFilter('ALL');
    setStatusFilter('ALL');
    setClaimsFilter('ALL');
    setShowArchived(false);
    setDateRange(EMPTY_DATE_RANGE);
  };

  const openCreateDrawer = () => {
    setEditingUser(null);
    setFormName('');
    setFormEmail('');
    setFormPhone('');
    setFormPassword(generateStrongPassword());
    setShowPassword(true);
    setFormRole('partner_admin');
    setFormOrgId(orgOptions.length > 1 ? orgOptions[1].value : 'AWF_LLP_HQ');
    setDrawerOpen(true);
  };

  const openEditDrawer = (u: UnifiedUserRow) => {
    setEditingUser(u);
    setFormName(u.full_name);
    setFormEmail(u.email);
    setFormPhone(u.phone_e164);
    setFormPassword('');
    setShowPassword(false);
    setFormRole(u.role || 'partner_admin');
    setFormOrgId(u.partnerOrgId || 'AWF_LLP_HQ');
    setDrawerOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !role) return;
    setBusy(true);
    setFeedback(null);

    try {
      const normalizedPhone = formPhone.trim() ? formatPhoneE164(formPhone) : '';
      const cleanEmail = formEmail.trim().toLowerCase();

      if (editingUser) {
        if (adminApiReady && isFounder && editingUser.source !== 'FIRESTORE_ONLY') {
          await adminUpdateUser({
            uid: editingUser.uid,
            fullName: formName.trim(),
            email: cleanEmail,
            phoneE164: normalizedPhone,
            role: formRole,
            partnerOrgId: formOrgId,
            ...(formPassword.trim().length >= 6 ? { password: formPassword.trim() } : {}),
          });
        } else {
          // Firestore-only update fallback
          const now = Date.now();
          await setDoc(
            doc(db, 'partner_users', editingUser.uid),
            {
              id: editingUser.uid,
              module: 'partner_users',
              branchId: formOrgId,
              uid: editingUser.uid,
              partnerOrgId: formOrgId,
              full_name: formName.trim(),
              email: cleanEmail,
              phone_e164: normalizedPhone,
              role: formRole,
              mfa_enabled: false,
              status: editingUser.status,
              createdAt: editingUser.createdAt || now,
              updatedAt: now,
              createdBy: user.uid,
              synced: 1,
              isDeleted: false,
            } satisfies PartnerUserDoc,
            { merge: true }
          );
          await appendAuditLog({
            actorUid: user.uid,
            actorRole: role,
            partnerOrgId: formOrgId,
            action: 'USER_RECORD_UPDATED',
            targetCollection: 'partner_users',
            targetDocId: editingUser.uid,
            afterSnapshot: { email: cleanEmail, role: formRole, partnerOrgId: formOrgId },
          });
        }
        setFeedback({
          type: 'ok',
          msg: `User ${formName.trim()} updated${adminApiReady ? ' & JWT Custom Claims synced immediately' : ' in Firestore'}.`,
        });
      } else {
        // Create New User
        if (adminApiReady && isFounder) {
          if (formPassword.trim().length < 6) {
            setFeedback({ type: 'err', msg: 'Password must be at least 6 characters.' });
            setBusy(false);
            return;
          }
          const created = await adminCreateUser({
            fullName: formName.trim(),
            email: cleanEmail,
            password: formPassword.trim(),
            phoneE164: normalizedPhone,
            role: formRole,
            partnerOrgId: formOrgId,
          });
          setFeedback({
            type: 'ok',
            msg: `User ${created.email} created & activated immediately (UID: ${created.uid}, Role: ${created.role}). Ready to login!`,
          });
        } else {
          // Firestore pre-provision fallback if Admin GAS URL not yet set
          const now = Date.now();
          const tempId = `usr_${now}_${Math.random().toString(36).slice(2, 6)}`;
          await setDoc(doc(db, 'partner_users', tempId), {
            id: tempId,
            module: 'partner_users',
            branchId: formOrgId,
            uid: tempId,
            partnerOrgId: formOrgId,
            full_name: formName.trim(),
            email: cleanEmail,
            phone_e164: normalizedPhone,
            role: formRole,
            mfa_enabled: false,
            status: 'INVITED',
            createdAt: now,
            updatedAt: now,
            createdBy: user.uid,
            synced: 1,
            isDeleted: false,
          } satisfies PartnerUserDoc);
          await appendAuditLog({
            actorUid: user.uid,
            actorRole: role,
            partnerOrgId: formOrgId,
            action: 'USER_PREPROVISIONED_FIRESTORE',
            targetCollection: 'partner_users',
            targetDocId: tempId,
            afterSnapshot: { email: cleanEmail, role: formRole, partnerOrgId: formOrgId },
          });
          setFeedback({
            type: 'ok',
            msg: `User ${cleanEmail} saved in directory. Connect NEXT_PUBLIC_ADMIN_API_URL to auto-create Firebase Auth logins in 1 click.`,
          });
        }
      }

      setDrawerOpen(false);
      await loadAllUsers();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to save user.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSendResetEmail = async (u: UnifiedUserRow) => {
    setBusy(true);
    setFeedback(null);
    try {
      await sendPasswordResetEmail(auth, u.email);
      if (user && role) {
        await appendAuditLog({
          actorUid: user.uid,
          actorRole: role,
          partnerOrgId: u.partnerOrgId || 'AWF_LLP_HQ',
          action: 'PASSWORD_RESET_EMAIL_SENT',
          targetCollection: 'partner_users',
          targetDocId: u.uid,
          afterSnapshot: { email: u.email },
        });
      }
      setFeedback({ type: 'ok', msg: `Password reset email sent to ${u.email}.` });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Could not send reset email.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSuspend = async (u: UnifiedUserRow) => {
    if (!user || !role) return;
    setBusy(true);
    setFeedback(null);
    const nextDisabled = !u.disabled;
    try {
      if (adminApiReady && isFounder && u.source !== 'FIRESTORE_ONLY') {
        await adminToggleUserDisabled({ uid: u.uid, disabled: nextDisabled });
      } else {
        await updateDoc(doc(db, 'partner_users', u.uid), {
          status: nextDisabled ? 'SUSPENDED' : 'ACTIVE',
          updatedAt: Date.now(),
        });
        await appendAuditLog({
          actorUid: user.uid,
          actorRole: role,
          partnerOrgId: u.partnerOrgId || 'AWF_LLP_HQ',
          action: nextDisabled ? 'USER_SUSPENDED' : 'USER_REACTIVATED',
          targetCollection: 'partner_users',
          targetDocId: u.uid,
        });
      }
      setFeedback({
        type: 'ok',
        msg: `${u.email} is now ${nextDisabled ? 'SUSPENDED (login blocked)' : 'ACTIVE'}.`,
      });
      await loadAllUsers();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to toggle user status.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveUser = async (u: UnifiedUserRow) => {
    if (!user || !role) return;
    if (u.uid === user.uid) {
      setFeedback({ type: 'err', msg: 'You cannot archive your own active Founder account.' });
      return;
    }
    if (!window.confirm(`Archive user ${u.email}? Their login will be disabled and record soft-deleted (audit history preserved).`)) {
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      if (adminApiReady && isFounder && u.source !== 'FIRESTORE_ONLY') {
        await adminSoftDeleteUser({ uid: u.uid });
      } else {
        await updateDoc(doc(db, 'partner_users', u.uid), {
          status: 'SUSPENDED',
          isDeleted: true,
          updatedAt: Date.now(),
        });
        await appendAuditLog({
          actorUid: user.uid,
          actorRole: role,
          partnerOrgId: u.partnerOrgId || 'AWF_LLP_HQ',
          action: 'USER_SOFT_DELETED_ARCHIVED',
          targetCollection: 'partner_users',
          targetDocId: u.uid,
        });
      }
      setInspectUser(null);
      setFeedback({ type: 'ok', msg: `User ${u.email} archived & access revoked.` });
      await loadAllUsers();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to archive user.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      pageTitle="Users & Access Control"
      pageSubtitle="1-Click CRUD for all 6 user roles — Create, Edit, Mint Claims, Reset Password & Suspend without CLI"
      allowedRoles={['super_admin', 'partner_ops']}
      headerActions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAllUsers()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-bold"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden md:inline">Sync Auth</span>
          </button>
          <button
            type="button"
            onClick={openCreateDrawer}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-brand-ink hover:bg-slate-50 text-xs sm:text-sm font-bold shadow-sm"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add User</span>
          </button>
        </div>
      }
    >
      {/* Setup status banner if Admin GAS Web App URL not configured yet */}
      {!adminApiReady && (
        <div className="mb-5 p-4 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5 text-amber-700" />
          <div>
            <p className="font-bold">Enable 1-Click Live Auth + Auto-Claims (Zero CLI, ₹0 Spark Plan)</p>
            <p className="mt-0.5 leading-relaxed">
              Deploy <code>gas/PortalAdminWorker.gs</code> in Google Apps Script as a Web App and add
              its URL to Cloudflare Pages env variable <code>NEXT_PUBLIC_ADMIN_API_URL</code>. Once
              set, every Add / Edit / Suspend / Reset button below updates Firebase Auth &amp; JWT
              Claims directly in 1 click!
            </p>
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`mb-5 p-3.5 rounded-xl border text-xs flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.msg}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 mb-5">
        <div className="awf-card p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Total Active Users</p>
          <p className="text-2xl font-extrabold font-display text-navy mt-1">
            {unifiedUsers.filter((u) => !u.isDeleted && u.status === 'ACTIVE').length}
          </p>
        </div>
        <div className="awf-card p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">HQ Staff</p>
          <p className="text-2xl font-extrabold font-display text-navy mt-1">
            {unifiedUsers.filter((u) => !u.isDeleted && ['super_admin', 'finance_admin', 'partner_ops'].includes(u.role || '')).length}
          </p>
        </div>
        <div className="awf-card p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Partner Users</p>
          <p className="text-2xl font-extrabold font-display text-navy mt-1">
            {unifiedUsers.filter((u) => !u.isDeleted && ['partner_admin', 'partner_member', 'client_referrer'].includes(u.role || '')).length}
          </p>
        </div>
        <div className="awf-card p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Suspended / Pending</p>
          <p className="text-2xl font-extrabold font-display text-amber-700 mt-1">
            {unifiedUsers.filter((u) => !u.isDeleted && u.status !== 'ACTIVE').length}
          </p>
        </div>
      </div>

      {/* Multi-Filter & Date Filter Panel (All Dropdowns Searchable!) */}
      <div className="awf-card p-4 mb-5 space-y-3.5">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Search Users
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, email, phone, UID, org..."
                className="w-full h-10 pl-9 pr-3 rounded-lg border border-border text-xs sm:text-sm"
              />
            </div>
          </div>

          <SearchableSelect
            label="Role"
            value={roleFilter}
            onChange={setRoleFilter}
            options={ROLE_FILTER_OPTIONS}
            clearable
          />

          <SearchableSelect
            label="Organization"
            value={orgFilter}
            onChange={setOrgFilter}
            options={orgFilterOptions}
            clearable
          />

          <SearchableSelect
            label="Account Status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={STATUS_FILTER_OPTIONS}
            clearable
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-2 border-t border-border/70">
          <div className="md:col-span-5">
            <DateRangeFilter
              label="Created Date Range"
              value={dateRange}
              onChange={setDateRange}
              compact
            />
          </div>

          <div className="md:col-span-3">
            <SearchableSelect
              label="JWT Claims Status"
              value={claimsFilter}
              onChange={setClaimsFilter}
              options={CLAIMS_FILTER_OPTIONS}
              clearable
              compact
            />
          </div>

          <div className="md:col-span-4 flex flex-wrap items-center justify-between md:justify-end gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
                className="w-4 h-4 accent-[var(--brand-primary)]"
              />
              <span>Show Archived</span>
            </label>

            <button
              type="button"
              onClick={clearAllFilters}
              className="inline-flex items-center gap-1 px-3 h-9 rounded-lg border border-border bg-surface hover:bg-slate-50 text-xs font-semibold text-slate-600"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Filters</span>
            </button>
          </div>
        </div>
      </div>

      {/* Users Data Table (Click any row for Full Details + All Audit Logs Pop-up) */}
      <div className="awf-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">User &amp; Contact</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Organization</th>
                <th className="py-3 px-4">Status &amp; Claims</th>
                <th className="py-3 px-4">Created</th>
                <th className="py-3 px-4 text-right">Quick CRUD Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-sm">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-sm text-slate-500">
                    {loading ? 'Loading users...' : 'No users match the selected filters.'}
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => (
                  <tr
                    key={u.uid}
                    onClick={() => setInspectUser(u)}
                    className="hover:bg-slate-50/90 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4">
                      <p className="text-xs font-bold text-navy">{u.full_name}</p>
                      <p className="text-[11px] text-slate-500">{u.email}</p>
                      {u.phone_e164 && <p className="text-[10.5px] font-mono text-slate-400">{u.phone_e164}</p>}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className="px-2.5 py-1 rounded-md bg-brand-soft text-brand-ink text-[11px] font-bold">
                        {u.role || 'UNASSIGNED'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-navy">
                      {u.partnerOrgId ? orgNameMap.get(u.partnerOrgId) || u.partnerOrgId : '—'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="flex flex-col gap-1">
                        <span
                          className={`w-fit px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                            u.isDeleted
                              ? 'bg-slate-200 text-slate-600'
                              : u.status === 'ACTIVE'
                                ? 'bg-emerald-50 text-emerald-700'
                                : u.status === 'SUSPENDED'
                                  ? 'bg-red-50 text-red-700'
                                  : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {u.isDeleted ? 'ARCHIVED' : u.status}
                        </span>
                        {adminApiReady && (
                          <span className="text-[10px] text-slate-500">
                            {u.claimsMinted ? 'JWT Active' : 'Needs Sync'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap">
                      {formatDateIST(u.createdAt)}
                    </td>
                    <td
                      className="py-3 px-4 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          title="Inspect Details & Logs"
                          onClick={() => setInspectUser(u)}
                          className="p-1.5 rounded-lg border border-border bg-surface hover:bg-slate-100 text-slate-600 hover:text-navy"
                        >
                          <FileText className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Edit User / Role / Password"
                          onClick={() => openEditDrawer(u)}
                          className="p-1.5 rounded-lg border border-border bg-surface hover:bg-brand-soft text-slate-600 hover:text-brand-ink"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          title="Send Password Reset Email"
                          onClick={() => void handleSendResetEmail(u)}
                          className="p-1.5 rounded-lg border border-border bg-surface hover:bg-slate-100 text-slate-600 hover:text-navy"
                        >
                          <Mail className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy || u.uid === user?.uid}
                          title={u.disabled ? 'Reactivate User' : 'Suspend Login'}
                          onClick={() => void handleToggleSuspend(u)}
                          className="p-1.5 rounded-lg border border-border bg-surface hover:bg-amber-50 text-slate-600 hover:text-amber-800 disabled:opacity-35"
                        >
                          <Ban className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy || u.uid === user?.uid}
                          title="Soft-Delete / Archive User"
                          onClick={() => void handleArchiveUser(u)}
                          className="p-1.5 rounded-lg border border-border bg-surface hover:bg-red-50 text-slate-600 hover:text-errorRed disabled:opacity-35"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit User Drawer */}
      <SideDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={editingUser ? `Edit User: ${editingUser.full_name}` : 'Create New Portal User'}
        subtitle={
          adminApiReady
            ? 'Automatically syncs Firebase Auth login + JWT Custom Claims + Firestore'
            : 'Saves to partner_users (connect Admin API URL for live Auth provisioning)'
        }
      >
        <form onSubmit={handleSaveUser} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
            <input
              type="text"
              required
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="e.g., Rahul Sharma"
              className="w-full h-10 px-3 rounded-lg border border-border text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Work Email *</label>
              <input
                type="email"
                required
                value={formEmail}
                onChange={(e) => setFormEmail(e.target.value)}
                placeholder="name@company.in"
                className="w-full h-10 px-3 rounded-lg border border-border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                WhatsApp / Mobile
              </label>
              <input
                type="tel"
                value={formPhone}
                onChange={(e) => setFormPhone(e.target.value)}
                placeholder="9876543210"
                className="w-full h-10 px-3 rounded-lg border border-border text-sm"
              />
            </div>
          </div>

          <SearchableSelect
            label="Assigned Portal Role *"
            value={formRole}
            onChange={(val) => {
              const r = val as PortalRole;
              setFormRole(r);
              if (['super_admin', 'finance_admin', 'partner_ops'].includes(r)) {
                setFormOrgId('AWF_LLP_HQ');
              }
            }}
            options={ROLE_OPTIONS}
          />

          <SearchableSelect
            label="Assigned Organization *"
            value={formOrgId}
            onChange={setFormOrgId}
            options={orgOptions}
          />

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-semibold text-slate-700">
                {editingUser ? 'Set New Password (Optional — leave blank to keep current)' : 'Temporary Password *'}
              </label>
              <button
                type="button"
                onClick={() => {
                  setFormPassword(generateStrongPassword());
                  setShowPassword(true);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-brand hover:underline"
              >
                <Wand2 className="w-3 h-3" />
                <span>Auto-Generate</span>
              </button>
            </div>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type={showPassword ? 'text' : 'password'}
                required={!editingUser && adminApiReady}
                minLength={formPassword ? 6 : undefined}
                value={formPassword}
                onChange={(e) => setFormPassword(e.target.value)}
                placeholder={editingUser ? 'Leave blank to keep existing password' : 'Min 6 characters'}
                className="w-full h-10 pl-9 pr-10 rounded-lg border border-border text-sm font-mono"
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-navy p-1"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-xl bg-brand hover:bg-brand-hover text-white text-sm font-bold shadow-sm disabled:opacity-60"
          >
            {busy
              ? 'Saving & Minting Claims...'
              : editingUser
                ? 'Save Changes & Sync JWT Claims'
                : 'Create User & Activate Immediately'}
          </button>
        </form>
      </SideDrawer>

      {/* Universal Click-to-Inspect Pop-Up Modal with ALL Details & Forensic Logs */}
      <RecordDetailModal
        open={Boolean(inspectUser)}
        onClose={() => setInspectUser(null)}
        title={inspectUser?.full_name || ''}
        subtitle={inspectUser?.email}
        badgeText={inspectUser?.role || 'UNASSIGNED'}
        logTargetDocId={inspectUser?.uid}
        fields={
          inspectUser
            ? [
                { label: 'Firebase Auth UID', value: inspectUser.uid, mono: true },
                { label: 'Portal Role', value: inspectUser.role || 'Unassigned' },
                {
                  label: 'Organization',
                  value: inspectUser.partnerOrgId
                    ? orgNameMap.get(inspectUser.partnerOrgId) || inspectUser.partnerOrgId
                    : '—',
                },
                { label: 'Phone (+91)', value: inspectUser.phone_e164 || '—', mono: true },
                { label: 'Account Status', value: inspectUser.isDeleted ? 'ARCHIVED' : inspectUser.status },
                { label: 'JWT Claims', value: inspectUser.claimsMinted ? 'Minted & Active' : 'Pending / Unverified' },
                { label: 'Created At (IST)', value: formatDateTimeIST(inspectUser.createdAt) },
                { label: 'Last Sign-In (IST)', value: formatDateTimeIST(inspectUser.lastLoginAt) },
              ]
            : []
        }
        footerActions={
          inspectUser && (
            <>
              <button
                type="button"
                onClick={() => {
                  const target = inspectUser;
                  setInspectUser(null);
                  openEditDrawer(target);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand text-white text-xs font-bold hover:bg-brand-hover"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit User &amp; Role</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSendResetEmail(inspectUser)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-border bg-surface text-xs font-bold text-navy hover:bg-slate-100"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Send Reset Email</span>
              </button>
              <button
                type="button"
                disabled={busy || inspectUser.uid === user?.uid}
                onClick={() => void handleToggleSuspend(inspectUser)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-300 bg-amber-50 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-40"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>{inspectUser.disabled ? 'Reactivate' : 'Suspend'}</span>
              </button>
            </>
          )
        }
      />
    </AppShell>
  );
}
