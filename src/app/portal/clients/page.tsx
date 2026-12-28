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
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { useAuth } from '@/context/AuthContext';
import { localDb } from '@/lib/db/dexie';
import { formatINR } from '@/lib/utils/format';
import type { ActiveRetainerDoc } from '@/types/partnerSchema';

type StatusFilter = 'ALL' | 'ACTIVE' | 'AWAITING_M1' | 'CAP_COMPLETED' | 'CLAWBACK_FLAGGED';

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
  const { role, partnerOrgId } = useAuth();
  const [filter, setFilter] = useState<StatusFilter>('ALL');

  const retainers = useLiveQuery(
    async () =>
      localDb && partnerOrgId
        ? localDb.active_retainers
            .where('partnerOrgId')
            .equals(partnerOrgId)
            .reverse()
            .sortBy('updatedAt')
        : [],
    [partnerOrgId],
    []
  );

  const ledger = useLiveQuery(
    async () =>
      localDb && partnerOrgId
        ? localDb.commission_ledger.where('partnerOrgId').equals(partnerOrgId).toArray()
        : [],
    [partnerOrgId],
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
    if (filter === 'ALL') return retainers;
    return retainers.filter((r) => r.status === filter);
  }, [retainers, filter]);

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
            <CheckCircle2 className="w-3.5 h-3.5" />
            Active
          </span>
        );
      case 'AWAITING_M1':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
            <Clock className="w-3.5 h-3.5" />
            Awaiting M1 Payment
          </span>
        );
      case 'CAP_COMPLETED':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-border">
            <Lock className="w-3.5 h-3.5" />
            12m Cap Completed (M13+ INR 0)
          </span>
        );
      case 'CLAWBACK_FLAGGED':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-red-50 text-red-700 border border-red-200">
            <AlertTriangle className="w-3.5 h-3.5" />
            Clawback Flagged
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

  return (
    <AppShell
      pageTitle="Active Clients & 12-Month Cap"
      pageSubtitle="Converted retainers, locked commission tiers, and milestone tracking (client contact details masked)"
      allowedRoles={['partner_admin', 'client_referrer', 'super_admin']}
    >
      {/* Top Rollup Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
        <div className="awf-card p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Active Retained Clients
          </p>
          <p className="text-2xl font-bold text-navy mt-1.5">{summary.activeCount}</p>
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
          <p className="text-2xl font-bold text-navy mt-1.5">
            {formatINR(summary.monthlyBaseMrr)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Excludes 18% GST and 3rd-party cloud/API usage
          </p>
        </div>

        <div className="awf-card p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            12-Month Cap Completed
          </p>
          <p className="text-2xl font-bold text-navy mt-1.5">{summary.capDoneCount}</p>
          <p className="text-xs text-slate-500 mt-1">
            Accounts finalized at Month 12 (zero perpetual annuity)
          </p>
        </div>
      </div>

      {/* Status Filter Pills */}
      <div className="flex flex-wrap gap-2 mb-5">
        {(
          [
            { id: 'ALL', label: 'All Retainers' },
            { id: 'ACTIVE', label: 'Active' },
            { id: 'AWAITING_M1', label: 'Awaiting M1' },
            { id: 'CAP_COMPLETED', label: 'Cap Completed' },
            { id: 'CLAWBACK_FLAGGED', label: 'Clawback Flagged' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
              filter === tab.id
                ? 'bg-brand text-white border-brand'
                : 'bg-surface text-slate-600 border-border hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Retainer Cards */}
      {filtered.length === 0 ? (
        <div className="awf-card p-10 text-center">
          <Building2 className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-navy mt-3">No retainers in this view</p>
          <p className="text-xs text-slate-500 mt-1">
            Converted deals appear here automatically once marked WON_PENDING_M1 by HQ.
          </p>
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
              <div key={ret.id} className="awf-card p-5 space-y-4">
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
                          Clawback Window: until {ret.clawback_until_month}
                        </span>
                      )}
                    </div>
                    <h2 className="text-base font-bold text-navy mt-1.5">
                      {ret.client_display_name}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {ret.contract_type === 'STANDARD_35K'
                        ? 'Standard LLP Retainer (INR 35,000/mo ex-GST)'
                        : 'Enterprise SOW Contract'}{' '}
                      &bull; Band: {ret.client_staff_band.replaceAll('_', ' ')} &bull; Billing
                      Start: {ret.billing_start_month}
                    </p>
                  </div>

                  {/* Locked Commission Rate Badge */}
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

                {/* Interactive Month X / 12 Milestone Bar */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-semibold text-navy">
                      Month {paidMonths} / {ret.cap_months || 12} Completed
                    </span>
                    <span className="text-slate-500">
                      {remainingMonths > 0
                        ? `${remainingMonths} eligible ${
                            remainingMonths === 1 ? 'month' : 'months'
                          } remaining`
                        : 'Commission cap reached — Month 13+ accrues INR 0'}
                    </span>
                  </div>
                  <div className="grid grid-cols-12 gap-1">
                    {Array.from({ length: 12 }, (_, idx) => {
                      const monthNum = idx + 1;
                      const filled = monthNum <= paidMonths;
                      return (
                        <div
                          key={monthNum}
                          title={`Month ${monthNum}: ${filled ? 'Paid' : 'Pending'}`}
                          className={`h-2.5 rounded-sm transition-colors ${
                            filled ? 'bg-brand' : 'bg-slate-200'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>

                {/* Collected Revenue & Earnings Footer */}
                <div className="pt-3 border-t border-border grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <p className="text-slate-500">Collected Base (Ex-GST)</p>
                    <p className="font-bold text-navy mt-0.5">{formatINR(totals.baseCollected)}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Gross Accrued</p>
                    <p className="font-bold text-brand-ink mt-0.5">
                      {formatINR(totals.commEarned)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Remaining Months</p>
                    <p className="font-bold text-navy mt-0.5">{remainingMonths} / 12</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Privacy Guard</p>
                    <p className="font-medium text-slate-600 mt-0.5">Direct PII Masked</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}
