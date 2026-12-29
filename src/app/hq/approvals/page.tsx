'use client';

import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import {
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  Scale,
  Wallet,
  ShieldCheck,
  Upload,
  Search,
  RotateCcw,
  FileText,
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
import { db } from '@/lib/firebase/config';
import { localDb } from '@/lib/db/dexie';
import { queueAlert } from '@/lib/utils/alertQueue';
import { appendAuditLog } from '@/lib/utils/auditLog';
import { isDriveUploaderConfigured, uploadFileToDriveVault } from '@/lib/utils/driveUpload';
import { formatDateTimeIST, formatINR } from '@/lib/utils/format';
import type {
  ApprovalQueueDoc,
  DealRegistrationDoc,
  PartnerInvoiceDoc,
  PartnerPrivateDoc,
} from '@/types/partnerSchema';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const APPROVAL_TYPE_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Approval Types' },
  { value: 'KYC_L1_OPS', label: 'KYC L1 Ops' },
  { value: 'KYC_L2_FINANCE', label: 'KYC L2 Finance' },
  { value: 'DEAL_CONFLICT', label: 'Deal Conflict' },
  { value: 'LOCK_EXTENSION_30D', label: '30-Day Lock Extension' },
  { value: 'BANK_CHANGE_FREEZE', label: 'Bank Change Freeze' },
  { value: 'PAYOUT_L1_OPS', label: 'Payout L1 Ops' },
  { value: 'PAYOUT_L2_FINANCE', label: 'Payout L2 Finance' },
  { value: 'PAYOUT_L3_FOUNDER', label: 'Payout L3 Founder' },
  { value: 'TIER2_UPGRADE', label: 'Tier-2 Upgrade' },
  { value: 'CLAWBACK_REVIEW', label: 'Clawback Review' },
];

const ROLE_QUEUE_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Required Roles' },
  { value: 'partner_ops', label: 'L1 Operations (partner_ops)' },
  { value: 'finance_admin', label: 'L2 Finance (finance_admin)' },
  { value: 'super_admin', label: 'L3 Founder (super_admin)' },
];

const TASK_STATUS_OPTIONS: SelectOption[] = [
  { value: 'PENDING', label: 'Pending Only' },
  { value: 'ALL', label: 'All Statuses (History)' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'INFO_REQUESTED', label: 'Info Requested' },
];

const TDS_SELECT_OPTIONS: SelectOption[] = [
  { value: '194H', label: 'Section 194H (Commission — 5%)' },
  { value: '194J', label: 'Section 194J (Professional — 10%)' },
  { value: 'EXEMPT', label: 'Exempt / NA (0%)' },
];

function SlaPill({ createdAt, status }: { createdAt: number; status: string }) {
  if (status !== 'PENDING') {
    return (
      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600">
        {status}
      </span>
    );
  }
  const elapsedHrs = Math.floor((Date.now() - createdAt) / (60 * 60 * 1000));
  const breached = elapsedHrs >= 24;
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
        breached
          ? 'bg-red-50 text-red-700 border-red-200'
          : elapsedHrs >= 16
            ? 'bg-amber-50 text-amber-800 border-amber-200'
            : 'bg-slate-100 text-slate-700 border-border'
      }`}
    >
      <Clock className="w-3 h-3" />
      {breached ? `SLA >24h (${elapsedHrs}h)` : `${elapsedHrs}h open`}
    </span>
  );
}

export default function HQApprovalsPage() {
  const { user, role } = useAuth();

  const allQueue = useLiveQuery(
    async () => (localDb ? localDb.approval_queue.reverse().sortBy('createdAt') : []),
    [],
    []
  );
  const partners = useLiveQuery(async () => (localDb ? localDb.partners.toArray() : []), [], []);
  const deals = useLiveQuery(
    async () => (localDb ? localDb.deal_registrations.toArray() : []),
    [],
    []
  );
  const invoices = useLiveQuery(
    async () => (localDb ? localDb.partner_invoices.toArray() : []),
    [],
    []
  );

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('PENDING');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [orgFilter, setOrgFilter] = useState('ALL');
  const [slaFilter, setSlaFilter] = useState('ALL');
  const [dateRange, setDateRange] = useState<DateRangeValue>(EMPTY_DATE_RANGE);

  const [selectedTask, setSelectedTask] = useState<ApprovalQueueDoc | null>(null);
  const [inspectTask, setInspectTask] = useState<ApprovalQueueDoc | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const [tdsSection, setTdsSection] = useState<'194H' | '194J' | 'EXEMPT'>('194H');
  const [tdsRatePct, setTdsRatePct] = useState<number>(5);
  const [utrNumber, setUtrNumber] = useState('');
  const [form16File, setForm16File] = useState<File | null>(null);
  const [form16DriveUrl, setForm16DriveUrl] = useState('');
  const [kycSnapshot, setKycSnapshot] = useState<PartnerPrivateDoc | null>(null);

  const driveUploaderReady = isDriveUploaderConfigured();

  const partnerMap = useMemo(() => {
    const m = new Map<string, string>();
    partners.forEach((p) => m.set(p.id, `${p.org_name} (${p.partner_code})`));
    return m;
  }, [partners]);

  const orgOptions: SelectOption[] = useMemo(
    () => [
      { value: 'ALL', label: 'All Partner Orgs' },
      ...partners.map((p) => ({
        value: p.id,
        label: `${p.org_name} (${p.partner_code})`,
      })),
    ],
    [partners]
  );

  const filteredQueue = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allQueue.filter((task) => {
      if (statusFilter !== 'ALL' && task.status !== statusFilter) return false;
      if (roleFilter !== 'ALL' && task.required_role !== roleFilter) return false;
      if (typeFilter !== 'ALL' && task.approval_type !== typeFilter) return false;
      if (orgFilter !== 'ALL' && task.partnerOrgId !== orgFilter) return false;
      if (slaFilter === 'BREACHED') {
        const hrs = Math.floor((Date.now() - task.createdAt) / (60 * 60 * 1000));
        if (task.status !== 'PENDING' || hrs < 24) return false;
      }
      if (slaFilter === 'WITHIN') {
        const hrs = Math.floor((Date.now() - task.createdAt) / (60 * 60 * 1000));
        if (hrs >= 24) return false;
      }
      if (!isEpochInDateRange(task.createdAt, dateRange)) return false;
      if (q) {
        const orgLabel = partnerMap.get(task.partnerOrgId) || task.partnerOrgId;
        const hay = `${task.approval_type} ${task.target_doc_id} ${orgLabel} ${task.decision_note || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allQueue, statusFilter, roleFilter, typeFilter, orgFilter, slaFilter, dateRange, search, partnerMap]);

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('PENDING');
    setRoleFilter('ALL');
    setTypeFilter('ALL');
    setOrgFilter('ALL');
    setSlaFilter('ALL');
    setDateRange(EMPTY_DATE_RANGE);
  };

  const canActOnTask = (task: ApprovalQueueDoc): boolean => {
    if (!role || task.status !== 'PENDING') return false;
    if (role === 'super_admin') return true;
    return task.required_role === role;
  };

  const openTaskDrawer = async (task: ApprovalQueueDoc) => {
    setSelectedTask(task);
    setDecisionNote('');
    setUtrNumber('');
    setForm16File(null);
    setForm16DriveUrl('');
    setKycSnapshot(null);

    if (
      (task.approval_type === 'BANK_CHANGE_FREEZE' || task.approval_type === 'KYC_L2_FINANCE') &&
      (role === 'super_admin' || role === 'finance_admin')
    ) {
      try {
        const snap = await getDoc(doc(db, 'partner_private', task.partnerOrgId));
        if (snap.exists()) {
          const data = snap.data() as PartnerPrivateDoc;
          setKycSnapshot(data);
          if (data.tds_section === '194H' || data.tds_section === '194J') {
            setTdsSection(data.tds_section);
            setTdsRatePct(data.tds_rate_pct || (data.tds_section === '194J' ? 10 : 5));
          }
        }
      } catch {
        // Restricted
      }
    }
  };

  const conflictPair = useMemo((): {
    contender?: DealRegistrationDoc;
    incumbent?: DealRegistrationDoc;
  } => {
    if (!selectedTask || selectedTask.approval_type !== 'DEAL_CONFLICT') return {};
    const contender = deals.find((d) => d.id === selectedTask.target_doc_id);
    if (!contender) return {};
    const incumbent = deals.find(
      (d) =>
        d.id !== contender.id &&
        (d.company_domain_norm === contender.company_domain_norm ||
          d.contact_phone_e164 === contender.contact_phone_e164)
    );
    return { contender, incumbent };
  }, [selectedTask, deals]);

  const targetInvoice: PartnerInvoiceDoc | undefined = useMemo(() => {
    if (!selectedTask || selectedTask.target_collection !== 'partner_invoices') return undefined;
    return invoices.find((i) => i.id === selectedTask.target_doc_id);
  }, [selectedTask, invoices]);

  const handleResolveConflict = async (winner: DealRegistrationDoc, loser?: DealRegistrationDoc) => {
    if (!selectedTask || !user || !role) return;
    setBusy(true);
    setFeedback(null);
    try {
      const now = Date.now();
      await updateDoc(doc(db, 'deal_registrations', winner.id), {
        status: 'APPROVED_LOCKED_90D',
        updatedAt: now,
      });

      if (loser) {
        await updateDoc(doc(db, 'deal_registrations', loser.id), {
          status: 'REJECTED',
          loss_or_reject_reason:
            decisionNote.trim() || `Conflict awarded to ${winner.deal_code} by HQ arbitration.`,
          updatedAt: now,
        });
      }

      await updateDoc(doc(db, 'approval_queue', selectedTask.id), {
        status: 'APPROVED',
        decided_by_uid: user.uid,
        decided_at: now,
        decision_note: decisionNote.trim() || `Awarded to ${winner.deal_code}`,
        updatedAt: now,
      });

      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId: winner.partnerOrgId,
        action: 'DEAL_CONFLICT_RESOLVED',
        targetCollection: 'deal_registrations',
        targetDocId: winner.id,
        afterSnapshot: {
          winner_deal_code: winner.deal_code,
          loser_deal_code: loser?.deal_code,
          note: decisionNote,
        },
      });

      setSelectedTask(null);
      setFeedback({ type: 'ok', msg: `Conflict resolved: Lock awarded to ${winner.deal_code}.` });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to resolve conflict.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDecision = async (decision: 'APPROVED' | 'REJECTED') => {
    if (!selectedTask || !user || !role) return;
    setBusy(true);
    setFeedback(null);
    try {
      const now = Date.now();
      const t = selectedTask;

      if (decision === 'APPROVED') {
        if (t.approval_type === 'LOCK_EXTENSION_30D') {
          const deal = deals.find((d) => d.id === t.target_doc_id);
          if (deal) {
            await updateDoc(doc(db, 'deal_registrations', deal.id), {
              lock_expires_at_ms: deal.lock_expires_at_ms + THIRTY_DAYS_MS,
              extension_used: true,
              updatedAt: now,
            });
          }
        }

        if (t.approval_type === 'BANK_CHANGE_FREEZE' || t.approval_type === 'KYC_L2_FINANCE') {
          await updateDoc(doc(db, 'partner_private', t.partnerOrgId), {
            status: 'VERIFIED',
            tds_section: tdsSection,
            tds_rate_pct: tdsSection === 'EXEMPT' ? 0 : tdsRatePct,
            verified_by_finance_uid: user.uid,
            verified_at: now,
            updatedAt: now,
          });
          await updateDoc(doc(db, 'partners', t.partnerOrgId), {
            kyc_status: 'L2_VERIFIED',
            kyc_verified_at: now,
            credentials_due_at: now + 7 * DAY_MS,
            payout_freeze: false,
            status: 'ACTIVE',
            updatedAt: now,
          });
        }

        if (t.approval_type === 'KYC_L1_OPS') {
          await updateDoc(doc(db, 'partners', t.partnerOrgId), {
            kyc_status: 'L1_VERIFIED',
            updatedAt: now,
          });
          const nextId = `app_kycl2_${t.partnerOrgId}_${now}`;
          const nextTicket: ApprovalQueueDoc = {
            id: nextId,
            module: 'approval_queue',
            branchId: t.partnerOrgId,
            partnerOrgId: t.partnerOrgId,
            approval_type: 'KYC_L2_FINANCE',
            target_collection: 'partner_private',
            target_doc_id: t.partnerOrgId,
            required_role: 'finance_admin',
            sla_due_at: now + DAY_MS,
            status: 'PENDING',
            createdAt: now,
            updatedAt: now,
            createdBy: user.uid,
            synced: 1,
            isDeleted: false,
          };
          await setDoc(doc(db, 'approval_queue', nextId), nextTicket);
        }

        if (t.approval_type === 'PAYOUT_L1_OPS' && targetInvoice) {
          const nextId = `app_payl2_${targetInvoice.id}`;
          const nextTicket: ApprovalQueueDoc = {
            id: nextId,
            module: 'approval_queue',
            branchId: t.partnerOrgId,
            partnerOrgId: t.partnerOrgId,
            approval_type: 'PAYOUT_L2_FINANCE',
            target_collection: 'partner_invoices',
            target_doc_id: targetInvoice.id,
            required_role: 'finance_admin',
            amount_inr: targetInvoice.gross_total_inr,
            sla_due_at: now + DAY_MS,
            status: 'PENDING',
            createdAt: now,
            updatedAt: now,
            createdBy: user.uid,
            synced: 1,
            isDeleted: false,
          };
          await setDoc(doc(db, 'approval_queue', nextId), nextTicket);
        }

        if (t.approval_type === 'PAYOUT_L2_FINANCE' && targetInvoice) {
          const appliedRate = tdsSection === 'EXEMPT' ? 0 : tdsRatePct;
          const tdsAmt = Math.round(targetInvoice.subtotal_inr * (appliedRate / 100));
          const netTransfer = targetInvoice.gross_total_inr - tdsAmt;

          await updateDoc(doc(db, 'partner_invoices', targetInvoice.id), {
            tds_amount_inr: tdsAmt,
            net_transfer_inr: netTransfer,
            status: 'FINANCE_VERIFIED',
            updatedAt: now,
          });

          for (const entryId of targetInvoice.ledger_entry_ids) {
            await updateDoc(doc(db, 'commission_ledger', entryId), {
              status: 'L2_FINANCE_APPROVED',
              tds_section: tdsSection === 'EXEMPT' ? 'NA' : tdsSection,
              invoice_id: targetInvoice.id,
              updatedAt: now,
            });
          }

          const nextId = `app_payl3_${targetInvoice.id}`;
          const nextTicket: ApprovalQueueDoc = {
            id: nextId,
            module: 'approval_queue',
            branchId: t.partnerOrgId,
            partnerOrgId: t.partnerOrgId,
            approval_type: 'PAYOUT_L3_FOUNDER',
            target_collection: 'partner_invoices',
            target_doc_id: targetInvoice.id,
            required_role: 'super_admin',
            amount_inr: netTransfer,
            sla_due_at: now + DAY_MS,
            status: 'PENDING',
            createdAt: now,
            updatedAt: now,
            createdBy: user.uid,
            synced: 1,
            isDeleted: false,
          };
          await setDoc(doc(db, 'approval_queue', nextId), nextTicket);
        }

        if (t.approval_type === 'PAYOUT_L3_FOUNDER' && targetInvoice) {
          if (!utrNumber.trim()) {
            setFeedback({
              type: 'err',
              msg: 'Enter the bank UTR reference number before releasing payout.',
            });
            setBusy(false);
            return;
          }

          let form16Url = form16DriveUrl.trim() || targetInvoice.form_16a_pdf_url || '';
          if (form16File) {
            const uploaded = await uploadFileToDriveVault({
              file: form16File,
              partnerOrgId: t.partnerOrgId,
              category: 'FORM_16A',
              filePrefix: `form16a_${targetInvoice.id}`,
            });
            form16Url = uploaded.url;
          }

          await updateDoc(doc(db, 'partner_invoices', targetInvoice.id), {
            status: 'PAID',
            utr_number: utrNumber.trim(),
            ...(form16Url ? { form_16a_pdf_url: form16Url } : {}),
            updatedAt: now,
          });

          for (const entryId of targetInvoice.ledger_entry_ids) {
            await updateDoc(doc(db, 'commission_ledger', entryId), {
              status: 'PAID',
              utr_number: utrNumber.trim(),
              paid_at: now,
              updatedAt: now,
            });
          }

          await queueAlert({
            partnerOrgId: t.partnerOrgId,
            createdBy: user.uid,
            channel: 'BOTH',
            templateCode: 'PAYOUT_RELEASED',
            payload: {
              invoice_number: targetInvoice.invoice_number,
              net_transfer_inr: targetInvoice.net_transfer_inr,
              utr_number: utrNumber.trim(),
            },
          });
        }
      } else {
        if (t.target_collection === 'partner_invoices' && targetInvoice && role !== 'partner_ops') {
          await updateDoc(doc(db, 'partner_invoices', targetInvoice.id), {
            status: 'NEEDS_CORRECTION',
            updatedAt: now,
          });
        }
      }

      await updateDoc(doc(db, 'approval_queue', t.id), {
        status: decision,
        decided_by_uid: user.uid,
        decided_at: now,
        decision_note: decisionNote.trim() || decision,
        updatedAt: now,
      });

      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId: t.partnerOrgId,
        action: `${t.approval_type}_${decision}`,
        targetCollection: t.target_collection,
        targetDocId: t.target_doc_id,
        afterSnapshot: { decision, decisionNote, utrNumber: utrNumber || undefined },
      });

      setSelectedTask(null);
      setFeedback({ type: 'ok', msg: `${t.approval_type} marked ${decision}.` });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Approval action failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      pageTitle="Multi-Level Approval Inbox"
      pageSubtitle="L1 Operations, L2 Finance CA, L3 Founder Release, and Deal Conflict Arbitration"
      allowedRoles={['super_admin', 'finance_admin', 'partner_ops']}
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

      {/* Searchable Multi-Filters + Date Filter */}
      <div className="awf-card p-4 mb-5 space-y-3.5">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Search Queue
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Ticket ID, partner, type, note..."
                className="w-full h-10 pl-9 pr-3 rounded-lg border border-border text-xs sm:text-sm"
              />
            </div>
          </div>

          <SearchableSelect
            label="Task Status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={TASK_STATUS_OPTIONS}
          />

          <SearchableSelect
            label="Required Role Tier"
            value={roleFilter}
            onChange={setRoleFilter}
            options={ROLE_QUEUE_OPTIONS}
            clearable
          />

          <SearchableSelect
            label="Approval Type"
            value={typeFilter}
            onChange={setTypeFilter}
            options={APPROVAL_TYPE_OPTIONS}
            clearable
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-2 border-t border-border/70">
          <div className="md:col-span-5">
            <DateRangeFilter
              label="Submitted Date Range"
              value={dateRange}
              onChange={setDateRange}
              compact
            />
          </div>

          <div className="md:col-span-3">
            <SearchableSelect
              label="Partner Organization"
              value={orgFilter}
              onChange={setOrgFilter}
              options={orgOptions}
              clearable
              compact
            />
          </div>

          <div className="md:col-span-2">
            <SearchableSelect
              label="SLA Status"
              value={slaFilter}
              onChange={setSlaFilter}
              options={[
                { value: 'ALL', label: 'All SLAs' },
                { value: 'BREACHED', label: 'Breached (>24h)' },
                { value: 'WITHIN', label: 'Within 24h' },
              ]}
              clearable
              compact
            />
          </div>

          <div className="md:col-span-2 flex justify-end">
            <button
              type="button"
              onClick={resetFilters}
              className="w-full inline-flex items-center justify-center gap-1 px-3 h-9 rounded-lg border border-border bg-surface hover:bg-slate-50 text-xs font-semibold text-slate-600"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>
      </div>

      {/* Queue Table */}
      <div className="awf-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Task Type</th>
                <th className="py-3 px-4">Partner Organization</th>
                <th className="py-3 px-4">Required Role</th>
                <th className="py-3 px-4">Amount</th>
                <th className="py-3 px-4">SLA / Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-sm">
              {filteredQueue.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-sm text-slate-500">
                    Inbox clear. No approvals match these filters.
                  </td>
                </tr>
              ) : (
                filteredQueue.map((task) => {
                  const allowed = canActOnTask(task);
                  return (
                    <tr
                      key={task.id}
                      onClick={() => setInspectTask(task)}
                      className="hover:bg-slate-50/80 cursor-pointer"
                    >
                      <td className="py-3 px-4">
                        <p className="text-xs font-bold text-navy">
                          {task.approval_type.replace(/_/g, ' ')}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500">{task.target_doc_id}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-navy font-medium">
                        {partnerMap.get(task.partnerOrgId) || task.partnerOrgId}
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-[11px] font-semibold text-navy">
                          {task.required_role}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold text-navy">
                        {task.amount_inr ? formatINR(task.amount_inr) : '—'}
                      </td>
                      <td className="py-3 px-4">
                        <SlaPill createdAt={task.createdAt} status={task.status} />
                      </td>
                      <td
                        className="py-3 px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            title="Inspect Details & Logs"
                            onClick={() => setInspectTask(task)}
                            className="p-1.5 rounded-lg border border-border bg-surface hover:bg-slate-100 text-slate-600"
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void openTaskDrawer(task)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                              allowed
                                ? 'bg-brand hover:bg-brand-hover text-white'
                                : 'border border-border text-slate-500 hover:bg-slate-50'
                            }`}
                          >
                            {allowed ? 'Review' : 'View'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Review Drawer */}
      <SideDrawer
        open={Boolean(selectedTask)}
        onClose={() => setSelectedTask(null)}
        title={selectedTask ? selectedTask.approval_type.replace(/_/g, ' ') : ''}
        subtitle={
          selectedTask
            ? `${partnerMap.get(selectedTask.partnerOrgId) || selectedTask.partnerOrgId}`
            : ''
        }
      >
        {selectedTask && (
          <div className="space-y-5">
            {selectedTask.approval_type === 'DEAL_CONFLICT' ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-xs font-bold text-navy">
                  <Scale className="w-4 h-4 text-brand" />
                  <span>Side-by-Side Deal Conflict Arbitrator</span>
                </div>

                <div className="grid grid-cols-1 gap-3">
                  {[
                    { label: 'Incumbent Lock Holder', deal: conflictPair.incumbent },
                    { label: 'Contending Submission (CONFLICT_HOLD)', deal: conflictPair.contender },
                  ].map((slot) => (
                    <div
                      key={slot.label}
                      className="p-4 rounded-xl border border-border bg-slate-50 space-y-2 text-xs"
                    >
                      <p className="font-bold text-brand-ink uppercase tracking-wider text-[11px]">
                        {slot.label}
                      </p>
                      {slot.deal ? (
                        <>
                          <p className="font-bold text-sm text-navy">
                            {slot.deal.company_name} ({slot.deal.deal_code})
                          </p>
                          <p className="text-slate-600">
                            Partner: {partnerMap.get(slot.deal.partnerOrgId) || slot.deal.partnerOrgId}
                          </p>
                          <p className="font-mono text-[11px] text-slate-600">
                            Timestamp: {formatDateTimeIST(slot.deal.registered_at_ms)}
                          </p>
                          <p className="p-2.5 rounded bg-surface border border-border text-slate-700">
                            {slot.deal.warm_intro_proof_note}
                          </p>
                        </>
                      ) : (
                        <p className="text-slate-500">Original lock record not found in local cache.</p>
                      )}
                    </div>
                  ))}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Arbitration Note
                  </label>
                  <textarea
                    rows={2}
                    value={decisionNote}
                    onChange={(e) => setDecisionNote(e.target.value)}
                    placeholder="Reason for awarding deal ownership..."
                    className="w-full px-3 py-2 rounded-lg border border-border text-xs"
                  />
                </div>

                {canActOnTask(selectedTask) && conflictPair.contender && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {conflictPair.incumbent && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleResolveConflict(conflictPair.incumbent!, conflictPair.contender)
                        }
                        className="py-2.5 px-3 rounded-lg bg-navy hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        Keep Incumbent ({conflictPair.incumbent.deal_code})
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleResolveConflict(conflictPair.contender!, conflictPair.incumbent)
                      }
                      className="py-2.5 px-3 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold disabled:opacity-50"
                    >
                      Award Contender ({conflictPair.contender.deal_code})
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {kycSnapshot && (
                  <div className="p-4 rounded-xl bg-slate-50 border border-border text-xs space-y-2">
                    <div className="flex items-center gap-1.5 font-bold text-navy">
                      <ShieldCheck className="w-4 h-4 text-brand" />
                      <span>Vault Verification Summary</span>
                    </div>
                    <p>
                      Entity: <strong>{kycSnapshot.legal_entity_name}</strong> | PAN:{' '}
                      <strong className="font-mono">{kycSnapshot.pan_number}</strong>
                    </p>
                    <p>
                      Bank: <strong>{kycSnapshot.bank_name}</strong> ({kycSnapshot.bank_ifsc}) —{' '}
                      <span className="font-mono">{kycSnapshot.bank_account_no_masked}</span>
                    </p>
                    {kycSnapshot.cancelled_cheque_url && (
                      <a
                        href={kycSnapshot.cancelled_cheque_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block text-brand font-semibold hover:underline"
                      >
                        Inspect Cancelled Cheque
                      </a>
                    )}
                  </div>
                )}

                {targetInvoice && (
                  <div className="p-4 rounded-xl bg-slate-50 border border-border text-xs space-y-2">
                    <div className="flex items-center gap-1.5 font-bold text-navy">
                      <Wallet className="w-4 h-4 text-brand" />
                      <span>Invoice {targetInvoice.invoice_number}</span>
                    </div>
                    <p>
                      Subtotal: <strong>{formatINR(targetInvoice.subtotal_inr)}</strong> + GST:{' '}
                      <strong>{formatINR(targetInvoice.gst_amount_inr)}</strong> = Gross:{' '}
                      <strong>{formatINR(targetInvoice.gross_total_inr)}</strong>
                    </p>
                    <p>
                      TDS Deducted: <strong>{formatINR(targetInvoice.tds_amount_inr)}</strong> | Net
                      Transfer:{' '}
                      <strong className="text-brand-ink">
                        {formatINR(targetInvoice.net_transfer_inr)}
                      </strong>
                    </p>
                    <a
                      href={targetInvoice.invoice_pdf_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block text-brand font-semibold hover:underline"
                    >
                      Inspect Partner Tax Invoice PDF
                    </a>
                  </div>
                )}

                {(selectedTask.approval_type === 'PAYOUT_L2_FINANCE' ||
                  selectedTask.approval_type === 'KYC_L2_FINANCE' ||
                  selectedTask.approval_type === 'BANK_CHANGE_FREEZE') && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <SearchableSelect
                      label="TDS Section (CA Confirmed)"
                      value={tdsSection}
                      onChange={(v) => {
                        const val = v as '194H' | '194J' | 'EXEMPT';
                        setTdsSection(val);
                        setTdsRatePct(val === '194J' ? 10 : val === '194H' ? 5 : 0);
                      }}
                      options={TDS_SELECT_OPTIONS}
                      compact
                    />
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                        TDS Rate %
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={20}
                        step={0.5}
                        value={tdsRatePct}
                        onChange={(e) => setTdsRatePct(Number(e.target.value))}
                        className="w-full h-9 px-3 rounded-lg border border-border text-xs"
                      />
                    </div>
                  </div>
                )}

                {selectedTask.approval_type === 'PAYOUT_L3_FOUNDER' && (
                  <div className="space-y-3 p-4 rounded-xl border border-brand/30 bg-brand-soft/30">
                    <div>
                      <label className="block text-xs font-semibold text-navy mb-1">
                        Banking UTR / IMPS / NEFT Reference *
                      </label>
                      <input
                        type="text"
                        required
                        value={utrNumber}
                        onChange={(e) => setUtrNumber(e.target.value)}
                        placeholder="e.g., PUNB2026122900481922"
                        className="w-full px-3 py-2 rounded-lg border border-border bg-surface text-xs font-mono"
                      />
                    </div>

                    <div className="space-y-2">
                      {driveUploaderReady && (
                        <div>
                          <label className="block text-xs font-semibold text-navy mb-1">
                            Upload Form 16A PDF (Optional — Saved to Google Drive Vault)
                          </label>
                          <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-border bg-surface text-xs font-medium cursor-pointer hover:bg-slate-50">
                            <Upload className="w-3.5 h-3.5 text-brand" />
                            <span>{form16File ? form16File.name : 'Choose Form 16A PDF'}</span>
                            <input
                              type="file"
                              accept="application/pdf"
                              className="hidden"
                              onChange={(e) => setForm16File(e.target.files?.[0] || null)}
                            />
                          </label>
                        </div>
                      )}

                      <div>
                        <label className="block text-xs font-semibold text-navy mb-1">
                          {driveUploaderReady
                            ? 'Or Paste Form 16A Drive Link (Optional)'
                            : 'Form 16A Google Drive Link (Optional)'}
                        </label>
                        <input
                          type="url"
                          value={form16DriveUrl}
                          onChange={(e) => setForm16DriveUrl(e.target.value)}
                          placeholder="https://drive.google.com/file/d/..."
                          className="w-full px-3 py-2 rounded-lg border border-border bg-surface text-xs"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Decision Note (Recorded in Audit Trail)
                  </label>
                  <textarea
                    rows={3}
                    value={decisionNote}
                    onChange={(e) => setDecisionNote(e.target.value)}
                    placeholder="Add verification remarks or correction reasons..."
                    className="w-full px-3 py-2 rounded-lg border border-border text-xs"
                  />
                </div>

                {canActOnTask(selectedTask) ? (
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDecision('REJECTED')}
                      className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold disabled:opacity-50"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Reject / Correction</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDecision('APPROVED')}
                      className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {selectedTask.approval_type === 'PAYOUT_L3_FOUNDER'
                          ? 'Release & Mark PAID'
                          : 'Approve'}
                      </span>
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 p-3 rounded-lg">
                    {selectedTask.status === 'PENDING'
                      ? `This ticket requires ${selectedTask.required_role} authority.`
                      : `Decision recorded: ${selectedTask.status} (${selectedTask.decision_note || '—'})`}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </SideDrawer>

      {/* Details + All Logs Modal */}
      <RecordDetailModal
        open={Boolean(inspectTask)}
        onClose={() => setInspectTask(null)}
        title={inspectTask ? inspectTask.approval_type.replace(/_/g, ' ') : ''}
        subtitle={inspectTask ? `Target: ${inspectTask.target_collection}/${inspectTask.target_doc_id}` : ''}
        badgeText={inspectTask?.status}
        logTargetDocId={inspectTask?.target_doc_id}
        logPartnerOrgId={inspectTask?.partnerOrgId}
        fields={
          inspectTask
            ? [
                { label: 'Ticket ID', value: inspectTask.id, mono: true },
                { label: 'Partner Organization', value: partnerMap.get(inspectTask.partnerOrgId) || inspectTask.partnerOrgId },
                { label: 'Required Role', value: inspectTask.required_role },
                { label: 'Amount', value: inspectTask.amount_inr ? formatINR(inspectTask.amount_inr) : '—' },
                { label: 'Submitted At (IST)', value: formatDateTimeIST(inspectTask.createdAt) },
                { label: 'SLA Due At (IST)', value: formatDateTimeIST(inspectTask.sla_due_at) },
                { label: 'Decided By UID', value: inspectTask.decided_by_uid || 'Pending', mono: true },
                { label: 'Decided At (IST)', value: formatDateTimeIST(inspectTask.decided_at) },
                { label: 'Decision Note', value: inspectTask.decision_note || '—', fullWidth: true },
              ]
            : []
        }
        footerActions={
          inspectTask && canActOnTask(inspectTask) && (
            <button
              type="button"
              onClick={() => {
                const target = inspectTask;
                setInspectTask(null);
                void openTaskDrawer(target);
              }}
              className="px-4 py-2 rounded-lg bg-brand text-white text-xs font-bold hover:bg-brand-hover"
            >
              Open Review &amp; Approve
            </button>
          )
        }
      />
    </AppShell>
  );
}
