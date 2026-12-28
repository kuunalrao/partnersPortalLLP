#!/usr/bin/env node
// Usage: node scripts/setCustomClaims.mjs <UID> <ROLE> <PARTNER_ORG_ID>
// Example: node scripts/setCustomClaims.mjs abc123uid super_admin AWF_LLP_HQ

import fs from 'node:fs';
import path from 'node:path';
import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const VALID_ROLES = new Set([
  'super_admin',
  'finance_admin',
  'partner_ops',
  'partner_admin',
  'partner_member',
  'client_referrer',
]);

const [, , uid, role, partnerOrgId] = process.argv;

if (!uid || !role || !partnerOrgId) {
  console.error('Usage: node scripts/setCustomClaims.mjs <UID> <ROLE> <PARTNER_ORG_ID>');
  process.exit(1);
}

if (!VALID_ROLES.has(role)) {
  console.error(`Invalid role "${role}". Allowed: ${[...VALID_ROLES].join(', ')}`);
  process.exit(1);
}

const keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS
  ? path.resolve(process.env.GOOGLE_APPLICATION_CREDENTIALS)
  : path.resolve(process.cwd(), 'service-account.json');

if (!fs.existsSync(keyPath)) {
  console.error(`Service account JSON not found at: ${keyPath}`);
  console.error('Download it from Firebase Console -> Project Settings -> Service Accounts -> Generate new private key.');
  process.exit(1);
}

const serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'));

initializeApp({
  credential: cert(serviceAccount),
});

async function main() {
  const auth = getAuth();
  const user = await auth.getUser(uid);

  await auth.setCustomUserClaims(uid, {
    role,
    partnerOrgId,
  });

  console.log(`Custom claims updated for ${user.email || uid}:`);
  console.log(JSON.stringify({ uid, role, partnerOrgId }, null, 2));
  console.log('Note: User must sign out and sign back in (or refresh ID token) for claims to take effect.');
}

main().catch((err) => {
  console.error('Failed to set custom claims:', err);
  process.exit(1);
});
