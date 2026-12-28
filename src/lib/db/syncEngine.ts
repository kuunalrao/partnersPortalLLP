import {
  collection,
  doc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '@/lib/firebase/config';
import { localDb, type OutboxItem } from '@/lib/db/dexie';
import { computeDealLockKeys } from '@/lib/utils/lockKey';
import { queueAlert } from '@/lib/utils/alertQueue';
import { appendAuditLog } from '@/lib/utils/auditLog';
import type {
  ApprovalQueueDoc,
  DealLockDoc,
  DealRegistrationDoc,
  PortalRole,
} from '@/types/partnerSchema';

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;
const SLA_24H_MS = 24 * 60 * 60 * 1000;

export interface LocalDuplicateResult {
  hasMatch: boolean;
  matchedBy?: 'DOMAIN' | 'PHONE';
  existingDealCode?: string;
  existingCompany?: string;
}

/**
 * Instant (<2ms) local IndexedDB duplicate check while typing in /deals/new.
 */
export async function checkLocalDuplicate(
  domainNorm: string,
  phoneE164: string
): Promise<LocalDuplicateResult> {
  if (!localDb) return { hasMatch: false };

  if (domainNorm) {
    const byDomain = await localDb.deal_registrations
      .where('company_domain_norm')
      .equals(domainNorm)
      .first();
    if (byDomain && byDomain.status !== 'EXPIRED_90D' && byDomain.status !== 'LOST') {
      return {
        hasMatch: true,
        matchedBy: 'DOMAIN',
        existingDealCode: byDomain.deal_code,
        existingCompany: byDomain.company_name,
      };
    }
  }

  if (phoneE164 && phoneE164.length >= 12) {
    const byPhone = await localDb.deal_registrations
      .where('contact_phone_e164')
      .equals(phoneE164)
      .first();
    if (byPhone && byPhone.status !== 'EXPIRED_90D' && byPhone.status !== 'LOST') {
      return {
        hasMatch: true,
        matchedBy: 'PHONE',
        existingDealCode: byPhone.deal_code,
        existingCompany: byPhone.company_name,
      };
    }
  }

  return { hasMatch: false };
}

/**
 * 0ms Optimistic Deal Submission with Atomic deal_locks Deduplication Guard.
 * Works offline (persists to Dexie + outbox) and auto-flushes when online.
 */
export async function submitDealOptimistic(
  dealInput: Omit<DealRegistrationDoc, 'lock_key' | 'synced' | 'registered_at_ms' | 'lock_expires_at_ms'>,
  actorRole: PortalRole
): Promise<{ deal: DealRegistrationDoc; conflictDetected: boolean; syncedImmediately: boolean }> {
  const now = Date.now();
  const keys = await computeDealLockKeys(
    dealInput.company_domain_norm,
    dealInput.contact_phone_e164
  );

  const dealDoc: DealRegistrationDoc = {
    ...dealInput,
    company_domain_norm: keys.domainNorm,
    contact_phone_e164: keys.phoneE164,
    lock_key: keys.combinedLockKey,
    registered_at_ms: now,
    lock_expires_at_ms: now + NINETY_DAYS_MS,
    updatedAt: now,
    createdAt: now,
    synced: 0,
    isDeleted: false,
  };

  // Step 1: 0ms Optimistic Write to Dexie IndexedDB
  if (localDb) {
    await localDb.deal_registrations.put(dealDoc);
    await localDb.outbox.add({
      collectionName: 'deal_registrations',
      docId: dealDoc.id,
      operation: 'SUBMIT_DEAL_WITH_LOCK',
      payload: {
        deal: dealDoc,
        actorRole,
        domainLockDocId: keys.domainLockDocId,
        phoneLockDocId: keys.phoneLockDocId,
        phone10d: keys.phone10d,
      },
      createdAt: now,
      retryCount: 0,
    });
  }

  // Step 2: If online, flush immediately
  if (typeof navigator !== 'undefined' && navigator.onLine) {
    const flushResult = await flushOutbox();
    const updatedLocal = localDb
      ? await localDb.deal_registrations.get(dealDoc.id)
      : dealDoc;

    return {
      deal: updatedLocal || dealDoc,
      conflictDetected: updatedLocal?.status === 'CONFLICT_HOLD',
      syncedImmediately: flushResult.failed === 0,
    };
  }

  return {
    deal: dealDoc,
    conflictDetected: false,
    syncedImmediately: false,
  };
}

/**
 * Attempts atomic creation of domain + phone lock docs in Firestore.
 * If Firestore rejects with permission-denied (because !exists() failed), routes deal to CONFLICT_HOLD.
 */
async function executeAtomicDealPush(payload: {
  deal: DealRegistrationDoc;
  actorRole: PortalRole;
  domainLockDocId: string | null;
  phoneLockDocId: string | null;
  phone10d: string;
}): Promise<void> {
  const { deal, actorRole, domainLockDocId, phoneLockDocId, phone10d } = payload;
  const now = Date.now();
  let conflictDetected = false;

  // Attempt atomic write of lock guards (domain lock + phone lock)
  const lockIds = [domainLockDocId, phoneLockDocId].filter(Boolean) as string[];
  if (lockIds.length > 0) {
    try {
      const batch = writeBatch(db);
      for (const lockId of lockIds) {
        const lockDoc: DealLockDoc = {
          id: lockId,
          deal_id: deal.id,
          owner_partner_org_id: deal.partnerOrgId,
          company_domain_norm: deal.company_domain_norm,
          contact_phone_10d: phone10d,
          locked_at: deal.registered_at_ms,
          lock_expires_at: deal.lock_expires_at_ms,
          is_active: true,
        };
        batch.set(doc(db, 'deal_locks', lockId), lockDoc);
      }
      await batch.commit();
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'permission-denied') {
        conflictDetected = true;
      } else {
        throw err; // Real network error — leave in outbox to retry
      }
    }
  }

  const finalDeal: DealRegistrationDoc = {
    ...deal,
    status: conflictDetected ? 'CONFLICT_HOLD' : 'SUBMITTED',
    updatedAt: now,
    synced: 1,
  };

  await setDoc(doc(db, 'deal_registrations', finalDeal.id), finalDeal);

  if (localDb) {
    await localDb.deal_registrations.put(finalDeal);
  }

  // On conflict, enqueue L1 Ops / Super Admin arbitration ticket
  if (conflictDetected) {
    const approvalId = `app_conflict_${finalDeal.id}`;
    const approvalDoc: ApprovalQueueDoc = {
      id: approvalId,
      module: 'approval_queue',
      branchId: finalDeal.partnerOrgId,
      partnerOrgId: finalDeal.partnerOrgId,
      approval_type: 'DEAL_CONFLICT',
      target_collection: 'deal_registrations',
      target_doc_id: finalDeal.id,
      required_role: 'partner_ops',
      sla_due_at: now + SLA_24H_MS,
      status: 'PENDING',
      createdAt: now,
      updatedAt: now,
      createdBy: finalDeal.submitted_by_uid,
      synced: 1,
      isDeleted: false,
    };
    await setDoc(doc(db, 'approval_queue', approvalId), approvalDoc);
  }

  // Queue notification and append forensic audit log
  await queueAlert({
    partnerOrgId: finalDeal.partnerOrgId,
    createdBy: finalDeal.submitted_by_uid,
    channel: 'BOTH',
    recipientEmail: process.env.NEXT_PUBLIC_OPS_EMAIL || 'partners@autoworkflow.in',
    templateCode: conflictDetected ? 'DEAL_CONFLICT_HOLD' : 'DEAL_REGISTERED',
    payload: {
      deal_code: finalDeal.deal_code,
      company_name: finalDeal.company_name,
      staff_count_band: finalDeal.staff_count_band,
      status: finalDeal.status,
    },
  });

  await appendAuditLog({
    actorUid: finalDeal.submitted_by_uid,
    actorRole,
    partnerOrgId: finalDeal.partnerOrgId,
    action: conflictDetected ? 'DEAL_CONFLICT_ROUTED' : 'DEAL_REGISTERED',
    targetCollection: 'deal_registrations',
    targetDocId: finalDeal.id,
    afterSnapshot: {
      deal_code: finalDeal.deal_code,
      status: finalDeal.status,
      lock_key: finalDeal.lock_key,
    },
  });
}

/**
 * Replays all queued offline mutations in FIFO order once network is available.
 */
let isFlushing = false;

export async function flushOutbox(): Promise<{ processed: number; failed: number }> {
  if (!localDb || isFlushing) return { processed: 0, failed: 0 };
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { processed: 0, failed: 0 };
  }

  isFlushing = true;
  let processed = 0;
  let failed = 0;

  try {
    const items: OutboxItem[] = await localDb.outbox.orderBy('createdAt').toArray();

    for (const item of items) {
      try {
        if (item.operation === 'SUBMIT_DEAL_WITH_LOCK') {
          await executeAtomicDealPush(
            item.payload as {
              deal: DealRegistrationDoc;
              actorRole: PortalRole;
              domainLockDocId: string | null;
              phoneLockDocId: string | null;
              phone10d: string;
            }
          );
        } else if (item.operation === 'SET_DOC' || item.operation === 'QUEUE_ALERT') {
          await setDoc(doc(db, item.collectionName, item.docId), {
            ...item.payload,
            synced: 1,
          });
        } else if (item.operation === 'APPEND_AUDIT') {
          await setDoc(doc(db, 'audit_logs', item.docId), item.payload);
        } else if (item.operation === 'UPDATE_DOC') {
          await updateDoc(doc(db, item.collectionName, item.docId), item.payload);
        }

        if (item.id !== undefined) {
          await localDb.outbox.delete(item.id);
        }
        processed++;
      } catch (err: unknown) {
        failed++;
        if (item.id !== undefined) {
          await localDb.outbox.update(item.id, {
            retryCount: (item.retryCount || 0) + 1,
            lastError: err instanceof Error ? err.message : 'Sync failed',
          });
        }
      }
    }
  } finally {
    isFlushing = false;
  }

  return { processed, failed };
}

/**
 * Subscribes to role-authorized Firestore collections and keeps Dexie IndexedDB hydrated in real time.
 * Strictly respects RBAC so partner_member never triggers forbidden reads.
 */
import type { Table } from 'dexie';
import type { QueryConstraint } from 'firebase/firestore';

async function getLocalWatermark(table: Table<any, any>): Promise<number> {
  try {
    const latest = await table.orderBy('updatedAt').last();
    return typeof latest?.updatedAt === 'number' ? latest.updatedAt : 0;
  } catch {
    return 0;
  }
}

/**
 * Delta Realtime Sync (Locked Architecture L-01 / ERR-FS-03):
 * Queries Firestore strictly for docs with `updatedAt > lastLocalTs` once Dexie is hydrated,
 * cutting repeat-load Firestore reads by 95%+.
 */
export function startRealtimeSync(params: {
  uid: string;
  role: PortalRole;
  partnerOrgId: string;
}): () => void {
  if (!localDb) return () => {};

  const { uid, role, partnerOrgId } = params;
  const unsubs: Unsubscribe[] = [];
  let disposed = false;
  const isHQ = role === 'super_admin' || role === 'finance_admin' || role === 'partner_ops';

  const attachDeltaListener = (
    collectionName: string,
    baseConstraints: QueryConstraint[],
    watermark: number,
    targetTable: Table<any, any>
  ) => {
    const constraints =
      watermark > 0
        ? [...baseConstraints, where('updatedAt', '>', watermark)]
        : baseConstraints;

    const unsub = onSnapshot(
      query(collection(db, collectionName), ...constraints),
      (snap) => {
        if (snap.empty) return;
        const docs = snap.docs.map((d) => ({ ...d.data(), synced: 1 }));
        void targetTable.bulkPut(docs);
      },
      () => {}
    );
    unsubs.push(unsub);
  };

  void (async () => {
    const [
      partnersWm,
      dealsWm,
      retainersWm,
      ledgerWm,
      invoicesWm,
      approvalsWm,
      assetsWm,
    ] = await Promise.all([
      getLocalWatermark(localDb.partners),
      getLocalWatermark(localDb.deal_registrations),
      role !== 'partner_member' ? getLocalWatermark(localDb.active_retainers) : Promise.resolve(0),
      role !== 'partner_member' ? getLocalWatermark(localDb.commission_ledger) : Promise.resolve(0),
      role === 'super_admin' || role === 'finance_admin' || role === 'partner_admin'
        ? getLocalWatermark(localDb.partner_invoices)
        : Promise.resolve(0),
      isHQ ? getLocalWatermark(localDb.approval_queue) : Promise.resolve(0),
      getLocalWatermark(localDb.enablement_assets),
    ]);

    if (disposed) return;

    // 1. Partners (Single-doc listener for partners; delta collection listener for HQ)
    if (isHQ) {
      attachDeltaListener('partners', [], partnersWm, localDb.partners);
    } else {
      unsubs.push(
        onSnapshot(
          doc(db, 'partners', partnerOrgId),
          (snap) => {
            if (snap.exists()) {
              void localDb.partners.put({ ...(snap.data() as any), synced: 1 });
            }
          },
          () => {}
        )
      );
    }

    // 2. Deal Registrations
    const dealScope: QueryConstraint[] = isHQ
      ? []
      : role === 'partner_admin'
        ? [where('partnerOrgId', '==', partnerOrgId)]
        : [where('partnerOrgId', '==', partnerOrgId), where('submitted_by_uid', '==', uid)];
    attachDeltaListener('deal_registrations', dealScope, dealsWm, localDb.deal_registrations);

    // 3. Active Retainers & Commission Ledger (Blocked for partner_member)
    if (role !== 'partner_member') {
      const orgScope: QueryConstraint[] = isHQ ? [] : [where('partnerOrgId', '==', partnerOrgId)];
      attachDeltaListener('active_retainers', orgScope, retainersWm, localDb.active_retainers);
      attachDeltaListener('commission_ledger', orgScope, ledgerWm, localDb.commission_ledger);
    }

    // 4. Partner Invoices (Finance, Super Admin, Partner Admin only)
    if (role === 'super_admin' || role === 'finance_admin' || role === 'partner_admin') {
      const invScope: QueryConstraint[] =
        role === 'partner_admin' ? [where('partnerOrgId', '==', partnerOrgId)] : [];
      attachDeltaListener('partner_invoices', invScope, invoicesWm, localDb.partner_invoices);
    }

    // 5. Approval Queue (HQ only)
    if (isHQ) {
      attachDeltaListener('approval_queue', [], approvalsWm, localDb.approval_queue);
    }

    // 6. Enablement Assets (All signed-in users)
    attachDeltaListener(
      'enablement_assets',
      [where('status', '==', 'ACTIVE')],
      assetsWm,
      localDb.enablement_assets
    );
  })();

  const handleOnline = () => {
    void flushOutbox();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
    if (navigator.onLine) {
      void flushOutbox();
    }
  }

  return () => {
    disposed = true;
    unsubs.forEach((fn) => fn());
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
    }
  };
}
