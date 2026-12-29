'use client';

import React from 'react';
import { Calendar, RotateCcw } from 'lucide-react';

export interface DateRangeValue {
  from: string; // YYYY-MM-DD or ''
  to: string; // YYYY-MM-DD or ''
}

export const EMPTY_DATE_RANGE: DateRangeValue = { from: '', to: '' };

function toDateInputIST(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

export function isEpochInDateRange(epochMs: number | undefined, range: DateRangeValue): boolean {
  if (!range.from && !range.to) return true;
  if (!epochMs) return false;
  const dateStr = toDateInputIST(new Date(epochMs));
  if (range.from && dateStr < range.from) return false;
  if (range.to && dateStr > range.to) return false;
  return true;
}

export function isDateStringInRange(dateStr: string | undefined, range: DateRangeValue): boolean {
  if (!range.from && !range.to) return true;
  if (!dateStr) return false;
  const normalized = dateStr.length === 7 ? `${dateStr}-01` : dateStr.slice(0, 10);
  if (range.from && normalized < range.from) return false;
  if (range.to && normalized > range.to) return false;
  return true;
}

interface DateRangeFilterProps {
  value: DateRangeValue;
  onChange: (next: DateRangeValue) => void;
  label?: string;
  compact?: boolean;
}

export function DateRangeFilter({
  value,
  onChange,
  label = 'Date Range',
  compact = false,
}: DateRangeFilterProps) {
  const applyPreset = (preset: 'ALL' | 'TODAY' | '7D' | '30D' | 'MONTH' | 'QUARTER') => {
    if (preset === 'ALL') {
      onChange(EMPTY_DATE_RANGE);
      return;
    }
    const now = new Date();
    const today = toDateInputIST(now);
    if (preset === 'TODAY') {
      onChange({ from: today, to: today });
      return;
    }
    if (preset === '7D') {
      const start = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
      onChange({ from: toDateInputIST(start), to: today });
      return;
    }
    if (preset === '30D') {
      const start = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
      onChange({ from: toDateInputIST(start), to: today });
      return;
    }
    if (preset === 'MONTH') {
      onChange({ from: `${today.slice(0, 7)}-01`, to: today });
      return;
    }
    const start = new Date(now.getTime() - 89 * 24 * 60 * 60 * 1000);
    onChange({ from: toDateInputIST(start), to: today });
  };

  const hasRange = Boolean(value.from || value.to);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
          <Calendar className="w-3 h-3 text-brand" />
          <span>{label}</span>
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'TODAY', txt: 'Today' },
              { id: '7D', txt: '7D' },
              { id: '30D', txt: '30D' },
              { id: 'MONTH', txt: 'Month' },
              { id: 'QUARTER', txt: '90D' },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id)}
              className="px-2 py-0.5 rounded-md border border-border bg-slate-50 hover:bg-brand-soft hover:text-brand-ink text-[10.5px] font-semibold text-slate-600 transition-colors"
            >
              {p.txt}
            </button>
          ))}
          {hasRange && (
            <button
              type="button"
              onClick={() => applyPreset('ALL')}
              title="Clear date range"
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-red-50 text-red-700 text-[10.5px] font-semibold"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <input
          type="date"
          aria-label="From date"
          value={value.from}
          onChange={(e) => onChange({ ...value, from: e.target.value })}
          className={`w-full rounded-lg border border-border bg-surface text-navy ${
            compact ? 'h-9 px-2 text-xs' : 'h-10 px-2.5 text-xs sm:text-sm'
          }`}
        />
        <input
          type="date"
          aria-label="To date"
          value={value.to}
          onChange={(e) => onChange({ ...value, to: e.target.value })}
          className={`w-full rounded-lg border border-border bg-surface text-navy ${
            compact ? 'h-9 px-2 text-xs' : 'h-10 px-2.5 text-xs sm:text-sm'
          }`}
        />
      </div>
    </div>
  );
}
