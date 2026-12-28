import { doc, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase/config';
import { localDb } from '@/lib/db/dexie';
import type { AlertQueueDoc } from '@/types/partnerSchema';

export interface QueueAlertInput {
  partnerOrgId: string;
  createdBy: string;
  channel: 'WHATSAPP' | 'EMAIL' | 'BOTH';
  recipientPhoneE164?: string;
  recipientEmail?: string;
  templateCode:
    | 'DEAL_REGISTERED'
    | 'DEAL_CONFLICT_HOLD'
    | 'LOCK_EXTENSION_REQUESTED'
    | 'KYC_SUBMITTED'
    | 'BANK_CHANGE_FREEZE'
    | 'INVOICE_SUBMITTED'
    | 'PAYOUT_RELEASED'
    | 'TIER2_UPGRADE';
  payload: Record<string, unknown>;
}

export async function queueAlert(input: QueueAlertInput): Promise<string> {
  const now = Date.now();
  const alertId = `alert_${now}_${Math.random().toString(36).slice(2, 8)}`;

  const alertDoc: AlertQueueDoc = {
    id: alertId,
    module: 'alert_queue',
    branchId: input.partnerOrgId,
    status: 'PENDING',
    updatedAt: now,
    createdAt: now,
    createdBy: input.createdBy,
    synced: 0,
    isDeleted: false,
    channel: input.channel,
    recipient_phone_e164: input.recipientPhoneE164,
    recipient_email: input.recipientEmail,
    template_code: input.templateCode,
    payload_json: JSON.stringify(input.payload),
    retry_count: 0,
  };

  if (typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      await setDoc(doc(db, 'alert_queue', alertId), { ...alertDoc, synced: 1 });
      return alertId;
    } catch {
      // Fall through to Dexie outbox for retry when connection stabilizes
    }
  }

  if (localDb) {
    await localDb.outbox.add({
      collectionName: 'alert_queue',
      docId: alertId,
      operation: 'QUEUE_ALERT',
      payload: alertDoc as unknown as Record<string, unknown>,
      createdAt: now,
      retryCount: 0,
    });
  }

  return alertId;
}
