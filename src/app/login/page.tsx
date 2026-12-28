'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Mail,
  Lock,
  ArrowRight,
  CheckCircle2,
  Clock,
  AlertTriangle,
  RefreshCw,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';

const ONBOARDING_STEPS = [
  {
    key: 'AGREEMENT_SIGNED',
    title: 'Master Partner Agreement Signed',
    desc: 'Digital execution of LLP Partner Agreement (10% Intro / 15% Co-Sell).',
  },
  {
    key: 'KYC_SUBMITTED',
    title: 'KYC & Banking Vault Uploaded',
    desc: 'PAN, GSTIN (if applicable), and Cancelled Cheque received.',
  },
  {
    key: 'L1_OPS_VERIFIED',
    title: 'L1 Partner Ops Review',
    desc: 'ICP alignment and agreement integrity check by Partnership Ops.',
  },
  {
    key: 'L2_FINANCE_VERIFIED',
    title: 'L2 Finance CA Verification',
    desc: 'PAN/GSTIN cross-check, IFSC match, and TDS section confirmation.',
  },
  {
    key: 'ACTIVE_PORTAL_ISSUED',
    title: 'Active Portal Credentials Issued',
    desc: 'JWT role claims minted within 5-7 business days of KYC completion.',
  },
];

export default function LoginPage() {
  const router = useRouter();
  const {
    user,
    role,
    partnerOrgId,
    loading,
    isHQ,
    signInEmail,
    signInGoogle,
    sendResetLink,
    signOut,
    refreshClaims,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetMode, setResetMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checkingClaims, setCheckingClaims] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (user && role && partnerOrgId) {
      router.replace(isHQ ? '/hq/dashboard' : '/portal/dashboard');
    }
  }, [loading, user, role, partnerOrgId, isHQ, router]);

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setSubmitting(true);

    try {
      if (resetMode) {
        await sendResetLink(email);
        setInfoMsg('Password reset link sent. Check your inbox and spam folder.');
        setResetMode(false);
      } else {
        await signInEmail(email, password);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      setErrorMsg(msg.replace('Firebase: ', ''));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setSubmitting(true);
    try {
      await signInGoogle();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setErrorMsg(msg.replace('Firebase: ', ''));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefreshActivation = async () => {
    setCheckingClaims(true);
    setInfoMsg(null);
    try {
      const updated = await refreshClaims();
      if (updated.role && updated.partnerOrgId) {
        router.replace(
          updated.role === 'super_admin' ||
            updated.role === 'finance_admin' ||
            updated.role === 'partner_ops'
            ? '/hq/dashboard'
            : '/portal/dashboard'
        );
      } else {
        setInfoMsg('Your partner credentials are still in verification. Please check back soon.');
      }
    } finally {
      setCheckingClaims(false);
    }
  };

  // Signed in, but JWT custom claims not minted yet -> 5-7 business day onboarding stepper
  const showOnboardingStepper = !loading && Boolean(user) && (!role || !partnerOrgId);

  return (
    <div className="min-h-screen bg-canvas flex items-center justify-center p-4 lg:p-8">
      <div className="w-full max-w-5xl awf-card overflow-hidden shadow-sm grid grid-cols-1 lg:grid-cols-12">
        {/* Left Brand Panel with Subtle Animated SVG Workflow Watermark */}
        <div className="lg:col-span-5 bg-navy text-white p-7 lg:p-9 flex flex-col justify-between relative overflow-hidden">
          {/* Subtle Animated SVG Workflow Watermark */}
          <svg
            className="absolute -right-12 -bottom-12 w-80 h-80 opacity-15 pointer-events-none"
            viewBox="0 0 320 320"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M40 80 H140 V160 H260"
              stroke="#0F9D58"
              strokeWidth="2.5"
              strokeDasharray="6 6"
            >
              <animate
                attributeName="stroke-dashoffset"
                from="24"
                to="0"
                dur="3s"
                repeatCount="indefinite"
              />
            </path>
            <path
              d="M60 240 H160 V160 H260"
              stroke="#F4B400"
              strokeWidth="2"
              strokeDasharray="5 7"
            >
              <animate
                attributeName="stroke-dashoffset"
                from="0"
                to="24"
                dur="4s"
                repeatCount="indefinite"
              />
            </path>
            <circle cx="40" cy="80" r="8" fill="#0F9D58" />
            <circle cx="140" cy="160" r="10" fill="#FFFFFF" />
            <circle cx="260" cy="160" r="9" fill="#0F9D58" />
            <circle cx="60" cy="240" r="7" fill="#F4B400" />
          </svg>

          <div className="relative z-10">
            {/* Flush-left corporate logo */}
            <div className="flex items-center gap-3">
              <svg width="34" height="34" viewBox="0 0 32 32" fill="none" aria-hidden="true">
                <rect width="32" height="32" rx="8" fill="var(--brand-primary)" />
                <path
                  d="M8.5 22L14.2 10H17.8L23.5 22H20.1L18.9 19.3H13.1L11.9 22H8.5ZM14.3 16.6H17.7L16 12.7L14.3 16.6Z"
                  fill="#FFFFFF"
                />
                <circle cx="24" cy="9" r="2.5" fill="#F4B400" />
              </svg>
              <div>
                <p className="text-base font-bold tracking-tight">AUTOWORKFLOW™</p>
                <p className="text-[11px] text-slate-300">partners.autoworkflow.in</p>
              </div>
            </div>

            <div className="mt-10 space-y-3">
              <h2 className="text-2xl font-bold leading-snug">
                Partner Operations &amp; Commission Portal
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                Register opportunities with atomic 90-day deal locks, monitor 12-month recurring
                retainer commissions, and manage GST &amp; TDS Form 16A filings from one place.
              </p>
            </div>

            <div className="mt-8 space-y-2.5 text-xs text-slate-300">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Tier 1 (10% Intro) &amp; Tier 2 (15% Co-Sell at 3+ active clients)</span>
              </div>
              <div className="flex items-center gap-2.5">
                <Clock className="w-4 h-4 text-amber-400 shrink-0" />
                <span>90-day server-timestamped deal protection + 60-day invoicing SLA</span>
              </div>
            </div>
          </div>

          <div className="relative z-10 mt-10 pt-5 border-t border-slate-700/80 text-[11px] text-slate-400">
            <p className="font-semibold text-slate-200">DHHANASHRI AUTOWORKFLOW LLP</p>
            <p>LLPIN: ACL-3502 &bull; Support: partners@autoworkflow.in</p>
          </div>
        </div>

        {/* Right Panel: Auth Form OR 5-7 Day Onboarding Stepper */}
        <div className="lg:col-span-7 p-7 lg:p-10 bg-surface flex flex-col justify-center">
          {showOnboardingStepper ? (
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
                <Clock className="w-3.5 h-3.5" />
                <span>Verification In Progress (5–7 Business Days SLA)</span>
              </div>

              <h1 className="text-xl font-bold text-navy mt-4">
                Your Partner Onboarding Status
              </h1>
              <p className="text-sm text-slate-600 mt-1">
                Signed in as <span className="font-semibold text-navy">{user?.email}</span>. Once
                L1 Operations and L2 Finance CA verify your KYC &amp; bank details, your workspace
                unlocks automatically.
              </p>

              <div className="mt-6 space-y-3.5">
                {ONBOARDING_STEPS.map((step, idx) => {
                  const completed = idx < 2;
                  const active = idx === 2;
                  return (
                    <div
                      key={step.key}
                      className={`flex items-start gap-3 p-3 rounded-lg border ${
                        active
                          ? 'border-brand bg-brand-soft/40'
                          : completed
                            ? 'border-emerald-200 bg-emerald-50/40'
                            : 'border-border bg-slate-50/60'
                      }`}
                    >
                      <div className="mt-0.5 shrink-0">
                        {completed ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        ) : active ? (
                          <Clock className="w-4 h-4 text-brand" />
                        ) : (
                          <span className="w-4 h-4 rounded-full border border-slate-300 inline-block" />
                        )}
                      </div>
                      <div>
                        <p className="text-xs font-semibold text-navy">{step.title}</p>
                        <p className="text-xs text-slate-500 mt-0.5">{step.desc}</p>
                      </div>
                    </div>
                  );
                })}
              </div>

              {infoMsg && (
                <div className="mt-4 p-3 rounded-lg bg-slate-100 border border-border text-xs text-slate-700">
                  {infoMsg}
                </div>
              )}

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleRefreshActivation}
                  disabled={checkingClaims}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-sm font-semibold transition-colors disabled:opacity-60"
                >
                  <RefreshCw className={`w-4 h-4 ${checkingClaims ? 'animate-spin' : ''}`} />
                  <span>Check Activation Status</span>
                </button>

                <button
                  type="button"
                  onClick={() => signOut()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-border text-sm font-medium text-slate-600 hover:bg-slate-50"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="max-w-md w-full mx-auto">
              <h1 className="text-2xl font-bold text-navy">
                {resetMode ? 'Reset Password' : 'Sign in to Partner Portal'}
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                {resetMode
                  ? 'Enter your registered partner email to receive a password reset link.'
                  : 'Access your pipeline, 90-day locks, and commission ledger.'}
              </p>

              {errorMsg && (
                <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {infoMsg && (
                <div className="mt-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{infoMsg}</span>
                </div>
              )}

              <form onSubmit={handleEmailSubmit} className="mt-6 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Work Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.in"
                      className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                    />
                  </div>
                </div>

                {!resetMode && (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setResetMode(true);
                          setErrorMsg(null);
                        }}
                        className="text-xs font-medium text-brand hover:underline"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter password"
                        className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-border text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-sm font-semibold transition-colors disabled:opacity-60"
                >
                  <span>
                    {submitting
                      ? 'Please wait...'
                      : resetMode
                        ? 'Send Reset Link'
                        : 'Sign In'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>

              {resetMode ? (
                <button
                  type="button"
                  onClick={() => setResetMode(false)}
                  className="mt-4 w-full text-center text-xs font-medium text-slate-600 hover:text-navy"
                >
                  Back to Sign In
                </button>
              ) : (
                <>
                  <div className="my-5 flex items-center gap-3">
                    <div className="h-px flex-1 bg-border" />
                    <span className="text-[11px] uppercase tracking-wider text-slate-400 font-medium">
                      or continue with
                    </span>
                    <div className="h-px flex-1 bg-border" />
                  </div>

                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={submitting}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg border border-border bg-surface hover:bg-slate-50 text-sm font-semibold text-navy transition-colors disabled:opacity-60"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.29v3.1A12 12 0 0 0 12 24z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.29V6.61H1.29a12 12 0 0 0 0 10.78l3.99-3.1z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.61l3.99 3.1C6.23 6.86 8.88 4.75 12 4.75z"
                      />
                    </svg>
                    <span>Sign in with Google Workspace</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
