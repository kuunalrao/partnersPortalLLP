// src/lib/utils/format.ts

export function formatINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(safe);
}

export function formatDateIST(epochMs?: number): string {
  if (!epochMs) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(epochMs));
}

export function formatDateTimeIST(epochMs?: number): string {
  if (!epochMs) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(epochMs));
}

export function daysRemaining(targetMs?: number, nowMs = Date.now()): number {
  if (!targetMs) return 0;
  return Math.ceil((targetMs - nowMs) / (24 * 60 * 60 * 1000));
}

export function daysElapsed(startMs?: number, nowMs = Date.now()): number {
  if (!startMs) return 0;
  return Math.floor((nowMs - startMs) / (24 * 60 * 60 * 1000));
}
