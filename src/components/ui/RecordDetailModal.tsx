'use client';

import React, { useEffect, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { X, FileText, History, RefreshCw, ChevronDown, ChevronUp } from 'lucide-react';
import { db } from '@/lib/firebase/config';
import { formatDateTimeIST } from '@/lib/utils/format';
import type { AuditLogDoc } from '@/types/partnerSchema';

export interface DetailField {
  label: string;
  value: React.ReactNode;
  fullWidth?: boolean;
  mono?: boolean;
}

interface RecordDetailModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  badgeText?: string;
  fields: DetailField[];
  /** Firestore docId used to query audit_logs where target_doc_id == logTargetDocId */
  logTargetDocId?: string;
  /** Optional partnerOrgId to include org-wide logs as well (useful on Partner Org pop-ups) */
  logPartnerOrgId?: string;
  /** Optional extra custom section (e.g. related ledger items or quick action buttons) */
  extraContent?: React.ReactNode;
  footerActions?: React.ReactNode;
}

export function RecordDetailModal({
  open,
  onClose,
  title,
  subtitle,
  badgeText,
  fields,
  logTargetDocId,
  logPartnerOrgId,
  extraContent,
  footerActions,
}: RecordDetailModalProps) {
  const [activeTab, setActiveTab] = useState<'DETAILS' | 'LOGS'>('DETAILS');
  const [logs, setLogs] = useState<AuditLogDoc[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

  const loadLogs = async () => {
    if (!logTargetDocId && !logPartnerOrgId) {
      setLogs([]);
      return;
    }
    setLogsLoading(true);
    setLogsError(null);
    try {
      const merged = new Map<string, AuditLogDoc>();

      if (logTargetDocId) {
        const snap1 = await getDocs(
          query(collection(db, 'audit_logs'), where('target_doc_id', '==', logTargetDocId))
        );
        snap1.docs.forEach((d) => merged.set(d.id, d.data() as AuditLogDoc));
      }

      if (logPartnerOrgId) {
        const snap2 = await getDocs(
          query(collection(db, 'audit_logs'), where('partnerOrgId', '==', logPartnerOrgId))
        );
        snap2.docs.forEach((d) => merged.set(d.id, d.data() as AuditLogDoc));
      }

      const sorted = Array.from(merged.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setLogs(sorted);
    } catch (err: unknown) {
      setLogsError(
        err instanceof Error
          ? err.message
          : 'Audit logs could not be loaded for this role.'
      );
    } finally {
      setLogsLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setActiveTab('DETAILS');
    setExpandedLogId(null);
    void loadLogs();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, logTargetDocId, logPartnerOrgId]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div
        className="fixed inset-0 bg-slate-900/55 backdrop-blur-[3px] awf-fade-in"
        onClick={onClose}
      />

      <div className="relative z-10 w-full sm:max-w-3xl max-h-[92dvh] bg-surface rounded-t-2xl sm:rounded-2xl border border-border shadow-2xl flex flex-col overflow-hidden awf-modal-pop">
        {/* Accent top bar */}
        <div className="h-[3.5px] w-full shrink-0" style={{ background: 'var(--hero-grad)' }} />

        {/* Header */}
        <div className="px-5 py-4 border-b border-border flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base sm:text-lg font-extrabold text-navy truncate">
                {title}
              </h2>
              {badgeText && (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-brand-soft text-brand-ink">
                  {badgeText}
                </span>
              )}
            </div>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5 truncate">{subtitle}</p>}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close detail modal"
            className="w-8 h-8 rounded-lg border border-border flex items-center justify-center text-slate-500 hover:text-navy hover:bg-slate-50 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Bar: All Details vs All Forensic Logs */}
        <div className="px-5 pt-3 pb-2 border-b border-border bg-slate-50/70 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('DETAILS')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === 'DETAILS'
                  ? 'bg-brand text-white shadow-sm'
                  : 'bg-surface border border-border text-slate-600 hover:text-navy'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Complete Details</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('LOGS')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === 'LOGS'
                  ? 'bg-brand text-white shadow-sm'
                  : 'bg-surface border border-border text-slate-600 hover:text-navy'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>All Activity Logs ({logs.length})</span>
            </button>
          </div>

          {activeTab === 'LOGS' && (
            <button
              type="button"
              onClick={() => void loadLogs()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-border bg-surface text-[11px] font-semibold text-slate-600 hover:text-navy"
            >
              <RefreshCw className={`w-3 h-3 ${logsLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {activeTab === 'DETAILS' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {fields.map((f, idx) => (
                  <div
                    key={`${f.label}-${idx}`}
                    className={`p-3 rounded-xl bg-slate-50 border border-border min-w-0 ${
                      f.fullWidth ? 'sm:col-span-2' : ''
                    }`}
                  >
                    <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
                      {f.label}
                    </p>
                    <div
                      className={`mt-1 text-xs sm:text-sm font-semibold text-navy break-words ${
                        f.mono ? 'font-mono text-xs' : ''
                      }`}
                    >
                      {f.value !== undefined && f.value !== null && f.value !== '' ? f.value : '—'}
                    </div>
                  </div>
                ))}
              </div>

              {extraContent}
            </>
          ) : (
            <div className="space-y-3">
              {logsLoading ? (
                <p className="text-xs text-slate-500 text-center py-8">Loading forensic logs...</p>
              ) : logsError ? (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  {logsError}
                </div>
              ) : logs.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">
                  No audit trail events logged for this record yet.
                </p>
              ) : (
                logs.map((log) => {
                  const isOpen = expandedLogId === log.id;
                  const hasSnapshots = Boolean(log.before_snapshot_json || log.after_snapshot_json);
                  return (
                    <div
                      key={log.id}
                      className="p-3.5 rounded-xl border border-border bg-slate-50/70 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-navy">{log.action}</span>
                          <span className="px-2 py-0.5 rounded bg-brand-soft text-brand-ink text-[10.5px] font-bold">
                            {log.actor_role}
                          </span>
                        </div>
                        <span className="text-[11px] font-medium text-slate-500">
                          {formatDateTimeIST(log.createdAt)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span className="font-mono">
                          {log.target_collection}/{log.target_doc_id} • UID: {log.actor_uid}
                        </span>
                        {hasSnapshots && (
                          <button
                            type="button"
                            onClick={() => setExpandedLogId(isOpen ? null : log.id)}
                            className="inline-flex items-center gap-1 font-semibold text-brand hover:underline"
                          >
                            <span>{isOpen ? 'Hide Snapshot' : 'Inspect Snapshot'}</span>
                            {isOpen ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>

                      {isOpen && hasSnapshots && (
                        <div className="pt-2 border-t border-border grid grid-cols-1 gap-2">
                          {log.before_snapshot_json && (
                            <div>
                              <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">
                                Before Snapshot
                              </p>
                              <pre className="p-2.5 rounded-lg bg-surface border border-border text-[11px] font-mono overflow-x-auto whitespace-pre-wrap">
                                {formatJsonPretty(log.before_snapshot_json)}
                              </pre>
                            </div>
                          )}
                          {log.after_snapshot_json && (
                            <div>
                              <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">
                                After Snapshot
                              </p>
                              <pre className="p-2.5 rounded-lg bg-surface border border-border text-[11px] font-mono overflow-x-auto whitespace-pre-wrap">
                                {formatJsonPretty(log.after_snapshot_json)}
                              </pre>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="px-5 py-3 border-t border-border bg-slate-50 flex flex-wrap items-center justify-end gap-2 shrink-0"
          style={{ paddingBottom: 'calc(12px + env(safe-area-inset-bottom, 0px))' }}
        >
          {footerActions}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-border bg-surface text-xs font-bold text-navy hover:bg-slate-100"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function formatJsonPretty(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}
