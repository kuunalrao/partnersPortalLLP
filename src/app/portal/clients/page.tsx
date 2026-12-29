'use client';

import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Building2,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  Search,
  RotateCcw,
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { SearchableSelect, type SelectOption } from '@/components/ui/SearchableSelect';
import {
  DateRangeFilter,
  EMPTY_DATE_RANGE,
  isDateStringInRange,
  type DateRangeValue,
} from '@/components/ui/DateRangeFilter';
import { RecordDetailModal } from '@/components/ui/RecordDetailModal';
import { useAuth } from '@/context/AuthContext';
import { localDb } from '@/lib/db/dexie';
import { formatDateTimeIST, formatINR } from '@/lib/utils/format';
import type { ActiveRetainerDoc } from '@/types/partnerSchema';

const STATUS_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Retainer Statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'AWAITING_M1', label: 'Awaiting M1 Payment' },
  { value: 'CAP_COMPLETED', label: '12m Cap Completed' },
  { value: 'CLAWBACK_FLAGGED', label: 'Clawback Flagged' },
  { value: 'CHURNED', label: 'Churned' },
];

const CONTRACT_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Contract Tiers' },
  { value: 'STANDARD_35K', label: 'Standard INR 35k' },
  { value: 'ENTERPRISE_SOW', label: 'Enterprise SOW' },
];

const RATE_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Commission Rates' },
  { value: '10', label: '10% Tier 1' },
  { value: '15', label: '15% Tier 2' },
  { value: '0', label: 'Flat Credit / Bonus P3' },
];

const CAP_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Cap Stages' },
  { value: 'M0', label: '0 Months Paid (M1 Pending)' },
  { value: 'M1_9', label: 'Months 1–9 Active' },
  { value: 'M10_11', label: 'Months 10–11 (Near Cap)' },
  { value: 'M12', label: 'Month 12 Completed' },
];

function currentYearMonthIST(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '12';
  return `${y}-${m}`;
}

export default function ActiveClientsPage() {
  const { role, partnerOrgId, isHQ } = useAuth();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [contractFilter, setContractFilter] = useState('ALL');
  const [rateFilter, setRateFilter] = useState('ALL');
  const [capFilter, setCapFilter] = useState('ALL');
  const [dateRange, setDateRange] = useState<DateRangeValue>(EMPTY_DATE_RANGE);
  const [inspectRet, setInspectRet] = useState<ActiveRetainerDoc | null>(null);

  const retainers = useLiveQuery(
    async () => {
      if (!localDb || !partnerOrgId) return [];
      const rows = isHQ
        ? await localDb.active_retainers.toArray()
        : await localDb.active_retainers.where('partnerOrgId').equals(partnerOrgId).toArray();
      return rows.sort((a, b) => b.updatedAt - a.updatedAt);
    },
    [partnerOrgId, isHQ],
    []
  );

  const ledger = useLiveQuery(
    async () => {
      if (!localDb || !partnerOrgId) return [];
      return isHQ
        ? localDb.commission_ledger.toArray()
        : localDb.commission_ledger.where('partnerOrgId').equals(partnerOrgId).toArray();
    },
    [partnerOrgId, isHQ],
    []
  );

  const collectedByRetainer = useMemo(() => {
    const map = new Map<string, { baseCollected: number; commEarned: number }>();
    for (const row of ledger) {
      if (row.status === 'FORFEITED_60D') continue;
      const cur = map.get(row.retainer_id) || { baseCollected: 0, commEarned: 0 };
      cur.baseCollected += row.client_collected_base_inr || 0;
      cur.commEarned += row.gross_commission_inr || 0;
      map.set(row.retainer_id, cur);
    }
    return map;
  }, [ledger]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return retainers.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (contractFilter !== 'ALL' && r.contract_type !== contractFilter) return false;
      if (rateFilter !== 'ALL' && String(r.commission_pct_locked) !== rateFilter) return false;
      if (!isDateStringInRange(r.billing_start_month, dateRange)) return false;

      const m = r.months_paid_count || 0;
      if (capFilter === 'M0' && m !== 0) return false;
      if (capFilter === 'M1_9' && !(m >= 1 && m <= 9)) return false;
      if (capFilter === 'M10_11' && !(m >= 10 && m <= 11)) return false;
      if (capFilter === 'M12' && m < 12) return false;

      if (q) {
        const hay = `${r.retainer_code} ${r.client_display_name} ${r.billing_start_month}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [retainers, statusFilter, contractFilter, rateFilter, capFilter, dateRange, search]);

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('ALL');
    setContractFilter('ALL');
    setRateFilter('ALL');
    setCapFilter('ALL');
    setDateRange(EMPTY_DATE_RANGE);
  };

  const summary = useMemo(() => {
    const activeCount = retainers.filter((r) => r.status === 'ACTIVE').length;
    const capDoneCount = retainers.filter((r) => r.status === 'CAP_COMPLETED').length;
    const monthlyBaseMrr = retainers
      .filter((r) => r.status === 'ACTIVE')
      .reduce((sum, r) => sum + (r.base_monthly_retainer_inr || 0), 0);
    return { activeCount, capDoneCount, monthlyBaseMrr };
  }, [retainers]);

  const nowYM = currentYearMonthIST();

  const renderStatusBadge = (status: ActiveRetainerDoc['status']) => {
    switch (status) {
      case 'ACTIVE':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <CheckCircle2 className="w-3.5 h-3.5" /> Active
          </span>
        );
      case 'AWAITING_M1':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
            <Clock className="w-3.5 h-3.5" /> Awaiting M1
          </span>
        );
      case 'CAP_COMPLETED':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-border">
            <Lock className="w-3.5 h-3.5" /> 12m Cap Done
          </span>
        );
      case 'CLAWBACK_FLAGGED':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-red-50 text-red-700 border border-red-200">
            <AlertTriangle className="w-3.5 h-3.5" /> Clawback Flagged
          </span>
        );
      default:
        return (
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-600">
            {status}
          </span>
        );
    }
  };

  const inspectRetLedger = useMemo(() => {
    if (!inspectRet) return [];
    return ledger
      .filter((l) => l.retainer_id === inspectRet.id)
      .sort((a, b) => a.month_index - b.month_index);
  }, [inspectRet, ledger]);

  return (
    <AppShell
      pageTitle="Active Clients & 12-Month Cap"
      pageSubtitle="Converted retainers, locked commission tiers, and milestone tracking — click any card for details & logs"
      allowedRoles={['partner_admin', 'client_referrer', 'super_admin']}
    >
      {/* Top Rollup Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
        <div className="awf-card p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Active Retained Clients
          </p>
          <p className="text-2xl font-bold font-display text-navy mt-1.5">{summary.activeCount}</p>
          <p className="text-xs text-slate-500 mt-1">
            {summary.activeCount >= 3
              ? 'Tier-2 Co-Sell threshold met (3+ active)'
              : `${3 - summary.activeCount} more needed for Tier-2 (15%)`}
          </p>
        </div>

        <div className="awf-card p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Active Base MRR (Ex-GST)
          </p>
          <p className="text-2xl font-bold font-display text-navy mt-1.5">
            {formatINR(summary.monthlyBaseMrr)}
          </p>
          <p className="text-xs text-slate-500 mt-1">Excludes 18% GST and 3rd-party cloud/API usage</p>
        </div>

        <div className="awf-card p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            12-Month Cap Completed
          </p>
          <p className="text-2xl font-bold font-display text-navy mt-1.5">{summary.capDoneCount}</p>
          <p className="text-xs text-slate-500 mt-1">Accounts finalized at Month 12 (M13+ INR 0)</p>
        </div>
      </div>

      {/* Searchable Multi-Filters + Date Filter */}
      <div className="awf-card p-4 mb-5 space-y-3.5">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Search Retainers
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Client alias, retainer code..."
                className="w-full h-10 pl-9 pr-3 rounded-lg border border-border text-xs sm:text-sm"
              />
            </div>
          </div>

          <SearchableSelect
            label="Retainer Status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={STATUS_OPTIONS}
            clearable
          />

          <SearchableSelect
            label="Contract Tier"
            value={contractFilter}
            onChange={setContractFilter}
            options={CONTRACT_OPTIONS}
            clearable
          />

          <SearchableSelect
            label="Locked Commission Rate"
            value={rateFilter}
            onChange={setRateFilter}
            options={RATE_OPTIONS}
            clearable
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-2 border-t border-border/70">
          <div className="md:col-span-5">
            <DateRangeFilter
              label="Billing Start Date Range"
              value={dateRange}
              onChange={setDateRange}
              compact
            />
          </div>

          <div className="md:col-span-5">
            <SearchableSelect
              label="12-Month Cap Stage"
              value={capFilter}
              onChange={setCapFilter}
              options={CAP_OPTIONS}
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

      {/* Clickable Retainer Cards */}
      {filtered.length === 0 ? (
        <div className="awf-card p-10 text-center">
          <Building2 className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-navy mt-3">No retainers match these filters</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((ret) => {
            const paidMonths = Math.min(12, Math.max(0, ret.months_paid_count || 0));
            const remainingMonths = Math.max(0, 12 - paidMonths);
            const totals = collectedByRetainer.get(ret.id) || {
              baseCollected: paidMonths * (ret.base_monthly_retainer_inr || 0),
              commEarned: 0,
            };
            const inClawbackWindow =
              ret.status === 'CLAWBACK_FLAGGED' ||
              (ret.clawback_until_month && nowYM <= ret.clawback_until_month);

            return (
              <div
                key={ret.id}
                onClick={() => setInspectRet(ret)}
                className="awf-card p-5 space-y-4 hover:border-brand cursor-pointer transition-all"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-500">
                        {ret.retainer_code}
                      </span>
                      {renderStatusBadge(ret.status)}
                      {inClawbackWindow && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                          <ShieldCheck className="w-3 h-3" />
                          Clawback until {ret.clawback_until_month}
                        </span>
                      )}
                    </div>
                    <h2 className="text-base font-bold text-navy mt-1.5">{ret.client_display_name}</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {ret.contract_type === 'STANDARD_35K' ? 'Standard INR 35k Retainer' : 'Enterprise SOW'}{' '}
                      &bull; Band: {ret.client_staff_band.replace(/_/g, ' ')} &bull; Start: {ret.billing_start_month}
                    </p>
                  </div>

                  <div className="text-right">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-brand-soft text-brand-ink text-xs font-bold">
                      <Lock className="w-3.5 h-3.5" />
                      {role === 'client_referrer' || ret.commission_pct_locked === 0
                        ? ret.reward_mode === 'BONUS_P3'
                          ? 'Bonus P3 Module'
                          : `${formatINR(ret.flat_referral_reward_inr || 10000)} Flat Credit`
                        : `${ret.commission_pct_locked}% Locked Rate`}
                    </span>
                    <p className="text-xs text-slate-500 mt-1">
                      Base: {formatINR(ret.base_monthly_retainer_inr)}/mo
                    </p>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-semibold text-navy">
                      Month {paidMonths} / {ret.cap_months || 12} Completed
                    </span>
                    <span className="text-slate-500">
                      {remainingMonths > 0
                        ? `${remainingMonths} eligible months remaining`
                        : 'Cap completed — Month 13+ accrues INR 0'}
                    </span>
                  </div>
                  <div className="grid grid-cols-12 gap-1">
                    {Array.from({ length: 12 }, (_, idx) => (
                      <div
                        key={idx + 1}
                        className={`h-2.5 rounded-sm ${idx + 1 <= paidMonths ? 'bg-brand' : 'bg-slate-200'}`}
                      />
                    ))}
                  </div>
                </div>

                <div className="pt-3 border-t border-border grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <p className="text-slate-500">Collected Base (Ex-GST)</p>
                    <p className="font-bold text-navy mt-0.5">{formatINR(totals.baseCollected)}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Gross Accrued</p>
                    <p className="font-bold text-brand-ink mt-0.5">{formatINR(totals.commEarned)}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Remaining Months</p>
                    <p className="font-bold text-navy mt-0.5">{remainingMonths} / 12</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Details &amp; Logs</p>
                    <p className="font-semibold text-brand mt-0.5">Click card to inspect</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Retainer Details + Monthly Ledger + All Audit Logs Pop-Up */}
      <RecordDetailModal
        open={Boolean(inspectRet)}
        onClose={() => setInspectRet(null)}
        title={inspectRet?.client_display_name || ''}
        subtitle={inspectRet ? `${inspectRet.retainer_code} • Start: ${inspectRet.billing_start_month}` : ''}
        badgeText={inspectRet?.status}
        logTargetDocId={inspectRet?.id}
        fields={
          inspectRet
            ? [
                { label: 'Retainer Code', value: inspectRet.retainer_code, mono: true },
                { label: 'Contract Tier', value: inspectRet.contract_type },
                { label: 'Base Monthly Retainer (Ex-GST)', value: formatINR(inspectRet.base_monthly_retainer_inr) },
                { label: 'Locked Commission %', value: `${inspectRet.commission_pct_locked}%` },
                { label: 'Months Paid / Cap', value: `${inspectRet.months_paid_count} / ${inspectRet.cap_months}` },
                { label: 'Clawback Window Until', value: inspectRet.clawback_until_month },
                { label: 'Created At (IST)', value: formatDateTimeIST(inspectRet.createdAt) },
                { label: 'Last Updated (IST)', value: formatDateTimeIST(inspectRet.updatedAt) },
              ]
            : []
        }
        extraContent={
          inspectRet && (
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Month-by-Month Ledger Breakdown ({inspectRetLedger.length})
              </p>
              {inspectRetLedger.length === 0 ? (
                <p className="text-xs text-slate-500">No monthly payouts logged yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {inspectRetLedger.map((entry) => (
                    <div
                      key={entry.id}
                      className="p-2.5 rounded-lg bg-slate-50 border border-border flex items-center justify-between text-xs"
                    >
                      <span className="font-mono font-semibold text-navy">
                        M{entry.month_index} &bull; {entry.entry_code} ({entry.billing_month})
                      </span>
                      <span className="font-bold text-brand-ink">
                        {formatINR(entry.gross_commission_inr)} ({entry.status})
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        }
      />
    </AppShell>
  );
}
