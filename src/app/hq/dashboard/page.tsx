'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  TrendingUp,
  Percent,
  Wallet,
  AlertTriangle,
  Clock,
  Award,
  ArrowUpRight,
  Filter,
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { localDb } from '@/lib/db/dexie';
import { daysRemaining, formatINR } from '@/lib/utils/format';
import type { PartnerOrgDoc } from '@/types/partnerSchema';

const PARTNER_TYPES: { value: 'ALL' | PartnerOrgDoc['partner_type']; label: string }[] = [
  { value: 'ALL', label: 'All Partner Types' },
  { value: 'COACH', label: 'Business Coaches' },
  { value: 'CA_CFO', label: 'CA / Virtual CFO' },
  { value: 'WORKSPACE_RESELLER', label: 'Workspace Resellers' },
  { value: 'AGENCY', label: 'Agencies' },
  { value: 'CLIENT_REF', label: 'Client Referrers' },
];

export default function HQDashboardPage() {
  const partners = useLiveQuery(async () => (localDb ? localDb.partners.toArray() : []), [], []);
  const deals = useLiveQuery(
    async () => (localDb ? localDb.deal_registrations.toArray() : []),
    [],
    []
  );
  const retainers = useLiveQuery(
    async () => (localDb ? localDb.active_retainers.toArray() : []),
    [],
    []
  );
  const ledger = useLiveQuery(
    async () => (localDb ? localDb.commission_ledger.toArray() : []),
    [],
    []
  );
  const approvals = useLiveQuery(
    async () => (localDb ? localDb.approval_queue.where('status').equals('PENDING').toArray() : []),
    [],
    []
  );

  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [partnerTypeFilter, setPartnerTypeFilter] =
    useState<'ALL' | PartnerOrgDoc['partner_type']>('ALL');
  const [verticalFilter, setVerticalFilter] = useState<string>('ALL');

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    ledger.forEach((l) => {
      if (l.billing_month) set.add(l.billing_month);
    });
    return Array.from(set).sort().reverse();
  }, [ledger]);

  const availableVerticals = useMemo(() => {
    const set = new Set<string>();
    deals.forEach((d) => {
      if (d.industry_vertical) set.add(d.industry_vertical.trim());
    });
    return Array.from(set).sort();
  }, [deals]);

  const scopedPartnerIds = useMemo(() => {
    const byType = new Set(
      partners
        .filter((p) => partnerTypeFilter === 'ALL' || p.partner_type === partnerTypeFilter)
        .map((p) => p.id)
    );
    if (verticalFilter === 'ALL') return byType;

    const verticalOrgs = new Set(
      deals
        .filter((d) => d.industry_vertical.trim() === verticalFilter)
        .map((d) => d.partnerOrgId)
    );
    return new Set(Array.from(byType).filter((id) => verticalOrgs.has(id)));
  }, [partners, deals, partnerTypeFilter, verticalFilter]);

  const kpis = useMemo(() => {
    const scopedRetainers = retainers.filter((r) => scopedPartnerIds.has(r.partnerOrgId));
    const scopedDeals = deals.filter(
      (d) =>
        scopedPartnerIds.has(d.partnerOrgId) &&
        (verticalFilter === 'ALL' || d.industry_vertical.trim() === verticalFilter)
    );
    const scopedLedger = ledger.filter(
      (l) =>
        scopedPartnerIds.has(l.partnerOrgId) &&
        (selectedMonth === 'ALL' || l.billing_month === selectedMonth)
    );

    const partnerMrr = scopedRetainers
      .filter((r) => r.status === 'ACTIVE')
      .reduce((sum, r) => sum + (r.base_monthly_retainer_inr || 0), 0);

    const totalBaseCollected = scopedLedger
      .filter((l) => l.status !== 'FORFEITED_60D')
      .reduce((sum, l) => sum + (l.client_collected_base_inr || 0), 0);

    const totalGrossComm = scopedLedger
      .filter((l) => l.status !== 'FORFEITED_60D')
      .reduce((sum, l) => sum + (l.gross_commission_inr || 0), 0);

    const blendedCommPct =
      totalBaseCollected > 0 ? Number(((totalGrossComm / totalBaseCollected) * 100).toFixed(2)) : 0;

    const pendingLiability = scopedLedger
      .filter((l) =>
        [
          'CLIENT_PAID_ELIGIBLE',
          'INVOICE_SUBMITTED',
          'L1_OPS_CHECKED',
          'L2_FINANCE_APPROVED',
          'L3_FOUNDER_RELEASED',
        ].includes(l.status)
      )
      .reduce((sum, l) => sum + (l.net_payable_inr || l.gross_commission_inr || 0), 0);

    const expiringDeals = scopedDeals.filter((d) => {
      if (!['APPROVED_LOCKED_90D', 'DISCOVERY', 'DEMO_DONE', 'PROPOSAL_SENT'].includes(d.status)) {
        return false;
      }
      const left = daysRemaining(d.lock_expires_at_ms);
      return left > 0 && left < 15;
    });

    const accountsNearCap = scopedRetainers.filter(
      (r) => r.status === 'ACTIVE' && r.months_paid_count >= 10 && r.months_paid_count <= 12
    ).length;

    return {
      partnerMrr,
      totalBaseCollected,
      totalGrossComm,
      blendedCommPct,
      pendingLiability,
      expiringDeals,
      accountsNearCap,
    };
  }, [retainers, deals, ledger, scopedPartnerIds, selectedMonth, verticalFilter]);

  const leaderboard = useMemo(() => {
    const activeByOrg = new Map<string, number>();
    const mrrByOrg = new Map<string, number>();
    for (const r of retainers) {
      if (r.status === 'ACTIVE') {
        activeByOrg.set(r.partnerOrgId, (activeByOrg.get(r.partnerOrgId) || 0) + 1);
        mrrByOrg.set(
          r.partnerOrgId,
          (mrrByOrg.get(r.partnerOrgId) || 0) + (r.base_monthly_retainer_inr || 0)
        );
      }
    }

    const dealsByOrg = new Map<string, { total: number; won: number }>();
    for (const d of deals) {
      const cur = dealsByOrg.get(d.partnerOrgId) || { total: 0, won: 0 };
      cur.total += 1;
      if (d.status === 'WON_PENDING_M1' || d.status === 'ACTIVE_CLIENT') cur.won += 1;
      dealsByOrg.set(d.partnerOrgId, cur);
    }

    return partners
      .filter((p) => scopedPartnerIds.has(p.id))
      .map((p) => {
        const dStats = dealsByOrg.get(p.id) || { total: 0, won: 0 };
        const winRate = dStats.total > 0 ? Math.round((dStats.won / dStats.total) * 100) : 0;
        return {
          ...p,
          liveActiveClients: activeByOrg.get(p.id) ?? p.active_client_count ?? 0,
          liveMrr: mrrByOrg.get(p.id) || 0,
          totalDeals: dStats.total || p.total_deals_registered || 0,
          winRate,
        };
      })
      .sort((a, b) => b.liveMrr - a.liveMrr || b.liveActiveClients - a.liveActiveClients)
      .slice(0, 10);
  }, [partners, retainers, deals, scopedPartnerIds]);

  const blendedBreached = kpis.blendedCommPct > 10;

  return (
    <AppShell
      pageTitle="HQ Executive Command"
      pageSubtitle="Partner-sourced MRR, blended commission guardrail (<=10%), and payout liabilities"
      allowedRoles={['super_admin', 'finance_admin', 'partner_ops']}
      headerActions={
        <Link
          href="/hq/approvals"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-navy hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold"
        >
          <span>Approvals ({approvals.length})</span>
          <ArrowUpRight className="w-4 h-4" />
        </Link>
      }
    >
      {/* Blended Commission Guardrail Breach Alert (>10%) */}
      {blendedBreached && (
        <div className="mb-5 p-4 rounded-xl bg-amber-50 border border-amber-300 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-bold text-amber-900">
              Blended Commission Guardrail Alert: {kpis.blendedCommPct}% (Target &lt;= 10.0%)
            </p>
            <p className="text-xs text-amber-800 mt-0.5">
              Gross partner commission exceeds 10% of collected base retainer revenue in the
              selected window. Review Tier-2 quarterly compliance and Enterprise SOW rates.
            </p>
          </div>
        </div>
      )}

      {/* Global Filters */}
      <div className="awf-card p-4 mb-5 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
          <Filter className="w-4 h-4 text-brand" />
          <span>Filters:</span>
        </div>

        <select
          value={selectedMonth}
          onChange={(e) => setSelectedMonth(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-border bg-surface text-xs font-medium text-navy"
        >
          <option value="ALL">All Billing Months</option>
          {availableMonths.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>

        <select
          value={partnerTypeFilter}
          onChange={(e) =>
            setPartnerTypeFilter(e.target.value as 'ALL' | PartnerOrgDoc['partner_type'])
          }
          className="px-3 py-1.5 rounded-lg border border-border bg-surface text-xs font-medium text-navy"
        >
          {PARTNER_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>

        <select
          value={verticalFilter}
          onChange={(e) => setVerticalFilter(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-border bg-surface text-xs font-medium text-navy"
        >
          <option value="ALL">All Industry Verticals</option>
          {availableVerticals.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      </div>

      {/* Executive KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <div className="awf-card p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">
              Partner-Sourced MRR
            </span>
            <TrendingUp className="w-4 h-4 text-brand" />
          </div>
          <p className="text-2xl font-bold text-navy mt-2">{formatINR(kpis.partnerMrr)}</p>
          <p className="text-xs text-slate-500 mt-1">
            {kpis.accountsNearCap} accounts in Months 10–12 (upcoming cap)
          </p>
        </div>

        {/* Blended Commission % Gauge Card */}
        <div
          className={`awf-card p-5 ${
            blendedBreached ? 'border-amber-400 bg-amber-50/40' : ''
          }`}
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">
              Blended Commission %
            </span>
            <Percent className={`w-4 h-4 ${blendedBreached ? 'text-amber-600' : 'text-brand'}`} />
          </div>
          <p
            className={`text-2xl font-bold mt-2 ${
              blendedBreached ? 'text-amber-800' : 'text-navy'
            }`}
          >
            {kpis.blendedCommPct}%
          </p>
          <div className="mt-2 h-2 w-full rounded-full bg-slate-200 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${
                blendedBreached ? 'bg-amber-500' : 'bg-brand'
              }`}
              style={{ width: `${Math.min(100, Math.round((kpis.blendedCommPct / 15) * 100))}%` }}
            />
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            Guardrail: &lt;=10% ({formatINR(kpis.totalGrossComm)} /{' '}
            {formatINR(kpis.totalBaseCollected)})
          </p>
        </div>

        <div className="awf-card p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">
              Pending Payout Liability
            </span>
            <Wallet className="w-4 h-4 text-brand" />
          </div>
          <p className="text-2xl font-bold text-navy mt-2">{formatINR(kpis.pendingLiability)}</p>
          <p className="text-xs text-slate-500 mt-1">
            Eligible, invoiced &amp; awaiting L1–L3 release
          </p>
        </div>

        <div className="awf-card p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">
              Deals Expiring &lt;15d
            </span>
            <Clock className="w-4 h-4 text-errorRed" />
          </div>
          <p className="text-2xl font-bold text-navy mt-2">{kpis.expiringDeals.length}</p>
          <p className="text-xs text-slate-500 mt-1">
            Requires Ops follow-up or +30d extension review
          </p>
        </div>
      </div>

      {/* Bottom Split: Partner Leaderboard + Expiring Deals Watchlist */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 awf-card overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-brand" />
              <h2 className="text-sm font-bold text-navy">Partner Leaderboard</h2>
            </div>
            <Link
              href="/hq/partners"
              className="text-xs font-semibold text-brand hover:underline"
            >
              Open Full Directory
            </Link>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Partner</th>
                  <th className="py-3 px-4">Tier</th>
                  <th className="py-3 px-4">Active Clients</th>
                  <th className="py-3 px-4">Win Rate</th>
                  <th className="py-3 px-4">Active MRR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-sm">
                {leaderboard.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-xs text-slate-500">
                      No partner organizations found for selected filters.
                    </td>
                  </tr>
                ) : (
                  leaderboard.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <p className="text-xs font-bold text-navy">{p.org_name}</p>
                        <p className="text-[11px] text-slate-500">
                          {p.partner_code} &bull; {p.partner_type}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold text-navy">
                        {p.commission_rate_pct > 0 ? `${p.commission_rate_pct}%` : 'Credit'}
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold text-navy">
                        {p.liveActiveClients}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {p.winRate}% ({p.totalDeals} deals)
                      </td>
                      <td className="py-3 px-4 text-xs font-bold text-brand-ink">
                        {formatINR(p.liveMrr)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-4 awf-card p-5">
          <h2 className="text-sm font-bold text-navy mb-3">Expiring Locks (&lt;15 Days)</h2>
          {kpis.expiringDeals.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              No active deal locks expiring within 15 days.
            </p>
          ) : (
            <div className="space-y-2.5">
              {kpis.expiringDeals.slice(0, 8).map((d) => (
                <div
                  key={d.id}
                  className="p-3 rounded-lg border border-red-200 bg-red-50/40 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-navy truncate">{d.company_name}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {d.deal_code} &bull; {d.status.replaceAll('_', ' ')}
                    </p>
                  </div>
                  <span className="shrink-0 px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-700">
                    {daysRemaining(d.lock_expires_at_ms)}d left
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
