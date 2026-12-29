'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark';

export interface PortalTheme {
  id: string;
  label: string;
  primary: string;
  hover: string;
  soft: string;
  ink: string;
  swatchGrad: string;
}

export const PORTAL_THEMES: PortalTheme[] = [
  {
    id: 'emerald',
    label: 'AWF Emerald',
    primary: '#0F9D58',
    hover: '#0B8043',
    soft: '#ECFDF5',
    ink: '#047857',
    swatchGrad: 'linear-gradient(95deg, #047857 0%, #0F9D58 100%)',
  },
  {
    id: 'indigo',
    label: 'Royal Indigo',
    primary: '#2E37A4',
    hover: '#242C8A',
    soft: '#EEF0FF',
    ink: '#2E37A4',
    swatchGrad: 'linear-gradient(95deg, #2B3499 0%, #4338CA 100%)',
  },
  {
    id: 'blue',
    label: 'Sapphire Blue',
    primary: '#2563EB',
    hover: '#1D4ED8',
    soft: '#EFF6FF',
    ink: '#1D4ED8',
    swatchGrad: 'linear-gradient(95deg, #1D4ED8 0%, #3B82F6 100%)',
  },
  {
    id: 'burgundy',
    label: 'Burgundy Wine',
    primary: '#9D174D',
    hover: '#831843',
    soft: '#FDF2F8',
    ink: '#9D174D',
    swatchGrad: 'linear-gradient(95deg, #7A123D 0%, #BE185D 100%)',
  },
  {
    id: 'amber',
    label: 'Obsidian Gold',
    primary: '#B88A1E',
    hover: '#966F14',
    soft: '#FDF8E7',
    ink: '#8C6610',
    swatchGrad: 'linear-gradient(95deg, #1C1917 0%, #B88A1E 100%)',
  },
  {
    id: 'plum',
    label: 'Royal Plum',
    primary: '#7E22CE',
    hover: '#6B21A8',
    soft: '#FAF5FF',
    ink: '#6B21A8',
    swatchGrad: 'linear-gradient(95deg, #581C87 0%, #9333EA 100%)',
  },
  {
    id: 'teal',
    label: 'Peacock Teal',
    primary: '#0F766E',
    hover: '#115E59',
    soft: '#F0FDFA',
    ink: '#0F766E',
    swatchGrad: 'linear-gradient(95deg, #0F5257 0%, #0D9488 100%)',
  },
  {
    id: 'rose',
    label: 'Rose Quartz',
    primary: '#E11D48',
    hover: '#BE123C',
    soft: '#FFF1F2',
    ink: '#BE123C',
    swatchGrad: 'linear-gradient(95deg, #9F1239 0%, #F43F5E 100%)',
  },
  {
    id: 'slate',
    label: 'Carbon Slate',
    primary: '#334155',
    hover: '#1E293B',
    soft: '#F1F5F9',
    ink: '#1E293B',
    swatchGrad: 'linear-gradient(95deg, #0F172A 0%, #475569 100%)',
  },
  {
    id: 'copper',
    label: 'Sunset Copper',
    primary: '#C2410C',
    hover: '#9A3412',
    soft: '#FFF7ED',
    ink: '#9A3412',
    swatchGrad: 'linear-gradient(95deg, #9A3412 0%, #EA580C 100%)',
  },
  {
    id: 'ocean',
    label: 'Ocean Cyan',
    primary: '#0284C7',
    hover: '#0369A1',
    soft: '#F0F9FF',
    ink: '#0369A1',
    swatchGrad: 'linear-gradient(95deg, #0369A1 0%, #0EA5E9 100%)',
  },
  {
    id: 'forest',
    label: 'Olive Forest',
    primary: '#3F6212',
    hover: '#365314',
    soft: '#F7FEE7',
    ink: '#365314',
    swatchGrad: 'linear-gradient(95deg, #365314 0%, #65A30D 100%)',
  },
];

interface ThemeContextValue {
  theme: PortalTheme;
  themes: PortalTheme[];
  mode: ThemeMode;
  sidebarCompact: boolean;
  setThemeById: (id: string) => void;
  setMode: (mode: ThemeMode) => void;
  toggleMode: () => void;
  setSidebarCompact: (compact: boolean) => void;
  toggleSidebarCompact: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: PORTAL_THEMES[0],
  themes: PORTAL_THEMES,
  mode: 'light',
  sidebarCompact: false,
  setThemeById: () => {},
  setMode: () => {},
  toggleMode: () => {},
  setSidebarCompact: () => {},
  toggleSidebarCompact: () => {},
});

const ACCENT_KEY = 'awf_partner_portal_accent';
const MODE_KEY = 'awf_partner_portal_mode';
const COMPACT_KEY = 'awf_partner_portal_compact';

function applyThemeAttributes(accentId: string, mode: ThemeMode, compact: boolean) {
  if (typeof document === 'undefined') return;
  document.body.setAttribute('data-accent', accentId);
  document.body.setAttribute('data-theme', mode);
  if (compact) {
    document.body.classList.add('sidebar-compact');
  } else {
    document.body.classList.remove('sidebar-compact');
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<PortalTheme>(PORTAL_THEMES[0]);
  const [mode, setModeState] = useState<ThemeMode>('light');
  const [sidebarCompact, setSidebarCompactState] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const savedAccent = window.localStorage.getItem(ACCENT_KEY);
    const savedMode = window.localStorage.getItem(MODE_KEY) === 'dark' ? 'dark' : 'light';
    const savedCompact = window.localStorage.getItem(COMPACT_KEY) === 'true';

    const found = PORTAL_THEMES.find((t) => t.id === savedAccent) || PORTAL_THEMES[0];
    setTheme(found);
    setModeState(savedMode);
    setSidebarCompactState(savedCompact);
    applyThemeAttributes(found.id, savedMode, savedCompact);
  }, []);

  const setThemeById = (id: string) => {
    const found = PORTAL_THEMES.find((t) => t.id === id) || PORTAL_THEMES[0];
    setTheme(found);
    applyThemeAttributes(found.id, mode, sidebarCompact);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(ACCENT_KEY, found.id);
    }
  };

  const setMode = (nextMode: ThemeMode) => {
    setModeState(nextMode);
    applyThemeAttributes(theme.id, nextMode, sidebarCompact);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(MODE_KEY, nextMode);
    }
  };

  const toggleMode = () => {
    setMode(mode === 'dark' ? 'light' : 'dark');
  };

  const setSidebarCompact = (compact: boolean) => {
    setSidebarCompactState(compact);
    applyThemeAttributes(theme.id, mode, compact);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(COMPACT_KEY, String(compact));
    }
  };

  const toggleSidebarCompact = () => {
    setSidebarCompact(!sidebarCompact);
  };

  return (
    <ThemeContext.Provider
      value={{
        theme,
        themes: PORTAL_THEMES,
        mode,
        sidebarCompact,
        setThemeById,
        setMode,
        toggleMode,
        setSidebarCompact,
        toggleSidebarCompact,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function usePortalTheme() {
  return useContext(ThemeContext);
}
