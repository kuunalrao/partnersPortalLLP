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
  FileSearch,
  LogOut,
  Pin,
  PinOff,
  Palette,
  Clock,
  CheckCircle2,
  CloudUpload,
  WifiOff,
  ExternalLink,
  Check,
  ChevronRight,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { usePortalTheme } from '@/context/ThemeContext';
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

function BrandMark() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="8" fill="var(--brand-primary)" />
      <path
        d="M8.5 22L14.2 10H17.8L23.5 22H20.1L18.9 19.3H13.1L11.9 22H8.5ZM14.3 16.6H17.7L16 12.7L14.3 16.6Z"
        fill="#FFFFFF"
      />
      <circle cx="24" cy="9" r="2.5" fill="#F4B400" />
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
  const { theme, themes, setThemeById } = usePortalTheme();

  const [sidebarPinned, setSidebarPinned] = useState(true);
  const [sidebarHovered, setSidebarHovered] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [istTime, setIstTime] = useState('');
  const [isOnline, setIsOnline] = useState(true);
  const [isSyncingNow, setIsSyncingNow] = useState(false);

  const pendingOutboxCount = useLiveQuery(
    async () => (localDb ? localDb.outbox.count() : 0),
    [],
    0
  );

  // Restore sidebar pin preference
  useEffect(() => {
    const savedPin = window.localStorage.getItem('awf_sidebar_pinned');
    if (savedPin !== null) setSidebarPinned(savedPin === 'true');
  }, []);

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

  // Online/offline network state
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

  const togglePin = () => {
    const next = !sidebarPinned;
    setSidebarPinned(next);
    window.localStorage.setItem('awf_sidebar_pinned', String(next));
  };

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
  const expanded = sidebarPinned || sidebarHovered;

  const visibleHqNav = useMemo(
    () => (role ? HQ_NAV.filter((item) => item.roles.includes(role)) : []),
    [role]
  );

  const visiblePartnerNav = useMemo(
    () => (role ? PARTNER_NAV.filter((item) => item.roles.includes(role)) : []),
    [role]
  );

  // Mobile 4-tab bottom navigation bar
  const mobileTabs = useMemo(() => {
    if (isHQ && isInHQ) {
      return visibleHqNav.slice(0, 4);
    }
    if (role === 'partner_member') {
      return visiblePartnerNav.slice(0, 4);
    }
    // Partner Admin & Referrer: Home, Pipeline, Payouts, New Deal / Sales Kit
    const preferred = ['/portal/dashboard', '/portal/deals', '/portal/payouts', '/portal/deals/new'];
    const mapped = preferred
      .map((href) => visiblePartnerNav.find((n) => n.href === href))
      .filter(Boolean) as NavItem[];
    return mapped.length === 4 ? mapped : visiblePartnerNav.slice(0, 4);
  }, [isHQ, isInHQ, role, visibleHqNav, visiblePartnerNav]);

  if (loading || !user || !role) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="awf-card px-6 py-5 flex items-center gap-3 shadow-sm">
          <BrandMark />
          <div>
            <p className="text-sm font-semibold text-navy">Loading Partner Portal...</p>
            <p className="text-xs text-slate-500">Verifying session & local IndexedDB store</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-navy flex">
      {/* Desktop Expandable Mini-Rail Sidebar */}
      <aside
        onMouseEnter={() => setSidebarHovered(true)}
        onMouseLeave={() => setSidebarHovered(false)}
        className={`hidden md:flex flex-col fixed inset-y-0 left-0 z-30 bg-surface border-r border-border transition-all duration-200 ${
          expanded ? 'w-64 shadow-sm' : 'w-[72px]'
        }`}
      >
        {/* Flush-left corporate brand mark + pin lock */}
        <div className="h-16 px-4 border-b border-border flex items-center justify-between gap-2">
          <Link
            href={isHQ ? '/hq/dashboard' : '/portal/dashboard'}
            className="flex items-center gap-2.5 min-w-0"
          >
            <BrandMark />
            {expanded && (
              <div className="min-w-0">
                <p className="text-sm font-bold tracking-tight text-navy truncate">
                  AUTOWORKFLOW
                </p>
                <p className="text-[11px] font-medium text-slate-500 truncate">
                  Partner Portal LLP
                </p>
              </div>
            )}
          </Link>
          {expanded && (
            <button
              type="button"
              onClick={togglePin}
              title={sidebarPinned ? 'Unpin sidebar to mini-rail' : 'Lock sidebar open'}
              className="p-1.5 rounded-lg text-slate-500 hover:text-navy hover:bg-slate-100 transition-colors"
            >
              {sidebarPinned ? <Pin className="w-4 h-4" /> : <PinOff className="w-4 h-4" />}
            </button>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-5">
          {visibleHqNav.length > 0 && (
            <div>
              {expanded && (
                <p className="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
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
                      title={!expanded ? item.label : undefined}
                      className={`flex items-center gap-3 px-2.5 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                        active
                          ? 'bg-brand-soft text-brand-ink'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-navy'
                      }`}
                    >
                      <Icon className="w-5 h-5 shrink-0" />
                      {expanded && <span className="truncate">{item.label}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          {visiblePartnerNav.length > 0 && (
            <div>
              {expanded && (
                <p className="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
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
                      title={!expanded ? item.label : undefined}
                      className={`flex items-center gap-3 px-2.5 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                        active
                          ? 'bg-brand-soft text-brand-ink'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-navy'
                      }`}
                    >
                      <Icon className="w-5 h-5 shrink-0" />
                      {expanded && <span className="truncate">{item.label}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </nav>

        {/* Sidebar Footer: User info, Sign Out, then AUTOWORKFLOW™ link directly below */}
        <div className="border-t border-border p-2.5 space-y-2">
          {expanded && (
            <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <p className="text-xs font-semibold text-navy truncate">
                {user.displayName || user.email}
              </p>
              <p className="text-[11px] text-slate-500 truncate">{formatRoleBadge(role)}</p>
            </div>
          )}

          <button
            type="button"
            onClick={handleLogout}
            title={!expanded ? 'Sign Out' : undefined}
            className="w-full flex items-center gap-3 px-2.5 py-2.5 rounded-lg text-sm font-medium text-slate-600 hover:text-errorRed hover:bg-red-50 transition-colors"
          >
            <LogOut className="w-5 h-5 shrink-0" />
            {expanded && <span>Sign Out</span>}
          </button>

          {/* AUTOWORKFLOW footer link positioned strictly beneath Sign Out */}
          <a
            href="https://autoworkflow.in"
            target="_blank"
            rel="noopener noreferrer"
            className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md text-[11px] font-semibold text-slate-500 hover:text-brand transition-colors ${
              expanded ? 'justify-between px-2.5' : 'justify-center'
            }`}
          >
            {expanded ? (
              <>
                <span>AUTOWORKFLOW™</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </>
            ) : (
              <span>AWF</span>
            )}
          </a>
        </div>
      </aside>

      {/* Main Content Area */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-all duration-200 pb-20 md:pb-0 ${
          sidebarPinned ? 'md:pl-64' : 'md:pl-[72px]'
        }`}
      >
        {/* Top Utility Header */}
        <header className="sticky top-0 z-20 h-16 bg-surface/95 backdrop-blur border-b border-border px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="md:hidden">
              <BrandMark />
            </div>
            <div className="min-w-0">
              <h1 className="text-base lg:text-lg font-bold text-navy truncate">{pageTitle}</h1>
              {pageSubtitle && (
                <p className="text-xs text-slate-500 truncate hidden sm:block">{pageSubtitle}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Live IST Clock Pill */}
            <div className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 border border-border text-xs font-medium text-slate-700">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              <span>{istTime || 'IST'}</span>
            </div>

            {/* IndexedDB Sync Status Pill */}
            <button
              type="button"
              onClick={handleManualFlush}
              title="IndexedDB local sync status (click to retry pending sync)"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium transition-colors ${
                !isOnline
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : pendingOutboxCount > 0
                    ? 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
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
                  <span className="hidden sm:inline">All Synced</span>
                </>
              )}
            </button>

            {/* Multi-Theme Picker */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setThemeOpen((o) => !o)}
                aria-label="Select color theme"
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-border bg-surface hover:bg-slate-50 text-slate-600 transition-colors"
              >
                <Palette className="w-4 h-4" />
              </button>

              {themeOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setThemeOpen(false)}
                  />
                  <div className="absolute right-0 mt-2 w-56 awf-card shadow-lg py-1.5 z-40">
                    <p className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Portal Theme
                    </p>
                    {themes.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setThemeById(t.id);
                          setThemeOpen(false);
                        }}
                        className="w-full px-3 py-2 text-left text-xs font-medium flex items-center justify-between hover:bg-slate-50"
                      >
                        <span className="flex items-center gap-2.5">
                          <span
                            className="w-3.5 h-3.5 rounded-full border border-black/10"
                            style={{ backgroundColor: t.primary }}
                          />
                          <span className="text-navy">{t.label}</span>
                        </span>
                        {theme.id === t.id && <Check className="w-3.5 h-3.5 text-brand" />}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            {headerActions}

            {/* Mobile Sign Out button */}
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Sign out"
              className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-border text-slate-600 hover:text-errorRed"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Anchored 4-Tab Bottom Navigation Bar (min 48x48px touch targets) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-surface border-t border-border px-2 py-1 grid grid-cols-4 gap-1">
        {mobileTabs.map((item) => {
          const Icon = item.icon;
          const active = normalizedPath === normalizePath(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`min-h-[48px] min-w-[48px] flex flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-medium transition-colors ${
                active ? 'text-brand bg-brand-soft/60' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="truncate max-w-[72px]">{item.shortLabel}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

/**
 * Reusable Right-Side Slide-Over Drawer (Zero Nested Modals per UI Spec)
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
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-900/35 backdrop-blur-[1px]"
        onClick={onClose}
      />
      <div className="relative z-10 w-full max-w-xl bg-surface h-full shadow-2xl border-l border-border flex flex-col">
        <div className="px-5 py-4 border-b border-border flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-navy truncate">{title}</h2>
            {subtitle && <p className="text-xs text-slate-500 truncate mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            <span>Close</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}
