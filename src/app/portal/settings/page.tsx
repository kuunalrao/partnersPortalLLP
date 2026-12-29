'use client';

import { isDriveUploaderConfigured, uploadFileToDriveVault } from '@/lib/utils/driveUpload';
import { compressImageToWebP } from '@/lib/utils/imageCompress';
import React, { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  Building2,
  Users,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  UserPlus,
  Lock,
  Landmark,
  FileText,
} from 'lucide-react';
import { AppShell, SideDrawer } from '@/components/shell/AppShell';
import { useAuth } from '@/context/AuthContext';
import { db } from '@/lib/firebase/config';
import { localDb } from '@/lib/db/dexie';
import { formatPhoneE164, sha256Hex } from '@/lib/utils/lockKey';
import { queueAlert } from '@/lib/utils/alertQueue';
import { appendAuditLog } from '@/lib/utils/auditLog';
import type {
  ApprovalQueueDoc,
  PartnerPrivateDoc,
  PartnerUserDoc,
} from '@/types/partnerSchema';

function maskAccountNumber(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length <= 4) return digits;
  return `${'X'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export default function PartnerSettingsPage() {
  const { user, role, partnerOrgId } = useAuth();

  const partnerOrg = useLiveQuery(
    async () => (localDb && partnerOrgId ? localDb.partners.get(partnerOrgId) : undefined),
    [partnerOrgId]
  );

  const [tab, setTab] = useState<'PROFILE' | 'TEAM' | 'KYC'>('PROFILE');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Tab 1: Organization Profile state
  const [contactName, setContactName] = useState('');
  const [phoneRaw, setPhoneRaw] = useState('');
  const [city, setCity] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Tab 2: Team Roster state
  const [team, setTeam] = useState<PartnerUserDoc[]>([]);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [invitePhone, setInvitePhone] = useState('');
  const [inviting, setInviting] = useState(false);

  // Tab 3: KYC & Banking Vault state
  const [kycDoc, setKycDoc] = useState<PartnerPrivateDoc | null>(null);
  const [kycLoading, setKycLoading] = useState(false);
  const [bankDrawerOpen, setBankDrawerOpen] = useState(false);
  const [bankConfirmed, setBankConfirmed] = useState(false);
  const [bankHolder, setBankHolder] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankAccNo, setBankAccNo] = useState('');
  const [bankIfsc, setBankIfsc] = useState('');
  const [chequeDriveUrl, setChequeDriveUrl] = useState('');
  const driveUploaderReady = isDriveUploaderConfigured();
  const [savingBank, setSavingBank] = useState(false);

  // Hydrate profile inputs from Dexie org doc
  useEffect(() => {
    if (!partnerOrg) return;
    setContactName(partnerOrg.primary_contact_name || '');
    setPhoneRaw(partnerOrg.phone_e164 || '');
    setCity(partnerOrg.city || '');
  }, [partnerOrg]);

  // Load Team Roster & partner_private directly from Firestore
  useEffect(() => {
    if (!partnerOrgId) return;

    const loadData = async () => {
      try {
        const teamSnap = await getDocs(
          query(collection(db, 'partner_users'), where('partnerOrgId', '==', partnerOrgId))
        );
        setTeam(teamSnap.docs.map((d) => d.data() as PartnerUserDoc));
      } catch {
        // Ignore if empty/offline
      }

      setKycLoading(true);
      try {
        const privSnap = await getDoc(doc(db, 'partner_private', partnerOrgId));
        if (privSnap.exists()) {
          const data = privSnap.data() as PartnerPrivateDoc;
          setKycDoc(data);
          setBankHolder(data.bank_account_holder || '');
          setBankName(data.bank_name || '');
          setBankIfsc(data.bank_ifsc || '');
        }
      } catch {
        // Ignore if not yet created
      } finally {
        setKycLoading(false);
      }
    };

    void loadData();
  }, [partnerOrgId]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerOrgId || !user || !role) return;
    setSavingProfile(true);
    setFeedback(null);

    try {
      const now = Date.now();
      const patch = {
        primary_contact_name: contactName.trim(),
        phone_e164: formatPhoneE164(phoneRaw),
        city: city.trim(),
        updatedAt: now,
      };
      await updateDoc(doc(db, 'partners', partnerOrgId), patch);

      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId,
        action: 'PARTNER_PROFILE_UPDATED',
        targetCollection: 'partners',
        targetDocId: partnerOrgId,
        afterSnapshot: patch,
      });

      setFeedback({ type: 'ok', msg: 'Organization profile updated successfully.' });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to update profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerOrgId || !user || !role) return;
    setInviting(true);
    setFeedback(null);

    try {
      const now = Date.now();
      const tempUid = `pending_${now}_${Math.random().toString(36).slice(2, 6)}`;
      const memberDoc: PartnerUserDoc = {
        id: tempUid,
        module: 'partner_users',
        branchId: partnerOrgId,
        uid: tempUid,
        partnerOrgId,
        full_name: inviteName.trim(),
        email: inviteEmail.trim().toLowerCase(),
        phone_e164: formatPhoneE164(invitePhone),
        role: 'partner_member',
        mfa_enabled: false,
        status: 'INVITED',
        createdAt: now,
        updatedAt: now,
        createdBy: user.uid,
        synced: 1,
        isDeleted: false,
      };

      await setDoc(doc(db, 'partner_users', tempUid), memberDoc);
      setTeam((prev) => [memberDoc, ...prev]);

      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId,
        action: 'PARTNER_MEMBER_INVITED',
        targetCollection: 'partner_users',
        targetDocId: tempUid,
        afterSnapshot: { email: memberDoc.email, role: 'partner_member' },
      });

      setInviteName('');
      setInviteEmail('');
      setInvitePhone('');
      setFeedback({
        type: 'ok',
        msg: `Sales rep ${memberDoc.full_name} added. HQ Ops will mint their login claims.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Could not invite team member.',
      });
    } finally {
      setInviting(false);
    }
  };

  const handleToggleMemberStatus = async (member: PartnerUserDoc) => {
    if (!partnerOrgId || !user || !role || member.role !== 'partner_member') return;
    const nextStatus = member.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    try {
      const now = Date.now();
      await updateDoc(doc(db, 'partner_users', member.id), {
        status: nextStatus,
        updatedAt: now,
      });
      setTeam((prev) =>
        prev.map((m) => (m.id === member.id ? { ...m, status: nextStatus, updatedAt: now } : m))
      );
      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId,
        action: `PARTNER_MEMBER_${nextStatus}`,
        targetCollection: 'partner_users',
        targetDocId: member.id,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to update member status.',
      });
    }
  };

  // Anti-Fraud Bank Change -> triggers payout_freeze: true + L2 Finance re-verification
  const handleBankChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerOrgId || !user || !role) return;
    if (!bankConfirmed) {
      setFeedback({
        type: 'err',
        msg: 'Please confirm that you understand payouts will freeze until Finance re-verifies.',
      });
      return;
    }

    setSavingBank(true);
    setFeedback(null);

    try {
      const now = Date.now();
      const masked = maskAccountNumber(bankAccNo);
      const accountHash = await sha256Hex(`${bankAccNo.replace(/\D/g, '')}|${bankIfsc.trim().toUpperCase()}`);

    let chequeUrl = chequeDriveUrl.trim() || kycDoc?.cancelled_cheque_url || '';
      if (chequeFile) {
        const uploaded = await uploadFileToDriveVault({
          file: chequeFile,
          partnerOrgId,
          category: 'KYC_CHEQUE',
          filePrefix: `cheque_${now}`,
        });
        chequeUrl = uploaded.url;
      }
      setChequeDriveUrl('');

      // 1. Update or create partner_private (never mutating CA-controlled TDS/verified fields)
      if (kycDoc) {
        const privPatch = {
          bank_account_holder: bankHolder.trim(),
          bank_name: bankName.trim(),
          bank_account_no_masked: masked,
          bank_account_hash: accountHash,
          bank_ifsc: bankIfsc.trim().toUpperCase(),
          cancelled_cheque_url: chequeUrl,
          status: 'REVERIFY_REQUIRED' as const,
          updatedAt: now,
        };
        await updateDoc(doc(db, 'partner_private', partnerOrgId), privPatch);
        setKycDoc({ ...kycDoc, ...privPatch });
      } else {
        const newPriv: PartnerPrivateDoc = {
          id: partnerOrgId,
          module: 'partner_private',
          branchId: partnerOrgId,
          partnerOrgId,
          legal_entity_name: partnerOrg?.org_name || 'Pending Legal Entity',
          pan_number: 'PENDING',
          gst_registered: false,
          bank_account_holder: bankHolder.trim(),
          bank_name: bankName.trim(),
          bank_account_no_masked: masked,
          bank_account_hash: accountHash,
          bank_ifsc: bankIfsc.trim().toUpperCase(),
          tds_section: 'PENDING_CA',
          tds_rate_pct: 0,
          signed_agreement_url: '',
          cancelled_cheque_url: chequeUrl,
          pan_card_url: '',
          status: 'REVERIFY_REQUIRED',
          createdAt: now,
          updatedAt: now,
          createdBy: user.uid,
          synced: 1,
          isDeleted: false,
        };
        await setDoc(doc(db, 'partner_private', partnerOrgId), newPriv);
        setKycDoc(newPriv);
      }

      // 2. Enforce Anti-Fraud Bank Freeze Rule on partners/{orgId}
      await updateDoc(doc(db, 'partners', partnerOrgId), {
        payout_freeze: true,
        updatedAt: now,
      });

      // 3. Enqueue L2 Finance BANK_CHANGE_FREEZE approval ticket
      const appId = `app_bankfreeze_${partnerOrgId}_${now}`;
      const approvalTicket: ApprovalQueueDoc = {
        id: appId,
        module: 'approval_queue',
        branchId: partnerOrgId,
        partnerOrgId,
        approval_type: 'BANK_CHANGE_FREEZE',
        target_collection: 'partner_private',
        target_doc_id: partnerOrgId,
        required_role: 'finance_admin',
        sla_due_at: now + 24 * 60 * 60 * 1000,
        status: 'PENDING',
        createdAt: now,
        updatedAt: now,
        createdBy: user.uid,
        synced: 1,
        isDeleted: false,
      };
      await setDoc(doc(db, 'approval_queue', appId), approvalTicket);

      // 4. Alert Finance & write immutable Audit Log
      await queueAlert({
        partnerOrgId,
        createdBy: user.uid,
        channel: 'BOTH',
        recipientEmail: process.env.NEXT_PUBLIC_OPS_EMAIL || 'partners@autoworkflow.in',
        templateCode: 'BANK_CHANGE_FREEZE',
        payload: {
          partner_code: partnerOrg?.partner_code || partnerOrgId,
          bank_ifsc: bankIfsc.trim().toUpperCase(),
          bank_account_no_masked: masked,
        },
      });

      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId,
        action: 'BANK_CHANGE_PAYOUT_FREEZE_TRIGGERED',
        targetCollection: 'partner_private',
        targetDocId: partnerOrgId,
        afterSnapshot: {
          bank_account_no_masked: masked,
          bank_ifsc: bankIfsc.trim().toUpperCase(),
          payout_freeze: true,
        },
      });

      setBankDrawerOpen(false);
      setBankConfirmed(false);
      setBankAccNo('');
      setChequeFile(null);
      setFeedback({
        type: 'ok',
        msg: 'Bank details updated. Payout freeze is now active until Finance CA re-verifies.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to update bank account.',
      });
    } finally {
      setSavingBank(false);
    }
  };

  return (
    <AppShell
      pageTitle="Team & KYC Profile"
      pageSubtitle="Organization details, partner sales roster, and isolated banking vault"
      allowedRoles={['partner_admin', 'super_admin']}
    >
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

      {/* Multi-Tab Selector */}
      <div className="flex flex-wrap gap-2 mb-5">
        {(
          [
            { id: 'PROFILE', label: 'Organization Profile', icon: Building2 },
            { id: 'TEAM', label: `Team Roster (${team.length})`, icon: Users },
            { id: 'KYC', label: 'KYC & Banking Vault', icon: ShieldCheck },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                tab === item.id
                  ? 'bg-navy text-white border-navy'
                  : 'bg-surface text-slate-600 border-border hover:bg-slate-50'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: ORGANIZATION PROFILE */}
      {tab === 'PROFILE' && (
        <form onSubmit={handleSaveProfile} className="awf-card p-6 max-w-2xl space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs p-3.5 rounded-lg bg-slate-50 border border-border">
            <div>
              <p className="text-slate-500">Partner Code</p>
              <p className="font-mono font-bold text-navy mt-0.5">
                {partnerOrg?.partner_code || partnerOrgId}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Agreement Version</p>
              <p className="font-semibold text-navy mt-0.5">
                {partnerOrg?.agreement_version || 'LLP-PTR-2026-v1.0'}
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Primary Contact Name
            </label>
            <input
              type="text"
              required
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              className="w-full px-3 py-2.5 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                WhatsApp / Phone (+91 E.164)
              </label>
              <input
                type="tel"
                required
                value={phoneRaw}
                onChange={(e) => setPhoneRaw(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">City</label>
              <input
                type="text"
                required
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={savingProfile}
            className="px-5 py-2.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-sm font-semibold disabled:opacity-60"
          >
            {savingProfile ? 'Saving...' : 'Save Organization Profile'}
          </button>
        </form>
      )}

      {/* TAB 2: TEAM ROSTER */}
      {tab === 'TEAM' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleInviteMember} className="lg:col-span-5 awf-card p-5 space-y-4 h-fit">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-brand" />
              <h2 className="text-sm font-bold text-navy">Add Partner Sales Rep</h2>
            </div>
            <p className="text-xs text-slate-500">
              Sales reps (<code>partner_member</code>) can register and view their own deals only.
              Commission, INR payouts, and banking vault remain strictly blocked.
            </p>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Work Email *</label>
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile *</label>
              <input
                type="tel"
                required
                value={invitePhone}
                onChange={(e) => setInvitePhone(e.target.value)}
                placeholder="9876543210"
                className="w-full px-3 py-2 rounded-lg border border-border text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={inviting}
              className="w-full py-2.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold disabled:opacity-60"
            >
              {inviting ? 'Adding Member...' : 'Invite Sales Rep'}
            </button>
          </form>

          <div className="lg:col-span-7 awf-card overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Member</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-sm">
                {team.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-xs text-slate-500">
                      No team members added yet.
                    </td>
                  </tr>
                ) : (
                  team.map((m) => (
                    <tr key={m.id}>
                      <td className="py-3 px-4">
                        <p className="text-xs font-semibold text-navy">{m.full_name}</p>
                        <p className="text-[11px] text-slate-500">{m.email}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">{m.role}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            m.status === 'ACTIVE'
                              ? 'bg-emerald-50 text-emerald-700'
                              : m.status === 'SUSPENDED'
                                ? 'bg-red-50 text-red-700'
                                : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {m.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        {m.role === 'partner_member' && (
                          <button
                            type="button"
                            onClick={() => handleToggleMemberStatus(m)}
                            className="px-2.5 py-1 rounded border border-border text-xs font-semibold text-navy hover:bg-slate-50"
                          >
                            {m.status === 'SUSPENDED' ? 'Reactivate' : 'Deactivate'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: KYC VERIFICATION & BANKING VAULT */}
      {tab === 'KYC' && (
        <div className="space-y-5 max-w-3xl">
          {partnerOrg?.payout_freeze && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 flex items-start gap-3 text-xs text-amber-900">
              <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <span>
                <strong>Payout Freeze Active (payout_freeze: true):</strong> Banking update is
                queued for L2 Finance CA verification.
              </span>
            </div>
          )}

          <div className="awf-card p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-border">
              <div className="flex items-center gap-2.5">
                <Landmark className="w-5 h-5 text-brand" />
                <div>
                  <h2 className="text-sm font-bold text-navy">Isolated KYC &amp; Banking Vault</h2>
                  <p className="text-xs text-slate-500">
                    DPDP Compliant: Verified via PAN, GSTIN, COI/LLP Cert, and Cancelled Cheque only.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setBankConfirmed(false);
                  setBankDrawerOpen(true);
                }}
                className="px-3.5 py-2 rounded-lg border border-amber-400 bg-amber-50 hover:bg-amber-100 text-xs font-bold text-amber-900"
              >
                Change Bank Account
              </button>
            </div>

            {kycLoading ? (
              <p className="text-xs text-slate-500">Loading encrypted vault summary...</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-3.5 rounded-lg bg-slate-50 border border-border">
                  <p className="text-slate-500">Legal Entity Name</p>
                  <p className="font-semibold text-navy mt-1">
                    {kycDoc?.legal_entity_name || partnerOrg?.org_name || '—'}
                  </p>
                </div>
                <div className="p-3.5 rounded-lg bg-slate-50 border border-border">
                  <p className="text-slate-500">PAN / GSTIN</p>
                  <p className="font-mono font-semibold text-navy mt-1">
                    {kycDoc?.pan_number || 'Pending'} {kycDoc?.gstin ? `• ${kycDoc.gstin}` : ''}
                  </p>
                </div>
                <div className="p-3.5 rounded-lg bg-slate-50 border border-border">
                  <p className="text-slate-500">Bank Account (Masked)</p>
                  <p className="font-mono font-semibold text-navy mt-1">
                    {kycDoc?.bank_account_no_masked || 'Not configured'}
                  </p>
                  <p className="text-slate-500 mt-0.5">
                    {kycDoc?.bank_name || ''} {kycDoc?.bank_ifsc ? `(${kycDoc.bank_ifsc})` : ''}
                  </p>
                </div>
                <div className="p-3.5 rounded-lg bg-slate-50 border border-border">
                  <p className="text-slate-500">TDS Section (CA Confirmed)</p>
                  <p className="font-semibold text-navy mt-1">
                    {kycDoc?.tds_section || 'PENDING_CA'}{' '}
                    {kycDoc?.tds_rate_pct ? `(${kycDoc.tds_rate_pct}%)` : ''}
                  </p>
                  <p className="text-slate-500 mt-0.5">
                    Vault Status: {kycDoc?.status || 'DRAFT'}
                  </p>
                </div>
              </div>
            )}

            {/* Stored Compliance PDFs */}
            <div className="flex flex-wrap gap-3 pt-2">
              {kycDoc?.signed_agreement_url && (
                <a
                  href={kycDoc.signed_agreement_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border text-xs font-semibold text-navy hover:bg-slate-50"
                >
                  <FileText className="w-3.5 h-3.5 text-brand" /> Signed Master Agreement
                </a>
              )}
              {kycDoc?.cancelled_cheque_url && (
                <a
                  href={kycDoc.cancelled_cheque_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border text-xs font-semibold text-navy hover:bg-slate-50"
                >
                  <FileText className="w-3.5 h-3.5 text-brand" /> Cancelled Cheque
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Anti-Fraud Bank Account Change Drawer */}
      <SideDrawer
        open={bankDrawerOpen}
        onClose={() => setBankDrawerOpen(false)}
        title="Change Partner Bank Account"
        subtitle="Anti-Fraud Control: Triggers immediate Payout Freeze"
      >
        <form onSubmit={handleBankChangeSubmit} className="space-y-4">
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 shrink-0 text-amber-700" />
            <div>
              <p className="font-bold">Mandatory Anti-Fraud Payout Freeze Warning</p>
              <p className="mt-1 leading-relaxed">
                Submitting new banking coordinates immediately sets{' '}
                <code>payout_freeze: true</code> on your organization profile. All pending and new
                disbursements will halt until Finance CA verifies your new Cancelled Cheque and IFSC
                at L2.
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Account Holder Name (Matches PAN/Entity) *
            </label>
            <input
              type="text"
              required
              value={bankHolder}
              onChange={(e) => setBankHolder(e.target.value)}
              className="w-full px-3 py-2.5 rounded-lg border border-border text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Bank Name *</label>
            <input
              type="text"
              required
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
              placeholder="e.g., HDFC Bank / Punjab National Bank"
              className="w-full px-3 py-2.5 rounded-lg border border-border text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                New Account Number *
              </label>
              <input
                type="text"
                required
                value={bankAccNo}
                onChange={(e) => setBankAccNo(e.target.value)}
                placeholder="Stored masked + SHA256 hash"
                className="w-full px-3 py-2.5 rounded-lg border border-border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">IFSC Code *</label>
              <input
                type="text"
                required
                value={bankIfsc}
                onChange={(e) => setBankIfsc(e.target.value.toUpperCase())}
                placeholder="HDFC0001234"
                className="w-full px-3 py-2.5 rounded-lg border border-border text-sm font-mono uppercase"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            {driveUploaderReady && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Upload New Cancelled Cheque (PDF / Photo — Auto-compressed WebP)
                </label>
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  onChange={(e) => setChequeFile(e.target.files?.[0] || null)}
                  className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border file:border-border file:text-xs file:font-semibold file:bg-slate-50"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {driveUploaderReady
                  ? 'Or Paste Google Drive Cheque Link'
                  : 'Google Drive Link to Cancelled Cheque *'}
              </label>
              <input
                type="url"
                required={!chequeFile}
                value={chequeDriveUrl}
                onChange={(e) => setChequeDriveUrl(e.target.value)}
                placeholder="https://drive.google.com/file/d/..."
                className="w-full px-3 py-2.5 rounded-lg border border-border text-sm"
              />
            </div>
          </div>

          <label className="flex items-start gap-2.5 text-xs text-navy cursor-pointer pt-1">
            <input
              type="checkbox"
              required
              checked={bankConfirmed}
              onChange={(e) => setBankConfirmed(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[var(--brand-primary)]"
            />
            <span>
              I confirm this bank change and acknowledge that payouts will remain frozen until L2
              Finance CA re-verification is complete.
            </span>
          </label>

          <button
            type="submit"
            disabled={savingBank || !bankConfirmed}
            className="w-full py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold disabled:opacity-50"
          >
            {savingBank ? 'Freezing Payouts & Updating...' : 'Confirm Change & Trigger Re-Verify'}
          </button>
        </form>
      </SideDrawer>
    </AppShell>
  );
}
