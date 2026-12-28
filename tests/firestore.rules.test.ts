import fs from 'node:fs';
import { beforeAll, afterAll, beforeEach, describe, test } from 'vitest';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

let testEnv: RulesTestEnvironment;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'partnersportalllp-test',
    firestore: {
      rules: fs.readFileSync('firestore.rules', 'utf8'),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

afterAll(async () => {
  await testEnv.cleanup();
});

describe('AUTOWORKFLOW Partner Portal — Firestore Security Rules', () => {
  test('UAT-a: partner_member CANNOT read partner_private or commission_ledger', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'partner_private', 'org_1'), {
        id: 'org_1',
        module: 'partner_private',
        partnerOrgId: 'org_1',
        pan_number: 'ABCDE1234F',
      });
      await setDoc(doc(ctx.firestore(), 'commission_ledger', 'com_1'), {
        id: 'com_1',
        module: 'commission_ledger',
        partnerOrgId: 'org_1',
        gross_commission_inr: 3500,
      });
    });

    const memberDb = testEnv
      .authenticatedContext('rep_1', { role: 'partner_member', partnerOrgId: 'org_1' })
      .firestore();

    await assertFails(getDoc(doc(memberDb, 'partner_private', 'org_1')));
    await assertFails(getDoc(doc(memberDb, 'commission_ledger', 'com_1')));
  });

  test('Tenant isolation: partner_admin reads OWN partner_private, blocked on another org', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'partner_private', 'org_1'), { partnerOrgId: 'org_1' });
      await setDoc(doc(ctx.firestore(), 'partner_private', 'org_2'), { partnerOrgId: 'org_2' });
    });

    const admin1Db = testEnv
      .authenticatedContext('adm_1', { role: 'partner_admin', partnerOrgId: 'org_1' })
      .firestore();

    await assertSucceeds(getDoc(doc(admin1Db, 'partner_private', 'org_1')));
    await assertFails(getDoc(doc(admin1Db, 'partner_private', 'org_2')));
  });

  test('UAT-b: duplicate deal_locks creation fails atomically with PERMISSION_DENIED', async () => {
    const partner1Db = testEnv
      .authenticatedContext('p1', { role: 'partner_admin', partnerOrgId: 'org_1' })
      .firestore();
    const partner2Db = testEnv
      .authenticatedContext('p2', { role: 'partner_admin', partnerOrgId: 'org_2' })
      .firestore();

    await assertSucceeds(
      setDoc(doc(partner1Db, 'deal_locks', 'dom_abc123'), {
        id: 'dom_abc123',
        deal_id: 'deal_1',
        owner_partner_org_id: 'org_1',
        is_active: true,
      })
    );

    await assertFails(
      setDoc(doc(partner2Db, 'deal_locks', 'dom_abc123'), {
        id: 'dom_abc123',
        deal_id: 'deal_2',
        owner_partner_org_id: 'org_2',
        is_active: true,
      })
    );
  });

  test('L-09: nobody (even super_admin) can hard-delete documents', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'partners', 'org_1'), { id: 'org_1' });
      await setDoc(doc(ctx.firestore(), 'enablement_assets', 'asset_1'), { id: 'asset_1' });
    });

    const founderDb = testEnv
      .authenticatedContext('founder_1', { role: 'super_admin', partnerOrgId: 'AWF_LLP_HQ' })
      .firestore();

    await assertFails(deleteDoc(doc(founderDb, 'partners', 'org_1')));
    await assertFails(deleteDoc(doc(founderDb, 'enablement_assets', 'asset_1')));
  });

  test('UAT-g: audit_logs are strictly append-only (update & delete blocked)', async () => {
    const founderDb = testEnv
      .authenticatedContext('founder_1', { role: 'super_admin', partnerOrgId: 'AWF_LLP_HQ' })
      .firestore();

    await assertSucceeds(
      setDoc(doc(founderDb, 'audit_logs', 'aud_1'), {
        id: 'aud_1',
        actor_uid: 'founder_1',
        actor_role: 'super_admin',
        partnerOrgId: 'AWF_LLP_HQ',
        action: 'TEST_EVENT',
        target_collection: 'partners',
        target_doc_id: 'org_1',
        createdAt: Date.now(),
      })
    );

    await assertFails(updateDoc(doc(founderDb, 'audit_logs', 'aud_1'), { action: 'TAMPERED' }));
    await assertFails(deleteDoc(doc(founderDb, 'audit_logs', 'aud_1')));
  });
});
