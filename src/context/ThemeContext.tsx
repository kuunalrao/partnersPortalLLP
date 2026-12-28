'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';

export interface PortalTheme {
  id: string;
  label: string;
  primary: string;
  hover: string;
  soft: string;
  ink: string;
}

export const PORTAL_THEMES: PortalTheme[] = [
  { id: 'awf-green', label: 'AUTOWORKFLOW Green', primary: '#0F9D58', hover: '#0B8043', soft: '#E6F4EA', ink: '#0B5D33' },
  { id: 'indigo', label: 'Indigo', primary: '#4F46E5', hover: '#4338CA', soft: '#EEF2FF', ink: '#312E81' },
  { id: 'sapphire', label: 'Sapphire', primary: '#1D4ED8', hover: '#1E40AF', soft: '#EFF6FF', ink: '#1E3A8A' },
  { id: 'burgundy', label: 'Burgundy', primary: '#881337', hover: '#6B0F2B', soft: '#FFF1F2', ink: '#5C0B23' },
  { id: 'gold', label: 'Gold', primary: '#B45309', hover: '#92400E', soft: '#FEF3C7', ink: '#78350F' },
  { id: 'emerald', label: 'Emerald', primary: '#047857', hover: '#065F46', soft: '#ECFDF5', ink: '#064E3B' },
  { id: 'royal-plum', label: 'Royal Plum', primary: '#6B21A8', hover: '#581C87', soft: '#FAF5FF', ink: '#4C1D95' },
  { id: 'peacock-teal', label: 'Peacock Teal', primary: '#0F766E', hover: '#115E59', soft: '#F0FDFA', ink: '#134E4A' },
  { id: 'rose-quartz', label: 'Rose Quartz', primary: '#BE185D', hover: '#9D174D', soft: '#FDF2F8', ink: '#831843' },
];

interface ThemeContextValue {
  theme: PortalTheme;
  themes: PortalTheme[];
  setThemeById: (id: string) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: PORTAL_THEMES[0],
  themes: PORTAL_THEMES,
  setThemeById: () => {},
});

const STORAGE_KEY = 'awf_partner_portal_theme';

function applyCssVars(t: PortalTheme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--brand-primary', t.primary);
  root.style.setProperty('--brand-hover', t.hover);
  root.style.setProperty('--brand-soft', t.soft);
  root.style.setProperty('--brand-ink', t.ink);
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<PortalTheme>(PORTAL_THEMES[0]);

  useEffect(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null;
    const found = PORTAL_THEMES.find((t) => t.id === saved) || PORTAL_THEMES[0];
    setTheme(found);
    applyCssVars(found);
  }, []);

  const setThemeById = (id: string) => {
    const found = PORTAL_THEMES.find((t) => t.id === id) || PORTAL_THEMES[0];
    setTheme(found);
    applyCssVars(found);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, found.id);
    }
  };

  return (
    <ThemeContext.Provider value={{ theme, themes: PORTAL_THEMES, setThemeById }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function usePortalTheme() {
  return useContext(ThemeContext);
}
