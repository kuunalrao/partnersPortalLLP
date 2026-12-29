'use client';

import React from 'react';

interface BrandLoaderProps {
  title?: string;
  subtitle?: string;
  fullScreen?: boolean;
  darkBackdrop?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

/**
 * Executive Circular Loader:
 * AUTOWORKFLOW™ logo remains 100% upright and stable in the center while
 * only the outer orbital rings and ambient pulse halo spin smoothly around it.
 */
export function BrandLoader({
  title = 'AUTOWORKFLOW™',
  subtitle = 'Syncing partner workspace...',
  fullScreen = true,
  darkBackdrop = false,
  size = 'md',
}: BrandLoaderProps) {
  const dimClass =
    size === 'sm'
      ? 'w-14 h-14'
      : size === 'lg'
        ? 'w-28 h-28'
        : 'w-24 h-24';

  const imgPadClass =
    size === 'sm' ? 'p-2.5' : size === 'lg' ? 'p-5' : 'p-4';

  const loaderCore = (
    <div className="flex flex-col items-center justify-center text-center select-none awf-fade-in">
      <div className={`relative flex items-center justify-center ${dimClass}`}>
        {/* Ambient pulse halo */}
        <span className="awf-loader-halo" aria-hidden="true" />

        {/* Outer brand spinning ring */}
        <span className="awf-loader-ring-outer" aria-hidden="true" />

        {/* Inner counter-spinning accent ring */}
        <span className="awf-loader-ring-inner" aria-hidden="true" />

        {/* Crisp white circular disc with STABLE upright AUTOWORKFLOW emblem */}
        <div
          className={`relative z-10 w-[82%] h-[82%] rounded-full bg-white shadow-lg border border-slate-200/80 flex items-center justify-center overflow-hidden ${imgPadClass}`}
        >
          <img
            src="/logo-mark.png"
            alt="AUTOWORKFLOW"
            className="w-full h-full object-contain"
          />
        </div>
      </div>

      {title && (
        <p
          className={`mt-5 font-display text-base font-extrabold tracking-tight ${
            darkBackdrop ? 'text-white' : 'text-navy'
          }`}
        >
          {title}
        </p>
      )}
      {subtitle && (
        <p
          className={`mt-1 text-xs font-medium ${
            darkBackdrop ? 'text-slate-300' : 'text-slate-500'
          }`}
        >
          {subtitle}
        </p>
      )}
    </div>
  );

  if (!fullScreen) {
    return <div className="py-10 flex items-center justify-center">{loaderCore}</div>;
  }

  return (
    <div
      className={`min-h-screen min-h-[100dvh] w-full flex items-center justify-center p-6 ${
        darkBackdrop ? 'awf-splash-backdrop' : 'bg-canvas'
      }`}
    >
      {loaderCore}
    </div>
  );
}
