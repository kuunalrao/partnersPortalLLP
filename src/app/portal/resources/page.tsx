'use client';

import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ExternalLink,
  Copy,
  Check,
  FileText,
  MessageSquare,
  Mail,
  Calculator,
  Lock,
  Sparkles,
  BookOpen,
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { useAuth } from '@/context/AuthContext';
import { localDb } from '@/lib/db/dexie';
import { formatINR } from '@/lib/utils/format';
import type { EnablementAssetDoc } from '@/types/partnerSchema';

interface BuiltInScript {
  id: string;
  title: string;
  category: 'WHATSAPP_SCRIPT' | 'EMAIL_TEMPLATE' | 'COSELL_PLAYBOOK';
  tierRequired: 'ALL' | 'TIER2_COSELL_15';
  body: string;
}

const BUILTIN_SCRIPTS: BuiltInScript[] = [
  {
    id: 'wa-warm-intro',
    title: 'Warm WhatsApp Introduction (Decision Maker)',
    category: 'WHATSAPP_SCRIPT',
    tierRequired: 'ALL',
    body: 'Hi {{Name}}, connecting you with Kunal Rao from AUTOWORKFLOW. They build custom order, purchase, repair, and attendance operations software on top of Google Workspace + Firebase with zero per-seat SaaS fees — you keep 100% data ownership. Worth a 15-minute live walkthrough this week.',
  },
  {
    id: 'email-exec-intro',
    title: 'Executive Intro Email (50–350 Staff Companies)',
    category: 'EMAIL_TEMPLATE',
    tierRequired: 'ALL',
    body: 'Subject: Replacing per-seat ERP bloat with your own operations suite\n\nHi {{Name}},\n\nSharing a quick introduction to AUTOWORKFLOW (DHHANASHRI AUTOWORKFLOW LLP). Instead of paying recurring per-user SaaS licenses across 50+ staff, they deploy custom mobile-ready operational workflows directly inside your Google Workspace and Firebase environment.\n\nHappy to set up a 15-minute demo using your current spreadsheets as reference.',
  },
  {
    id: 'cosell-objection',
    title: 'Co-Sell Objection Handling Playbook (ERP vs Custom)',
    category: 'COSELL_PLAYBOOK',
    tierRequired: 'TIER2_COSELL_15',
    body: 'Objection: "We already use Tally / Zoho / spreadsheets."\nResponse: Keep Tally for statutory accounting. AUTOWORKFLOW sits on the operational floor (O2D, Purchase GRN, Repair Ticketing, WhatsApp notifications) where staff refuse complex ERPs — and syncs clean reporting sheets automatically every 15–30 minutes with $0 per-user licensing.',
  },
  {
    id: 'cosell-audit-7d',
    title: '7-Day Workflow Audit Discovery Guide (Co-Sell)',
    category: 'COSELL_PLAYBOOK',
    tierRequired: 'TIER2_COSELL_15',
    body: 'Day 1: Map WhatsApp groups & Excel trackers currently running daily operations.\nDay 2–3: Identify top 3 handoff leaks (e.g., missed follow-ups, unbilled repairs, GRN mismatches).\nDay 4–5: Demonstrate live PWA sandbox tailored to their vertical.\nDay 6–7: Present 3-Year TCO comparison and lock INR 35,000/mo standard retainer or Enterprise SOW.',
  },
];

export default function SalesKitResourcesPage() {
  const { role, partnerOrgId } = useAuth();

  const partnerOrg = useLiveQuery(
    async () => (localDb && partnerOrgId ? localDb.partners.get(partnerOrgId) : undefined),
    [partnerOrgId]
  );

  const remoteAssets = useLiveQuery(
    async () => (localDb ? localDb.enablement_assets.where('status').equals('ACTIVE').toArray() : []),
    [],
    []
  );

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [staffCount, setStaffCount] = useState(80);
  const [saasCostPerSeatInr, setSaasCostPerSeatInr] = useState(1200);

  const partnerCode = partnerOrg?.partner_code || 'AWF-PTR-001';
  const currentTier = partnerOrg?.current_tier || 'TIER1_INTRO_10';
  const hasCoSellAccess = currentTier === 'TIER2_COSELL_15' || role === 'super_admin';

  // Filter Firestore assets by partner's current_tier
  const visibleRemoteAssets = useMemo(() => {
    return remoteAssets.filter((asset: EnablementAssetDoc) => {
      if (role === 'super_admin') return true;
      return (
        asset.audience_tier.includes('ALL') || asset.audience_tier.includes(currentTier)
      );
    });
  }, [remoteAssets, currentTier, role]);

  // 3-Year TCO Savings Calculator (Per-seat SaaS vs AUTOWORKFLOW $0/seat)
  const tco = useMemo(() => {
    const legacy3Yr = staffCount * saasCostPerSeatInr * 36;
    const awfMonthly = staffCount > 350 ? 75000 : 35000;
    const awf3Yr = awfMonthly * 36;
    const savings3Yr = Math.max(0, legacy3Yr - awf3Yr);
    const savingsPct = legacy3Yr > 0 ? Math.round((savings3Yr / legacy3Yr) * 100) : 0;
    return { legacy3Yr, awfMonthly, awf3Yr, savings3Yr, savingsPct };
  }, [staffCount, saasCostPerSeatInr]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <AppShell
      pageTitle="Sales Kit & Demo Hub"
      pageSubtitle="Attributed sandbox links, pitch assets, outreach scripts, and 3-Year TCO calculator"
      allowedRoles={['partner_admin', 'partner_member', 'client_referrer', 'super_admin']}
    >
      {/* Top 1-Click Links Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <div className="awf-card p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="w-9 h-9 rounded-lg bg-brand-soft text-brand-ink flex items-center justify-center">
              <Sparkles className="w-5 h-5" />
            </div>
            <h2 className="text-sm font-bold text-navy mt-3">Live Demo Sandbox</h2>
            <p className="text-xs text-slate-500 mt-1">
              Attributed interactive sandbox showing O2D, Purchase GRN, and Repair Operations.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={`https://demo.autoworkflow.tech/?ref=${partnerCode}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold"
            >
              <span>Open Demo</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={() =>
                handleCopy('demo-url', `https://demo.autoworkflow.tech/?ref=${partnerCode}`)
              }
              className="px-3 py-2 rounded-lg border border-border text-xs font-semibold text-navy hover:bg-slate-50"
            >
              {copiedId === 'demo-url' ? <Check className="w-4 h-4 text-brand" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div className="awf-card p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="w-9 h-9 rounded-lg bg-slate-100 text-navy flex items-center justify-center">
              <FileText className="w-5 h-5" />
            </div>
            <h2 className="text-sm font-bold text-navy mt-3">India Pitch Deck &amp; Case Studies</h2>
            <p className="text-xs text-slate-500 mt-1">
              Executive overview for Indian LLPs and SMB founders (50–350 staff sweet spot).
            </p>
          </div>
          <a
            href={`https://autoworkflow.in/?ref=${partnerCode}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-surface hover:bg-slate-50 text-xs font-semibold text-navy"
          >
            <span>Open Partner Pitch Kit</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        <div className="awf-card p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="w-9 h-9 rounded-lg bg-slate-100 text-navy flex items-center justify-center">
              <BookOpen className="w-5 h-5" />
            </div>
            <h2 className="text-sm font-bold text-navy mt-3">Your Partner Tier Unlock</h2>
            <p className="text-xs text-slate-500 mt-1">
              {hasCoSellAccess
                ? 'Tier 2 Co-Sell unlocked: Full objection handling playbooks and 7-Day Audit Guide active.'
                : 'Reach 3 active retained clients to unlock Tier 2 Co-Sell playbooks & 15% recurring tier.'}
            </p>
          </div>
          <span
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
              hasCoSellAccess
                ? 'bg-brand-soft text-brand-ink'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {hasCoSellAccess ? 'Tier 2 Co-Sell Unlocked' : 'Current: Tier 1 Introducer'}
          </span>
        </div>
      </div>

      {/* 3-Year TCO Savings Calculator */}
      <div className="awf-card p-5 mb-6">
        <div className="flex items-center gap-2 mb-4">
          <Calculator className="w-4 h-4 text-brand" />
          <h2 className="text-sm font-bold text-navy">
            3-Year TCO Savings Calculator (Zero Per-Seat SaaS Pitch)
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-5 space-y-4">
            <div>
              <div className="flex justify-between text-xs font-semibold text-slate-700 mb-1.5">
                <span>Client Staff Headcount</span>
                <span className="text-brand">{staffCount} staff</span>
              </div>
              <input
                type="range"
                min={25}
                max={500}
                step={5}
                value={staffCount}
                onChange={(e) => setStaffCount(Number(e.target.value))}
                className="w-full accent-[var(--brand-primary)]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs font-semibold text-slate-700 mb-1.5">
                <span>Competing SaaS License / Seat / Month</span>
                <span className="text-navy">{formatINR(saasCostPerSeatInr)}</span>
              </div>
              <input
                type="range"
                min={500}
                max={3500}
                step={100}
                value={saasCostPerSeatInr}
                onChange={(e) => setSaasCostPerSeatInr(Number(e.target.value))}
                className="w-full accent-[var(--brand-primary)]"
              />
            </div>
          </div>

          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-4 rounded-xl bg-slate-50 border border-border">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Legacy Per-Seat (3 Yrs)
              </p>
              <p className="text-lg font-bold text-slate-700 mt-1">{formatINR(tco.legacy3Yr)}</p>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-border">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                AUTOWORKFLOW (3 Yrs)
              </p>
              <p className="text-lg font-bold text-navy mt-1">{formatINR(tco.awf3Yr)}</p>
              <p className="text-[11px] text-slate-500">{formatINR(tco.awfMonthly)}/mo flat</p>
            </div>
            <div className="p-4 rounded-xl bg-brand-soft/70 border border-brand/30">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-ink">
                Client Net Savings
              </p>
              <p className="text-lg font-bold text-brand-ink mt-1">{formatINR(tco.savings3Yr)}</p>
              <p className="text-[11px] font-semibold text-brand-ink">
                {tco.savingsPct}% lower 3-year cost
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Scripts & Co-Sell Playbooks Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
        {BUILTIN_SCRIPTS.map((script) => {
          const locked = script.tierRequired === 'TIER2_COSELL_15' && !hasCoSellAccess;
          return (
            <div key={script.id} className="awf-card p-5 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {script.category === 'WHATSAPP_SCRIPT' ? (
                      <MessageSquare className="w-4 h-4 text-brand" />
                    ) : script.category === 'EMAIL_TEMPLATE' ? (
                      <Mail className="w-4 h-4 text-brand" />
                    ) : (
                      <BookOpen className="w-4 h-4 text-brand" />
                    )}
                    <h3 className="text-sm font-bold text-navy">{script.title}</h3>
                  </div>
                  {script.tierRequired === 'TIER2_COSELL_15' && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-navy text-white">
                      Co-Sell
                    </span>
                  )}
                </div>

                {locked ? (
                  <div className="mt-3 p-4 rounded-lg bg-slate-50 border border-dashed border-border flex items-center gap-2.5 text-xs text-slate-500">
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>
                      Unlocks automatically when your organization qualifies for Tier 2 Co-Sell (3+
                      active retained clients).
                    </span>
                  </div>
                ) : (
                  <pre className="mt-3 p-3.5 rounded-lg bg-slate-50 border border-border text-xs text-slate-700 whitespace-pre-wrap font-sans leading-relaxed">
                    {script.body}
                  </pre>
                )}
              </div>

              {!locked && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleCopy(script.id, script.body)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-surface hover:bg-slate-50 text-xs font-semibold text-navy"
                  >
                    {copiedId === script.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-brand" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Script</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Live Firestore Enablement Assets (Managed by HQ Partner Ops) */}
      {visibleRemoteAssets.length > 0 && (
        <div className="awf-card p-5">
          <h2 className="text-sm font-bold text-navy mb-3">Additional HQ Enablement Assets</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {visibleRemoteAssets.map((asset) => (
              <div
                key={asset.id}
                className="p-4 rounded-lg border border-border bg-slate-50/70 flex flex-col justify-between gap-3"
              >
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    {asset.category.replaceAll('_', ' ')} &bull; {asset.version_tag}
                  </span>
                  <p className="text-sm font-bold text-navy mt-1">{asset.title}</p>
                </div>
                {asset.url_or_body.startsWith('http') ? (
                  <a
                    href={asset.url_or_body}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline"
                  >
                    <span>Open Asset</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleCopy(asset.id, asset.url_or_body)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-navy hover:text-brand"
                  >
                    {copiedId === asset.id ? (
                      <Check className="w-3.5 h-3.5 text-brand" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedId === asset.id ? 'Copied' : 'Copy Body'}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </AppShell>
  );
}
