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
  RotateCcw,
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { SearchableSelect, type SelectOption } from '@/components/ui/SearchableSelect';
import {
  DateRangeFilter,
  EMPTY_DATE_RANGE,
  isEpochInDateRange,
  type DateRangeValue,
} from '@/components/ui/DateRangeFilter';
import { RecordDetailModal } from '@/components/ui/RecordDetailModal';
import { localDb } from '@/lib/db/dexie';
import { daysRemaining, formatDateIST, formatDateTimeIST, formatINR } from '@/lib/utils/format';
import type { DealRegistrationDoc, PartnerOrgDoc } from '@/types/partnerSchema';

const PARTNER_TYPE_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Partner Types' },
  { value: 'COACH', label: 'Business Coaches' },
  { value: 'CA_CFO', label: 'CA / Virtual CFO' },
  { value: 'WORKSPACE_RESELLER', label: 'Workspace Resellers' },
  { value: 'AGENCY', label: 'Agencies' },
  { value: 'CLIENT_REF', label: 'Client Referrers' },
];

const TIER_FILTER_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Tiers' },
  { value: 'TIER1_INTRO_10', label: 'Tier 1 (10%)' },
  { value: 'TIER2_COSELL_15', label: 'Tier 2 (15%)' },
  { value: 'CLIENT_REF_10K', label: 'Client Referrer' },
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
  const [partnerTypeFilter, setPartnerTypeFilter] = useState<string>('ALL');
  const [tierFilter, setTierFilter] = useState<string>('ALL');
  const [verticalFilter, setVerticalFilter] = useState<string>('ALL');
  const [dateRange, setDateRange] = useState<DateRangeValue>(EMPTY_DATE_RANGE);

  const [inspectPartner, setInspectPartner] = useState<PartnerOrgDoc | null>(null);
  const [inspectDeal, setInspectDeal] = useState<DealRegistrationDoc | null>(null);

  const monthOptions: SelectOption[] = useMemo(() => {
    const set = new Set<string>();
    ledger.forEach((l) => {
      if (l.billing_month) set.add(l.billing_month);
    });
    return [
      { value: 'ALL', label: 'All Billing Months' },
      ...Array.from(set)
        .sort()
        .reverse()
        .map((m) => ({ value: m, label: m })),
    ];
  }, [ledger]);

  const verticalOptions: SelectOption[] = useMemo(() => {
    const set = new Set<string>();
    deals.forEach((d) => {
      if (d.industry_vertical) set.add(d.industry_vertical.trim());
    });
    return [
      { value: 'ALL', label: 'All Industry Verticals' },
      ...Array.from(set)
        .sort()
        .map((v) => ({ value: v, label: v })),
    ];
  }, [deals]);

  const scopedPartnerIds = useMemo(() => {
    const byTypeAndTier = new Set(
      partners
        .filter(
          (p) =>
            !p.isDeleted &&
            (partnerTypeFilter === 'ALL' || p.partner_type === partnerTypeFilter) &&
            (tierFilter === 'ALL' || p.current_tier === tierFilter)
        )
        .map((p) => p.id)
    );
    if (verticalFilter === 'ALL') return byTypeAndTier;

    const verticalOrgs = new Set(
      deals
        .filter((d) => d.industry_vertical.trim() === verticalFilter)
        .map((d) => d.partnerOrgId)
    );
    return new Set(Array.from(byTypeAndTier).filter((id) => verticalOrgs.has(id)));
  }, [partners, deals, partnerTypeFilter, tierFilter, verticalFilter]);

  const kpis = useMemo(() => {
    const scopedRetainers = retainers.filter(
      (r) => scopedPartnerIds.has(r.partnerOrgId) && isEpochInDateRange(r.createdAt || r.updatedAt, dateRange)
    );
    const scopedDeals = deals.filter(
      (d) =>
        scopedPartnerIds.has(d.partnerOrgId) &&
        (verticalFilter === 'ALL' || d.industry_vertical.trim() === verticalFilter) &&
        isEpochInDateRange(d.registered_at_ms || d.createdAt, dateRange)
    );
    const scopedLedger = ledger.filter(
      (l) =>
        scopedPartnerIds.has(l.partnerOrgId) &&
        (selectedMonth === 'ALL' || l.billing_month === selectedMonth) &&
        isEpochInDateRange(l.createdAt || l.updatedAt, dateRange)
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
  }, [retainers, deals, ledger, scopedPartnerIds, selectedMonth, verticalFilter, dateRange]);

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
      if (!isEpochInDateRange(d.registered_at_ms || d.createdAt, dateRange)) continue;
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
  }, [partners, retainers, deals, scopedPartnerIds, dateRange]);

  const blendedBreached = kpis.blendedCommPct > 10;

  const resetFilters = () => {
    setSelectedMonth('ALL');
    setPartnerTypeFilter('ALL');
    setTierFilter('ALL');
    setVerticalFilter('ALL');
    setDateRange(EMPTY_DATE_RANGE);
  };

  return (
    <AppShell
      pageTitle="HQ Executive Command"
      pageSubtitle="Partner-sourced MRR, blended commission guardrail (<=10%), and payout liabilities"
      allowedRoles={['super_admin', 'finance_admin', 'partner_ops']}
      headerActions={
        <Link
          href="/hq/approvals"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-brand-ink hover:bg-slate-50 text-xs sm:text-sm font-bold shadow-sm"
        >
          <span>Approvals ({approvals.length})</span>
          <ArrowUpRight className="w-4 h-4" />
        </Link>
      }
    >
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

      {/* Searchable Multi-Filters + Date Range */}
      <div className="awf-card p-4 mb-5 space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <SearchableSelect
            label="Billing Month"
            value={selectedMonth}
            onChange={setSelectedMonth}
            options={monthOptions}
            clearable
            compact
          />
          <SearchableSelect
            label="Partner Type"
            value={partnerTypeFilter}
            onChange={setPartnerTypeFilter}
            options={PARTNER_TYPE_OPTIONS}
            clearable
            compact
          />
          <SearchableSelect
            label="Commission Tier"
            value={tierFilter}
            onChange={setTierFilter}
            options={TIER_FILTER_OPTIONS}
            clearable
            compact
          />
          <SearchableSelect
            label="Industry Vertical"
            value={verticalFilter}
            onChange={setVerticalFilter}
            options={verticalOptions}
            clearable
            compact
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-2 border-t border-border/70">
          <div className="md:col-span-6">
            <DateRangeFilter
              label="Activity Date Range"
              value={dateRange}
              onChange={setDateRange}
              compact
            />
          </div>
          <div className="md:col-span-6 flex justify-end">
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg border border-border bg-surface hover:bg-slate-50 text-xs font-semibold text-slate-600"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset All Filters</span>
            </button>
          </div>
        </div>
      </div>

      {/* Executive KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <div className="awf-card kpi-wave p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Partner-Sourced MRR</span>
            <TrendingUp className="w-4 h-4 text-brand" />
          </div>
          <p className="text-2xl font-bold font-display text-navy mt-2">{formatINR(kpis.partnerMrr)}</p>
          <p className="text-xs text-slate-500 mt-1">
            {kpis.accountsNearCap} accounts in Months 10–12 (upcoming cap)
          </p>
        </div>

        <div className={`awf-card p-5 ${blendedBreached ? 'border-amber-400 bg-amber-50/40' : ''}`}>
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Blended Commission %</span>
            <Percent className={`w-4 h-4 ${blendedBreached ? 'text-amber-600' : 'text-brand'}`} />
          </div>
          <p className={`text-2xl font-bold font-display mt-2 ${blendedBreached ? 'text-amber-800' : 'text-navy'}`}>
            {kpis.blendedCommPct}%
          </p>
          <div className="mt-2 h-2 w-full rounded-full bg-slate-200 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${blendedBreached ? 'bg-amber-500' : 'bg-brand'}`}
              style={{ width: `${Math.min(100, Math.round((kpis.blendedCommPct / 15) * 100))}%` }}
            />
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            Guardrail: &lt;=10% ({formatINR(kpis.totalGrossComm)} / {formatINR(kpis.totalBaseCollected)})
          </p>
        </div>

        <div className="awf-card kpi-wave p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Pending Payout Liability</span>
            <Wallet className="w-4 h-4 text-brand" />
          </div>
          <p className="text-2xl font-bold font-display text-navy mt-2">{formatINR(kpis.pendingLiability)}</p>
          <p className="text-xs text-slate-500 mt-1">Eligible, invoiced &amp; awaiting L1–L3 release</p>
        </div>

        <div className="awf-card p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Deals Expiring &lt;15d</span>
            <Clock className="w-4 h-4 text-errorRed" />
          </div>
          <p className="text-2xl font-bold font-display text-navy mt-2">{kpis.expiringDeals.length}</p>
          <p className="text-xs text-slate-500 mt-1">Requires Ops follow-up or +30d extension review</p>
        </div>
      </div>

      {/* Bottom Split: Clickable Leaderboard + Expiring Deals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 awf-card overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-brand" />
              <h2 className="text-sm font-bold text-navy">Partner Leaderboard (Click for Details &amp; Logs)</h2>
            </div>
            <Link href="/hq/partners" className="text-xs font-semibold text-brand hover:underline">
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
                    <tr
                      key={p.id}
                      onClick={() => setInspectPartner(p)}
                      className="hover:bg-slate-50/90 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4">
                        <p className="text-xs font-bold text-navy">{p.org_name}</p>
                        <p className="text-[11px] text-slate-500">
                          {p.partner_code} &bull; {p.partner_type}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold text-navy">
                        {p.commission_rate_pct > 0 ? `${p.commission_rate_pct}%` : 'Credit'}
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold text-navy">{p.liveActiveClients}</td>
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
                <button
                  type="button"
                  key={d.id}
                  onClick={() => setInspectDeal(d)}
                  className="w-full text-left p-3 rounded-lg border border-red-200 bg-red-50/40 hover:bg-red-50 flex items-center justify-between gap-2 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-navy truncate">{d.company_name}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {d.deal_code} &bull; {d.status.replace(/_/g, ' ')}
                    </p>
                  </div>
                  <span className="shrink-0 px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-700">
                    {daysRemaining(d.lock_expires_at_ms)}d left
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Partner Detail + Logs Modal */}
      <RecordDetailModal
        open={Boolean(inspectPartner)}
        onClose={() => setInspectPartner(null)}
        title={inspectPartner?.org_name || ''}
        subtitle={inspectPartner ? `${inspectPartner.partner_code} • ${inspectPartner.email}` : ''}
        badgeText={inspectPartner?.status}
        logTargetDocId={inspectPartner?.id}
        logPartnerOrgId={inspectPartner?.id}
        fields={
          inspectPartner
            ? [
                { label: 'Partner Code', value: inspectPartner.partner_code, mono: true },
                { label: 'Primary Contact', value: inspectPartner.primary_contact_name },
                { label: 'Phone (+91)', value: inspectPartner.phone_e164, mono: true },
                { label: 'City', value: inspectPartner.city },
                { label: 'Partner Type', value: inspectPartner.partner_type },
                { label: 'Tier & Rate', value: `${inspectPartner.current_tier} (${inspectPartner.commission_rate_pct}%)` },
                { label: 'KYC Status', value: inspectPartner.kyc_status },
                { label: 'Onboarded (IST)', value: formatDateTimeIST(inspectPartner.createdAt) },
              ]
            : []
        }
      />

      {/* Expiring Deal Detail + Logs Modal */}
      <RecordDetailModal
        open={Boolean(inspectDeal)}
        onClose={() => setInspectDeal(null)}
        title={inspectDeal?.company_name || ''}
        subtitle={inspectDeal ? `${inspectDeal.deal_code} • ${inspectDeal.company_domain_norm}` : ''}
        badgeText={inspectDeal?.status}
        logTargetDocId={inspectDeal?.id}
        fields={
          inspectDeal
            ? [
                { label: 'Deal Code', value: inspectDeal.deal_code, mono: true },
                { label: 'Decision Maker', value: `${inspectDeal.decision_maker_name} (${inspectDeal.decision_maker_title})` },
                { label: 'Phone', value: inspectDeal.contact_phone_e164, mono: true },
                { label: 'City & Vertical', value: `${inspectDeal.city} • ${inspectDeal.industry_vertical}` },
                { label: 'Staff Band', value: inspectDeal.staff_count_band.replace(/_/g, ' ') },
                { label: 'Est. Monthly Retainer', value: formatINR(inspectDeal.estimated_monthly_inr) },
                { label: 'Lock Expires (IST)', value: formatDateIST(inspectDeal.lock_expires_at_ms) },
                { label: 'Registered (IST)', value: formatDateTimeIST(inspectDeal.registered_at_ms) },
                { label: 'Warm Intro Proof', value: inspectDeal.warm_intro_proof_note, fullWidth: true },
              ]
            : []
        }
      />
    </AppShell>
  );
}
