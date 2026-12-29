'use client';

import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { isDriveUploaderConfigured, uploadFileToDriveVault } from '@/lib/utils/driveUpload';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  Scale,
  Wallet,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { AppShell, SideDrawer } from '@/components/shell/AppShell';
import { useAuth } from '@/context/AuthContext';
import { db } from '@/lib/firebase/config';
import { localDb } from '@/lib/db/dexie';
import { queueAlert } from '@/lib/utils/alertQueue';
import { appendAuditLog } from '@/lib/utils/auditLog';
import { formatDateTimeIST, formatINR } from '@/lib/utils/format';
import type {
  ApprovalQueueDoc,
  DealRegistrationDoc,
  PartnerInvoiceDoc,
  PartnerPrivateDoc,
} from '@/types/partnerSchema';

type QueueTab = 'ALL' | 'L1_OPS' | 'L2_FINANCE' | 'L3_FOUNDER' | 'DEAL_CONFLICT';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function SlaPill({ createdAt }: { createdAt: number }) {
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

  const queue = useLiveQuery(
    async () =>
      localDb ? localDb.approval_queue.where('status').equals('PENDING').sortBy('sla_due_at') : [],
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

  const [activeTab, setActiveTab] = useState<QueueTab>('ALL');
  const [selectedTask, setSelectedTask] = useState<ApprovalQueueDoc | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Finance L2 / UTR / Form 16A drawer controls
  const [tdsSection, setTdsSection] = useState<'194H' | '194J' | 'EXEMPT'>('194H');
  const [tdsRatePct, setTdsRatePct] = useState<number>(5);
  const [utrNumber, setUtrNumber] = useState('');
  const [form16File, setForm16File] = useState<File | null>(null);
  const [form16DriveUrl, setForm16DriveUrl] = useState('');
  const driveUploaderReady = isDriveUploaderConfigured();
  const [kycSnapshot, setKycSnapshot] = useState<PartnerPrivateDoc | null>(null);

  const partnerMap = useMemo(() => {
    const m = new Map<string, string>();
    partners.forEach((p) => m.set(p.id, `${p.org_name} (${p.partner_code})`));
    return m;
  }, [partners]);

  const filteredQueue = useMemo(() => {
    return queue.filter((task) => {
      if (activeTab === 'L1_OPS') return task.required_role === 'partner_ops';
      if (activeTab === 'L2_FINANCE') return task.required_role === 'finance_admin';
      if (activeTab === 'L3_FOUNDER') return task.required_role === 'super_admin';
      if (activeTab === 'DEAL_CONFLICT') return task.approval_type === 'DEAL_CONFLICT';
      return true;
    });
  }, [queue, activeTab]);

  const canActOnTask = (task: ApprovalQueueDoc): boolean => {
    if (!role) return false;
    if (role === 'super_admin') return true;
    return task.required_role === role;
  };

  // Open task drawer & fetch isolated KYC snapshot if Finance/Founder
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
        // Handled cleanly if restricted
      }
    }
  };

  // Side-by-side conflicting deals lookup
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

  // Conflict Arbitrator: Assign winner & reject losing registration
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

  // Generic Approve / Reject handler covering all L1, L2, and L3 workflow types
  const handleDecision = async (decision: 'APPROVED' | 'REJECTED') => {
    if (!selectedTask || !user || !role) return;
    setBusy(true);
    setFeedback(null);
    try {
      const now = Date.now();
      const t = selectedTask;

      if (decision === 'APPROVED') {
        // 1. 30-Day Lock Extension (L1 Ops)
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

        // 2. Bank Change Freeze / KYC L2 Finance Verification -> unfreezes payout_freeze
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

        // 3. KYC L1 Ops -> promote to L2 Finance queue
        if (t.approval_type === 'KYC_L1_OPS') {
          await updateDoc(doc(db, 'partners', t.partnerOrgId), {
            kyc_status: 'L1_VERIFIED',
            updatedAt: now,
          });
          const nextId = `app_kycl2_${t.partnerOrgId}_${now}`;
          await setDoc(doc(db, 'approval_queue', nextId), {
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
          } satisfies ApprovalQueueDoc);
        }

        // 4. Payout L1 Ops -> Escalate to L2 Finance
        if (t.approval_type === 'PAYOUT_L1_OPS' && targetInvoice) {
          const nextId = `app_payl2_${targetInvoice.id}`;
          await setDoc(doc(db, 'approval_queue', nextId), {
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
          } satisfies ApprovalQueueDoc);
        }

        // 5. Payout L2 Finance -> Confirm TDS (194H/194J) & Escalate to L3 Founder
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
          await setDoc(doc(db, 'approval_queue', nextId), {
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
          } satisfies ApprovalQueueDoc);
        }

        // 6. Payout L3 Founder Release -> Record UTR + optional Form 16A -> Mark PAID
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
        // REJECTED path
        if (t.target_collection === 'partner_invoices' && targetInvoice && role !== 'partner_ops') {
          await updateDoc(doc(db, 'partner_invoices', targetInvoice.id), {
            status: 'NEEDS_CORRECTION',
            updatedAt: now,
          });
        }
      }

      // Close approval ticket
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

      {/* Tier Queue Filter Tabs */}
      <div className="flex flex-wrap gap-2 mb-5">
        {(
          [
            { id: 'ALL', label: `All Pending (${queue.length})` },
            {
              id: 'L1_OPS',
              label: `L1 Operations (${queue.filter((q) => q.required_role === 'partner_ops').length})`,
            },
            {
              id: 'L2_FINANCE',
              label: `L2 Finance (${queue.filter((q) => q.required_role === 'finance_admin').length})`,
            },
            {
              id: 'L3_FOUNDER',
              label: `L3 Founder (${queue.filter((q) => q.required_role === 'super_admin').length})`,
            },
            {
              id: 'DEAL_CONFLICT',
              label: `Deal Conflicts (${queue.filter((q) => q.approval_type === 'DEAL_CONFLICT').length})`,
            },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${
              activeTab === tab.id
                ? 'bg-navy text-white border-navy'
                : 'bg-surface text-slate-600 border-border hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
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
                <th className="py-3 px-4">SLA Timer</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-sm">
              {filteredQueue.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-sm text-slate-500">
                    Inbox clear. No pending approvals in this queue.
                  </td>
                </tr>
              ) : (
                filteredQueue.map((task) => {
                  const allowed = canActOnTask(task);
                  return (
                    <tr key={task.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4">
                        <p className="text-xs font-bold text-navy">
                          {task.approval_type.replaceAll('_', ' ')}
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
                        <SlaPill createdAt={task.createdAt} />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => openTaskDrawer(task)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                            allowed
                              ? 'bg-brand hover:bg-brand-hover text-white'
                              : 'border border-border text-slate-500 hover:bg-slate-50'
                          }`}
                        >
                          {allowed ? 'Review' : 'View Only'}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Right Slide-Over Review Drawer */}
      <SideDrawer
        open={Boolean(selectedTask)}
        onClose={() => setSelectedTask(null)}
        title={selectedTask ? selectedTask.approval_type.replaceAll('_', ' ') : ''}
        subtitle={
          selectedTask
            ? `${partnerMap.get(selectedTask.partnerOrgId) || selectedTask.partnerOrgId}`
            : ''
        }
      >
        {selectedTask && (
          <div className="space-y-5">
            {/* SIDE-BY-SIDE DEAL CONFLICT RESOLVER */}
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
                          handleResolveConflict(conflictPair.incumbent!, conflictPair.contender)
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
                        handleResolveConflict(conflictPair.contender!, conflictPair.incumbent)
                      }
                      className="py-2.5 px-3 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold disabled:opacity-50"
                    >
                      Award Contender ({conflictPair.contender.deal_code})
                    </button>
                  </div>
                )}
              </div>
            ) : (
                      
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
            
              /* STANDARD L1 / L2 / L3 APPROVAL FLOW */
              <div className="space-y-4">
                {/* KYC / Bank Freeze Details (Finance/Founder only) */}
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

                {/* Payout Invoice Details */}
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
                      Transfer: <strong className="text-brand-ink">{formatINR(targetInvoice.net_transfer_inr)}</strong>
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

                {/* L2 Finance TDS Section Selector */}
                {(selectedTask.approval_type === 'PAYOUT_L2_FINANCE' ||
                  selectedTask.approval_type === 'KYC_L2_FINANCE' ||
                  selectedTask.approval_type === 'BANK_CHANGE_FREEZE') && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        TDS Section (CA Confirmed)
                      </label>
                      <select
                        value={tdsSection}
                        onChange={(e) => {
                          const val = e.target.value as '194H' | '194J' | 'EXEMPT';
                          setTdsSection(val);
                          setTdsRatePct(val === '194J' ? 10 : val === '194H' ? 5 : 0);
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-border text-xs bg-surface"
                      >
                        <option value="194H">Section 194H (Commission)</option>
                        <option value="194J">Section 194J (Professional)</option>
                        <option value="EXEMPT">Exempt / NA</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        TDS Rate %
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={20}
                        step={0.5}
                        value={tdsRatePct}
                        onChange={(e) => setTdsRatePct(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg border border-border text-xs"
                      />
                    </div>
                  </div>
                )}

                {/* L3 Founder UTR + Form 16A Upload */}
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
                    <div>
                      <label className="block text-xs font-semibold text-navy mb-1">
                        Upload Form 16A PDF (Optional now — can attach later)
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
                      onClick={() => handleDecision('REJECTED')}
                      className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold disabled:opacity-50"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Reject / Correction</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDecision('APPROVED')}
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
                    This ticket requires <strong>{selectedTask.required_role}</strong> authority.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </SideDrawer>
    </AppShell>
  );
}
