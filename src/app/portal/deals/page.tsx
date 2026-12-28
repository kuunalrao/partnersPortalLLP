'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { doc, setDoc } from 'firebase/firestore';
import {
  Search,
  List,
  LayoutGrid,
  PlusCircle,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Phone,
  Globe,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { AppShell, SideDrawer } from '@/components/shell/AppShell';
import { useAuth } from '@/context/AuthContext';
import { db } from '@/lib/firebase/config';
import { localDb } from '@/lib/db/dexie';
import { queueAlert } from '@/lib/utils/alertQueue';
import { appendAuditLog } from '@/lib/utils/auditLog';
import { daysElapsed, daysRemaining, formatDateIST, formatINR } from '@/lib/utils/format';
import type { ApprovalQueueDoc, DealRegistrationDoc, DealStatus } from '@/types/partnerSchema';

const PAGE_SIZE = 20;

type FilterChip =
  | 'ALL'
  | 'LOCKED_90D'
  | 'DEMO_DONE'
  | 'PROPOSAL_SENT'
  | 'WON'
  | 'CONFLICT_HOLD'
  | 'EXPIRING_15D';

const FILTER_CHIPS: { id: FilterChip; label: string }[] = [
  { id: 'ALL', label: 'All Deals' },
  { id: 'LOCKED_90D', label: 'Locked 90D' },
  { id: 'DEMO_DONE', label: 'Demo Done' },
  { id: 'PROPOSAL_SENT', label: 'Proposal Sent' },
  { id: 'WON', label: 'Won' },
  { id: 'CONFLICT_HOLD', label: 'Conflict Hold' },
  { id: 'EXPIRING_15D', label: 'Expiring <15d' },
];

const KANBAN_COLUMNS: { title: string; statuses: DealStatus[] }[] = [
  { title: 'Submitted / Conflict', statuses: ['SUBMITTED', 'CONFLICT_HOLD'] },
  { title: 'Locked / Discovery', statuses: ['APPROVED_LOCKED_90D', 'DISCOVERY'] },
  { title: 'Demo / Proposal', statuses: ['DEMO_DONE', 'PROPOSAL_SENT'] },
  { title: 'Won / Active', statuses: ['WON_PENDING_M1', 'ACTIVE_CLIENT'] },
];

function ExpiryPill({ expiresAt, status }: { expiresAt: number; status: DealStatus }) {
  if (['ACTIVE_CLIENT', 'WON_PENDING_M1'].includes(status)) {
    return (
      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
        Converted
      </span>
    );
  }
  if (['LOST', 'REJECTED', 'EXPIRED_90D'].includes(status)) {
    return (
      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600">
        Closed
      </span>
    );
  }

  const left = daysRemaining(expiresAt);
  if (left <= 0) {
    return (
      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200">
        Expired
      </span>
    );
  }
  if (left < 15) {
    return (
      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200">
        {left}d left
      </span>
    );
  }
  if (left <= 30) {
    return (
      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
        {left}d left
      </span>
    );
  }
  return (
    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
      {left}d left
    </span>
  );
}

export default function PipelineDealsPage() {
  const { user, role, partnerOrgId } = useAuth();

  const allDeals = useLiveQuery(
    async () => {
      if (!localDb || !partnerOrgId) return [];
      const rows = await localDb.deal_registrations
        .where('partnerOrgId')
        .equals(partnerOrgId)
        .toArray();
      const scoped =
        role === 'partner_member' && user
          ? rows.filter((r) => r.submitted_by_uid === user.uid)
          : rows;
      return scoped.sort((a, b) => b.updatedAt - a.updatedAt);
    },
    [partnerOrgId, role, user?.uid],
    []
  );

  const [search, setSearch] = useState('');
  const [filterChip, setFilterChip] = useState<FilterChip>('ALL');
  const [viewMode, setViewMode] = useState<'LIST' | 'KANBAN'>('LIST');
  const [page, setPage] = useState(1);
  const [selectedDeal, setSelectedDeal] = useState<DealRegistrationDoc | null>(null);
  const [extBusy, setExtBusy] = useState(false);
  const [extFeedback, setExtFeedback] = useState<string | null>(null);

  const filteredDeals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allDeals.filter((d) => {
      if (q) {
        const hay = `${d.deal_code} ${d.company_name} ${d.company_domain_norm} ${d.decision_maker_name} ${d.city}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterChip === 'LOCKED_90D') {
        return ['APPROVED_LOCKED_90D', 'DISCOVERY', 'DEMO_DONE', 'PROPOSAL_SENT'].includes(d.status);
      }
      if (filterChip === 'DEMO_DONE') return d.status === 'DEMO_DONE';
      if (filterChip === 'PROPOSAL_SENT') return d.status === 'PROPOSAL_SENT';
      if (filterChip === 'WON') return ['WON_PENDING_M1', 'ACTIVE_CLIENT'].includes(d.status);
      if (filterChip === 'CONFLICT_HOLD') return d.status === 'CONFLICT_HOLD';
      if (filterChip === 'EXPIRING_15D') {
        const left = daysRemaining(d.lock_expires_at_ms);
        return (
          left > 0 &&
          left < 15 &&
          ['APPROVED_LOCKED_90D', 'DISCOVERY', 'DEMO_DONE', 'PROPOSAL_SENT'].includes(d.status)
        );
      }
      return true;
    });
  }, [allDeals, search, filterChip]);

  const totalPages = Math.max(1, Math.ceil(filteredDeals.length / PAGE_SIZE));
  const pagedDeals = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredDeals.slice(start, start + PAGE_SIZE);
  }, [filteredDeals, page]);

  const canRequestExtension = (deal: DealRegistrationDoc): { allowed: boolean; reason: string } => {
    if (deal.extension_used) {
      return { allowed: false, reason: 'One-time 30-day extension already used.' };
    }
    if (!['DEMO_DONE', 'PROPOSAL_SENT'].includes(deal.status)) {
      return {
        allowed: false,
        reason: 'Eligible only when deal is in DEMO_DONE or PROPOSAL_SENT stage.',
      };
    }
    const elapsed = daysElapsed(deal.registered_at_ms);
    if (elapsed < 75 || elapsed > 90) {
      return {
        allowed: false,
        reason: `Extension window opens between Lock Day 75 and Day 90 (currently Day ${Math.max(
          0,
          elapsed
        )}).`,
      };
    }
    return { allowed: true, reason: 'Eligible for one-time +30-day extension review.' };
  };

  const handleRequestExtension = async (deal: DealRegistrationDoc) => {
    if (!user || !role || !partnerOrgId) return;
    setExtBusy(true);
    setExtFeedback(null);
    try {
      const now = Date.now();
      const appId = `app_ext30_${deal.id}`;
      const ticket: ApprovalQueueDoc = {
        id: appId,
        module: 'approval_queue',
        branchId: partnerOrgId,
        partnerOrgId,
        approval_type: 'LOCK_EXTENSION_30D',
        target_collection: 'deal_registrations',
        target_doc_id: deal.id,
        required_role: 'partner_ops',
        sla_due_at: now + 24 * 60 * 60 * 1000,
        status: 'PENDING',
        createdAt: now,
        updatedAt: now,
        createdBy: user.uid,
        synced: 1,
        isDeleted: false,
      };
      await setDoc(doc(db, 'approval_queue', appId), ticket);

      await queueAlert({
        partnerOrgId,
        createdBy: user.uid,
        channel: 'BOTH',
        recipientEmail: process.env.NEXT_PUBLIC_OPS_EMAIL || 'partners@autoworkflow.in',
        templateCode: 'LOCK_EXTENSION_REQUESTED',
        payload: { deal_code: deal.deal_code, company_name: deal.company_name },
      });

      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId,
        action: 'LOCK_EXTENSION_30D_REQUESTED',
        targetCollection: 'deal_registrations',
        targetDocId: deal.id,
      });

      setExtFeedback('30-day lock extension request sent to L1 Partner Ops.');
    } catch (err: unknown) {
      setExtFeedback(err instanceof Error ? err.message : 'Unable to submit extension request.');
    } finally {
      setExtBusy(false);
    }
  };

  return (
    <AppShell
      pageTitle="Pipeline & 90-Day Locks"
      pageSubtitle="Track registered opportunities, lock countdowns, and deal stages"
      allowedRoles={['partner_admin', 'partner_member', 'client_referrer', 'super_admin']}
      headerActions={
        <Link
          href="/portal/deals/new"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs sm:text-sm font-semibold"
        >
          <PlusCircle className="w-4 h-4" />
          <span className="hidden sm:inline">Register Deal</span>
        </Link>
      }
    >
      {/* Toolbar: Search + Filter Chips + View Toggle */}
      <div className="awf-card p-4 mb-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search by deal code, company, domain, decision maker, or city..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
            />
          </div>

          <div className="inline-flex rounded-lg border border-border p-0.5 bg-slate-50">
            <button
              type="button"
              onClick={() => setViewMode('LIST')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold ${
                viewMode === 'LIST' ? 'bg-surface text-navy shadow-sm' : 'text-slate-500'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>List</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('KANBAN')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold ${
                viewMode === 'KANBAN' ? 'bg-surface text-navy shadow-sm' : 'text-slate-500'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Kanban</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {FILTER_CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => {
                setFilterChip(chip.id);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                filterChip === chip.id
                  ? 'bg-brand text-white border-brand'
                  : 'bg-surface text-slate-600 border-border hover:bg-slate-50'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {/* LIST VIEW (20-row pagination) */}
      {viewMode === 'LIST' ? (
        <div className="awf-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Deal Code</th>
                  <th className="py-3 px-4">Company &amp; Domain</th>
                  <th className="py-3 px-4">Decision Maker</th>
                  <th className="py-3 px-4">Staff Band</th>
                  <th className="py-3 px-4">Stage</th>
                  <th className="py-3 px-4">90-Day Lock</th>
                  <th className="py-3 px-4">Registered</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-sm">
                {pagedDeals.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-sm text-slate-500">
                      No deals match this filter. Click <strong>Register Deal</strong> to lock your
                      first opportunity.
                    </td>
                  </tr>
                ) : (
                  pagedDeals.map((deal) => (
                    <tr
                      key={deal.id}
                      onClick={() => {
                        setSelectedDeal(deal);
                        setExtFeedback(null);
                      }}
                      className="hover:bg-slate-50/90 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-navy whitespace-nowrap">
                        {deal.deal_code}
                        {deal.synced === 0 && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px]">
                            Local
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-navy">{deal.company_name}</p>
                        <p className="text-xs text-slate-500">{deal.company_domain_norm}</p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-xs font-medium text-navy">{deal.decision_maker_name}</p>
                        <p className="text-xs text-slate-500">{deal.decision_maker_title}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {deal.staff_count_band.replaceAll('_', ' ')}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-100 text-navy">
                          {deal.status.replaceAll('_', ' ')}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <ExpiryPill expiresAt={deal.lock_expires_at_ms} status={deal.status} />
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap">
                        {formatDateIST(deal.registered_at_ms)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="px-4 py-3 border-t border-border flex items-center justify-between text-xs text-slate-600">
            <span>
              Showing {pagedDeals.length} of {filteredDeals.length} deals (Page {page} of{' '}
              {totalPages})
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border hover:bg-slate-50 disabled:opacity-40"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* KANBAN BOARD VIEW */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {KANBAN_COLUMNS.map((col) => {
            const colDeals = filteredDeals.filter((d) => col.statuses.includes(d.status));
            return (
              <div key={col.title} className="awf-card p-3.5 bg-slate-50/70">
                <div className="flex items-center justify-between mb-3 px-1">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    {col.title}
                  </h3>
                  <span className="px-2 py-0.5 rounded-full bg-surface border border-border text-[11px] font-semibold text-navy">
                    {colDeals.length}
                  </span>
                </div>

                <div className="space-y-2.5">
                  {colDeals.map((deal) => (
                    <div
                      key={deal.id}
                      onClick={() => {
                        setSelectedDeal(deal);
                        setExtFeedback(null);
                      }}
                      className="awf-card p-3.5 hover:border-brand cursor-pointer transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold text-slate-500">
                          {deal.deal_code}
                        </span>
                        <ExpiryPill expiresAt={deal.lock_expires_at_ms} status={deal.status} />
                      </div>
                      <p className="text-sm font-bold text-navy mt-1.5">{deal.company_name}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {deal.decision_maker_name} &bull; {deal.city}
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-1">
                        {deal.primary_pain_modules.slice(0, 3).map((m) => (
                          <span
                            key={m}
                            className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-semibold text-slate-600"
                          >
                            {m}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                  {colDeals.length === 0 && (
                    <p className="text-xs text-slate-400 text-center py-6">No deals in stage</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Right Slide-Over Detail Drawer (Zero Nested Modals) */}
      <SideDrawer
        open={Boolean(selectedDeal)}
        onClose={() => setSelectedDeal(null)}
        title={selectedDeal?.company_name || ''}
        subtitle={selectedDeal ? `${selectedDeal.deal_code} • ${selectedDeal.status}` : ''}
      >
        {selectedDeal && (
          <div className="space-y-5">
            <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 border border-border">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  90-Day Lock Expiry
                </p>
                <p className="text-sm font-bold text-navy mt-0.5">
                  {formatDateIST(selectedDeal.lock_expires_at_ms)}
                </p>
              </div>
              <ExpiryPill
                expiresAt={selectedDeal.lock_expires_at_ms}
                status={selectedDeal.status}
              />
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-lg border border-border">
                <p className="text-slate-500 flex items-center gap-1">
                  <Globe className="w-3.5 h-3.5" /> Domain
                </p>
                <p className="font-semibold text-navy mt-1">{selectedDeal.company_domain_norm}</p>
              </div>
              <div className="p-3 rounded-lg border border-border">
                <p className="text-slate-500 flex items-center gap-1">
                  <Phone className="w-3.5 h-3.5" /> Decision Maker
                </p>
                <p className="font-semibold text-navy mt-1">{selectedDeal.decision_maker_name}</p>
                <p className="text-slate-500">{selectedDeal.contact_phone_e164}</p>
              </div>
              <div className="p-3 rounded-lg border border-border">
                <p className="text-slate-500">Staff Band</p>
                <p className="font-semibold text-navy mt-1">
                  {selectedDeal.staff_count_band.replaceAll('_', ' ')}
                </p>
              </div>
              {role !== 'partner_member' && (
                <div className="p-3 rounded-lg border border-border">
                  <p className="text-slate-500">Est. Retainer (Ex-GST)</p>
                  <p className="font-semibold text-navy mt-1">
                    {formatINR(selectedDeal.estimated_monthly_inr)} / mo
                  </p>
                </div>
              )}
            </div>

            <div>
              <p className="text-xs font-semibold text-slate-700 mb-1.5">Warm Intro Proof Note</p>
              <p className="text-xs text-slate-600 p-3 rounded-lg bg-slate-50 border border-border leading-relaxed">
                {selectedDeal.warm_intro_proof_note}
              </p>
            </div>

            {/* 30-Day Extension Action Box */}
            <div className="p-4 rounded-xl border border-border bg-surface space-y-2.5">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-brand" />
                <p className="text-xs font-bold text-navy">One-Time +30-Day Lock Extension</p>
              </div>
              <p className="text-xs text-slate-600">
                {canRequestExtension(selectedDeal).reason}
              </p>

              {extFeedback && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{extFeedback}</span>
                </div>
              )}

              <button
                type="button"
                disabled={!canRequestExtension(selectedDeal).allowed || extBusy}
                onClick={() => handleRequestExtension(selectedDeal)}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <span>{extBusy ? 'Requesting...' : 'Request +30d Extension'}</span>
              </button>
            </div>

            {selectedDeal.status === 'CONFLICT_HOLD' && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                <span>
                  This opportunity is currently in side-by-side arbitration with HQ Partner Ops
                  because of a duplicate domain or phone lock.
                </span>
              </div>
            )}
          </div>
        )}
      </SideDrawer>
    </AppShell>
  );
}
