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
  Eye,
  EyeOff,
  ShieldCheck,
  Download,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { usePwaInstall } from '@/components/pwa/PwaManager';
import { BrandLoader } from '@/components/ui/BrandLoader';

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
  const { canInstall, triggerInstall } = usePwaInstall();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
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

  // Show executive spinning circle logo splash while authenticating or redirecting
  if (loading || (user && role && partnerOrgId)) {
    return (
      <BrandLoader
        title="AUTOWORKFLOW™"
        subtitle={
          user && role ? 'Welcome back! Opening your command deck...' : 'Securing session...'
        }
        fullScreen
        darkBackdrop
        size="lg"
      />
    );
  }

  const showOnboardingStepper = Boolean(user) && (!role || !partnerOrgId);

  return (
    <div id="loginGate">
      {/* Subtle Animated Workflow & Gear SVG Watermarks */}
      <svg className="wf-watermark wf-1" viewBox="0 0 120 120" fill="none" aria-hidden="true">
        <circle cx="60" cy="60" r="34" stroke="currentColor" strokeWidth="5" strokeDasharray="10 8" />
        <circle cx="60" cy="60" r="14" stroke="currentColor" strokeWidth="4" />
      </svg>
      <svg className="wf-watermark wf-2" viewBox="0 0 140 120" fill="none" aria-hidden="true">
        <rect x="18" y="64" width="22" height="38" rx="4" stroke="currentColor" strokeWidth="4" />
        <rect x="56" y="42" width="22" height="60" rx="4" stroke="currentColor" strokeWidth="4" />
        <rect x="94" y="18" width="22" height="84" rx="4" stroke="currentColor" strokeWidth="4" />
      </svg>
      <svg className="wf-watermark wf-3" viewBox="0 0 160 100" fill="none" aria-hidden="true">
        <path
          d="M16 74 L56 44 L92 64 L142 20"
          stroke="currentColor"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="16" cy="74" r="6" fill="currentColor" />
        <circle cx="56" cy="44" r="6" fill="currentColor" />
        <circle cx="92" cy="64" r="6" fill="currentColor" />
        <circle cx="142" cy="20" r="7" fill="currentColor" />
      </svg>
      <svg className="wf-watermark wf-4" viewBox="0 0 120 120" fill="none" aria-hidden="true">
        <path d="M20 35 H65 V85 H105" stroke="currentColor" strokeWidth="4" strokeDasharray="8 6" />
        <circle cx="20" cy="35" r="7" stroke="currentColor" strokeWidth="4" />
        <circle cx="105" cy="85" r="7" stroke="currentColor" strokeWidth="4" />
      </svg>

      {/* Top-right Install App Pill on Login Screen */}
      {canInstall && (
        <button
          type="button"
          onClick={triggerInstall}
          className="fixed top-4 right-4 z-20 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-bold backdrop-blur-md transition-all"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Install App</span>
        </button>
      )}

      {/* Elevated Luxury Card */}
      <div className={`login-card awf-modal-pop ${showOnboardingStepper ? 'wide' : ''}`}>
        {/* Animated AUTOWORKFLOW™ Official Logo */}
        <div className="login-logo-box">
          <img
            src="/logo.png"
            alt="AUTOWORKFLOW™ — Let's Streamline Your Workflows"
            className="w-full h-auto block object-contain"
          />
        </div>

        {showOnboardingStepper ? (
          <div>
            <div className="flex justify-center mb-3">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
                <Clock className="w-3.5 h-3.5" />
                <span>Verification In Progress (5–7 Business Days SLA)</span>
              </span>
            </div>

            <h1 className="font-display text-xl font-extrabold text-slate-900 text-center">
              Your Partner Onboarding Status
            </h1>
            <p className="text-xs text-slate-600 text-center mt-1.5 leading-relaxed">
              Signed in as <strong className="text-slate-900">{user?.email}</strong>. Once L1
              Operations and L2 Finance CA verify your KYC &amp; bank details, your workspace
              unlocks automatically.
            </p>

            <div className="mt-5 space-y-2.5">
              {ONBOARDING_STEPS.map((step, idx) => {
                const completed = idx < 2;
                const active = idx === 2;
                return (
                  <div
                    key={step.key}
                    className={`flex items-start gap-3 p-3 rounded-xl border transition-all ${
                      active
                        ? 'border-emerald-400 bg-emerald-50/70'
                        : completed
                          ? 'border-emerald-200 bg-emerald-50/40'
                          : 'border-slate-200 bg-slate-50/70'
                    }`}
                  >
                    <div className="mt-0.5 shrink-0">
                      {completed ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      ) : active ? (
                        <Clock className="w-4 h-4 text-emerald-700" />
                      ) : (
                        <span className="w-4 h-4 rounded-full border border-slate-300 inline-block" />
                      )}
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-900">{step.title}</p>
                      <p className="text-[11.5px] text-slate-500 mt-0.5">{step.desc}</p>
                    </div>
                  </div>
                );
              })}
            </div>

            {infoMsg && (
              <div className="mt-4 p-3 rounded-xl bg-slate-100 border border-slate-200 text-xs text-slate-700">
                {infoMsg}
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleRefreshActivation}
                disabled={checkingClaims}
                style={{ background: 'var(--pill-grad)' }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-sm font-bold shadow-md hover:brightness-105 active:scale-[0.98] transition-all disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 ${checkingClaims ? 'animate-spin' : ''}`} />
                <span>Check Activation Status</span>
              </button>

              <button
                type="button"
                onClick={() => signOut()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        ) : (
          <div>
            <p className="text-center text-xs font-semibold tracking-wide text-slate-500 uppercase">
              Partner Operations &amp; Commission Portal
            </p>
            <h1 className="font-display text-xl font-extrabold text-slate-900 text-center mt-1.5">
              {resetMode ? 'Reset Your Password' : 'Sign in to Partner Portal'}
            </h1>

            {errorMsg && (
              <div className="mt-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {infoMsg && (
              <div className="mt-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{infoMsg}</span>
              </div>
            )}

            <form onSubmit={handleEmailSubmit} className="mt-5 space-y-4">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                  Work Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.in"
                    className="w-full h-[46px] pl-10 pr-3.5 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-600 focus:ring-4 focus:ring-emerald-600/15 transition-all"
                  />
                </div>
              </div>

              {!resetMode && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setResetMode(true);
                        setErrorMsg(null);
                      }}
                      className="text-xs font-semibold text-emerald-700 hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter password"
                      className="w-full h-[46px] pl-10 pr-11 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-600 focus:ring-4 focus:ring-emerald-600/15 transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                style={{
                  background: 'linear-gradient(95deg, #065f46 0%, #0f9d58 55%, #16a34a 100%)',
                }}
                className="w-full h-[48px] inline-flex items-center justify-center gap-2 px-5 rounded-xl text-white text-sm font-bold shadow-lg shadow-emerald-900/20 hover:brightness-105 active:scale-[0.98] transition-all disabled:opacity-60 awf-btn-shine"
              >
                {submitting ? (
                  <span className="relative w-6 h-6 inline-flex items-center justify-center">
                    <span className="absolute inset-0 rounded-full border-2 border-white/30 border-t-amber-300 animate-spin" />
                    <img
                      src="/logo-mark.png"
                      alt=""
                      className="w-4 h-4 rounded-full bg-white p-0.5 object-contain"
                    />
                  </span>
                ) : null}
                <span>
                  {submitting
                    ? 'Authenticating...'
                    : resetMode
                      ? 'Send Reset Link'
                      : 'Sign In to Portal'}
                </span>
                {!submitting && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            {resetMode ? (
              <button
                type="button"
                onClick={() => setResetMode(false)}
                className="mt-4 w-full text-center text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                Back to Sign In
              </button>
            ) : (
              <>
                <div className="my-5 flex items-center gap-3">
                  <div className="h-px flex-1 bg-slate-200" />
                  <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                    or continue with
                  </span>
                  <div className="h-px flex-1 bg-slate-200" />
                </div>

                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={submitting}
                  className="w-full h-[46px] inline-flex items-center justify-center gap-2.5 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:scale-[0.98] text-sm font-bold text-slate-800 transition-all disabled:opacity-60"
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

            <div className="mt-6 pt-4 border-t border-slate-100 text-center space-y-1">
              <p className="inline-flex items-center justify-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>DHHANASHRI AUTOWORKFLOW LLP (LLPIN: ACL-3502)</span>
              </p>
              <p className="text-[11px] text-slate-400">
                partners.autoworkflow.in &bull; partners@autoworkflow.in
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
