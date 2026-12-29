'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  LayoutDashboard,
  PlusCircle,
  Briefcase,
  Building2,
  Wallet,
  BookOpen,
  Settings,
  ShieldCheck,
  Inbox,
  Users,
  UserCog,
  FileSearch,
  LogOut,
  Palette,
  Clock,
  CheckCircle2,
  CloudUpload,
  WifiOff,
  ExternalLink,
  Check,
  ChevronRight,
  ChevronLeft,
  Sun,
  Moon,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  Download,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { usePortalTheme } from '@/context/ThemeContext';
import { usePwaInstall } from '@/components/pwa/PwaManager';
import { BrandLoader } from '@/components/ui/BrandLoader';
import { localDb } from '@/lib/db/dexie';
import { flushOutbox } from '@/lib/db/syncEngine';
import type { PortalRole } from '@/types/partnerSchema';

interface NavItem {
  href: string;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: PortalRole[];
}

const PARTNER_NAV: NavItem[] = [
  {
    href: '/portal/dashboard',
    label: 'Overview',
    shortLabel: 'Home',
    icon: LayoutDashboard,
    roles: ['partner_admin', 'partner_member', 'client_referrer', 'super_admin'],
  },
  {
    href: '/portal/deals/new',
    label: 'Register Deal',
    shortLabel: 'New Deal',
    icon: PlusCircle,
    roles: ['partner_admin', 'partner_member', 'client_referrer', 'super_admin'],
  },
  {
    href: '/portal/deals',
    label: 'Pipeline & Locks',
    shortLabel: 'Pipeline',
    icon: Briefcase,
    roles: ['partner_admin', 'partner_member', 'client_referrer', 'super_admin'],
  },
  {
    href: '/portal/clients',
    label: 'Active Clients',
    shortLabel: 'Clients',
    icon: Building2,
    roles: ['partner_admin', 'client_referrer', 'super_admin'],
  },
  {
    href: '/portal/payouts',
    label: 'Ledger & TDS',
    shortLabel: 'Payouts',
    icon: Wallet,
    roles: ['partner_admin', 'client_referrer', 'super_admin'],
  },
  {
    href: '/portal/resources',
    label: 'Sales Kit & Demo',
    shortLabel: 'Sales Kit',
    icon: BookOpen,
    roles: ['partner_admin', 'partner_member', 'client_referrer', 'super_admin'],
  },
  {
    href: '/portal/settings',
    label: 'Team & KYC',
    shortLabel: 'KYC',
    icon: Settings,
    roles: ['partner_admin', 'super_admin'],
  },
];

const HQ_NAV: NavItem[] = [
  {
    href: '/hq/dashboard',
    label: 'HQ Command',
    shortLabel: 'HQ',
    icon: ShieldCheck,
    roles: ['super_admin', 'finance_admin', 'partner_ops'],
  },
  {
    href: '/hq/approvals',
    label: 'Approval Inbox',
    shortLabel: 'Inbox',
    icon: Inbox,
    roles: ['super_admin', 'finance_admin', 'partner_ops'],
  },
  {
    href: '/hq/partners',
    label: 'Partner Directory',
    shortLabel: 'Partners',
    icon: Users,
    roles: ['super_admin', 'finance_admin', 'partner_ops'],
  },
  {
    href: '/hq/users',
    label: 'Users & Access',
    shortLabel: 'Users',
    icon: UserCog,
    roles: ['super_admin', 'partner_ops'],
  },
  {
    href: '/hq/audit',
    label: 'Audit & Sync',
    shortLabel: 'Audit',
    icon: FileSearch,
    roles: ['super_admin', 'finance_admin'],
  },
];

function normalizePath(p: string): string {
  if (!p || p === '/') return '/';
  return p.endsWith('/') ? p.slice(0, -1) : p;
}

function formatRoleBadge(role: PortalRole | null): string {
  switch (role) {
    case 'super_admin':
      return 'Founder (L3)';
    case 'finance_admin':
      return 'Finance CA (L2)';
    case 'partner_ops':
      return 'Partner Ops (L1)';
    case 'partner_admin':
      return 'Partner Admin';
    case 'partner_member':
      return 'Sales Rep';
    case 'client_referrer':
      return 'Client Referrer';
    default:
      return 'Pending Verification';
  }
}

function getUserInitials(displayName?: string | null, email?: string | null): string {
  const source = (displayName || email || 'AW').trim();
  const parts = source.split(/[\s.@_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function getFirstName(displayName?: string | null, email?: string | null): string {
  if (displayName && displayName.trim()) {
    return displayName.trim().split(/\s+/)[0];
  }
  if (email) {
    const local = email.split('@')[0];
    return local.charAt(0).toUpperCase() + local.slice(1);
  }
  return 'Partner';
}

function BrandHeartSvg() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="#EF4444"
      className="inline-block align-[-1px]"
      aria-hidden="true"
    >
      <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
    </svg>
  );
}

interface AppShellProps {
  children: React.ReactNode;
  pageTitle: string;
  pageSubtitle?: string;
  allowedRoles?: PortalRole[];
  headerActions?: React.ReactNode;
}

export function AppShell({
  children,
  pageTitle,
  pageSubtitle,
  allowedRoles,
  headerActions,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, role, partnerOrgId, loading, isHQ, signOut } = useAuth();
  const {
    theme,
    themes,
    mode,
    sidebarCompact,
    setThemeById,
    setMode,
    toggleMode,
    toggleSidebarCompact,
  } = usePortalTheme();
  const { canInstall, triggerInstall } = usePwaInstall();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [themeDrawerOpen, setThemeDrawerOpen] = useState(false);
  const [istTime, setIstTime] = useState('');
  const [isOnline, setIsOnline] = useState(true);
  const [isSyncingNow, setIsSyncingNow] = useState(false);

  const pendingOutboxCount = useLiveQuery(
    async () => (localDb ? localDb.outbox.count() : 0),
    [],
    0
  );

  // Close mobile sidebar drawer on navigation
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  // Live IST clock (Asia/Kolkata)
  useEffect(() => {
    const updateClock = () => {
      const formatted = new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }).format(new Date());
      setIstTime(`${formatted} IST`);
    };
    updateClock();
    const timer = setInterval(updateClock, 15000);
    return () => clearInterval(timer);
  }, []);

  // Online/offline state
  useEffect(() => {
    const updateOnline = () => setIsOnline(navigator.onLine);
    updateOnline();
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, []);

  // Route & RBAC guard
  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace('/login');
      return;
    }
    if (!role || !partnerOrgId) {
      router.replace('/login');
      return;
    }
    if (allowedRoles && !allowedRoles.includes(role)) {
      router.replace(isHQ ? '/hq/dashboard' : '/portal/dashboard');
    }
  }, [loading, user, role, partnerOrgId, allowedRoles, isHQ, router]);

  const handleManualFlush = async () => {
    if (!isOnline || isSyncingNow) return;
    setIsSyncingNow(true);
    try {
      await flushOutbox();
    } finally {
      setIsSyncingNow(false);
    }
  };

  const handleLogout = async () => {
    await signOut();
    router.replace('/login');
  };

  const normalizedPath = normalizePath(pathname);
  const isInHQ = normalizedPath.startsWith('/hq');
  const isDashboardView =
    normalizedPath === '/hq/dashboard' || normalizedPath === '/portal/dashboard';

  const visibleHqNav = useMemo(
    () => (role ? HQ_NAV.filter((item) => item.roles.includes(role)) : []),
    [role]
  );

  const visiblePartnerNav = useMemo(
    () => (role ? PARTNER_NAV.filter((item) => item.roles.includes(role)) : []),
    [role]
  );

  const mobileTabs = useMemo(() => {
    if (isHQ && isInHQ) {
      return visibleHqNav.slice(0, 4);
    }
    if (role === 'partner_member') {
      return visiblePartnerNav.slice(0, 4);
    }
    const preferred = ['/portal/dashboard', '/portal/deals', '/portal/payouts', '/portal/deals/new'];
    const mapped = preferred
      .map((href) => visiblePartnerNav.find((n) => n.href === href))
      .filter(Boolean) as NavItem[];
    return mapped.length === 4 ? mapped : visiblePartnerNav.slice(0, 4);
  }, [isHQ, isInHQ, role, visibleHqNav, visiblePartnerNav]);

  if (loading || !user || !role) {
    return (
      <BrandLoader
        title="AUTOWORKFLOW™"
        subtitle="Verifying credentials & local IndexedDB store..."
        fullScreen
        size="md"
      />
    );
  }

  const firstName = getFirstName(user.displayName, user.email);
  const initials = getUserInitials(user.displayName, user.email);

  const renderSidebarInner = (isMobileDrawer: boolean) => {
    const isCompact = !isMobileDrawer && sidebarCompact;

    return (
      <>
        {/* Brand Header Lockup */}
        <div className="px-3.5 py-3.5 border-b border-border flex items-center justify-between gap-2 shrink-0">
          <Link
            href={isHQ ? '/hq/dashboard' : '/portal/dashboard'}
            className={`flex flex-col items-center gap-1.5 min-w-0 ${isCompact ? 'mx-auto' : 'flex-1'}`}
          >
            <div className={`brand-logo-box ${isCompact ? 'compact' : ''}`}>
              <img
                src={isCompact ? '/logo-mark.png' : '/logo.png'}
                alt="AUTOWORKFLOW™"
                className="w-full h-full object-contain block"
              />
            </div>
            {!isCompact && (
              <span className="inline-flex items-center gap-1.5 font-display text-[11px] font-bold tracking-wider uppercase text-brand-ink">
                <span className="w-1.5 h-1.5 rounded-full bg-brand" />
                Partner Portal LLP
              </span>
            )}
          </Link>

          {isMobileDrawer && (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="w-9 h-9 rounded-lg border border-border flex items-center justify-center text-slate-500 hover:text-navy"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-5">
          {visibleHqNav.length > 0 && (
            <div>
              {!isCompact && (
                <p className="px-3 mb-1.5 text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                  HQ Command
                </p>
              )}
              <div className="space-y-1">
                {visibleHqNav.map((item) => {
                  const Icon = item.icon;
                  const active = normalizedPath === normalizePath(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`awf-nav-link ${active ? 'active' : ''}`}
                    >
                      <Icon className="w-[18px] h-[18px] shrink-0" />
                      {!isCompact && <span className="truncate">{item.label}</span>}
                      {isCompact && <span className="awf-nav-tooltip">{item.label}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          {visiblePartnerNav.length > 0 && (
            <div>
              {!isCompact && (
                <p className="px-3 mb-1.5 text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                  {isHQ ? 'Partner Preview' : 'Partner Workspace'}
                </p>
              )}
              <div className="space-y-1">
                {visiblePartnerNav.map((item) => {
                  const Icon = item.icon;
                  const active = normalizedPath === normalizePath(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`awf-nav-link ${active ? 'active' : ''}`}
                    >
                      <Icon className="w-[18px] h-[18px] shrink-0" />
                      {!isCompact && <span className="truncate">{item.label}</span>}
                      {isCompact && <span className="awf-nav-tooltip">{item.label}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </nav>

        {/* Sidebar Footer: Install App CTA (if installable), User Card, Sign Out, Brand Credit */}
        <div className="border-t border-border p-2.5 space-y-1.5 shrink-0">
          {canInstall && (
            <button
              type="button"
              onClick={triggerInstall}
              title={isCompact ? 'Install App' : undefined}
              className={`w-full min-h-[38px] flex items-center gap-2.5 px-3 py-2 rounded-xl bg-brand-soft text-brand-ink hover:brightness-95 text-xs font-bold transition-all ${
                isCompact ? 'justify-center px-0' : ''
              }`}
            >
              <Download className="w-4 h-4 shrink-0" />
              {!isCompact && <span>Install App (PWA)</span>}
            </button>
          )}

          {!isCompact && (
            <div className="px-3 py-2 rounded-xl bg-slate-50 border border-border">
              <p className="text-xs font-bold text-navy truncate">{user.displayName || user.email}</p>
              <p className="text-[11px] text-slate-500 truncate">{formatRoleBadge(role)}</p>
            </div>
          )}

          <button
            type="button"
            onClick={handleLogout}
            title={isCompact ? 'Sign Out' : undefined}
            className={`w-full min-h-[40px] flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-slate-600 hover:text-errorRed hover:bg-red-50 transition-colors ${
              isCompact ? 'justify-center px-0' : ''
            }`}
          >
            <LogOut className="w-[18px] h-[18px] shrink-0" />
            {!isCompact && <span>Sign Out</span>}
          </button>

          {!isCompact ? (
            <div className="sidebar-credit">
              <span>Made with </span>
              <BrandHeartSvg />
              <span> by </span>
              <a
                href="https://autoworkflow.in"
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-brand hover:underline inline-flex items-center gap-0.5"
              >
                <span>AUTOWORKFLOW™</span>
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
          ) : (
            <a
              href="https://autoworkflow.in"
              target="_blank"
              rel="noopener noreferrer"
              title="AUTOWORKFLOW™"
              className="block text-center text-[10px] font-bold text-slate-500 hover:text-brand py-1"
            >
              AWF
            </a>
          )}
        </div>
      </>
    );
  };

  return (
    <div className="min-h-screen min-h-[100dvh] bg-canvas text-navy flex overflow-x-clip">
      {/* Desktop & Tablet Landscape Fixed Preadmin Sidebar */}
      <aside className="hidden lg:flex awf-sidebar">
        <button
          type="button"
          onClick={toggleSidebarCompact}
          title={sidebarCompact ? 'Expand Sidebar' : 'Collapse to Mini Rail'}
          aria-label="Toggle compact sidebar"
          className="sidebar-edge-toggle"
        >
          {sidebarCompact ? (
            <ChevronRight className="w-4 h-4" />
          ) : (
            <ChevronLeft className="w-4 h-4" />
          )}
        </button>
        {renderSidebarInner(false)}
      </aside>

      {/* Mobile & Tablet Portrait Slide-Over Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-[90] flex">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-[2px] awf-fade-in"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-[286px] max-w-[86vw] bg-surface h-full shadow-2xl flex flex-col awf-drawer-left">
            {renderSidebarInner(true)}
          </aside>
        </div>
      )}

      {/* Main Workspace Container */}
      <div className="awf-main-wrap">
        {/* Preadmin Pro Vibrant Hero Gradient Topbar */}
        <header className={`topbar preadmin-hero ${isDashboardView ? '' : 'inner-slim'}`}>
          <div className="relative z-10 flex items-center justify-between gap-2.5 sm:gap-3">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              {/* Mobile & Tablet Hamburger */}
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open menu"
                className="lg:hidden hero-glass-btn icon-only shrink-0"
              >
                <Menu className="w-4 h-4" />
              </button>

              <div className="min-w-0">
                <h1
                  className={`font-display font-extrabold tracking-tight text-white truncate ${
                    isDashboardView ? 'text-base sm:text-xl' : 'text-[15px] sm:text-lg'
                  }`}
                >
                  {pageTitle}
                </h1>
                {pageSubtitle && (
                  <p className="text-[11.5px] sm:text-xs text-white/80 truncate hidden sm:block mt-0.5">
                    {pageSubtitle}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Live IST Clock Glass Pill */}
              <div className="hidden xl:inline-flex hero-glass-btn pointer-events-none">
                <Clock className="w-3.5 h-3.5" />
                <span>{istTime || 'IST'}</span>
              </div>

              {/* IndexedDB Sync Status Pill */}
              <button
                type="button"
                onClick={handleManualFlush}
                title="Local IndexedDB sync status (click to retry pending sync)"
                className={`hero-glass-btn ${
                  isOnline && pendingOutboxCount === 0 ? 'w-9 sm:w-auto px-0 sm:px-3' : ''
                } ${
                  !isOnline || pendingOutboxCount > 0 ? '!bg-amber-500/30 !border-amber-300/60' : ''
                }`}
              >
                {!isOnline ? (
                  <>
                    <WifiOff className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Offline</span>
                    {pendingOutboxCount > 0 && <span>({pendingOutboxCount})</span>}
                  </>
                ) : pendingOutboxCount > 0 ? (
                  <>
                    <CloudUpload className={`w-3.5 h-3.5 ${isSyncingNow ? 'animate-pulse' : ''}`} />
                    <span>Pending ({pendingOutboxCount})</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Synced</span>
                  </>
                )}
              </button>

              {/* 1-Click PWA Install Pill (Desktop / Android / iOS) */}
              {canInstall && (
                <button
                  type="button"
                  onClick={triggerInstall}
                  title="Install Partner Portal App"
                  className="hidden sm:inline-flex hero-glass-btn !bg-white/20 hover:!bg-white/30"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Install App</span>
                </button>
              )}

              {/* Quick Light / Dark Mode Switch */}
              <button
                type="button"
                onClick={toggleMode}
                title={mode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                aria-label="Toggle light and dark mode"
                className="hero-glass-btn icon-only"
              >
                {mode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              {/* 12-Theme Customizer Drawer Button */}
              <button
                type="button"
                onClick={() => setThemeDrawerOpen(true)}
                title="Customize Brand Theme & Layout"
                aria-label="Open theme customizer"
                className="hero-glass-btn icon-only"
              >
                <Palette className="w-4 h-4" />
              </button>

              {/* Page-level primary CTA slot */}
              {headerActions && <div className="hidden sm:block">{headerActions}</div>}

              {/* User Profile Pill (Desktop) */}
              <div className="hidden xl:inline-flex hero-profile-pill">
                <span className="hero-profile-avatar">{initials}</span>
                <div className="leading-tight pr-1">
                  <p className="text-xs font-bold text-white">{firstName}</p>
                  <p className="text-[9.5px] uppercase tracking-wider text-white/75">
                    {formatRoleBadge(role)}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Mobile-Only Page Subtitle + Action Bar inside Hero so nothing ever clips */}
          {headerActions && (
            <div className="sm:hidden relative z-10 mt-2.5 pt-2.5 border-t border-white/15 flex items-center justify-between gap-2">
              <span className="text-[11px] text-white/80 truncate">{istTime || 'IST'}</span>
              <div className="shrink-0">{headerActions}</div>
            </div>
          )}
        </header>

        {/* Main Animated Page Content */}
        <main
          key={normalizedPath}
          className="flex-1 p-3.5 sm:p-5 lg:p-6 max-w-[1440px] w-full mx-auto awf-page-enter"
        >
          {children}
        </main>
      </div>

      {/* Mobile & Tablet Portrait Anchored 4-Tab Bottom Navigation Bar (min 48x48px touch targets) */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-surface/95 backdrop-blur-md border-t border-border px-2 pt-1.5 grid grid-cols-4 gap-1 shadow-[0_-6px_24px_rgba(15,23,42,0.08)]"
        style={{ paddingBottom: 'calc(6px + env(safe-area-inset-bottom, 0px))' }}
      >
        {mobileTabs.map((item) => {
          const Icon = item.icon;
          const active = normalizedPath === normalizePath(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`min-h-[48px] min-w-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold transition-all active:scale-95 ${
                active ? 'text-brand bg-brand-soft shadow-xs' : 'text-slate-500 hover:text-navy'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="truncate max-w-[78px]">{item.shortLabel}</span>
            </Link>
          );
        })}
      </nav>

      {/* Preadmin Pro Slide-Over Theme Customizer Drawer */}
      {themeDrawerOpen && (
        <div className="fixed inset-0 z-[95] flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/45 backdrop-blur-[2px] awf-fade-in"
            onClick={() => setThemeDrawerOpen(false)}
          />
          <div className="theme-drawer">
            <div className="px-5 py-4 border-b border-border flex items-center justify-between relative">
              <div
                className="absolute top-0 left-0 right-0 h-[3px]"
                style={{ background: 'var(--hero-grad)' }}
              />
              <div>
                <h2 className="font-display text-base font-extrabold text-navy">
                  Appearance &amp; Theme
                </h2>
                <p className="text-xs text-slate-500">12 luxury accents &amp; display mode</p>
              </div>
              <button
                type="button"
                onClick={() => setThemeDrawerOpen(false)}
                className="w-8 h-8 rounded-lg border border-border flex items-center justify-center text-slate-500 hover:text-navy"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2.5">
                  Color Mode
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setMode('light')}
                    className={`flex items-center justify-center gap-2 py-2.5 rounded-xl border text-xs font-bold transition-all ${
                      mode === 'light'
                        ? 'border-brand bg-brand-soft text-brand-ink'
                        : 'border-border bg-surface text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Sun className="w-4 h-4" />
                    <span>Light</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('dark')}
                    className={`flex items-center justify-center gap-2 py-2.5 rounded-xl border text-xs font-bold transition-all ${
                      mode === 'dark'
                        ? 'border-brand bg-brand-soft text-brand-ink'
                        : 'border-border bg-surface text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Moon className="w-4 h-4" />
                    <span>Dark</span>
                  </button>
                </div>
              </div>

              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2.5">
                  12 Brand Accent Themes
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  {themes.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setThemeById(t.id)}
                      style={{ background: t.swatchGrad }}
                      className={`swatch-btn ${theme.id === t.id ? 'active' : ''}`}
                    >
                      <span className="truncate">{t.label}</span>
                      {theme.id === t.id && <Check className="w-4 h-4 shrink-0" />}
                    </button>
                  ))}
                </div>
              </div>

              <div className="hidden lg:block pt-4 border-t border-border">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2.5">
                  Desktop Sidebar
                </p>
                <button
                  type="button"
                  onClick={toggleSidebarCompact}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-border bg-surface hover:bg-slate-50 text-xs font-semibold text-navy"
                >
                  <span className="flex items-center gap-2">
                    {sidebarCompact ? (
                      <PanelLeftOpen className="w-4 h-4 text-brand" />
                    ) : (
                      <PanelLeftClose className="w-4 h-4 text-brand" />
                    )}
                    <span>{sidebarCompact ? 'Mini-Rail Compact' : 'Expanded Full Sidebar'}</span>
                  </span>
                  <span className="text-brand font-bold">Toggle</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Responsive Slide-Over Drawer:
 * Right slide-over on Tablet/Laptop/Desktop; thumb-friendly sheet on Mobile.
 */
export function SideDrawer({
  open,
  onClose,
  title,
  subtitle,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[85] flex items-end sm:items-stretch sm:justify-end">
      <div
        className="fixed inset-0 bg-slate-900/50 backdrop-blur-[2px] awf-fade-in"
        onClick={onClose}
      />
      <div className="relative z-10 w-full sm:max-w-xl bg-surface max-h-[92dvh] sm:max-h-none sm:h-full rounded-t-2xl sm:rounded-none shadow-2xl border-t sm:border-t-0 sm:border-l border-border flex flex-col overflow-hidden awf-drawer-responsive">
        <div className="h-[3px] w-full shrink-0" style={{ background: 'var(--hero-grad)' }} />
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-border flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-extrabold text-navy truncate">{title}</h2>
            {subtitle && <p className="text-xs text-slate-500 truncate mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border text-xs font-semibold text-slate-600 hover:bg-slate-50 shrink-0"
          >
            <span>Close</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div
          className="flex-1 overflow-y-auto p-4 sm:p-5"
          style={{ paddingBottom: 'calc(20px + env(safe-area-inset-bottom, 0px))' }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
