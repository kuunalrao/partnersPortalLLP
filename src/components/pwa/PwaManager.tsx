'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { Download, RefreshCw, Share, PlusSquare, Smartphone, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface PwaContextValue {
  canInstall: boolean;
  isInstalled: boolean;
  isIos: boolean;
  triggerInstall: () => Promise<void>;
  openIosGuide: () => void;
}

const PwaContext = createContext<PwaContextValue>({
  canInstall: false,
  isInstalled: false,
  isIos: false,
  triggerInstall: async () => {},
  openIosGuide: () => {},
});

const BANNER_DISMISSED_KEY = 'awf_pwa_banner_dismissed_v1';

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [iosGuideOpen, setIosGuideOpen] = useState(false);
  const [showFloatingPrompt, setShowFloatingPrompt] = useState(false);
  const [updateWaiting, setUpdateWaiting] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // 1. Detect if already running as installed standalone PWA
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(standalone);

    // 2. Detect iOS Safari (which uses Share -> Add to Home Screen)
    const ua = window.navigator.userAgent || '';
    const iosDevice = /iPad|iPhone|iPod/.test(ua) && !(window as unknown as { MSStream?: unknown }).MSStream;
    setIsIos(iosDevice);

    // 3. Capture Chrome / Edge / Android beforeinstallprompt
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      const dismissed = window.localStorage.getItem(BANNER_DISMISSED_KEY) === 'true';
      if (!dismissed && !standalone) {
        setTimeout(() => setShowFloatingPrompt(true), 2500);
      }
    };

    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setShowFloatingPrompt(false);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);

    // Show subtle iOS install banner on mobile Safari if not yet installed
    if (iosDevice && !standalone && window.localStorage.getItem(BANNER_DISMISSED_KEY) !== 'true') {
      setTimeout(() => setShowFloatingPrompt(true), 3200);
    }

    // 4. Register Service Worker + listen for seamless auto-updates
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then((reg) => {
          if (reg.waiting) {
            setUpdateWaiting(reg.waiting);
          }
          reg.addEventListener('updatefound', () => {
            const newWorker = reg.installing;
            if (!newWorker) return;
            newWorker.addEventListener('statechange', () => {
              if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                setUpdateWaiting(newWorker);
              }
            });
          });
        })
        .catch(() => {
          // Non-fatal in unsupported private tabs
        });

      let refreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!refreshing) {
          refreshing = true;
          window.location.reload();
        }
      });
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const triggerInstall = useCallback(async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setIsInstalled(true);
        setShowFloatingPrompt(false);
      }
      setDeferredPrompt(null);
      return;
    }
    if (isIos) {
      setIosGuideOpen(true);
    }
  }, [deferredPrompt, isIos]);

  const dismissBanner = () => {
    setShowFloatingPrompt(false);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(BANNER_DISMISSED_KEY, 'true');
    }
  };

  const applySwUpdate = () => {
    if (updateWaiting) {
      updateWaiting.postMessage({ type: 'SKIP_WAITING' });
    } else if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  const canInstall = !isInstalled && (Boolean(deferredPrompt) || isIos);

  return (
    <PwaContext.Provider
      value={{
        canInstall,
        isInstalled,
        isIos,
        triggerInstall,
        openIosGuide: () => setIosGuideOpen(true),
      }}
    >
      {children}

      {/* Floating PWA Auto-Update Toast */}
      {updateWaiting && (
        <div className="fixed bottom-20 md:bottom-5 right-4 z-[95] awf-card px-4 py-3 shadow-xl border-brand/40 flex items-center gap-3 max-w-xs awf-slide-up">
          <div className="w-9 h-9 rounded-full bg-brand-soft text-brand-ink flex items-center justify-center shrink-0">
            <RefreshCw className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-navy">Portal Update Ready</p>
            <p className="text-[11px] text-slate-500">Tap refresh for the latest version.</p>
          </div>
          <button
            type="button"
            onClick={applySwUpdate}
            className="px-3 py-1.5 rounded-lg bg-brand text-white text-xs font-bold hover:bg-brand-hover shrink-0"
          >
            Refresh
          </button>
        </div>
      )}

      {/* Subtle Install App Floating Banner (Mobile / Tablet / Desktop) */}
      {showFloatingPrompt && canInstall && !updateWaiting && (
        <div className="fixed bottom-[76px] md:bottom-5 left-3 right-3 md:left-auto md:right-5 md:w-[360px] z-[85] awf-card p-3.5 shadow-2xl border-brand/30 flex items-center gap-3 awf-slide-up">
          <div className="w-11 h-11 rounded-xl bg-white border border-border p-1.5 shadow-sm flex items-center justify-center shrink-0">
            <img src="/logo-mark.png" alt="AUTOWORKFLOW" className="w-full h-full object-contain" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-display text-xs font-extrabold text-navy truncate">
              Install AUTOWORKFLOW App
            </p>
            <p className="text-[11px] text-slate-500 leading-snug">
              Offline deal locking &amp; instant 1-tap access on this device.
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={triggerInstall}
              style={{ background: 'var(--pill-grad)' }}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-white text-xs font-bold shadow-sm hover:brightness-105"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Install</span>
            </button>
            <button
              type="button"
              onClick={dismissBanner}
              aria-label="Dismiss install prompt"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-navy hover:bg-slate-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* iOS Safari Add-to-Home-Screen Guide Sheet */}
      {iosGuideOpen && (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div
            className="fixed inset-0 bg-slate-900/55 backdrop-blur-[2px]"
            onClick={() => setIosGuideOpen(false)}
          />
          <div className="relative z-10 w-full sm:max-w-md bg-surface rounded-t-2xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden awf-slide-up">
            <div className="h-[3px] w-full" style={{ background: 'var(--hero-grad)' }} />
            <div className="p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-brand-soft text-brand-ink flex items-center justify-center">
                    <Smartphone className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-display text-sm font-extrabold text-navy">
                      Install on iPhone / iPad
                    </h3>
                    <p className="text-[11px] text-slate-500">2 quick taps in Safari</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIosGuideOpen(false)}
                  className="w-8 h-8 rounded-lg border border-border flex items-center justify-center text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <ol className="space-y-3 text-xs text-slate-600">
                <li className="flex items-start gap-3 p-3 rounded-xl bg-slate-50 border border-border">
                  <Share className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                  <span>
                    Tap the <strong>Share</strong> icon in Safari&apos;s toolbar at the bottom of
                    your screen.
                  </span>
                </li>
                <li className="flex items-start gap-3 p-3 rounded-xl bg-slate-50 border border-border">
                  <PlusSquare className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                  <span>
                    Scroll down and tap <strong>Add to Home Screen</strong>, then tap{' '}
                    <strong>Add</strong>.
                  </span>
                </li>
              </ol>

              <button
                type="button"
                onClick={() => setIosGuideOpen(false)}
                className="w-full py-2.5 rounded-xl bg-navy text-white text-xs font-bold"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}
    </PwaContext.Provider>
  );
}

export function usePwaInstall() {
  return useContext(PwaContext);
}
