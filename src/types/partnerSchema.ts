// src/types/partnerSchema.ts — Locked Architecture (Dec 2026)

export type PortalRole =
  | 'super_admin'
  | 'finance_admin'
  | 'partner_ops'
  | 'partner_admin'
  | 'partner_member'
  | 'client_referrer';

export type PartnerTier =
  | 'CLIENT_REF_10K'
  | 'TIER1_INTRO_10'
  | 'TIER2_COSELL_15';

export interface BaseLockedDoc {
  id: string;
  module: string;
  branchId: string; // Maps to partnerOrgId (or 'AWF_LLP_HQ')
  status: string;
  updatedAt: number; // Epoch ms (int64) — GAS Delta Sync watermark
  createdAt: number; // Epoch ms (int64)
  createdBy: string; // Firebase Auth UID
  synced: 0 | 1; // 0 = local Dexie outbox, 1 = Firestore confirmed
  isDeleted: boolean; // Soft-delete ONLY (allow delete: if false)
}

// 1. partners/{partnerOrgId} — Non-sensitive Org Profile & Rollup KPIs
export interface PartnerOrgDoc extends BaseLockedDoc {
  module: 'partners';
  partner_code: string; // "AWF-PTR-001"
  org_name: string;
  partner_type: 'COACH' | 'CA_CFO' | 'WORKSPACE_RESELLER' | 'AGENCY' | 'CLIENT_REF';
  primary_contact_name: string;
  email: string;
  phone_e164: string; // "+9198XXXXXXXX"
  city: string;
  current_tier: PartnerTier;
  commission_rate_pct: 0 | 10 | 15; // 0 for CLIENT_REF_10K (flat credit)
  kyc_status: 'PENDING' | 'KYC_SUBMITTED' | 'L1_VERIFIED' | 'L2_VERIFIED' | 'REJECTED';
  payout_freeze: boolean; // True if bank details modified awaiting re-verify
  agreement_version: string; // "LLP-PTR-2026-v1.0"
  agreement_signed_at?: number;
  kyc_verified_at?: number;
  credentials_due_at?: number; // kyc_verified_at + 7 business days
  active_client_count: number;
  total_deals_registered: number;
  total_deals_won: number;
  total_earned_inr: number; // Ex-GST gross earned
  total_paid_inr: number;
  pending_eligible_inr: number;
  quality_score_pct: number; // (Qualified / Total Registered) * 100
  status: 'INVITED' | 'KYC_REVIEW' | 'ACTIVE' | 'PAUSED' | 'TERMINATED';
}

// 2. partner_private/{partnerOrgId} — Isolated KYC & Banking Vault
export interface PartnerPrivateDoc extends BaseLockedDoc {
  module: 'partner_private';
  partnerOrgId: string;
  legal_entity_name: string;
  pan_number: string; // Required for TDS
  gst_registered: boolean;
  gstin?: string;
  gov_id_type?: 'COI' | 'LLP_CERT' | 'DRIVING_LICENSE' | 'PASSPORT' | 'OTHER_MASKED';
  bank_account_holder: string;
  bank_name: string;
  bank_account_no_masked: string; // "XXXXXX4821"
  bank_account_hash: string; // Duplicate bank fraud detection
  bank_ifsc: string;
  tds_section: 'PENDING_CA' | '194H' | '194J' | 'EXEMPT';
  tds_rate_pct: number; // Confirmed by CA
  signed_agreement_url: string; // Restricted Drive/GCS path
  cancelled_cheque_url: string;
  gst_cert_url?: string;
  pan_card_url: string;
  verified_by_finance_uid?: string;
  verified_at?: number;
  status: 'DRAFT' | 'SUBMITTED' | 'VERIFIED' | 'REVERIFY_REQUIRED';
}

// 3. partner_users/{uid} — User Roster & Role Mapping
export interface PartnerUserDoc extends BaseLockedDoc {
  module: 'partner_users';
  uid: string;
  partnerOrgId: string; // 'AWF_LLP_HQ' for internal staff
  full_name: string;
  email: string;
  phone_e164: string;
  role: PortalRole;
  mfa_enabled: boolean;
  last_login_at?: number;
  status: 'INVITED' | 'ACTIVE' | 'SUSPENDED';
}

// 4. deal_locks/{lockKey} — Atomic First-to-Register Deduplication Guard
// lockKey = SHA256(normalized_company_domain || normalized_contact_phone_10d)
export interface DealLockDoc {
  id: string;
  deal_id: string;
  owner_partner_org_id: string;
  company_domain_norm: string; // e.g. "clientdomain.in"
  contact_phone_10d: string; // e.g. "9876543210"
  locked_at: number;
  lock_expires_at: number; // locked_at + 90 days
  is_active: boolean;
}

// 5. deal_registrations/{dealId} — Lead Submission & 90-Day Lock Pipeline
export type DealStatus =
  | 'SUBMITTED'
  | 'CONFLICT_HOLD'
  | 'APPROVED_LOCKED_90D'
  | 'DISCOVERY'
  | 'DEMO_DONE'
  | 'PROPOSAL_SENT'
  | 'WON_PENDING_M1'
  | 'ACTIVE_CLIENT'
  | 'LOST'
  | 'EXPIRED_90D'
  | 'REJECTED';

export type StaffCountBand =
  | 'UNDER_25'
  | '25_TO_49'
  | '50_TO_150'
  | '151_TO_350'
  | '351_TO_500'
  | '500_PLUS';

export interface DealRegistrationDoc extends BaseLockedDoc {
  module: 'deal_registrations';
  deal_code: string; // "DEAL-2026-0041"
  partnerOrgId: string;
  submitted_by_uid: string;
  lock_key: string;
  company_name: string;
  company_domain_norm: string;
  industry_vertical: string;
  city: string;
  decision_maker_name: string;
  decision_maker_title: string;
  contact_phone_e164: string;
  contact_email?: string;
  staff_count_band: StaffCountBand;
  primary_pain_modules: string[]; // ['PURCHASE', 'REPAIR', 'ATTENDANCE', 'LEADS']
  estimated_monthly_inr: number;
  partner_role_mode: 'INTRO_ONLY' | 'CO_SELL';
  tier_snapshot_pct: 0 | 10 | 15;
  warm_intro_proof_note: string;
  registered_at_ms: number;
  lock_expires_at_ms: number;
  extension_used: boolean;
  hq_owner_uid?: string;
  next_followup_at?: number;
  loss_or_reject_reason?: string;
  status: DealStatus;
}

// 6. active_retainers/{retainerId} — Converted Client & 12-Month Cap Tracker
export interface ActiveRetainerDoc extends BaseLockedDoc {
  module: 'active_retainers';
  retainer_code: string; // "RET-LLP-2026-009"
  partnerOrgId: string;
  deal_id: string;
  client_display_name: string;
  client_staff_band: StaffCountBand;
  contract_type: 'STANDARD_35K' | 'ENTERPRISE_SOW';
  base_monthly_retainer_inr: number; // ex-GST (35000 default)
  commission_pct_locked: 0 | 10 | 15;
  flat_referral_reward_inr?: number; // 10000 for CLIENT_REF_10K
  reward_mode?: 'CREDIT' | 'BONUS_P3' | 'COMMISSION';
  cap_months: 12;
  months_paid_count: number; // 0 to 12
  billing_start_month: string; // "2027-01"
  clawback_until_month: string;
  status: 'AWAITING_M1' | 'ACTIVE' | 'CAP_COMPLETED' | 'CHURNED' | 'CLAWBACK_FLAGGED';
}

// 7. commission_ledger/{entryId} — Month-by-Month Immutable Earnings Line Item
export type CommissionStatus =
  | 'ACCRUED_ESTIMATE'
  | 'CLIENT_PAID_ELIGIBLE'
  | 'INVOICE_SUBMITTED'
  | 'L1_OPS_CHECKED'
  | 'L2_FINANCE_APPROVED'
  | 'L3_FOUNDER_RELEASED'
  | 'PAID'
  | 'CLAWBACK_ADJUSTED'
  | 'FORFEITED_60D';

export interface CommissionLedgerDoc extends BaseLockedDoc {
  module: 'commission_ledger';
  entry_code: string; // "COM-202701-RET009-M01"
  partnerOrgId: string;
  retainer_id: string;
  billing_month: string; // "2027-01"
  month_index: number; // 1..12
  client_collected_base_inr: number; // ex-GST, ex-cloud-spend
  client_gst_excluded_inr: number;
  client_paid_date?: string;
  entry_type: 'RECURRING_COMM' | 'CLIENT_REF_CREDIT' | 'CLAWBACK_DEBIT' | 'BONUS_P3';
  commission_pct: number;
  gross_commission_inr: number; // Negative if CLAWBACK_DEBIT
  partner_gst_inr: number;
  tds_section: '194H' | '194J' | 'NA';
  tds_deducted_inr: number;
  net_payable_inr: number;
  invoice_id?: string;
  invoice_deadline_ms: number; // Eligible date + 60 days
  utr_number?: string;
  paid_at?: number;
  status: CommissionStatus;
}

// 8. partner_invoices/{invoiceId} — Partner Tax Invoice & Form 16A Vault
export interface PartnerInvoiceDoc extends BaseLockedDoc {
  module: 'partner_invoices';
  partnerOrgId: string;
  invoice_number: string;
  invoice_date: string;
  ledger_entry_ids: string[];
  subtotal_inr: number;
  gst_amount_inr: number;
  gross_total_inr: number;
  tds_amount_inr: number;
  net_transfer_inr: number;
  invoice_pdf_url: string;
  form_16a_pdf_url?: string;
  payment_advice_url?: string;
  utr_number?: string;
  status: 'SUBMITTED' | 'NEEDS_CORRECTION' | 'FINANCE_VERIFIED' | 'RELEASED' | 'PAID';
}

// 9. approval_queue/{approvalId} — Unified Multi-Level Inbox (L1 / L2 / L3)
export type ApprovalType =
  | 'KYC_L1_OPS'
  | 'KYC_L2_FINANCE'
  | 'DEAL_CONFLICT'
  | 'LOCK_EXTENSION_30D'
  | 'BANK_CHANGE_FREEZE'
  | 'PAYOUT_L1_OPS'
  | 'PAYOUT_L2_FINANCE'
  | 'PAYOUT_L3_FOUNDER'
  | 'TIER2_UPGRADE'
  | 'CLAWBACK_REVIEW';

export interface ApprovalQueueDoc extends BaseLockedDoc {
  module: 'approval_queue';
  partnerOrgId: string;
  approval_type: ApprovalType;
  target_collection: string;
  target_doc_id: string;
  required_role: 'partner_ops' | 'finance_admin' | 'super_admin';
  amount_inr?: number;
  sla_due_at: number;
  decided_by_uid?: string;
  decision_note?: string;
  decided_at?: number;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'INFO_REQUESTED';
}

// 10. enablement_assets/{assetId} — Sales Kit & Templates
export interface EnablementAssetDoc extends BaseLockedDoc {
  module: 'enablement_assets';
  title: string;
  category:
    | 'DEMO_SANDBOX'
    | 'PITCH_DECK'
    | 'WHATSAPP_SCRIPT'
    | 'EMAIL_TEMPLATE'
    | 'TCO_SHEET'
    | 'LOGO_BRAND';
  audience_tier: ('ALL' | 'TIER1_INTRO_10' | 'TIER2_COSELL_15' | 'CLIENT_REF_10K')[];
  url_or_body: string;
  version_tag: string;
  status: 'ACTIVE' | 'ARCHIVED';
}

// 11. audit_logs/{logId} — Immutable Append-Only Forensic Log
export interface AuditLogDoc {
  id: string;
  actor_uid: string;
  actor_role: PortalRole;
  partnerOrgId: string;
  action: string;
  target_collection: string;
  target_doc_id: string;
  before_snapshot_json?: string;
  after_snapshot_json?: string;
  createdAt: number;
}

// 12a. alert_queue/{alertId} — Processed by WhatsAppWorker.gs (25/batch, 1.5s sleep)
export interface AlertQueueDoc extends BaseLockedDoc {
  module: 'alert_queue';
  channel: 'WHATSAPP' | 'EMAIL' | 'BOTH';
  recipient_phone_e164?: string;
  recipient_email?: string;
  template_code: string;
  payload_json: string;
  retry_count: number;
  last_error?: string;
  sent_at?: number;
  status: 'PENDING' | 'SENT' | 'FAILED';
}

// 12b. sync_telemetry/{telemetryId} — Diagnostic telemetry for GAS Delta Sync
export interface SyncTelemetryDoc {
  id: string;
  job_name: 'GAS_PartnerDeltaSync' | 'WhatsAppWorker';
  started_at: number;
  finished_at: number;
  docs_processed: number;
  errors_count: number;
  last_watermark_ms: number;
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED';
  notes?: string;
}
