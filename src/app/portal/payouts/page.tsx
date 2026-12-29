'use client';

import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { doc, setDoc } from 'firebase/firestore';
import {
  Wallet,
  FileText,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Download,
  Clock,
  ChevronLeft,
  ChevronRight,
  Lock,
  Search,
  RotateCcw,
} from 'lucide-react';
import { AppShell, SideDrawer } from '@/components/shell/AppShell';
import { SearchableSelect, type SelectOption } from '@/components/ui/SearchableSelect';
import {
  DateRangeFilter,
  EMPTY_DATE_RANGE,
  isDateStringInRange,
  type DateRangeValue,
} from '@/components/ui/DateRangeFilter';
import { RecordDetailModal } from '@/components/ui/RecordDetailModal';
import { useAuth } from '@/context/AuthContext';
import { db } from '@/lib/firebase/config';
import { localDb } from '@/lib/db/dexie';
import { generateBusinessCode } from '@/lib/utils/lockKey';
import { queueAlert } from '@/lib/utils/alertQueue';
import { appendAuditLog } from '@/lib/utils/auditLog';
import { isDriveUploaderConfigured, uploadFileToDriveVault } from '@/lib/utils/driveUpload';
import { daysRemaining, formatDateIST, formatDateTimeIST, formatINR } from '@/lib/utils/format';
import type {
  ApprovalQueueDoc,
  CommissionLedgerDoc,
  PartnerInvoiceDoc,
} from '@/types/partnerSchema';

const PAGE_SIZE = 20;

const LEDGER_STATUS_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Ledger Statuses' },
  { value: 'ACCRUED_ESTIMATE', label: 'Accrued Estimate' },
  { value: 'CLIENT_PAID_ELIGIBLE', label: 'Eligible to Invoice' },
  { value: 'INVOICE_SUBMITTED', label: 'Invoice Submitted' },
  { value: 'L1_OPS_CHECKED', label: 'L1 Ops Checked' },
  { value: 'L2_FINANCE_APPROVED', label: 'L2 Finance Approved' },
  { value: 'L3_FOUNDER_RELEASED', label: 'L3 Founder Released' },
  { value: 'PAID', label: 'Paid (UTR Recorded)' },
  { value: 'CLAWBACK_ADJUSTED', label: 'Clawback Adjusted' },
  { value: 'FORFEITED_60D', label: 'Forfeited (60D)' },
];

const ENTRY_TYPE_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All Entry Types' },
  { value: 'RECURRING_COMM', label: 'Recurring Commission' },
  { value: 'CLIENT_REF_CREDIT', label: 'Client Referral Credit' },
  { value: 'CLAWBACK_DEBIT', label: 'Clawback Debit' },
  { value: 'BONUS_P3', label: 'Bonus P3 Module' },
];

const TDS_FILTER_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All TDS Sections' },
  { value: '194H', label: 'Section 194H' },
  { value: '194J', label: 'Section 194J' },
  { value: 'NA', label: 'NA / Pending' },
];

export default function PayoutsLedgerPage() {
  const { user, role, partnerOrgId, isHQ } = useAuth();

  const partnerOrg = useLiveQuery(
    async () => (localDb && partnerOrgId ? localDb.partners.get(partnerOrgId) : undefined),
    [partnerOrgId]
  );

  const ledger = useLiveQuery(
    async () => {
      if (!localDb || !partnerOrgId) return [];
      const rows = isHQ
        ? await localDb.commission_ledger.toArray()
        : await localDb.commission_ledger.where('partnerOrgId').equals(partnerOrgId).toArray();
      return rows.sort((a, b) => b.billing_month.localeCompare(a.billing_month));
    },
    [partnerOrgId, isHQ],
    []
  );

  const invoices = useLiveQuery(
    async () => {
      if (!localDb || !partnerOrgId || role === 'client_referrer') return [];
      const rows = isHQ
        ? await localDb.partner_invoices.toArray()
        : await localDb.partner_invoices.where('partnerOrgId').equals(partnerOrgId).toArray();
      return rows.sort((a, b) => b.updatedAt - a.updatedAt);
    },
    [partnerOrgId, role, isHQ],
    []
  );

  const [activeTab, setActiveTab] = useState<'LEDGER' | 'INVOICES'>('LEDGER');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [page, setPage] = useState(1);

  // Filters
  const [search, setSearch] = useState('');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [tdsFilter, setTdsFilter] = useState('ALL');
  const [dateRange, setDateRange] = useState<DateRangeValue>(EMPTY_DATE_RANGE);

  // Click-to-Inspect Modals
  const [inspectRow, setInspectRow] = useState<CommissionLedgerDoc | null>(null);
  const [inspectInv, setInspectInv] = useState<PartnerInvoiceDoc | null>(null);

  // Invoice submission state
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [chargeGst, setChargeGst] = useState(true);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfDriveUrl, setPdfDriveUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const driveUploaderReady = isDriveUploaderConfigured();
  const isReferrer = role === 'client_referrer';
  const isFrozen = Boolean(partnerOrg?.payout_freeze);

  const monthOptions: SelectOption[] = useMemo(() => {
    const set = new Set<string>();
    ledger.forEach((l) => {
      if (l.billing_month) set.add(l.billing_month);
    });
    return [
      { value: 'ALL', label: 'All Billing Months' },
      ...Array.from(set).sort().reverse().map((m) => ({ value: m, label: m })),
    ];
  }, [ledger]);

  const claimedLedgerIds = useMemo(() => {
    const set = new Set<string>();
    for (const inv of invoices) {
      if (inv.status !== 'NEEDS_CORRECTION') {
        inv.ledger_entry_ids.forEach((id) => set.add(id));
      }
    }
    return set;
  }, [invoices]);

  const filteredLedger = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ledger.filter((r) => {
      if (monthFilter !== 'ALL' && r.billing_month !== monthFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (typeFilter !== 'ALL' && r.entry_type !== typeFilter) return false;
      if (tdsFilter !== 'ALL' && r.tds_section !== tdsFilter) return false;
      if (!isDateStringInRange(r.client_paid_date || r.billing_month, dateRange)) return false;
      if (q) {
        const hay = `${r.entry_code} ${r.billing_month} ${r.utr_number || ''} ${r.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [ledger, monthFilter, statusFilter, typeFilter, tdsFilter, dateRange, search]);

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (!isDateStringInRange(inv.invoice_date, dateRange)) return false;
      if (q) {
        const hay = `${inv.invoice_number} ${inv.utr_number || ''} ${inv.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [invoices, dateRange, search]);

  const resetFilters = () => {
    setSearch('');
    setMonthFilter('ALL');
    setStatusFilter('ALL');
    setTypeFilter('ALL');
    setTdsFilter('ALL');
    setDateRange(EMPTY_DATE_RANGE);
    setPage(1);
  };

  const summary = useMemo(() => {
    let accrued = 0;
    let eligible = 0;
    let processing = 0;
    let paidYtd = 0;

    for (const row of filteredLedger) {
      const amt = row.gross_commission_inr || 0;
      if (row.status === 'ACCRUED_ESTIMATE') accrued += amt;
      else if (row.status === 'CLIENT_PAID_ELIGIBLE' && !claimedLedgerIds.has(row.id)) {
        eligible += amt;
      } else if (
        ['INVOICE_SUBMITTED', 'L1_OPS_CHECKED', 'L2_FINANCE_APPROVED', 'L3_FOUNDER_RELEASED'].includes(
          row.status
        ) ||
        (row.status === 'CLIENT_PAID_ELIGIBLE' && claimedLedgerIds.has(row.id))
      ) {
        processing += amt;
      } else if (row.status === 'PAID') {
        paidYtd += row.net_payable_inr || amt;
      }
    }
    return { accrued, eligible, processing, paidYtd };
  }, [filteredLedger, claimedLedgerIds]);

  const invoiceById = useMemo(() => {
    const map = new Map<string, PartnerInvoiceDoc>();
    for (const inv of invoices) map.set(inv.id, inv);
    return map;
  }, [invoices]);

  const isRowSelectable = (row: CommissionLedgerDoc): boolean => {
    if (isReferrer || isFrozen) return false;
    if (row.status !== 'CLIENT_PAID_ELIGIBLE') return false;
    if (claimedLedgerIds.has(row.id)) return false;
    if (daysRemaining(row.invoice_deadline_ms) <= 0) return false;
    return true;
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectedEntries = useMemo(
    () => ledger.filter((r) => selectedIds.includes(r.id)),
    [ledger, selectedIds]
  );

  const invoiceMath = useMemo(() => {
    const subtotal = selectedEntries.reduce((sum, r) => sum + (r.gross_commission_inr || 0), 0);
    const gst = chargeGst ? Math.round(subtotal * 0.18) : 0;
    const grossTotal = subtotal + gst;
    const estimatedTds = Math.round(subtotal * 0.05);
    const estNet = grossTotal - estimatedTds;
    return { subtotal, gst, grossTotal, estimatedTds, estNet };
  }, [selectedEntries, chargeGst]);

  const handleInvoiceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!user || !role || !partnerOrgId) return;
    if (isFrozen) {
      setFeedback({
        type: 'err',
        msg: 'Payouts are currently frozen pending Finance CA bank re-verification.',
      });
      return;
    }
    if (selectedEntries.length === 0) {
      setFeedback({ type: 'err', msg: 'Select at least one eligible ledger entry.' });
      return;
    }
    if (!pdfFile && !pdfDriveUrl.trim()) {
      setFeedback({
        type: 'err',
        msg: 'Please upload your matching Tax Invoice PDF or paste a Google Drive link.',
      });
      return;
    }
    if (invoiceMath.subtotal <= 0) {
      setFeedback({
        type: 'err',
        msg: 'Invoice subtotal must be positive after clawback adjustments.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const now = Date.now();
      const invId = `inv_${now}_${Math.random().toString(36).slice(2, 6)}`;
      let pdfUrl = pdfDriveUrl.trim();

      if (pdfFile) {
        const uploaded = await uploadFileToDriveVault({
          file: pdfFile,
          partnerOrgId,
          category: 'PARTNER_INVOICE',
          filePrefix: `${invId}_${invoiceNumber.trim() || 'invoice'}`,
        });
        pdfUrl = uploaded.url;
      }

      const invDoc: PartnerInvoiceDoc = {
        id: invId,
        module: 'partner_invoices',
        branchId: partnerOrgId,
        partnerOrgId,
        invoice_number: invoiceNumber.trim() || generateBusinessCode('INV'),
        invoice_date: invoiceDate,
        ledger_entry_ids: selectedEntries.map((r) => r.id),
        subtotal_inr: invoiceMath.subtotal,
        gst_amount_inr: invoiceMath.gst,
        gross_total_inr: invoiceMath.grossTotal,
        tds_amount_inr: invoiceMath.estimatedTds,
        net_transfer_inr: invoiceMath.estNet,
        invoice_pdf_url: pdfUrl,
        status: 'SUBMITTED',
        createdAt: now,
        updatedAt: now,
        createdBy: user.uid,
        synced: 1,
        isDeleted: false,
      };

      await setDoc(doc(db, 'partner_invoices', invId), invDoc);
      if (localDb) {
        await localDb.partner_invoices.put(invDoc);
      }

      const appId = `app_payl1_${invId}`;
      const appDoc: ApprovalQueueDoc = {
        id: appId,
        module: 'approval_queue',
        branchId: partnerOrgId,
        partnerOrgId,
        approval_type: 'PAYOUT_L1_OPS',
        target_collection: 'partner_invoices',
        target_doc_id: invId,
        required_role: 'partner_ops',
        amount_inr: invDoc.gross_total_inr,
        sla_due_at: now + 24 * 60 * 60 * 1000,
        status: 'PENDING',
        createdAt: now,
        updatedAt: now,
        createdBy: user.uid,
        synced: 1,
        isDeleted: false,
      };
      await setDoc(doc(db, 'approval_queue', appId), appDoc);

      await queueAlert({
        partnerOrgId,
        createdBy: user.uid,
        channel: 'BOTH',
        recipientEmail: process.env.NEXT_PUBLIC_OPS_EMAIL || 'partners@autoworkflow.in',
        templateCode: 'INVOICE_SUBMITTED',
        payload: {
          invoice_number: invDoc.invoice_number,
          gross_total_inr: invDoc.gross_total_inr,
          entries_count: invDoc.ledger_entry_ids.length,
        },
      });

      await appendAuditLog({
        actorUid: user.uid,
        actorRole: role,
        partnerOrgId,
        action: 'PARTNER_INVOICE_SUBMITTED',
        targetCollection: 'partner_invoices',
        targetDocId: invId,
        afterSnapshot: {
          invoice_number: invDoc.invoice_number,
          subtotal_inr: invDoc.subtotal_inr,
          ledger_entry_ids: invDoc.ledger_entry_ids,
        },
      });

      setSelectedIds([]);
      setInvoiceNumber('');
      setPdfFile(null);
      setPdfDriveUrl('');
      setDrawerOpen(false);
      setFeedback({
        type: 'ok',
        msg: `Tax Invoice ${invDoc.invoice_number} submitted for L1 Ops & L2 Finance verification.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to submit tax invoice.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(filteredLedger.length / PAGE_SIZE));
  const pagedLedger = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredLedger.slice(start, start + PAGE_SIZE);
  }, [filteredLedger, page]);

  return (
    <AppShell
      pageTitle={isReferrer ? 'Referral Credit Ledger' : 'Commission Ledger & TDS Vault'}
      pageSubtitle="60-day invoicing SLA, GST/TDS tracking, UTR records — click any row for full details & logs"
      allowedRoles={['partner_admin', 'client_referrer', 'super_admin']}
      headerActions={
        !isReferrer ? (
          <button
            type="button"
            disabled={selectedIds.length === 0 || isFrozen}
            onClick={() => {
              setFeedback(null);
              setDrawerOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-brand-ink hover:bg-slate-50 text-xs sm:text-sm font-bold shadow-sm disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Upload className="w-4 h-4" />
            <span>Submit Invoice {selectedIds.length > 0 ? `(${selectedIds.length})` : ''}</span>
          </button>
        ) : undefined
      }
    >
      {isFrozen && (
        <div className="mb-5 p-4 rounded-xl bg-amber-50 border border-amber-300 flex items-start gap-3 text-xs text-amber-900">
          <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
          <span>
            <strong>Payout Freeze Active:</strong> Tax invoice submissions are locked while Finance
            CA re-verifies your updated bank account details.
          </span>
        </div>
      )}

      {feedback && (
        <div
          className={`mb-5 p-3.5 rounded-xl border text-xs flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.msg}</span>
        </div>
      )}

      {/* Top Summary Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
        <div className="awf-card p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Accrued Estimate</p>
          <p className="text-2xl font-bold font-display text-navy mt-1.5">{formatINR(summary.accrued)}</p>
        </div>
        <div className="awf-card p-5 border-brand/35">
          <p className="text-xs font-semibold uppercase tracking-wider text-brand-ink">Eligible to Invoice</p>
          <p className="text-2xl font-bold font-display text-brand-ink mt-1.5">{formatINR(summary.eligible)}</p>
        </div>
        <div className="awf-card p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Processing (L1–L3)</p>
          <p className="text-2xl font-bold font-display text-navy mt-1.5">{formatINR(summary.processing)}</p>
        </div>
        <div className="awf-card p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Paid YTD (Net)</p>
          <p className="text-2xl font-bold font-display text-navy mt-1.5">{formatINR(summary.paidYtd)}</p>
        </div>
      </div>

      {/* Searchable Multi-Filters + Date Filter */}
      <div className="awf-card p-4 mb-5 space-y-3.5">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              Search Ledger / Invoices
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Entry code, invoice no., UTR..."
                className="w-full h-10 pl-9 pr-3 rounded-lg border border-border text-xs sm:text-sm"
              />
            </div>
          </div>

          <SearchableSelect
            label="Billing Month"
            value={monthFilter}
            onChange={(v) => { setMonthFilter(v); setPage(1); }}
            options={monthOptions}
            clearable
          />

          <SearchableSelect
            label="Status"
            value={statusFilter}
            onChange={(v) => { setStatusFilter(v); setPage(1); }}
            options={LEDGER_STATUS_OPTIONS}
            clearable
          />

          <SearchableSelect
            label="Entry Type"
            value={typeFilter}
            onChange={(v) => { setTypeFilter(v); setPage(1); }}
            options={ENTRY_TYPE_OPTIONS}
            clearable
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-2 border-t border-border/70">
          <div className="md:col-span-5">
            <DateRangeFilter
              label="Billing / Paid Date Range"
              value={dateRange}
              onChange={(r) => { setDateRange(r); setPage(1); }}
              compact
            />
          </div>

          <div className="md:col-span-5">
            <SearchableSelect
              label="TDS Section"
              value={tdsFilter}
              onChange={(v) => { setTdsFilter(v); setPage(1); }}
              options={TDS_FILTER_OPTIONS}
              clearable
              compact
            />
          </div>

          <div className="md:col-span-2 flex justify-end">
            <button
              type="button"
              onClick={resetFilters}
              className="w-full inline-flex items-center justify-center gap-1 px-3 h-9 rounded-lg border border-border bg-surface hover:bg-slate-50 text-xs font-semibold text-slate-600"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>
      </div>

      {!isReferrer && (
        <div className="flex items-center gap-2 mb-4">
          <button
            type="button"
            onClick={() => setActiveTab('LEDGER')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold border ${
              activeTab === 'LEDGER'
                ? 'bg-navy text-white border-navy'
                : 'bg-surface text-slate-600 border-border hover:bg-slate-50'
            }`}
          >
            Commission Ledger ({filteredLedger.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('INVOICES')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold border ${
              activeTab === 'INVOICES'
                ? 'bg-navy text-white border-navy'
                : 'bg-surface text-slate-600 border-border hover:bg-slate-50'
            }`}
          >
            Tax Invoices &amp; Form 16A Vault ({filteredInvoices.length})
          </button>
        </div>
      )}

      {activeTab === 'LEDGER' ? (
        <div className="awf-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {!isReferrer && <th className="py-3 px-4 w-10">Sel</th>}
                  <th className="py-3 px-4">Entry Code</th>
                  <th className="py-3 px-4">Billing Month</th>
                  <th className="py-3 px-4">Base Collected</th>
                  <th className="py-3 px-4">Gross Comm</th>
                  <th className="py-3 px-4">TDS / Net</th>
                  <th className="py-3 px-4">60-Day Window</th>
                  <th className="py-3 px-4">Status / UTR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-sm">
                {pagedLedger.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-sm text-slate-500">
                      <Wallet className="w-7 h-7 text-slate-400 mx-auto mb-2" />
                      No commission ledger entries match these filters.
                    </td>
                  </tr>
                ) : (
                  pagedLedger.map((row) => {
                    const selectable = isRowSelectable(row);
                    const checked = selectedIds.includes(row.id);
                    const daysLeft = daysRemaining(row.invoice_deadline_ms);
                    const linkedInvoice = row.invoice_id ? invoiceById.get(row.invoice_id) : undefined;
                    const isClawback =
                      row.entry_type === 'CLAWBACK_DEBIT' || row.gross_commission_inr < 0;
                    const alreadyClaimed = claimedLedgerIds.has(row.id);

                    return (
                      <tr
                        key={row.id}
                        onClick={() => setInspectRow(row)}
                        className="hover:bg-slate-50/80 cursor-pointer"
                      >
                        {!isReferrer && (
                          <td className="py-3 px-4" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              disabled={!selectable}
                              checked={checked}
                              onChange={() => toggleSelect(row.id)}
                              className="w-4 h-4 rounded accent-[var(--brand-primary)] disabled:opacity-30"
                            />
                          </td>
                        )}
                        <td className="py-3 px-4">
                          <p className="font-mono text-xs font-semibold text-navy">{row.entry_code}</p>
                          <p className="text-[11px] text-slate-500">
                            Month {row.month_index} &bull; {row.entry_type.replace(/_/g, ' ')}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-navy whitespace-nowrap">
                          {row.billing_month}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                          {formatINR(row.client_collected_base_inr)}
                        </td>
                        <td
                          className={`py-3 px-4 text-xs font-bold whitespace-nowrap ${
                            isClawback ? 'text-errorRed' : 'text-navy'
                          }`}
                        >
                          {formatINR(row.gross_commission_inr)} ({row.commission_pct}%)
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          <p className="font-semibold text-navy">
                            {formatINR(row.net_payable_inr || row.gross_commission_inr)}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            TDS {row.tds_section}: {formatINR(row.tds_deducted_inr || 0)}
                          </p>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {row.status === 'CLIENT_PAID_ELIGIBLE' && !alreadyClaimed ? (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                                daysLeft <= 10
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : daysLeft <= 25
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}
                            >
                              <Clock className="w-3 h-3" />
                              {daysLeft > 0 ? `${daysLeft}d left` : 'Expired'}
                            </span>
                          ) : row.status === 'FORFEITED_60D' ? (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-50 text-red-700">
                              Forfeited (60d)
                            </span>
                          ) : (
                            <span className="text-xs text-slate-400">
                              {formatDateIST(row.invoice_deadline_ms)}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-navy">
                            {alreadyClaimed && row.status === 'CLIENT_PAID_ELIGIBLE'
                              ? 'INVOICE SUBMITTED'
                              : row.status.replace(/_/g, ' ')}
                          </span>
                          {row.utr_number && (
                            <p className="text-[11px] font-mono text-emerald-700 mt-1">
                              UTR: {row.utr_number}
                            </p>
                          )}
                          {row.status === 'PAID' && linkedInvoice?.form_16a_pdf_url && (
                            <a
                              href={linkedInvoice.form_16a_pdf_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand hover:underline mt-1"
                            >
                              <Download className="w-3 h-3" /> Form 16A
                            </a>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="px-4 py-3 border-t border-border flex items-center justify-between text-xs text-slate-600">
            <span>
              Page {page} of {totalPages} ({filteredLedger.length} entries)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Prev
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border disabled:opacity-40"
              >
                Next <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="awf-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Invoice No.</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Subtotal + GST</th>
                  <th className="py-3 px-4">TDS / Net Transfer</th>
                  <th className="py-3 px-4">Status &amp; UTR</th>
                  <th className="py-3 px-4">Documents</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-sm">
                {filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-sm text-slate-500">
                      No tax invoices match these filters.
                    </td>
                  </tr>
                ) : (
                  filteredInvoices.map((inv) => (
                    <tr
                      key={inv.id}
                      onClick={() => setInspectInv(inv)}
                      className="hover:bg-slate-50/80 cursor-pointer"
                    >
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-navy">
                        {inv.invoice_number}
                        <p className="font-sans text-[11px] font-normal text-slate-500">
                          {inv.ledger_entry_ids.length} ledger items
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">{inv.invoice_date}</td>
                      <td className="py-3 px-4 text-xs">
                        <p className="font-semibold text-navy">{formatINR(inv.gross_total_inr)}</p>
                        <p className="text-[11px] text-slate-500">
                          Base {formatINR(inv.subtotal_inr)} + GST {formatINR(inv.gst_amount_inr)}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <p className="font-semibold text-emerald-700">{formatINR(inv.net_transfer_inr)}</p>
                        <p className="text-[11px] text-slate-500">TDS: {formatINR(inv.tds_amount_inr)}</p>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-navy font-semibold text-[11px]">
                          {inv.status.replace(/_/g, ' ')}
                        </span>
                        {inv.utr_number && (
                          <p className="font-mono text-[11px] text-emerald-700 mt-1">
                            UTR: {inv.utr_number}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs" onClick={(e) => e.stopPropagation()}>
                        <div className="flex flex-wrap items-center gap-3">
                          <a
                            href={inv.invoice_pdf_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-navy hover:text-brand"
                          >
                            <FileText className="w-3.5 h-3.5" /> Invoice PDF
                          </a>
                          {inv.form_16a_pdf_url && (
                            <a
                              href={inv.form_16a_pdf_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-brand hover:underline"
                            >
                              <Download className="w-3.5 h-3.5" /> Form 16A
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Invoice Submission Drawer */}
      <SideDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Submit Partner Tax Invoice"
        subtitle={`${selectedEntries.length} eligible ledger entries selected`}
      >
        <form onSubmit={handleInvoiceSubmit} className="space-y-5">
          <div className="p-4 rounded-xl bg-slate-50 border border-border space-y-2">
            <p className="text-xs font-bold text-navy">
              Invoice Summary (Billed to DHHANASHRI AUTOWORKFLOW LLP)
            </p>
            <div className="space-y-1 text-xs text-slate-600 max-h-36 overflow-y-auto">
              {selectedEntries.map((item) => (
                <div key={item.id} className="flex items-center justify-between">
                  <span className="font-mono">{item.entry_code}</span>
                  <span className="font-semibold text-navy">{formatINR(item.gross_commission_inr)}</span>
                </div>
              ))}
            </div>
            <div className="pt-2 border-t border-border space-y-1 text-xs">
              <div className="flex justify-between">
                <span>Subtotal (Ex-GST)</span>
                <span className="font-semibold text-navy">{formatINR(invoiceMath.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>GST (18%)</span>
                <span className="font-semibold text-navy">{formatINR(invoiceMath.gst)}</span>
              </div>
              <div className="flex justify-between text-sm font-bold text-navy pt-1">
                <span>Invoice Gross Total</span>
                <span>{formatINR(invoiceMath.grossTotal)}</span>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Partner Invoice Number *
              </label>
              <input
                type="text"
                required
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="e.g., INV/2026-27/014"
                className="w-full px-3 py-2.5 rounded-lg border border-border text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Invoice Date *</label>
              <input
                type="date"
                required
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-border text-sm"
              />
            </div>

            <label className="flex items-center gap-2.5 text-xs font-medium text-navy cursor-pointer">
              <input
                type="checkbox"
                checked={chargeGst}
                onChange={(e) => setChargeGst(e.target.checked)}
                className="w-4 h-4 accent-[var(--brand-primary)]"
              />
              <span>My entity is GST-registered (add 18% GST on Tax Invoice)</span>
            </label>

            <div className="space-y-2.5">
              {driveUploaderReady && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Upload Matching Tax Invoice PDF (Saved to Google Drive Vault)
                  </label>
                  <input
                    type="file"
                    accept="application/pdf"
                    onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
                    className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border file:border-border file:text-xs file:font-semibold file:bg-slate-50"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {driveUploaderReady
                    ? 'Or Paste Google Drive PDF Link'
                    : 'Google Drive Link to Tax Invoice PDF *'}
                </label>
                <input
                  type="url"
                  required={!pdfFile}
                  value={pdfDriveUrl}
                  onChange={(e) => setPdfDriveUrl(e.target.value)}
                  placeholder="https://drive.google.com/file/d/..."
                  className="w-full px-3 py-2.5 rounded-lg border border-border text-sm"
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-sm font-semibold disabled:opacity-60"
          >
            <Upload className="w-4 h-4" />
            <span>{submitting ? 'Submitting Invoice...' : 'Submit Tax Invoice'}</span>
          </button>
        </form>
      </SideDrawer>

      {/* Ledger Row Details + All Logs Modal */}
      <RecordDetailModal
        open={Boolean(inspectRow)}
        onClose={() => setInspectRow(null)}
        title={inspectRow?.entry_code || ''}
        subtitle={inspectRow ? `Billing Month: ${inspectRow.billing_month} • Month ${inspectRow.month_index}` : ''}
        badgeText={inspectRow?.status}
        logTargetDocId={inspectRow?.id}
        fields={
          inspectRow
            ? [
                { label: 'Entry Code', value: inspectRow.entry_code, mono: true },
                { label: 'Entry Type', value: inspectRow.entry_type.replace(/_/g, ' ') },
                { label: 'Client Base Collected (Ex-GST)', value: formatINR(inspectRow.client_collected_base_inr) },
                { label: 'Client GST Excluded', value: formatINR(inspectRow.client_gst_excluded_inr) },
                { label: 'Commission Rate', value: `${inspectRow.commission_pct}%` },
                { label: 'Gross Commission', value: formatINR(inspectRow.gross_commission_inr) },
                { label: 'TDS Section & Amount', value: `${inspectRow.tds_section} — ${formatINR(inspectRow.tds_deducted_inr)}` },
                { label: 'Net Payable', value: formatINR(inspectRow.net_payable_inr) },
                { label: '60-Day Invoice Deadline', value: formatDateIST(inspectRow.invoice_deadline_ms) },
                { label: 'UTR Number', value: inspectRow.utr_number || 'Pending', mono: true },
                { label: 'Paid At (IST)', value: formatDateTimeIST(inspectRow.paid_at) },
                { label: 'Created At (IST)', value: formatDateTimeIST(inspectRow.createdAt) },
              ]
            : []
        }
      />

      {/* Invoice Details + All Logs Modal */}
      <RecordDetailModal
        open={Boolean(inspectInv)}
        onClose={() => setInspectInv(null)}
        title={inspectInv ? `Invoice ${inspectInv.invoice_number}` : ''}
        subtitle={inspectInv ? `Date: ${inspectInv.invoice_date}` : ''}
        badgeText={inspectInv?.status}
        logTargetDocId={inspectInv?.id}
        fields={
          inspectInv
            ? [
                { label: 'Invoice Number', value: inspectInv.invoice_number, mono: true },
                { label: 'Invoice Date', value: inspectInv.invoice_date },
                { label: 'Subtotal (Ex-GST)', value: formatINR(inspectInv.subtotal_inr) },
                { label: 'GST (18%)', value: formatINR(inspectInv.gst_amount_inr) },
                { label: 'Gross Total', value: formatINR(inspectInv.gross_total_inr) },
                { label: 'TDS Deducted', value: formatINR(inspectInv.tds_amount_inr) },
                { label: 'Net Bank Transfer', value: formatINR(inspectInv.net_transfer_inr) },
                { label: 'UTR Reference', value: inspectInv.utr_number || 'Pending', mono: true },
                { label: 'Linked Ledger Entries', value: inspectInv.ledger_entry_ids.join(', '), fullWidth: true, mono: true },
              ]
            : []
        }
        footerActions={
          inspectInv && (
            <>
              <a
                href={inspectInv.invoice_pdf_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand text-white text-xs font-bold hover:bg-brand-hover"
              >
                <FileText className="w-3.5 h-3.5" /> Open Invoice PDF
              </a>
              {inspectInv.form_16a_pdf_url && (
                <a
                  href={inspectInv.form_16a_pdf_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-navy text-white text-xs font-bold"
                >
                  <Download className="w-3.5 h-3.5" /> Download Form 16A
                </a>
              )}
            </>
          )
        }
      />
    </AppShell>
  );
}
