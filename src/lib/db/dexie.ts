import Dexie, { type Table } from 'dexie';
import type {
  PartnerOrgDoc,
  DealRegistrationDoc,
  ActiveRetainerDoc,
  CommissionLedgerDoc,
  ApprovalQueueDoc,
  PartnerInvoiceDoc,
  EnablementAssetDoc,
  DealLockDoc,
} from '@/types/partnerSchema';

export interface LocalDraftDoc {
  key: string; // e.g., 'deal_new_draft'
  data: Record<string, unknown>;
  updatedAt: number;
}

export type OutboxOperation =
  | 'SET_DOC'
  | 'UPDATE_DOC'
  | 'SUBMIT_DEAL_WITH_LOCK'
  | 'QUEUE_ALERT'
  | 'APPEND_AUDIT';

export interface OutboxItem {
  id?: number; // Auto-increment ++id
  collectionName: string;
  docId: string;
  operation: OutboxOperation;
  payload: Record<string, unknown>;
  createdAt: number;
  retryCount: number;
  lastError?: string;
}

export class PartnerPortalDB extends Dexie {
  partners!: Table<PartnerOrgDoc, string>;
  deal_registrations!: Table<DealRegistrationDoc, string>;
  deal_locks!: Table<DealLockDoc, string>;
  active_retainers!: Table<ActiveRetainerDoc, string>;
  commission_ledger!: Table<CommissionLedgerDoc, string>;
  partner_invoices!: Table<PartnerInvoiceDoc, string>;
  approval_queue!: Table<ApprovalQueueDoc, string>;
  enablement_assets!: Table<EnablementAssetDoc, string>;
  drafts!: Table<LocalDraftDoc, string>;
  outbox!: Table<OutboxItem, number>;

  constructor() {
    super('awf_partner_portal_db');

    this.version(1).stores({
      partners: 'id, partner_code, current_tier, kyc_status, status, updatedAt',
      deal_registrations:
        'id, partnerOrgId, submitted_by_uid, lock_key, company_domain_norm, contact_phone_e164, status, lock_expires_at_ms, updatedAt, synced',
      deal_locks: 'id, deal_id, owner_partner_org_id, company_domain_norm, contact_phone_10d, is_active',
      active_retainers: 'id, partnerOrgId, status, months_paid_count, updatedAt',
      commission_ledger:
        'id, partnerOrgId, retainer_id, billing_month, status, invoice_deadline_ms, updatedAt',
      partner_invoices: 'id, partnerOrgId, invoice_number, status, updatedAt',
      approval_queue: 'id, required_role, approval_type, status, sla_due_at, updatedAt',
      enablement_assets: 'id, category, status, updatedAt',
      drafts: 'key',
      outbox: '++id, collectionName, docId, createdAt',
    });
  }
}

export const localDb: PartnerPortalDB =
  typeof window !== 'undefined'
    ? new PartnerPortalDB()
    : (null as unknown as PartnerPortalDB);
