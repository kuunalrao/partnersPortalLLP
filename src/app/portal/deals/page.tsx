'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import {
  Search,
  List,
  LayoutGrid,
  PlusCircle,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Edit3,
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
import { formatPhoneE164 } from '@/lib/utils/lockKey';
import {
  daysElapsed,
  daysRemaining,
  formatDateIST,
  formatDateTimeIST,
  formatINR,
} from '@/lib/utils/format';
import type { ApprovalQueueDoc, DealRegistrationDoc, DealStatus } from '@/types/partnerSchema';

const PAGE_SIZE = 20;

const STAGE_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Deal Stages' },
  { value: 'SUBMITTED', label: 'Submitted' },
  { value: 'CONFLICT_HOLD', label: 'Conflict Hold' },
  { value: 'APPROVED_LOCKED_90D', label: 'Approved & Locked (90D)' },
  { value: 'DISCOVERY', label: 'Discovery' },
  { value: 'DEMO_DONE', label: 'Demo Done' },
  { value: 'PROPOSAL_SENT', label: 'Proposal Sent' },
  { value: 'WON_PENDING_M1', label: 'Won (Pending M1)' },
  { value: 'ACTIVE_CLIENT', label: 'Active Client' },
  { value: 'LOST', label: 'Lost' },
  { value: 'EXPIRED_90D', label: 'Expired (90D)' },
  { value: 'REJECTED', label: 'Rejected' },
];

const STAFF_BAND_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Staff Bands' },
  { value: 'UNDER_25', label: '< 25 Staff' },
  { value: '25_TO_49', label: '25–49 Staff' },
  { value: '50_TO_150', label: '50–150 Staff' },
  { value: '151_TO_350', label: '151–350 Staff' },
  { value: '351_TO_500', label: '351–500 Staff' },
  { value: '500_PLUS', label: '500+ Staff' },
];

const EXPIRY_FILTER_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Lock Windows' },
  { value: 'LT_15', label: 'Expiring < 15 Days (Urgent)' },
  { value: 'D15_30', label: '15–30 Days Left' },
  { value: 'GT_30', label: '> 30 Days Left' },
  { value: 'EXPIRED', label: 'Expired Locks' },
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
  const { user, role, partnerOrgId, isHQ } = useAuth();

  const allDeals = useLiveQuery(
    async () => {
      if (!localDb || !partnerOrgId) return [];
      const rows = isHQ
        ? await localDb.deal_registrations.toArray()
        : await localDb.deal_registrations.where('partnerOrgId').equals(partnerOrgId).toArray();
      const scoped =
        role === 'partner_member' && user
          ? rows.filter((r) => r.submitted_by_uid === user.uid)
          : rows;
      return scoped.sort((a, b) => b.updatedAt - a.updatedAt);
    },
    [partnerOrgId, role, isHQ, user?.uid],
    []
  );

  // Filters
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('ALL');
  const [bandFilter, setBandFilter] = useState('ALL');
  const [modeFilter, setModeFilter] = useState('ALL');
  const [expiryFilter, setExpiryFilter] = useState('ALL');
  const [cityFilter, setCityFilter] = useState('ALL');
  const [verticalFilter, setVerticalFilter] = useState('ALL');
  const [dateRange, setDateRange] = useState<DateRangeValue>(EMPTY_DATE_RANGE);

  const [viewMode, setViewMode] = useState<'LIST' | 'KANBAN'>('LIST');
  const [page, setPage] = useState(1);

  // Inspect Pop-Up Modal + Inline Edit Drawer
  const [inspectDeal, setInspectDeal] = useState<DealRegistrationDoc | null>(null);
  const [editDrawerDeal, setEditDrawerDeal] = useState<DealRegistrationDoc | null>(null);
  const [editDmName, setEditDmName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editStatus, setEditStatus] = useState<DealStatus>('APPROVED_LOCKED_90D');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const cityOptions: SelectOption[] = useMemo(() => {
    const set = new Set<string>();
    allDeals.forEach((d) => {
      if (d.city) set.add(d.city.trim());
    });
    return [
      { value: 'ALL', label: 'All Cities' },
      ...Array.from(set).sort().map((c) => ({ value: c, label: c })),
    ];
  }, [allDeals]);

  const verticalOptions: SelectOption[] = useMemo(() => {
    const set = new Set<string>();
    allDeals.forEach((d) => {
      if (d.industry_vertical) set.add(d.industry_vertical.trim());
    });
    return [
      { value: 'ALL', label: 'All Verticals' },
      ...Array.from(set).sort().map((v) => ({ value: v, label: v })),
    ];
  }, [allDeals]);

  const filteredDeals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allDeals.filter((d) => {
      if (stageFilter !== 'ALL' && d.status !== stageFilter) return false;
      if (bandFilter !== 'ALL' && d.staff_count_band !== bandFilter) return false;
      if (modeFilter !== 'ALL' && d.partner_role_mode !== modeFilter) return false;
      if (cityFilter !== 'ALL' && d.city.trim() !== cityFilter) return false;
      if (verticalFilter !== 'ALL' && d.industry_vertical.trim() !== verticalFilter) return false;
      if (!isEpochInDateRange(d.registered_at_ms || d.createdAt, dateRange)) return false;

      if (expiryFilter !== 'ALL') {
        const left = daysRemaining(d.lock_expires_at_ms);
        if (expiryFilter === 'LT_15' && !(left > 0 && left < 15)) return false;
        if (expiryFilter === 'D15_30' && !(left >= 15 && left <= 30)) return false;
        if (expiryFilter === 'GT_30' && !(left > 30)) return false;
        if (expiryFilter === 'EXPIRED' && !(left <= 0)) return false;
      }

      if (q) {
        const hay = `${d.deal_code} ${d.company_name} ${d.company_domain_norm} ${d.decision_maker_name} ${d.city} ${d.industry_vertical}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allDeals, stageFilter, bandFilter, modeFilter, cityFilter, verticalFilter, dateRange, expiryFilter, search]);

  const resetFilters = () => {
    setSearch('');
    setStageFilter('ALL');
    setBandFilter('ALL');
    setModeFilter('ALL');
    setExpiryFilter('ALL');
    setCityFilter('ALL');
    setVerticalFilter('ALL');
    setDateRange(EMPTY_DATE_RANGE);
    setPage(1);
  };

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
        reason: `Extension window opens between Lock Day 75 and Day 90 (currently Day ${Math.max(0, elapsed)}).`,
      };
    }
    return { allowed: true, reason: 'Eligible for one-time +30-day extension review.' };
  };

  const handleRequestExtension = async (deal: DealRegistrationDoc) => {
    if (!user || !role || !partnerOrgId) return;
    setBusy(true);
    setFeedback(null);
    try {
      const now = Date.now();
      const appId = `app_ext30_${deal.id}`;
      const ticket: ApprovalQueueDoc = {
        id: appId,
        module: 'approval_queue',
        branchId: deal.partnerOrgId,
        partnerOrgId: deal.partnerOrgId,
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
        partnerOrgId: deal.partnerOrgId,
        createdBy: user.uid,
        channel: 'BOTH',
        recipientEmail: process.env.NEXT_PUBLIC_OPS_EMAIL || 'partners@autoworkflow.in',
        templateCode: 'LOCK_EXTENSION_REQUESTED',
        payload: { deal_code: deal.deal_code, company_name: deal.company_name },
      });

      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId: deal.partnerOrgId,
        action: 'LOCK_EXTENSION_30D_REQUESTED',
        targetCollection: 'deal_registrations',
        targetDocId: deal.id,
      });

      setFeedback({ type: 'ok', msg: `30-day lock extension requested for ${deal.deal_code}.` });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Unable to submit extension request.',
      });
    } finally {
      setBusy(false);
    }
  };

  const openEditDeal = (deal: DealRegistrationDoc) => {
    setEditDrawerDeal(deal);
    setEditDmName(deal.decision_maker_name);
    setEditPhone(deal.contact_phone_e164);
    setEditNote(deal.warm_intro_proof_note);
    setEditStatus(deal.status);
  };

  const handleSaveDealEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDrawerDeal || !user || !role) return;
    setBusy(true);
    setFeedback(null);
    try {
      const now = Date.now();
      const patch: Record<string, unknown> = {
        decision_maker_name: editDmName.trim(),
        contact_phone_e164: formatPhoneE164(editPhone),
        warm_intro_proof_note: editNote.trim(),
        updatedAt: now,
      };
      if (role === 'super_admin' || role === 'partner_ops') {
        patch.status = editStatus;
      }
      await updateDoc(doc(db, 'deal_registrations', editDrawerDeal.id), patch);
      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId: editDrawerDeal.partnerOrgId,
        action: 'DEAL_UPDATED',
        targetCollection: 'deal_registrations',
        targetDocId: editDrawerDeal.id,
        beforeSnapshot: { status: editDrawerDeal.status, decision_maker_name: editDrawerDeal.decision_maker_name },
        afterSnapshot: patch,
      });
      setEditDrawerDeal(null);
      setFeedback({ type: 'ok', msg: `Deal ${editDrawerDeal.deal_code} updated successfully.` });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to update deal.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      pageTitle="Pipeline & 90-Day Locks"
      pageSubtitle="Track registered opportunities, lock countdowns, and deal stages — click any deal for details & logs"
      allowedRoles={['partner_admin', 'partner_member', 'client_referrer', 'super_admin']}
      headerActions={
        <Link
          href="/portal/deals/new"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-brand-ink hover:bg-slate-50 text-xs sm:text-sm font-bold shadow-sm"
        >
          <PlusCircle className="w-4 h-4" />
          <span>Register Deal</span>
        </Link>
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

      {/* Comprehensive Searchable Filter & Date Bar */}
      <div className="awf-card p-4 mb-5 space-y-3.5">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Search Deals
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Deal code, company, domain, DM..."
                className="w-full h-10 pl-9 pr-3 rounded-lg border border-border text-xs sm:text-sm"
              />
            </div>
          </div>

          <SearchableSelect
            label="Deal Stage"
            value={stageFilter}
            onChange={(v) => { setStageFilter(v); setPage(1); }}
            options={STAGE_OPTIONS}
            clearable
          />

          <SearchableSelect
            label="Lock Expiry Window"
            value={expiryFilter}
            onChange={(v) => { setExpiryFilter(v); setPage(1); }}
            options={EXPIRY_FILTER_OPTIONS}
            clearable
          />

          <SearchableSelect
            label="Staff Band"
            value={bandFilter}
            onChange={(v) => { setBandFilter(v); setPage(1); }}
            options={STAFF_BAND_OPTIONS}
            clearable
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-2 border-t border-border/70">
          <div className="md:col-span-4">
            <DateRangeFilter
              label="Registered Date Range"
              value={dateRange}
              onChange={(r) => { setDateRange(r); setPage(1); }}
              compact
            />
          </div>

          <div className="md:col-span-2">
            <SearchableSelect
              label="Mode"
              value={modeFilter}
              onChange={(v) => { setModeFilter(v); setPage(1); }}
              options={[
                { value: 'ALL', label: 'All Modes' },
                { value: 'INTRO_ONLY', label: 'Intro Only' },
                { value: 'CO_SELL', label: 'Co-Sell' },
              ]}
              clearable
              compact
            />
          </div>

          <div className="md:col-span-2">
            <SearchableSelect
              label="City"
              value={cityFilter}
              onChange={(v) => { setCityFilter(v); setPage(1); }}
              options={cityOptions}
              clearable
              compact
            />
          </div>

          <div className="md:col-span-2">
            <SearchableSelect
              label="Vertical"
              value={verticalFilter}
              onChange={(v) => { setVerticalFilter(v); setPage(1); }}
              options={verticalOptions}
              clearable
              compact
            />
          </div>

          <div className="md:col-span-2 flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={resetFilters}
              title="Reset Filters"
              className="px-2.5 h-9 rounded-lg border border-border bg-surface hover:bg-slate-50 text-xs font-semibold text-slate-600"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <div className="inline-flex rounded-lg border border-border p-0.5 bg-slate-50 h-9 items-center">
              <button
                type="button"
                onClick={() => setViewMode('LIST')}
                className={`inline-flex items-center gap-1 px-2.5 h-7 rounded-md text-xs font-semibold ${
                  viewMode === 'LIST' ? 'bg-surface text-navy shadow-sm' : 'text-slate-500'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('KANBAN')}
                className={`inline-flex items-center gap-1 px-2.5 h-7 rounded-md text-xs font-semibold ${
                  viewMode === 'KANBAN' ? 'bg-surface text-navy shadow-sm' : 'text-slate-500'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* LIST VIEW */}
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
                      No deals match these filters.
                    </td>
                  </tr>
                ) : (
                  pagedDeals.map((deal) => (
                    <tr
                      key={deal.id}
                      onClick={() => setInspectDeal(deal)}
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
                        {deal.staff_count_band.replace(/_/g, ' ')}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-100 text-navy">
                          {deal.status.replace(/_/g, ' ')}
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

          <div className="px-4 py-3 border-t border-border flex items-center justify-between text-xs text-slate-600">
            <span>
              Showing {pagedDeals.length} of {filteredDeals.length} deals (Page {page} of {totalPages})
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
      ) : (
        /* KANBAN VIEW */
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
                      onClick={() => setInspectDeal(deal)}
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

      {/* UNIVERSAL CLICK-TO-INSPECT DEAL MODAL WITH ALL AUDIT LOGS */}
      <RecordDetailModal
        open={Boolean(inspectDeal)}
        onClose={() => setInspectDeal(null)}
        title={inspectDeal?.company_name || ''}
        subtitle={inspectDeal ? `${inspectDeal.deal_code} • ${inspectDeal.company_domain_norm}` : ''}
        badgeText={inspectDeal?.status.replace(/_/g, ' ')}
        logTargetDocId={inspectDeal?.id}
        fields={
          inspectDeal
            ? [
                { label: 'Deal Code', value: inspectDeal.deal_code, mono: true },
                { label: 'Corporate Domain', value: inspectDeal.company_domain_norm, mono: true },
                { label: 'Decision Maker', value: `${inspectDeal.decision_maker_name} (${inspectDeal.decision_maker_title})` },
                { label: 'Contact Phone', value: inspectDeal.contact_phone_e164, mono: true },
                { label: 'City & Industry', value: `${inspectDeal.city} • ${inspectDeal.industry_vertical}` },
                { label: 'Staff Band', value: inspectDeal.staff_count_band.replace(/_/g, ' ') },
                { label: 'Engagement Mode', value: `${inspectDeal.partner_role_mode} (${inspectDeal.tier_snapshot_pct}%)` },
                ...(role !== 'partner_member'
                  ? [{ label: 'Est. Monthly Retainer', value: `${formatINR(inspectDeal.estimated_monthly_inr)} / mo` }]
                  : []),
                { label: 'Registered At (IST)', value: formatDateTimeIST(inspectDeal.registered_at_ms) },
                { label: '90-Day Lock Expires (IST)', value: formatDateIST(inspectDeal.lock_expires_at_ms) },
                { label: 'Pain Modules', value: inspectDeal.primary_pain_modules.join(', '), fullWidth: true },
                { label: 'Warm Intro Proof Note', value: inspectDeal.warm_intro_proof_note, fullWidth: true },
              ]
            : []
        }
        extraContent={
          inspectDeal && (
            <div className="p-4 rounded-xl border border-border bg-slate-50 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-navy">
                <CalendarClock className="w-4 h-4 text-brand" />
                <span>One-Time +30-Day Lock Extension</span>
              </div>
              <p className="text-xs text-slate-600">{canRequestExtension(inspectDeal).reason}</p>
            </div>
          )
        }
        footerActions={
          inspectDeal && (
            <>
              {(role === 'partner_admin' || role === 'super_admin' || role === 'partner_ops') && (
                <button
                  type="button"
                  onClick={() => {
                    const target = inspectDeal;
                    setInspectDeal(null);
                    openEditDeal(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-navy text-white text-xs font-bold hover:bg-slate-800"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit Deal</span>
                </button>
              )}
              <button
                type="button"
                disabled={!canRequestExtension(inspectDeal).allowed || busy}
                onClick={() => void handleRequestExtension(inspectDeal)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand text-white text-xs font-bold hover:bg-brand-hover disabled:opacity-45"
              >
                <CalendarClock className="w-3.5 h-3.5" />
                <span>Request +30d Extension</span>
              </button>
            </>
          )
        }
      />

      {/* Edit Deal Drawer */}
      <SideDrawer
        open={Boolean(editDrawerDeal)}
        onClose={() => setEditDrawerDeal(null)}
        title={`Edit Deal: ${editDrawerDeal?.company_name || ''}`}
        subtitle={editDrawerDeal?.deal_code}
      >
        <form onSubmit={handleSaveDealEdit} className="space-y-4">
          {(role === 'super_admin' || role === 'partner_ops') && (
            <SearchableSelect
              label="Pipeline Stage (HQ Ops / Founder)"
              value={editStatus}
              onChange={(v) => setEditStatus(v as DealStatus)}
              options={STAGE_OPTIONS.filter((o) => o.value !== 'ALL')}
            />
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Decision Maker Name *
            </label>
            <input
              type="text"
              required
              value={editDmName}
              onChange={(e) => setEditDmName(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-border text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Decision Maker Phone (+91) *
            </label>
            <input
              type="tel"
              required
              value={editPhone}
              onChange={(e) => setEditPhone(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-border text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Warm Intro Proof Note *
            </label>
            <textarea
              rows={4}
              required
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              className="w-full p-3 rounded-lg border border-border text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-xl bg-brand hover:bg-brand-hover text-white text-sm font-bold disabled:opacity-60"
          >
            {busy ? 'Saving...' : 'Save Deal Changes'}
          </button>
        </form>
      </SideDrawer>
    </AppShell>
  );
}
