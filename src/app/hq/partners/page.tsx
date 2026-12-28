'use client';

import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import {
  Search,
  UserPlus,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  Lock,
  Terminal,
  ChevronLeft,
  ChevronRight,
  IndianRupee,
  ShieldCheck,
} from 'lucide-react';
import { AppShell, SideDrawer } from '@/components/shell/AppShell';
import { useAuth } from '@/context/AuthContext';
import { db } from '@/lib/firebase/config';
import { localDb } from '@/lib/db/dexie';
import { formatPhoneE164, generateBusinessCode } from '@/lib/utils/lockKey';
import { appendAuditLog } from '@/lib/utils/auditLog';
import { daysRemaining, formatINR } from '@/lib/utils/format';
import type {
  ActiveRetainerDoc,
  CommissionLedgerDoc,
  PartnerOrgDoc,
  PartnerPrivateDoc,
  PartnerTier,
  PortalRole,
} from '@/types/partnerSchema';

const PAGE_SIZE = 20;
const SIXTY_DAYS_MS = 60 * 24 * 60 * 60 * 1000;

function currentYearMonthIST(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  return `${parts.find((p) => p.type === 'year')?.value}-${parts.find((p) => p.type === 'month')?.value}`;
}

function addMonthsYM(ym: string, offset: number): string {
  const [yStr, mStr] = ym.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1 + offset, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export default function HQPartnersDirectoryPage() {
  const { user, role } = useAuth();

  const partners = useLiveQuery(
    async () => (localDb ? localDb.partners.reverse().sortBy('updatedAt') : []),
    [],
    []
  );
  const retainers = useLiveQuery(
    async () => (localDb ? localDb.active_retainers.toArray() : []),
    [],
    []
  );

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selectedOrg, setSelectedOrg] = useState<PartnerOrgDoc | null>(null);
  const [orgKyc, setOrgKyc] = useState<PartnerPrivateDoc | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [claimUidInput, setClaimUidInput] = useState('<PARTNER_AUTH_UID>');
  const [claimRoleInput, setClaimRoleInput] = useState<PortalRole>('partner_admin');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Quick Add Retainer form inside Dossier (for M1 billing trigger)
  const [newClientAlias, setNewClientAlias] = useState('');
  const [newRetainerBase, setNewRetainerBase] = useState(35000);

  // New Partner Org Creation state
  const [newOrgName, setNewOrgName] = useState('');
  const [newContact, setNewContact] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newCity, setNewCity] = useState('');
  const [newType, setNewType] = useState<PartnerOrgDoc['partner_type']>('COACH');
  const [newTier, setNewTier] = useState<PartnerTier>('TIER1_INTRO_10');

  const isFinanceOrFounder = role === 'super_admin' || role === 'finance_admin';

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return partners;
    return partners.filter((p) =>
      `${p.org_name} ${p.partner_code} ${p.primary_contact_name} ${p.city} ${p.email}`
        .toLowerCase()
        .includes(q)
    );
  }, [partners, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pagedPartners = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, page]);

  const orgRetainers = useMemo(() => {
    if (!selectedOrg) return [];
    return retainers.filter((r) => r.partnerOrgId === selectedOrg.id);
  }, [retainers, selectedOrg]);

  const openDossier = async (org: PartnerOrgDoc) => {
    setSelectedOrg(org);
    setOrgKyc(null);
    setFeedback(null);
    setClaimUidInput('<PARTNER_AUTH_UID>');

    if (isFinanceOrFounder) {
      try {
        const snap = await getDoc(doc(db, 'partner_private', org.id));
        if (snap.exists()) setOrgKyc(snap.data() as PartnerPrivateDoc);
      } catch {
        // Vault not created yet
      }
    }
  };

  const handleCreatePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !role) return;
    setBusy(true);
    setFeedback(null);
    try {
      const now = Date.now();
      const orgId = `org_${now}_${Math.random().toString(36).slice(2, 6)}`;
      const rate: 0 | 10 | 15 =
        newTier === 'TIER2_COSELL_15' ? 15 : newTier === 'CLIENT_REF_10K' ? 0 : 10;

      const orgDoc: PartnerOrgDoc = {
        id: orgId,
        module: 'partners',
        branchId: orgId,
        partner_code: generateBusinessCode('AWF-PTR'),
        org_name: newOrgName.trim(),
        partner_type: newType,
        primary_contact_name: newContact.trim(),
        email: newEmail.trim().toLowerCase(),
        phone_e164: formatPhoneE164(newPhone),
        city: newCity.trim(),
        current_tier: newTier,
        commission_rate_pct: rate,
        kyc_status: 'PENDING',
        payout_freeze: false,
        agreement_version: 'LLP-PTR-2026-v1.0',
        active_client_count: 0,
        total_deals_registered: 0,
        total_deals_won: 0,
        total_earned_inr: 0,
        total_paid_inr: 0,
        pending_eligible_inr: 0,
        quality_score_pct: 100,
        status: 'INVITED',
        createdAt: now,
        updatedAt: now,
        createdBy: user.uid,
        synced: 1,
        isDeleted: false,
      };

      await setDoc(doc(db, 'partners', orgId), orgDoc);
      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId: orgId,
        action: 'PARTNER_ORG_CREATED',
        targetCollection: 'partners',
        targetDocId: orgId,
        afterSnapshot: { partner_code: orgDoc.partner_code, tier: newTier },
      });

      setCreateOpen(false);
      setNewOrgName('');
      setNewContact('');
      setNewEmail('');
      setNewPhone('');
      setNewCity('');
      setFeedback({ type: 'ok', msg: `Partner ${orgDoc.org_name} (${orgDoc.partner_code}) created.` });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Could not create partner org.',
      });
    } finally {
      setBusy(false);
    }
  };

  // Create a new Active Retainer (AWAITING_M1) inside Dossier
  const handleCreateRetainer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrg || !user || !role || !isFinanceOrFounder) return;
    setBusy(true);
    setFeedback(null);
    try {
      const now = Date.now();
      const retId = `ret_${now}_${Math.random().toString(36).slice(2, 6)}`;
      const startYM = currentYearMonthIST();
      const retDoc: ActiveRetainerDoc = {
        id: retId,
        module: 'active_retainers',
        branchId: selectedOrg.id,
        retainer_code: generateBusinessCode('RET'),
        partnerOrgId: selectedOrg.id,
        deal_id: `manual_${now}`,
        client_display_name: newClientAlias.trim(),
        client_staff_band: newRetainerBase > 35000 ? '351_TO_500' : '50_TO_150',
        contract_type: newRetainerBase === 35000 ? 'STANDARD_35K' : 'ENTERPRISE_SOW',
        base_monthly_retainer_inr: Number(newRetainerBase) || 35000,
        commission_pct_locked: selectedOrg.commission_rate_pct,
        flat_referral_reward_inr: selectedOrg.current_tier === 'CLIENT_REF_10K' ? 10000 : undefined,
        reward_mode: selectedOrg.current_tier === 'CLIENT_REF_10K' ? 'CREDIT' : 'COMMISSION',
        cap_months: 12,
        months_paid_count: 0,
        billing_start_month: startYM,
        clawback_until_month: addMonthsYM(startYM, 3),
        status: 'AWAITING_M1',
        createdAt: now,
        updatedAt: now,
        createdBy: user.uid,
        synced: 1,
        isDeleted: false,
      };
      await setDoc(doc(db, 'active_retainers', retId), retDoc);
      setNewClientAlias('');
      setFeedback({ type: 'ok', msg: `Retainer ${retDoc.retainer_code} added (Awaiting M1).` });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to create retainer.',
      });
    } finally {
      setBusy(false);
    }
  };

  // 1-Click Mark Month Paid (M1..M12) — Strictly enforces 12-Month Cap (blocks Month 13+)
  const handleMarkMonthPaid = async (ret: ActiveRetainerDoc) => {
    if (!selectedOrg || !user || !role || !isFinanceOrFounder) return;
    if (ret.months_paid_count >= 12 || ret.status === 'CAP_COMPLETED') {
      setFeedback({
        type: 'err',
        msg: `${ret.retainer_code} has completed Month 12. Month 13+ automatically accrues INR 0.`,
      });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const now = Date.now();
      const nextMonthIdx = (ret.months_paid_count || 0) + 1;
      const billingMonth = addMonthsYM(ret.billing_start_month, nextMonthIdx - 1);
      const baseExGst = ret.base_monthly_retainer_inr;
      const gstExcluded = Math.round(baseExGst * 0.18);

      const isFlatRef = ret.reward_mode === 'CREDIT' && nextMonthIdx === 1;
      const grossComm = isFlatRef
        ? ret.flat_referral_reward_inr || 10000
        : Math.round(baseExGst * (ret.commission_pct_locked / 100));

      const entryId = `com_${ret.id}_M${String(nextMonthIdx).padStart(2, '0')}`;
      const entryCode = `COM-${billingMonth.replace('-', '')}-${ret.retainer_code.slice(-4)}-M${String(
        nextMonthIdx
      ).padStart(2, '0')}`;

      const ledgerEntry: CommissionLedgerDoc = {
        id: entryId,
        module: 'commission_ledger',
        branchId: ret.partnerOrgId,
        entry_code: entryCode,
        partnerOrgId: ret.partnerOrgId,
        retainer_id: ret.id,
        billing_month: billingMonth,
        month_index: nextMonthIdx,
        client_collected_base_inr: baseExGst,
        client_gst_excluded_inr: gstExcluded,
        client_paid_date: new Date().toISOString().slice(0, 10),
        entry_type: isFlatRef ? 'CLIENT_REF_CREDIT' : 'RECURRING_COMM',
        commission_pct: ret.commission_pct_locked,
        gross_commission_inr: grossComm,
        partner_gst_inr: 0,
        tds_section: 'NA',
        tds_deducted_inr: 0,
        net_payable_inr: grossComm,
        invoice_deadline_ms: now + SIXTY_DAYS_MS,
        status: 'CLIENT_PAID_ELIGIBLE',
        createdAt: now,
        updatedAt: now,
        createdBy: user.uid,
        synced: 1,
        isDeleted: false,
      };

      await setDoc(doc(db, 'commission_ledger', entryId), ledgerEntry);

      const nextStatus: ActiveRetainerDoc['status'] =
        nextMonthIdx >= 12 ? 'CAP_COMPLETED' : 'ACTIVE';
      await updateDoc(doc(db, 'active_retainers', ret.id), {
        months_paid_count: nextMonthIdx,
        status: nextStatus,
        updatedAt: now,
      });

      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId: ret.partnerOrgId,
        action: `RETAINER_MONTH_${nextMonthIdx}_MARKED_PAID`,
        targetCollection: 'commission_ledger',
        targetDocId: entryId,
        afterSnapshot: {
          entry_code: entryCode,
          base_ex_gst: baseExGst,
          gross_commission_inr: grossComm,
          cap_status: nextStatus,
        },
      });

      setFeedback({
        type: 'ok',
        msg: `Month ${nextMonthIdx} recorded (${entryCode}): ${formatINR(grossComm)} eligible (+60d invoice deadline).`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to mark retainer month paid.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleStatusToggle = async (nextStatus: PartnerOrgDoc['status']) => {
    if (!selectedOrg || !user || !role) return;
    setBusy(true);
    try {
      const now = Date.now();
      await updateDoc(doc(db, 'partners', selectedOrg.id), {
        status: nextStatus,
        updatedAt: now,
      });
      setSelectedOrg({ ...selectedOrg, status: nextStatus });
      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId: selectedOrg.id,
        action: `PARTNER_STATUS_${nextStatus}`,
        targetCollection: 'partners',
        targetDocId: selectedOrg.id,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTierOverride = async (nextTier: PartnerTier) => {
    if (!selectedOrg || !user || role !== 'super_admin') return;
    const rate: 0 | 10 | 15 =
      nextTier === 'TIER2_COSELL_15' ? 15 : nextTier === 'CLIENT_REF_10K' ? 0 : 10;
    setBusy(true);
    try {
      const now = Date.now();
      await updateDoc(doc(db, 'partners', selectedOrg.id), {
        current_tier: nextTier,
        commission_rate_pct: rate,
        updatedAt: now,
      });
      setSelectedOrg({ ...selectedOrg, current_tier: nextTier, commission_rate_pct: rate });
      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId: selectedOrg.id,
        action: 'PARTNER_TIER_UPDATED',
        targetCollection: 'partners',
        targetDocId: selectedOrg.id,
        afterSnapshot: { nextTier, commission_rate_pct: rate },
      });
    } finally {
      setBusy(false);
    }
  };

  const cliCommand = selectedOrg
    ? `node scripts/setCustomClaims.mjs ${claimUidInput.trim() || '<UID>'} ${claimRoleInput} ${selectedOrg.id}`
    : '';

  const copyCli = async () => {
    try {
      await navigator.clipboard.writeText(cliCommand);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      // Clipboard fallback
    }
  };

  return (
    <AppShell
      pageTitle="Partner Directory & Tier Audit"
      pageSubtitle="20-row registry, quarterly Tier-2 compliance, KYC dossier, and M1–M12 billing triggers"
      allowedRoles={['super_admin', 'finance_admin', 'partner_ops']}
      headerActions={
        (role === 'super_admin' || role === 'partner_ops') && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs sm:text-sm font-semibold"
          >
            <UserPlus className="w-4 h-4" />
            <span>Onboard Partner</span>
          </button>
        )
      }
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

      {/* Search Bar */}
      <div className="awf-card p-4 mb-5">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search partner org, code, contact, or city..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-border text-sm"
          />
        </div>
      </div>

      {/* 20-Row Partner Registry */}
      <div className="awf-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Partner Org</th>
                <th className="py-3 px-4">Quality Score</th>
                <th className="py-3 px-4">Active Clients</th>
                <th className="py-3 px-4">Tier-2 Compliance</th>
                <th className="py-3 px-4">Payout Freeze</th>
                <th className="py-3 px-4">Credential SLA</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-sm">
              {pagedPartners.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-sm text-slate-500">
                    No partners onboarded yet. Click <strong>Onboard Partner</strong> to create the
                    first organization.
                  </td>
                </tr>
              ) : (
                pagedPartners.map((org) => {
                  const activeCount = retainers.filter(
                    (r) => r.partnerOrgId === org.id && r.status === 'ACTIVE'
                  ).length;
                  const tier2NonCompliant =
                    org.current_tier === 'TIER2_COSELL_15' && activeCount < 3;
                  const slaDays = org.credentials_due_at
                    ? daysRemaining(org.credentials_due_at)
                    : null;

                  return (
                    <tr
                      key={org.id}
                      onClick={() => openDossier(org)}
                      className="hover:bg-slate-50/90 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4">
                        <p className="text-xs font-bold text-navy">{org.org_name}</p>
                        <p className="text-[11px] text-slate-500">
                          {org.partner_code} &bull; {org.primary_contact_name} ({org.city})
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold text-navy">
                        {org.quality_score_pct ?? 0}%
                      </td>
                      <td className="py-3 px-4 text-xs font-bold text-navy">{activeCount}</td>
                      <td className="py-3 px-4 text-xs">
                        {org.current_tier === 'TIER2_COSELL_15' ? (
                          tier2NonCompliant ? (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                              Below 3 ({activeCount}/3)
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Tier-2 Compliant
                            </span>
                          )
                        ) : (
                          <span className="text-slate-500">
                            {org.current_tier === 'CLIENT_REF_10K' ? 'Client Ref' : 'Tier 1 (10%)'}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {org.payout_freeze ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200">
                            <Lock className="w-3 h-3" /> Frozen
                          </span>
                        ) : (
                          <span className="text-xs text-emerald-700 font-medium">Clear</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {org.status === 'ACTIVE'
                          ? 'Issued'
                          : slaDays !== null
                            ? `${slaDays}d left`
                            : '5–7d SLA'}
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-[11px] font-semibold text-navy">
                          {org.status}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-border flex items-center justify-between text-xs text-slate-600">
          <span>
            Page {page} of {totalPages} ({filtered.length} partners)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border disabled:opacity-40"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* PARTNER DOSSIER RIGHT DRAWER */}
      <SideDrawer
        open={Boolean(selectedOrg)}
        onClose={() => setSelectedOrg(null)}
        title={selectedOrg?.org_name || ''}
        subtitle={
          selectedOrg ? `${selectedOrg.partner_code} • Org ID: ${selectedOrg.id}` : ''
        }
      >
        {selectedOrg && (
          <div className="space-y-6">
            {/* Status & Tier Controls */}
            <div className="p-4 rounded-xl bg-slate-50 border border-border space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-navy">Account Status &amp; Tier</span>
                <div className="flex items-center gap-1.5">
                  {(['ACTIVE', 'PAUSED', 'TERMINATED'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={busy || selectedOrg.status === st}
                      onClick={() => handleStatusToggle(st)}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold border ${
                        selectedOrg.status === st
                          ? 'bg-navy text-white border-navy'
                          : 'bg-surface text-slate-600 border-border hover:bg-slate-100'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              {role === 'super_admin' && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                  <span className="text-xs font-semibold text-slate-600">
                    Tier Override (L3 Founder)
                  </span>
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: 'TIER1_INTRO_10', label: 'Tier 1 (10%)' },
                        { id: 'TIER2_COSELL_15', label: 'Tier 2 (15%)' },
                        { id: 'CLIENT_REF_10K', label: 'Client Ref' },
                      ] as const
                    ).map((tier) => (
                      <button
                        key={tier.id}
                        type="button"
                        disabled={busy || selectedOrg.current_tier === tier.id}
                        onClick={() => handleTierOverride(tier.id)}
                        className={`px-2.5 py-1 rounded text-[11px] font-semibold border ${
                          selectedOrg.current_tier === tier.id
                            ? 'bg-brand text-white border-brand'
                            : 'bg-surface text-slate-600 border-border hover:bg-slate-100'
                        }`}
                      >
                        {tier.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Restricted KYC Vault Summary (Finance/Founder only) */}
            {isFinanceOrFounder ? (
              <div className="p-4 rounded-xl border border-border space-y-2 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-navy">
                  <ShieldCheck className="w-4 h-4 text-brand" />
                  <span>KYC &amp; Banking Vault (Finance / Founder Only)</span>
                </div>
                {orgKyc ? (
                  <>
                    <p>
                      Legal Name: <strong>{orgKyc.legal_entity_name}</strong> | PAN:{' '}
                      <span className="font-mono font-semibold">{orgKyc.pan_number}</span>
                    </p>
                    <p>
                      Bank: {orgKyc.bank_name} ({orgKyc.bank_ifsc}) &bull;{' '}
                      <span className="font-mono">{orgKyc.bank_account_no_masked}</span>
                    </p>
                    <p>
                      TDS Section: <strong>{orgKyc.tds_section}</strong> ({orgKyc.tds_rate_pct}%)
                    </p>
                  </>
                ) : (
                  <p className="text-slate-500">No KYC vault record submitted yet.</p>
                )}
              </div>
            ) : (
              <div className="p-3 rounded-lg bg-slate-50 border border-border text-xs text-slate-500">
                Banking vault hidden for Partner Ops role. KYC Compliance State:{' '}
                <strong>{selectedOrg.kyc_status}</strong>.
              </div>
            )}

            {/* 1-Click Mark M1..M12 Paid (Finance / Founder only) */}
            {isFinanceOrFounder && (
              <div className="space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-navy">
                  <IndianRupee className="w-4 h-4 text-brand" />
                  <span>Active Retainers &amp; 1-Click Mark Month Paid (12m Cap Enforced)</span>
                </div>

                {orgRetainers.map((ret) => {
                  const capped = ret.months_paid_count >= 12 || ret.status === 'CAP_COMPLETED';
                  return (
                    <div
                      key={ret.id}
                      className="p-3.5 rounded-xl border border-border bg-surface flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <p className="text-xs font-bold text-navy">
                          {ret.client_display_name} ({ret.retainer_code})
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {formatINR(ret.base_monthly_retainer_inr)}/mo ex-GST &bull;{' '}
                          {ret.commission_pct_locked}% &bull; Paid: {ret.months_paid_count}/12
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy || capped}
                        onClick={() => handleMarkMonthPaid(ret)}
                        className="px-3 py-1.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold disabled:bg-slate-200 disabled:text-slate-500"
                      >
                        {capped
                          ? 'M12 Cap Complete (M13+ INR 0)'
                          : `Mark M${ret.months_paid_count + 1} Paid`}
                      </button>
                    </div>
                  );
                })}

                {/* Add Retainer Inline Form */}
                <form
                  onSubmit={handleCreateRetainer}
                  className="p-3.5 rounded-xl bg-slate-50 border border-border space-y-2.5"
                >
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Register Converted Client Retainer
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={newClientAlias}
                      onChange={(e) => setNewClientAlias(e.target.value)}
                      placeholder="Client Alias (e.g., Mumbai Jewellers)"
                      className="px-2.5 py-2 rounded-lg border border-border bg-surface text-xs"
                    />
                    <input
                      type="number"
                      required
                      min={15000}
                      step={5000}
                      value={newRetainerBase}
                      onChange={(e) => setNewRetainerBase(Number(e.target.value))}
                      className="px-2.5 py-2 rounded-lg border border-border bg-surface text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-3 py-1.5 rounded-lg bg-navy text-white text-xs font-semibold"
                  >
                    + Add Retainer (Awaiting M1)
                  </button>
                </form>
              </div>
            )}

            {/* Copyable setCustomClaims.mjs CLI Command */}
            <div className="p-4 rounded-xl bg-navy text-white space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <Terminal className="w-4 h-4 text-emerald-400" />
                <span>Mint JWT Custom Claims CLI</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={claimUidInput}
                  onChange={(e) => setClaimUidInput(e.target.value)}
                  placeholder="Firebase Auth UID"
                  className="px-2.5 py-1.5 rounded bg-slate-800 border border-slate-700 text-xs font-mono text-white"
                />
                <select
                  value={claimRoleInput}
                  onChange={(e) => setClaimRoleInput(e.target.value as PortalRole)}
                  className="px-2.5 py-1.5 rounded bg-slate-800 border border-slate-700 text-xs text-white"
                >
                  <option value="partner_admin">partner_admin</option>
                  <option value="partner_member">partner_member</option>
                  <option value="client_referrer">client_referrer</option>
                </select>
              </div>
              <div className="p-2.5 rounded bg-slate-900 font-mono text-[11px] text-emerald-300 break-all">
                {cliCommand}
              </div>
              <button
                type="button"
                onClick={copyCli}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold"
              >
                {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCmd ? 'Command Copied' : 'Copy CLI Command'}</span>
              </button>
            </div>
          </div>
        )}
      </SideDrawer>

      {/* ONBOARD NEW PARTNER DRAWER */}
      <SideDrawer
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Onboard New Partner Organization"
        subtitle="Creates partner record ready for 5–7 business day KYC & claim provisioning"
      >
        <form onSubmit={handleCreatePartner} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Partner Organization Name *
            </label>
            <input
              type="text"
              required
              value={newOrgName}
              onChange={(e) => setNewOrgName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Primary Contact *
              </label>
              <input
                type="text"
                required
                value={newContact}
                onChange={(e) => setNewContact(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">City *</label>
              <input
                type="text"
                required
                value={newCity}
                onChange={(e) => setNewCity(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email *</label>
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-border text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Phone *</label>
              <input
                type="tel"
                required
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="9876543210"
                className="w-full px-3 py-2 rounded-lg border border-border text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Partner Type
              </label>
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as PartnerOrgDoc['partner_type'])}
                className="w-full px-3 py-2 rounded-lg border border-border text-sm bg-surface"
              >
                <option value="COACH">Business Coach</option>
                <option value="CA_CFO">CA / Virtual CFO</option>
                <option value="WORKSPACE_RESELLER">Workspace Reseller</option>
                <option value="AGENCY">Agency</option>
                <option value="CLIENT_REF">Client Referrer</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Starting Tier
              </label>
              <select
                value={newTier}
                onChange={(e) => setNewTier(e.target.value as PartnerTier)}
                className="w-full px-3 py-2 rounded-lg border border-border text-sm bg-surface"
              >
                <option value="TIER1_INTRO_10">Tier 1 Intro (10%)</option>
                <option value="TIER2_COSELL_15">Tier 2 Co-Sell (15%)</option>
                <option value="CLIENT_REF_10K">Client Referrer (10k / P3)</option>
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-sm font-semibold disabled:opacity-60"
          >
            {busy ? 'Creating...' : 'Create Partner Organization'}
          </button>
        </form>
      </SideDrawer>
    </AppShell>
  );
}
