'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  PlusCircle,
  Building2,
  Briefcase,
  Wallet,
  TrendingUp,
  Award,
  Copy,
  Check,
  AlertTriangle,
  SlidersHorizontal,
  Gift,
  ArrowUpRight,
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { useAuth } from '@/context/AuthContext';
import { localDb } from '@/lib/db/dexie';
import { formatINR } from '@/lib/utils/format';

export default function PartnerDashboardPage() {
  const { role, partnerOrgId } = useAuth();

  const partnerOrg = useLiveQuery(
    async () => (localDb && partnerOrgId ? localDb.partners.get(partnerOrgId) : undefined),
    [partnerOrgId]
  );

  const deals = useLiveQuery(
    async () =>
      localDb && partnerOrgId
        ? localDb.deal_registrations.where('partnerOrgId').equals(partnerOrgId).toArray()
        : [],
    [partnerOrgId],
    []
  );

  const retainers = useLiveQuery(
    async () =>
      localDb && partnerOrgId && role !== 'partner_member'
        ? localDb.active_retainers.where('partnerOrgId').equals(partnerOrgId).toArray()
        : [],
    [partnerOrgId, role],
    []
  );

  const ledger = useLiveQuery(
    async () =>
      localDb && partnerOrgId && role !== 'partner_member'
        ? localDb.commission_ledger.where('partnerOrgId').equals(partnerOrgId).toArray()
        : [],
    [partnerOrgId, role],
    []
  );

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [simClients, setSimClients] = useState(3);
  const [simAvgRetainer, setSimAvgRetainer] = useState(35000);

  const isMember = role === 'partner_member';
  const isReferrer = role === 'client_referrer';

  const stats = useMemo(() => {
    const activeClients = retainers.filter((r) => r.status === 'ACTIVE').length;
    const lockedDeals = deals.filter((d) =>
      ['APPROVED_LOCKED_90D', 'DISCOVERY', 'DEMO_DONE', 'PROPOSAL_SENT', 'WON_PENDING_M1'].includes(
        d.status
      )
    ).length;
    const conflictDeals = deals.filter((d) => d.status === 'CONFLICT_HOLD').length;
    const eligiblePayout = ledger
      .filter((l) => l.status === 'CLIENT_PAID_ELIGIBLE')
      .reduce((sum, l) => sum + (l.gross_commission_inr || 0), 0);
    const totalEarned = ledger
      .filter((l) => l.status !== 'FORFEITED_60D')
      .reduce((sum, l) => sum + (l.gross_commission_inr || 0), 0);

    const creditEntries = ledger.filter((l) => l.entry_type === 'CLIENT_REF_CREDIT');
    const bonusP3Count = ledger.filter((l) => l.entry_type === 'BONUS_P3').length;
    const creditBalance = creditEntries.reduce((sum, l) => sum + (l.gross_commission_inr || 0), 0);

    return {
      activeClients,
      lockedDeals,
      conflictDeals,
      eligiblePayout,
      totalEarned,
      creditBalance,
      bonusP3Count,
    };
  }, [deals, retainers, ledger]);

  // Last 6 billing months bar chart data
  const monthlyBars = useMemo(() => {
    const map = new Map<string, number>();
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      map.set(key, 0);
    }
    for (const row of ledger) {
      if (row.status !== 'FORFEITED_60D' && map.has(row.billing_month)) {
        map.set(row.billing_month, (map.get(row.billing_month) || 0) + row.gross_commission_inr);
      }
    }
    const entries = Array.from(map.entries()).map(([month, amount]) => ({
      month,
      label: new Intl.DateTimeFormat('en-IN', { month: 'short' }).format(
        new Date(`${month}-01T00:00:00`)
      ),
      amount,
    }));
    const maxVal = Math.max(10000, ...entries.map((e) => e.amount));
    return { entries, maxVal };
  }, [ledger]);

  // Commission Forecast Simulator math (10% Tier 1 vs 15% Tier 2 at >=3 clients, 12-month cap)
  const simRate = simClients >= 3 ? 15 : 10;
  const simMonthly = Math.round(simClients * simAvgRetainer * (simRate / 100));
  const simQuarterly = simMonthly * 3;
  const simAnnualCap = simMonthly * 12;

  const partnerCode = partnerOrg?.partner_code || 'AWF-PTR-001';
  const mainRefLink = `https://autoworkflow.in/?ref=${partnerCode}`;
  const demoRefLink = `https://demo.autoworkflow.tech/?ref=${partnerCode}`;

  const copyLink = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const activeClientProgress = Math.min(3, stats.activeClients);
  const remainingForTier2 = Math.max(0, 3 - stats.activeClients);

  return (
    <AppShell
      pageTitle="Partner Overview"
      pageSubtitle={
        partnerOrg
          ? `${partnerOrg.org_name} (${partnerOrg.partner_code}) • ${
              partnerOrg.current_tier === 'TIER2_COSELL_15'
                ? 'Tier 2 Co-Sell (15%)'
                : partnerOrg.current_tier === 'CLIENT_REF_10K'
                  ? 'Client Referrer (INR 10k / P3)'
                  : 'Tier 1 Introducer (10%)'
            }`
          : 'AUTOWORKFLOW Partner Workspace'
      }
      allowedRoles={['partner_admin', 'partner_member', 'client_referrer', 'super_admin']}
      headerActions={
        <Link
          href="/portal/deals/new"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs sm:text-sm font-semibold transition-colors"
        >
          <PlusCircle className="w-4 h-4" />
          <span className="hidden sm:inline">Register Deal</span>
        </Link>
      }
    >
      {/* Payout Freeze Alert Banner (Anti-Fraud Bank Change Rule) */}
      {partnerOrg?.payout_freeze && (
        <div className="mb-5 p-4 rounded-xl bg-amber-50 border border-amber-300 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-bold text-amber-900">
              Payout Freeze Active — Bank Re-Verification Pending
            </p>
            <p className="text-xs text-amber-800 mt-0.5">
              Your recent banking update placed disbursements on temporary hold until Finance CA
              completes L2 verification. Deal registrations continue unaffected.
            </p>
          </div>
        </div>
      )}

      {/* Client Referrer Simplified Credit Balance & Bonus P3 View */}
      {isReferrer ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          <div className="awf-card p-5">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-semibold uppercase tracking-wider">
                Invoice Credit Earned
              </span>
              <Gift className="w-4 h-4 text-brand" />
            </div>
            <p className="text-2xl font-bold text-navy mt-2">{formatINR(stats.creditBalance)}</p>
            <p className="text-xs text-slate-500 mt-1">
              INR 10,000 flat credit on Month 2 after referred client pays Month 1
            </p>
          </div>

          <div className="awf-card p-5">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-semibold uppercase tracking-wider">
                Bonus P3 Modules
              </span>
              <Award className="w-4 h-4 text-brand" />
            </div>
            <p className="text-2xl font-bold text-navy mt-2">{stats.bonusP3Count}</p>
            <p className="text-xs text-slate-500 mt-1">
              Complimentary Priority-3 workflow automation entitlements
            </p>
          </div>

          <div className="awf-card p-5">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-semibold uppercase tracking-wider">
                Warm Introductions
              </span>
              <Briefcase className="w-4 h-4 text-brand" />
            </div>
            <p className="text-2xl font-bold text-navy mt-2">{deals.length}</p>
            <p className="text-xs text-slate-500 mt-1">
              {stats.lockedDeals} currently locked in active pipeline
            </p>
          </div>
        </div>
      ) : (
        /* Partner Admin & Member KPI Row (Member sees zero INR financial figures) */
        <div
          className={`grid grid-cols-1 sm:grid-cols-2 ${
            isMember ? 'lg:grid-cols-2' : 'lg:grid-cols-4'
          } gap-4 mb-6`}
        >
          <div className="awf-card p-5">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-semibold uppercase tracking-wider">
                {isMember ? 'My Submitted Deals' : 'Active Clients'}
              </span>
              <Building2 className="w-4 h-4 text-brand" />
            </div>
            <p className="text-2xl font-bold text-navy mt-2">
              {isMember ? deals.length : stats.activeClients}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {isMember
                ? 'Opportunities registered under your profile'
                : 'Converted retainers inside 12-month cap'}
            </p>
          </div>

          <div className="awf-card p-5">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-semibold uppercase tracking-wider">Locked Deals</span>
              <Briefcase className="w-4 h-4 text-brand" />
            </div>
            <p className="text-2xl font-bold text-navy mt-2">{stats.lockedDeals}</p>
            <p className="text-xs text-slate-500 mt-1">
              {stats.conflictDeals > 0
                ? `${stats.conflictDeals} in conflict arbitration`
                : 'Protected by 90-day server lock'}
            </p>
          </div>

          {!isMember && (
            <>
              <div className="awf-card p-5">
                <div className="flex items-center justify-between text-slate-500">
                  <span className="text-xs font-semibold uppercase tracking-wider">
                    Eligible Payout
                  </span>
                  <Wallet className="w-4 h-4 text-brand" />
                </div>
                <p className="text-2xl font-bold text-navy mt-2">
                  {formatINR(stats.eligiblePayout)}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Ready to invoice (60-day submission window)
                </p>
              </div>

              <div className="awf-card p-5">
                <div className="flex items-center justify-between text-slate-500">
                  <span className="text-xs font-semibold uppercase tracking-wider">
                    Total Earned (Ex-GST)
                  </span>
                  <TrendingUp className="w-4 h-4 text-brand" />
                </div>
                <p className="text-2xl font-bold text-navy mt-2">{formatINR(stats.totalEarned)}</p>
                <p className="text-xs text-slate-500 mt-1">
                  Calculated on collected base retainers only
                </p>
              </div>
            </>
          )}
        </div>
      )}

      {/* Main Analytics + Tier-2 Upgrade Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 mb-6">
        {/* Monthly Earnings Bar Chart (Hidden for partner_member) */}
        {!isMember && (
          <div className="lg:col-span-7 awf-card p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-sm font-bold text-navy">Monthly Earnings (Last 6 Months)</h2>
                <p className="text-xs text-slate-500">
                  Gross recurring commissions accrued ex-GST
                </p>
              </div>
              <Link
                href="/portal/payouts"
                className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline"
              >
                <span>Open Ledger</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="h-48 flex items-end justify-between gap-3 pt-4">
              {monthlyBars.entries.map((bar) => {
                const heightPct = Math.max(6, Math.round((bar.amount / monthlyBars.maxVal) * 100));
                return (
                  <div key={bar.month} className="flex-1 flex flex-col items-center gap-2 h-full">
                    <div className="w-full flex-1 flex flex-col justify-end items-center">
                      <span className="text-[11px] font-semibold text-slate-600 mb-1">
                        {bar.amount > 0 ? formatINR(bar.amount) : '—'}
                      </span>
                      <div
                        className="w-full max-w-[44px] rounded-t-md bg-brand/85 hover:bg-brand transition-all"
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <span className="text-xs font-medium text-slate-500">{bar.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Tier-2 Upgrade Tracker & Attributed Referral Links */}
        <div className={`${isMember ? 'lg:col-span-12' : 'lg:col-span-5'} space-y-5`}>
          {!isMember && !isReferrer && (
            <div className="awf-card p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-navy">Tier-2 Co-Sell Upgrade Tracker</h2>
                <span className="px-2.5 py-0.5 rounded-full bg-brand-soft text-brand-ink text-xs font-semibold">
                  {activeClientProgress} / 3 Active
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-1.5">
                {remainingForTier2 === 0
                  ? 'Qualified for Tier 2 (15% recurring commission for 12 months). Audited quarterly.'
                  : `${remainingForTier2} more active retained ${
                      remainingForTier2 === 1 ? 'client' : 'clients'
                    } unlocks 15% recurring commission (INR 5,250/mo on standard retainers).`}
              </p>

              <div className="mt-4 grid grid-cols-3 gap-2">
                {[1, 2, 3].map((slot) => (
                  <div
                    key={slot}
                    className={`h-2.5 rounded-full ${
                      slot <= activeClientProgress ? 'bg-brand' : 'bg-slate-200'
                    }`}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Attributed Referral Links */}
          <div className="awf-card p-5">
            <h2 className="text-sm font-bold text-navy">Attributed Partner Links</h2>
            <p className="text-xs text-slate-500 mt-1">
              Inbound demo requests via these links auto-tag your partner code ({partnerCode}).
            </p>

            <div className="mt-3.5 space-y-2.5">
              {[
                { key: 'main', label: 'Main Website Link', url: mainRefLink },
                { key: 'demo', label: 'Live Demo Sandbox Link', url: demoRefLink },
              ].map((item) => (
                <div
                  key={item.key}
                  className="p-2.5 rounded-lg bg-slate-50 border border-border flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-slate-500">{item.label}</p>
                    <p className="text-xs font-mono text-navy truncate">{item.url}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyLink(item.key, item.url)}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border bg-surface hover:bg-slate-100 text-xs font-medium text-navy"
                  >
                    {copiedKey === item.key ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-brand" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* In-Portal Commission Forecast Simulator (Partner Admin & Super Admin) */}
      {!isMember && !isReferrer && (
        <div className="awf-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-brand" />
              <h2 className="text-sm font-bold text-navy">Commission Forecast Simulator</h2>
            </div>
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-brand-soft text-brand-ink">
              Active Tier Model: {simRate}% Recurring (12-Month Cap)
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-6 space-y-4">
              <div>
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-1.5">
                  <span>Active Retained Clients</span>
                  <span className="text-brand">{simClients} clients</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={12}
                  step={1}
                  value={simClients}
                  onChange={(e) => setSimClients(Number(e.target.value))}
                  className="w-full accent-[var(--brand-primary)]"
                />
                <div className="flex justify-between text-[11px] text-slate-400 mt-1">
                  <span>1 (10% Tier 1)</span>
                  <span>3+ (Unlocks 15% Tier 2)</span>
                  <span>12 clients</span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-1.5">
                  <span>Average Base Retainer (Ex-GST)</span>
                  <span className="text-navy">{formatINR(simAvgRetainer)} / mo</span>
                </div>
                <input
                  type="range"
                  min={35000}
                  max={150000}
                  step={5000}
                  value={simAvgRetainer}
                  onChange={(e) => setSimAvgRetainer(Number(e.target.value))}
                  className="w-full accent-[var(--brand-primary)]"
                />
              </div>
            </div>

            <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-4 rounded-xl bg-slate-50 border border-border">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Projected Monthly
                </p>
                <p className="text-lg font-bold text-navy mt-1">{formatINR(simMonthly)}</p>
              </div>
              <div className="p-4 rounded-xl bg-slate-50 border border-border">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Projected Quarterly
                </p>
                <p className="text-lg font-bold text-navy mt-1">{formatINR(simQuarterly)}</p>
              </div>
              <div className="p-4 rounded-xl bg-brand-soft/60 border border-brand/25">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-ink">
                  12-Month Cap Value
                </p>
                <p className="text-lg font-bold text-brand-ink mt-1">{formatINR(simAnnualCap)}</p>
              </div>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
