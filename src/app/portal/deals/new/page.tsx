'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  Send,
  RotateCcw,
  CloudOff,
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { useAuth } from '@/context/AuthContext';
import { localDb } from '@/lib/db/dexie';
import {
  checkLocalDuplicate,
  submitDealOptimistic,
  type LocalDuplicateResult,
} from '@/lib/db/syncEngine';
import {
  formatPhoneE164,
  generateBusinessCode,
  normalizeDomain,
} from '@/lib/utils/lockKey';
import type { StaffCountBand } from '@/types/partnerSchema';

const DRAFT_KEY = 'deal_new_draft';

const STAFF_BANDS: { value: StaffCountBand; label: string }[] = [
  { value: 'UNDER_25', label: '< 25 Staff' },
  { value: '25_TO_49', label: '25–49' },
  { value: '50_TO_150', label: '50–150 (ICP)' },
  { value: '151_TO_350', label: '151–350 (ICP)' },
  { value: '351_TO_500', label: '351–500 (SOW)' },
  { value: '500_PLUS', label: '500+ (Enterprise)' },
];

const PAIN_MODULES = [
  'PURCHASE',
  'REPAIR',
  'O2D',
  'INVENTORY',
  'ATTENDANCE',
  'LEADS',
  'FINANCE_OPS',
];

interface DealFormState {
  company_name: string;
  company_domain_raw: string;
  industry_vertical: string;
  city: string;
  decision_maker_name: string;
  decision_maker_title: string;
  contact_phone_raw: string;
  contact_email: string;
  staff_count_band: StaffCountBand;
  primary_pain_modules: string[];
  estimated_monthly_inr: number;
  partner_role_mode: 'INTRO_ONLY' | 'CO_SELL';
  warm_intro_proof_note: string;
}

const INITIAL_FORM: DealFormState = {
  company_name: '',
  company_domain_raw: '',
  industry_vertical: '',
  city: '',
  decision_maker_name: '',
  decision_maker_title: '',
  contact_phone_raw: '',
  contact_email: '',
  staff_count_band: '50_TO_150',
  primary_pain_modules: ['O2D'],
  estimated_monthly_inr: 35000,
  partner_role_mode: 'INTRO_ONLY',
  warm_intro_proof_note: '',
};

export default function RegisterDealPage() {
  const router = useRouter();
  const { user, role, partnerOrgId } = useAuth();

  const partnerOrg = useLiveQuery(
    async () => (localDb && partnerOrgId ? localDb.partners.get(partnerOrgId) : undefined),
    [partnerOrgId]
  );

  const [form, setForm] = useState<DealFormState>(INITIAL_FORM);
  const [dupCheck, setDupCheck] = useState<LocalDuplicateResult>({ hasMatch: false });
  const [draftRestored, setDraftRestored] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resultBanner, setResultBanner] = useState<{
    dealCode: string;
    conflict: boolean;
    offlineQueued: boolean;
  } | null>(null);

  // Restore saved offline draft from Dexie on mount
  useEffect(() => {
    if (!localDb) return;
    localDb.drafts.get(DRAFT_KEY).then((saved) => {
      if (saved?.data) {
        setForm({ ...INITIAL_FORM, ...(saved.data as Partial<DealFormState>) });
        setDraftRestored(true);
      }
    });
  }, []);

  // Instant (<2ms) local IndexedDB duplicate check on domain or phone input
  useEffect(() => {
    const dom = normalizeDomain(form.company_domain_raw);
    const e164 = formatPhoneE164(form.contact_phone_raw);
    if (!dom && e164.length < 12) {
      setDupCheck({ hasMatch: false });
      return;
    }
    let cancelled = false;
    checkLocalDuplicate(dom, e164).then((res) => {
      if (!cancelled) setDupCheck(res);
    });
    return () => {
      cancelled = true;
    };
  }, [form.company_domain_raw, form.contact_phone_raw]);

  const persistDraftOnBlur = () => {
    if (!localDb) return;
    void localDb.drafts.put({
      key: DRAFT_KEY,
      data: form as unknown as Record<string, unknown>,
      updatedAt: Date.now(),
    });
  };

  const clearDraft = async () => {
    setForm(INITIAL_FORM);
    setDraftRestored(false);
    setDupCheck({ hasMatch: false });
    if (localDb) {
      await localDb.drafts.delete(DRAFT_KEY);
    }
  };

  const togglePainModule = (mod: string) => {
    setForm((prev) => {
      const exists = prev.primary_pain_modules.includes(mod);
      const next = exists
        ? prev.primary_pain_modules.filter((m) => m !== mod)
        : [...prev.primary_pain_modules, mod];
      return { ...prev, primary_pain_modules: next };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setResultBanner(null);

    if (!user || !role || !partnerOrgId) {
      setErrorMsg('Active partner session required.');
      return;
    }

    const phoneE164 = formatPhoneE164(form.contact_phone_raw);
    if (!/^\+91\d{10}$/.test(phoneE164)) {
      setErrorMsg('Enter a valid 10-digit Indian mobile number for the decision maker.');
      return;
    }

    if (form.primary_pain_modules.length === 0) {
      setErrorMsg('Select at least one primary workflow pain module.');
      return;
    }

    setSubmitting(true);
    try {
      const dealId = `deal_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const dealCode = generateBusinessCode('DEAL');
      const tierPct: 0 | 10 | 15 =
        partnerOrg?.commission_rate_pct ?? (role === 'client_referrer' ? 0 : 10);

      const res = await submitDealOptimistic(
        {
          id: dealId,
          module: 'deal_registrations',
          branchId: partnerOrgId,
          deal_code: dealCode,
          partnerOrgId,
          submitted_by_uid: user.uid,
          company_name: form.company_name.trim(),
          company_domain_norm: form.company_domain_raw.trim(),
          industry_vertical: form.industry_vertical.trim(),
          city: form.city.trim(),
          decision_maker_name: form.decision_maker_name.trim(),
          decision_maker_title: form.decision_maker_title.trim(),
          contact_phone_e164: phoneE164,
          contact_email: form.contact_email.trim() || undefined,
          staff_count_band: form.staff_count_band,
          primary_pain_modules: form.primary_pain_modules,
          estimated_monthly_inr: Number(form.estimated_monthly_inr) || 35000,
          partner_role_mode: form.partner_role_mode,
          tier_snapshot_pct: tierPct,
          warm_intro_proof_note: form.warm_intro_proof_note.trim(),
          extension_used: false,
          status: 'SUBMITTED',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          createdBy: user.uid,
          isDeleted: false,
        },
        role
      );

      if (localDb) {
        await localDb.drafts.delete(DRAFT_KEY);
      }

      setResultBanner({
        dealCode: res.deal.deal_code,
        conflict: res.conflictDetected,
        offlineQueued: !res.syncedImmediately,
      });
      setForm(INITIAL_FORM);
      setDraftRestored(false);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to register deal.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell
      pageTitle="Register New Deal"
      pageSubtitle="Atomic First-to-Register 90-Day Lock • Auto-saves draft offline"
      allowedRoles={['partner_admin', 'partner_member', 'client_referrer', 'super_admin']}
    >
      <div className="max-w-3xl mx-auto">
        {draftRestored && (
          <div className="mb-4 px-4 py-2.5 rounded-lg bg-slate-100 border border-border flex items-center justify-between gap-3 text-xs text-slate-700">
            <span>Restored unsaved offline draft from IndexedDB.</span>
            <button
              type="button"
              onClick={clearDraft}
              className="inline-flex items-center gap-1 font-semibold text-slate-600 hover:text-navy"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear Draft</span>
            </button>
          </div>
        )}

        {resultBanner && (
          <div
            className={`mb-5 p-4 rounded-xl border flex items-start justify-between gap-3 ${
              resultBanner.conflict
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            <div className="flex items-start gap-3">
              {resultBanner.conflict ? (
                <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-amber-700" />
              ) : resultBanner.offlineQueued ? (
                <CloudOff className="w-5 h-5 shrink-0 mt-0.5 text-emerald-700" />
              ) : (
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-700" />
              )}
              <div>
                <p className="text-sm font-bold">
                  {resultBanner.conflict
                    ? `${resultBanner.dealCode} routed to CONFLICT_HOLD`
                    : resultBanner.offlineQueued
                      ? `${resultBanner.dealCode} saved offline (0ms IndexedDB)`
                      : `${resultBanner.dealCode} submitted & locked`}
                </p>
                <p className="text-xs mt-0.5">
                  {resultBanner.conflict
                    ? 'A matching domain or phone number already has an active lock. HQ Partner Ops has received a side-by-side arbitration ticket.'
                    : resultBanner.offlineQueued
                      ? 'Queued in Dexie outbox. It will sync automatically as soon as your network reconnects.'
                      : 'Atomic lock registered for 90 calendar days. Track status inside Pipeline & Locks.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => router.push('/portal/deals')}
              className="shrink-0 px-3 py-1.5 rounded-lg bg-surface border border-border text-xs font-semibold text-navy hover:bg-slate-50"
            >
              View Pipeline
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="mb-4 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Instant Local Duplicate Check Banner (<2ms Dexie lookup) */}
        {dupCheck.hasMatch && (
          <div className="mb-4 p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <div>
              <p className="font-bold">
                Potential Duplicate Detected ({dupCheck.matchedBy === 'DOMAIN' ? 'Corporate Domain' : 'Phone Number'})
              </p>
              <p className="mt-0.5">
                Existing active record found locally: <strong>{dupCheck.existingDealCode}</strong> (
                {dupCheck.existingCompany}). Submitting this deal will route it to{' '}
                <strong>CONFLICT_HOLD</strong> for HQ arbitration.
              </p>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="awf-card p-5 lg:p-7 space-y-6">
          {/* Company Details */}
          <div>
            <h2 className="text-sm font-bold text-navy pb-2 border-b border-border">
              1. Prospective Organization
            </h2>
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Company Name *
                </label>
                <input
                  type="text"
                  required
                  value={form.company_name}
                  onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                  onBlur={persistDraftOnBlur}
                  placeholder="e.g., Apex Precision Components LLP"
                  className="w-full px-3 py-2.5 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Corporate Domain / Website *
                </label>
                <input
                  type="text"
                  required
                  value={form.company_domain_raw}
                  onChange={(e) => setForm({ ...form, company_domain_raw: e.target.value })}
                  onBlur={persistDraftOnBlur}
                  placeholder="apexprecision.in"
                  className="w-full px-3 py-2.5 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Industry Vertical *
                </label>
                <input
                  type="text"
                  required
                  value={form.industry_vertical}
                  onChange={(e) => setForm({ ...form, industry_vertical: e.target.value })}
                  onBlur={persistDraftOnBlur}
                  placeholder="e.g., Manufacturing, Jewellery, Distribution"
                  className="w-full px-3 py-2.5 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">City *</label>
                <input
                  type="text"
                  required
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  onBlur={persistDraftOnBlur}
                  placeholder="e.g., Mumbai, Delhi NCR, Bengaluru"
                  className="w-full px-3 py-2.5 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
              </div>
            </div>
          </div>

          {/* Decision Maker */}
          <div>
            <h2 className="text-sm font-bold text-navy pb-2 border-b border-border">
              2. Decision Maker Contact
            </h2>
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={form.decision_maker_name}
                  onChange={(e) => setForm({ ...form, decision_maker_name: e.target.value })}
                  onBlur={persistDraftOnBlur}
                  placeholder="e.g., Rajesh Mehta"
                  className="w-full px-3 py-2.5 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Designation / Title *
                </label>
                <input
                  type="text"
                  required
                  value={form.decision_maker_title}
                  onChange={(e) => setForm({ ...form, decision_maker_title: e.target.value })}
                  onBlur={persistDraftOnBlur}
                  placeholder="e.g., Managing Partner / Director"
                  className="w-full px-3 py-2.5 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Mobile Number (Auto-formatted to +91 E.164) *
                </label>
                <input
                  type="tel"
                  required
                  value={form.contact_phone_raw}
                  onChange={(e) => setForm({ ...form, contact_phone_raw: e.target.value })}
                  onBlur={persistDraftOnBlur}
                  placeholder="9876543210"
                  className="w-full px-3 py-2.5 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Work Email (Optional)
                </label>
                <input
                  type="email"
                  value={form.contact_email}
                  onChange={(e) => setForm({ ...form, contact_email: e.target.value })}
                  onBlur={persistDraftOnBlur}
                  placeholder="rajesh@apexprecision.in"
                  className="w-full px-3 py-2.5 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
              </div>
            </div>
          </div>

          {/* Qualification & Pain Modules */}
          <div>
            <h2 className="text-sm font-bold text-navy pb-2 border-b border-border">
              3. Staff Size Band &amp; Workflow Scope
            </h2>

            <div className="mt-4">
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Organization Staff Count *
              </label>
              <div className="flex flex-wrap gap-2">
                {STAFF_BANDS.map((band) => {
                  const selected = form.staff_count_band === band.value;
                  return (
                    <button
                      key={band.value}
                      type="button"
                      onClick={() => {
                        setForm({
                          ...form,
                          staff_count_band: band.value,
                          estimated_monthly_inr:
                            band.value === '351_TO_500' || band.value === '500_PLUS'
                              ? 75000
                              : 35000,
                        });
                      }}
                      className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                        selected
                          ? 'bg-brand text-white border-brand'
                          : 'bg-surface text-slate-700 border-border hover:bg-slate-50'
                      }`}
                    >
                      {band.label}
                    </button>
                  );
                })}
              </div>

              {/* Amber warning banner for <25 staff */}
              {form.staff_count_band === 'UNDER_25' && (
                <div className="mt-3 p-3 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>
                    <strong>AUTO_DISQUALIFIED_WARNING:</strong> Companies with under 25 staff fall
                    below the standard INR 35,000/month ICP baseline. This entry will be queued for
                    Partner Ops manual review instead of auto-locking.
                  </span>
                </div>
              )}
            </div>

            <div className="mt-4">
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Primary Pain Modules *
              </label>
              <div className="flex flex-wrap gap-2">
                {PAIN_MODULES.map((mod) => {
                  const active = form.primary_pain_modules.includes(mod);
                  return (
                    <button
                      key={mod}
                      type="button"
                      onClick={() => togglePainModule(mod)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                        active
                          ? 'bg-brand-soft text-brand-ink border-brand/40'
                          : 'bg-slate-50 text-slate-600 border-border hover:bg-slate-100'
                      }`}
                    >
                      {mod.replace('_', ' ')}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Engagement Mode
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'INTRO_ONLY', label: 'Warm Intro (10%)' },
                      { id: 'CO_SELL', label: 'Co-Sell (15%)' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setForm({ ...form, partner_role_mode: mode.id })}
                      className={`px-3 py-2 rounded-lg text-xs font-semibold border ${
                        form.partner_role_mode === mode.id
                          ? 'bg-navy text-white border-navy'
                          : 'bg-surface text-slate-700 border-border hover:bg-slate-50'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Estimated Base Retainer (INR / Month, ex-GST)
                </label>
                <input
                  type="number"
                  min={15000}
                  step={5000}
                  value={form.estimated_monthly_inr}
                  onChange={(e) =>
                    setForm({ ...form, estimated_monthly_inr: Number(e.target.value) })
                  }
                  onBlur={persistDraftOnBlur}
                  className="w-full px-3 py-2 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
              </div>
            </div>

            <div className="mt-4">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Warm Intro Proof / Context Note *
              </label>
              <textarea
                required
                rows={3}
                value={form.warm_intro_proof_note}
                onChange={(e) => setForm({ ...form, warm_intro_proof_note: e.target.value })}
                onBlur={persistDraftOnBlur}
                placeholder="Briefly state how you know the decision maker, date of WhatsApp/call intro, and key operational bottleneck."
                className="w-full px-3 py-2.5 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
              />
            </div>
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-end gap-3 border-t border-border">
            <button
              type="button"
              onClick={clearDraft}
              className="px-4 py-2.5 rounded-lg border border-border text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Reset Form
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-sm font-semibold transition-colors disabled:opacity-60"
            >
              <Send className="w-4 h-4" />
              <span>{submitting ? 'Submitting...' : 'Submit & Lock 90 Days'}</span>
            </button>
          </div>
        </form>
      </div>
    </AppShell>
  );
}
