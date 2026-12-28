import { doc, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase/config';
import { localDb } from '@/lib/db/dexie';
import type { AuditLogDoc, PortalRole } from '@/types/partnerSchema';

export interface AppendAuditInput {
  actorUid: string;
  actorRole: PortalRole;
  partnerOrgId: string;
  action: string;
  targetCollection: string;
  targetDocId: string;
  beforeSnapshot?: unknown;
  afterSnapshot?: unknown;
}

export async function appendAuditLog(input: AppendAuditInput): Promise<string> {
  const now = Date.now();
  const logId = `aud_${now}_${Math.random().toString(36).slice(2, 8)}`;

  const logDoc: AuditLogDoc = {
    id: logId,
    actor_uid: input.actorUid,
    actor_role: input.actorRole,
    partnerOrgId: input.partnerOrgId,
    action: input.action,
    target_collection: input.targetCollection,
    target_doc_id: input.targetDocId,
    ...(input.beforeSnapshot !== undefined
      ? { before_snapshot_json: JSON.stringify(input.beforeSnapshot) }
      : {}),
    ...(input.afterSnapshot !== undefined
      ? { after_snapshot_json: JSON.stringify(input.afterSnapshot) }
      : {}),
    createdAt: now,
  };

  if (typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      await setDoc(doc(db, 'audit_logs', logId), logDoc);
      return logId;
    } catch {
      // Queue offline if network dropped mid-flight
    }
  }

  if (localDb) {
    await localDb.outbox.add({
      collectionName: 'audit_logs',
      docId: logId,
      operation: 'APPEND_AUDIT',
      payload: logDoc as unknown as Record<string, unknown>,
      createdAt: now,
      retryCount: 0,
    });
  }

  return logId;
}
