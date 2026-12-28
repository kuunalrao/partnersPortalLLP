'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import {
  FileSearch,
  Download,
  Activity,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Search,
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { db } from '@/lib/firebase/config';
import { localDb } from '@/lib/db/dexie';
import { formatDateTimeIST } from '@/lib/utils/format';
import type { AuditLogDoc, SyncTelemetryDoc } from '@/types/partnerSchema';

function csvEscape(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export default function HQAuditSyncPage() {
  const partners = useLiveQuery(async () => (localDb ? localDb.partners.toArray() : []), [], []);
  const ledger = useLiveQuery(
    async () => (localDb ? localDb.commission_ledger.toArray() : []),
    [],
    []
  );
  const invoices = useLiveQuery(
    async () => (localDb ? localDb.partner_invoices.toArray() : []),
    [],
    []
  );

  const [auditLogs, setAuditLogs] = useState<AuditLogDoc[]>([]);
  const [telemetry, setTelemetry] = useState<SyncTelemetryDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [exportMonth, setExportMonth] = useState('ALL');

  const fetchLogsAndTelemetry = async () => {
    setLoading(true);
    try {
      const [audSnap, telSnap] = await Promise.all([
        getDocs(query(collection(db, 'audit_logs'), orderBy('createdAt', 'desc'), limit(150))),
        getDocs(query(collection(db, 'sync_telemetry'), orderBy('started_at', 'desc'), limit(50))),
      ]);
      setAuditLogs(audSnap.docs.map((d) => d.data() as AuditLogDoc));
      setTelemetry(telSnap.docs.map((d) => d.data() as SyncTelemetryDoc));
    } catch {
      // Collections empty or awaiting first sync run
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchLogsAndTelemetry();
  }, []);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter((l) =>
      `${l.action} ${l.actor_role} ${l.target_collection} ${l.target_doc_id} ${l.partnerOrgId}`
        .toLowerCase()
        .includes(q)
    );
  }, [auditLogs, search]);

  const syncSuccessRate = useMemo(() => {
    if (telemetry.length === 0) return 100;
    const ok = telemetry.filter((t) => t.status === 'SUCCESS').length;
    return Number(((ok / telemetry.length) * 100).toFixed(1));
  }, [telemetry]);

  const billingMonths = useMemo(() => {
    const set = new Set<string>();
    ledger.forEach((l) => {
      if (l.billing_month) set.add(l.billing_month);
    });
    return Array.from(set).sort().reverse();
  }, [ledger]);

  // Filtered CSV Export for CA Reconciliation (GST, TDS 194H/194J, Net Transfers, UTR)
  const handleExportCaCsv = () => {
    const partnerById = new Map(partners.map((p) => [p.id, p]));
    const invoiceById = new Map(invoices.map((i) => [i.id, i]));

    const rows = ledger.filter(
      (l) => exportMonth === 'ALL' || l.billing_month === exportMonth
    );

    const headers = [
      'Entry_Code',
      'Billing_Month',
      'Partner_Code',
      'Partner_Org',
      'Client_Base_ExGST_INR',
      'Client_GST_Excluded_INR',
      'Commission_Pct',
      'Gross_Commission_INR',
      'Partner_Invoice_No',
      'Partner_GST_INR',
      'TDS_Section',
      'TDS_Deducted_INR',
      'Net_Payable_INR',
      'Status',
      'UTR_Number',
    ];

    const lines = [headers.join(',')];
    for (const r of rows) {
      const p = partnerById.get(r.partnerOrgId);
      const inv = r.invoice_id ? invoiceById.get(r.invoice_id) : undefined;
      lines.push(
        [
          r.entry_code,
          r.billing_month,
          p?.partner_code || r.partnerOrgId,
          p?.org_name || '',
          r.client_collected_base_inr,
          r.client_gst_excluded_inr,
          r.commission_pct,
          r.gross_commission_inr,
          inv?.invoice_number || '',
          inv?.gst_amount_inr ?? r.partner_gst_inr,
          r.tds_section,
          inv?.tds_amount_inr ?? r.tds_deducted_inr,
          inv?.net_transfer_inr ?? r.net_payable_inr,
          r.status,
          r.utr_number || inv?.utr_number || '',
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `AWF_Partner_CA_Reconciliation_${exportMonth}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AppShell
      pageTitle="Audit Logs & Sync Health"
      pageSubtitle="Immutable forensic trail, GAS Delta Sync telemetry, and CA GST/TDS CSV export"
      allowedRoles={['super_admin', 'finance_admin']}
      headerActions={
        <button
          type="button"
          onClick={fetchLogsAndTelemetry}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-surface hover:bg-slate-50 text-xs font-semibold text-navy"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      }
    >
      {/* Top Row: CA Export Box + GAS Sync Health KPI */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 mb-6">
        <div className="lg:col-span-7 awf-card p-5 flex flex-col justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-navy">
              CA Reconciliation Export (GST &amp; TDS 194H / 194J)
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Downloads itemized ex-GST base revenue, partner GST, TDS deductions, net bank
              transfers, and UTR numbers for quarterly compliance filings.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={exportMonth}
              onChange={(e) => setExportMonth(e.target.value)}
              className="px-3 py-2 rounded-lg border border-border bg-surface text-xs font-semibold text-navy"
            >
              <option value="ALL">All Billing Months</option>
              {billingMonths.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleExportCaCsv}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold"
            >
              <Download className="w-4 h-4" />
              <span>Export CA CSV</span>
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 awf-card p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-brand" />
              <h2 className="text-sm font-bold text-navy">GAS Delta Sync Health</h2>
            </div>
            <span
              className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                syncSuccessRate >= 99.5
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-50 text-amber-800'
              }`}
            >
              {syncSuccessRate}% Success
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Target SLA: &gt;=99.5% across 15–30 min background sync passes.
          </p>
          <div className="mt-3 space-y-1.5 max-h-28 overflow-y-auto text-xs">
            {telemetry.length === 0 ? (
              <p className="text-slate-400">Awaiting first GAS_PartnerDeltaSync execution.</p>
            ) : (
              telemetry.slice(0, 4).map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between py-1 border-b border-border/60 last:border-0"
                >
                  <span className="flex items-center gap-1.5 font-medium text-navy">
                    {t.status === 'SUCCESS' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                    )}
                    {t.job_name} ({t.docs_processed} docs)
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {formatDateTimeIST(t.finished_at)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Immutable Audit Trail Table */}
      <div className="awf-card overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileSearch className="w-4 h-4 text-brand" />
            <h2 className="text-sm font-bold text-navy">
              Immutable Forensic Audit Log ({filteredLogs.length})
            </h2>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter action, role, collection..."
              className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-border text-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Timestamp (IST)</th>
                <th className="py-3 px-4">Action</th>
                <th className="py-3 px-4">Actor Role</th>
                <th className="py-3 px-4">Target Collection / Doc</th>
                <th className="py-3 px-4">Snapshot</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-xs">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-500">
                    No forensic events logged yet.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 whitespace-nowrap text-slate-600">
                      {formatDateTimeIST(log.createdAt)}
                    </td>
                    <td className="py-3 px-4 font-bold text-navy whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-slate-100 font-semibold text-navy">
                        {log.actor_role}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-600">
                      {log.target_collection}/{log.target_doc_id}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-500 max-w-xs truncate">
                      {log.after_snapshot_json || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
