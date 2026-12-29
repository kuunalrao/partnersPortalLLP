/**
 * AUTOWORKFLOW™ Partner Portal — Unified Admin User CRUD + JWT Claims + Drive Vault Worker
 * 100% Spark Free-Tier (No Firebase Cloud Functions, No Blaze Plan, Zero CLI needed!)
 *
 * Required Script Properties (Project Settings -> Script Properties):
 *   FB_PROJECT_ID        = partnersportalllp
 *   FIREBASE_SA_JSON     = { ...full downloaded Firebase Service Account JSON... }
 *   FIREBASE_WEB_API_KEY = AIzaSyCwJWcP9OR7cy_N7MyATv47EVmBr6DJC2g
 *   KYC_VAULT_FOLDER_ID  = <Google Drive Folder ID of 03_KYC_Vault_&_Signed_Agreements> (optional for Drive uploads)
 *
 * Deploy as Web App:
 *   Execute as: Me (partners@autoworkflow.in)
 *   Who has access: Anyone (every request is strictly verified via Firebase Auth idToken;
 *   Admin CRUD actions strictly enforce caller custom claim role === 'super_admin'!)
 *
 * Paste the deployed Web App URL into Cloudflare Pages / .env.local as:
 *   NEXT_PUBLIC_ADMIN_API_URL=https://script.google.com/macros/s/.../exec
 */

const ALLOWED_ROLES = {
  super_admin: true,
  finance_admin: true,
  partner_ops: true,
  partner_admin: true,
  partner_member: true,
  client_referrer: true
};

const VAULT_CATEGORY_FOLDERS = {
  PARTNER_INVOICE: 'Partner_Invoices',
  KYC_CHEQUE: 'KYC_Cheques',
  FORM_16A: 'Form_16A'
};

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = String(body.action || (body.base64Data ? 'UPLOAD_FILE' : '')).trim().toUpperCase();
    const idToken = String(body.idToken || '').trim();

    if (!idToken) {
      return jsonOut_({ ok: false, error: 'Missing authentication token.' });
    }

    // Verify caller identity via Firebase Auth
    const caller = lookupCallerByIdToken_(idToken);
    if (!caller) {
      return jsonOut_({ ok: false, error: 'Invalid or expired Firebase session. Please sign in again.' });
    }

    // Route 1: Any authenticated user can upload PDF/Cheque to Google Drive Vault
    if (action === 'UPLOAD_FILE') {
      return handleDriveUpload_(body, caller);
    }

    // Route 2: All User CRUD & Custom Claims actions strictly require super_admin claim
    const callerClaims = parseCustomAttrs_(caller.customAttributes);
    if (callerClaims.role !== 'super_admin') {
      return jsonOut_({ ok: false, error: 'PERMISSION_DENIED: Only Founder (super_admin) can manage users & claims.' });
    }

    const projectId = getAdminProjectId_();
    const adminToken = getAdminCloudOAuthToken_();

    if (action === 'LIST_USERS') {
      return handleListUsers_(projectId, adminToken);
    }
    if (action === 'CREATE_USER') {
      return handleCreateUser_(projectId, adminToken, body, caller);
    }
    if (action === 'UPDATE_USER') {
      return handleUpdateUser_(projectId, adminToken, body, caller);
    }
    if (action === 'TOGGLE_DISABLE') {
      return handleToggleDisable_(projectId, adminToken, body, caller);
    }
    if (action === 'SOFT_DELETE_USER') {
      return handleSoftDeleteUser_(projectId, adminToken, body, caller);
    }

    return jsonOut_({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err.message || err) });
  }
}

/* ==================== ADMIN USER CRUD HANDLERS ==================== */

function handleListUsers_(projectId, adminToken) {
  const url =
    'https://identitytoolkit.googleapis.com/v1/projects/' +
    encodeURIComponent(projectId) +
    '/accounts:batchGet?maxResults=500';

  const resp = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + adminToken },
    muteHttpExceptions: true
  });

  if (resp.getResponseCode() >= 300) {
    throw new Error('Failed to list Auth users: ' + resp.getContentText());
  }

  const data = JSON.parse(resp.getContentText());
  const users = (data.users || []).map(function (u) {
    const claims = parseCustomAttrs_(u.customAttributes);
    return {
      uid: u.localId,
      email: u.email || '',
      displayName: u.displayName || '',
      phoneNumber: u.phoneNumber || '',
      disabled: Boolean(u.disabled),
      role: claims.role || null,
      partnerOrgId: claims.partnerOrgId || null,
      createdAt: u.createdAt ? Number(u.createdAt) : 0,
      lastLoginAt: u.lastLoginAt ? Number(u.lastLoginAt) : 0
    };
  });

  return jsonOut_({ ok: true, users: users });
}

function handleCreateUser_(projectId, adminToken, body, caller) {
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '').trim();
  const fullName = String(body.fullName || '').trim();
  const phoneE164 = String(body.phoneE164 || '').trim();
  const role = String(body.role || '').trim();
  const partnerOrgId = String(body.partnerOrgId || '').trim();

  if (!email || !password || password.length < 6) {
    return jsonOut_({ ok: false, error: 'Valid email and password (min 6 characters) are required.' });
  }
  if (!ALLOWED_ROLES[role]) {
    return jsonOut_({ ok: false, error: 'Invalid role: ' + role });
  }
  if (!partnerOrgId) {
    return jsonOut_({ ok: false, error: 'partnerOrgId is required.' });
  }

  // Step 1: Create Firebase Auth account
  const createUrl =
    'https://identitytoolkit.googleapis.com/v1/projects/' +
    encodeURIComponent(projectId) +
    '/accounts';

  const createPayload = {
    email: email,
    password: password,
    displayName: fullName || email.split('@')[0],
    emailVerified: true,
    disabled: false
  };

  const createResp = UrlFetchApp.fetch(createUrl, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + adminToken },
    payload: JSON.stringify(createPayload),
    muteHttpExceptions: true
  });

  if (createResp.getResponseCode() >= 300) {
    const errJson = safeParseJson_(createResp.getContentText());
    const msg = (errJson.error && errJson.error.message) || createResp.getContentText();
    throw new Error('Auth create failed: ' + msg);
  }

  const created = JSON.parse(createResp.getContentText());
  const uid = created.localId;

  // Step 2: Immediately mint JWT Custom Claims (role + partnerOrgId)
  updateAuthAccount_(projectId, adminToken, {
    localId: uid,
    customAttributes: JSON.stringify({ role: role, partnerOrgId: partnerOrgId })
  });

  // Step 3: Upsert Firestore partner_users/{uid} + append audit_logs
  const now = Date.now();
  upsertFirestoreDocAdmin_(projectId, adminToken, 'partner_users', uid, {
    id: uid,
    module: 'partner_users',
    branchId: partnerOrgId,
    uid: uid,
    partnerOrgId: partnerOrgId,
    full_name: fullName || email.split('@')[0],
    email: email,
    phone_e164: phoneE164,
    role: role,
    mfa_enabled: false,
    status: 'ACTIVE',
    createdAt: now,
    updatedAt: now,
    createdBy: caller.localId,
    synced: 1,
    isDeleted: false
  });

  appendAuditFromWorker_(projectId, adminToken, caller.localId, partnerOrgId, 'USER_CREATED_AND_CLAIMS_MINTED', 'partner_users', uid, {
    email: email,
    role: role,
    partnerOrgId: partnerOrgId
  });

  return jsonOut_({
    ok: true,
    uid: uid,
    email: email,
    role: role,
    partnerOrgId: partnerOrgId
  });
}

function handleUpdateUser_(projectId, adminToken, body, caller) {
  const uid = String(body.uid || '').trim();
  if (!uid) return jsonOut_({ ok: false, error: 'Missing uid.' });

  const authPatch = { localId: uid };
  if (body.fullName !== undefined && String(body.fullName).trim()) {
    authPatch.displayName = String(body.fullName).trim();
  }
  if (body.email !== undefined && String(body.email).trim()) {
    authPatch.email = String(body.email).trim().toLowerCase();
  }
  if (body.password !== undefined && String(body.password).trim().length >= 6) {
    authPatch.password = String(body.password).trim();
  }
  if (typeof body.disabled === 'boolean') {
    authPatch.disableUser = body.disabled;
  }
  if (body.role && body.partnerOrgId) {
    if (!ALLOWED_ROLES[body.role]) {
      return jsonOut_({ ok: false, error: 'Invalid role: ' + body.role });
    }
    authPatch.customAttributes = JSON.stringify({
      role: body.role,
      partnerOrgId: String(body.partnerOrgId).trim()
    });
  }

  updateAuthAccount_(projectId, adminToken, authPatch);

  const now = Date.now();
  const fsPatch = { updatedAt: now };
  if (body.fullName !== undefined) fsPatch.full_name = String(body.fullName).trim();
  if (body.email !== undefined) fsPatch.email = String(body.email).trim().toLowerCase();
  if (body.phoneE164 !== undefined) fsPatch.phone_e164 = String(body.phoneE164).trim();
  if (body.role) fsPatch.role = body.role;
  if (body.partnerOrgId) {
    fsPatch.partnerOrgId = String(body.partnerOrgId).trim();
    fsPatch.branchId = String(body.partnerOrgId).trim();
  }
  if (typeof body.disabled === 'boolean') {
    fsPatch.status = body.disabled ? 'SUSPENDED' : 'ACTIVE';
  }

  // Ensure canonical fields exist if this Auth user wasn't previously in partner_users
  fsPatch.id = uid;
  fsPatch.uid = uid;
  fsPatch.module = 'partner_users';
  fsPatch.synced = 1;
  fsPatch.isDeleted = false;

  upsertFirestoreDocAdmin_(projectId, adminToken, 'partner_users', uid, fsPatch);

  appendAuditFromWorker_(
    projectId,
    adminToken,
    caller.localId,
    String(body.partnerOrgId || 'AWF_LLP_HQ'),
    'USER_UPDATED_AND_CLAIMS_SYNCED',
    'partner_users',
    uid,
    { role: body.role, partnerOrgId: body.partnerOrgId, disabled: body.disabled, passwordChanged: Boolean(authPatch.password) }
  );

  return jsonOut_({ ok: true, uid: uid });
}

function handleToggleDisable_(projectId, adminToken, body, caller) {
  const uid = String(body.uid || '').trim();
  const disabled = Boolean(body.disabled);
  if (!uid) return jsonOut_({ ok: false, error: 'Missing uid.' });

  updateAuthAccount_(projectId, adminToken, {
    localId: uid,
    disableUser: disabled
  });

  const now = Date.now();
  upsertFirestoreDocAdmin_(projectId, adminToken, 'partner_users', uid, {
    status: disabled ? 'SUSPENDED' : 'ACTIVE',
    updatedAt: now
  });

  appendAuditFromWorker_(
    projectId,
    adminToken,
    caller.localId,
    'AWF_LLP_HQ',
    disabled ? 'USER_SUSPENDED' : 'USER_REACTIVATED',
    'partner_users',
    uid,
    { disabled: disabled }
  );

  return jsonOut_({ ok: true, uid: uid, disabled: disabled });
}

function handleSoftDeleteUser_(projectId, adminToken, body, caller) {
  const uid = String(body.uid || '').trim();
  if (!uid) return jsonOut_({ ok: false, error: 'Missing uid.' });
  if (uid === caller.localId) {
    return jsonOut_({ ok: false, error: 'You cannot archive your own active Founder account.' });
  }

  // Soft-delete per Locked Architecture L-09: Disable Auth login + clear role + mark isDeleted=true
  updateAuthAccount_(projectId, adminToken, {
    localId: uid,
    disableUser: true,
    customAttributes: JSON.stringify({ role: 'archived', partnerOrgId: 'ARCHIVED' })
  });

  const now = Date.now();
  upsertFirestoreDocAdmin_(projectId, adminToken, 'partner_users', uid, {
    status: 'SUSPENDED',
    isDeleted: true,
    updatedAt: now
  });

  appendAuditFromWorker_(
    projectId,
    adminToken,
    caller.localId,
    'AWF_LLP_HQ',
    'USER_SOFT_DELETED_ARCHIVED',
    'partner_users',
    uid,
    { isDeleted: true, disabled: true }
  );

  return jsonOut_({ ok: true, uid: uid });
}

/* ==================== GOOGLE DRIVE VAULT UPLOAD HANDLER ==================== */

function handleDriveUpload_(body, caller) {
  const partnerOrgId = String(body.partnerOrgId || 'GENERAL').replace(/[^a-zA-Z0-9_-]/g, '_');
  const category = String(body.category || 'PARTNER_INVOICE');
  const fileName = String(body.fileName || 'document.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
  const mimeType = String(body.mimeType || 'application/pdf');
  const base64Data = String(body.base64Data || '');

  if (!base64Data) {
    return jsonOut_({ ok: false, error: 'Missing file payload.' });
  }

  const rootFolderId = PropertiesService.getScriptProperties().getProperty('KYC_VAULT_FOLDER_ID');
  if (!rootFolderId) {
    return jsonOut_({ ok: false, error: 'Missing Script Property: KYC_VAULT_FOLDER_ID' });
  }

  const rootFolder = DriveApp.getFolderById(rootFolderId);
  const categoryName = VAULT_CATEGORY_FOLDERS[category] || 'Misc_Uploads';
  const categoryFolder = getOrCreateFolder_(rootFolder, categoryName);
  const orgFolder = getOrCreateFolder_(categoryFolder, partnerOrgId);

  const decodedBytes = Utilities.base64Decode(base64Data);
  const blob = Utilities.newBlob(decodedBytes, mimeType, fileName);
  const savedFile = orgFolder.createFile(blob);

  savedFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  savedFile.setDescription('Uploaded via Partner Portal by ' + (caller.email || caller.localId));

  return jsonOut_({
    ok: true,
    fileId: savedFile.getId(),
    fileName: savedFile.getName(),
    url: savedFile.getUrl()
  });
}

/* ==================== INTERNAL HELPERS ==================== */

function updateAuthAccount_(projectId, adminToken, payload) {
  const url =
    'https://identitytoolkit.googleapis.com/v1/projects/' +
    encodeURIComponent(projectId) +
    '/accounts:update';

  const resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + adminToken },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  if (resp.getResponseCode() >= 300) {
    const errJson = safeParseJson_(resp.getContentText());
    const msg = (errJson.error && errJson.error.message) || resp.getContentText();
    throw new Error('Auth update failed: ' + msg);
  }
}

function lookupCallerByIdToken_(idToken) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('FIREBASE_WEB_API_KEY');
  if (!apiKey) throw new Error('Missing Script Property: FIREBASE_WEB_API_KEY');

  const url = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(apiKey);
  const resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ idToken: idToken }),
    muteHttpExceptions: true
  });

  if (resp.getResponseCode() !== 200) return null;
  const parsed = JSON.parse(resp.getContentText());
  return parsed.users && parsed.users.length > 0 ? parsed.users[0] : null;
}

function getAdminProjectId_() {
  const props = PropertiesService.getScriptProperties();
  const explicit = props.getProperty('FB_PROJECT_ID');
  if (explicit) return explicit.trim();
  const sa = JSON.parse(props.getProperty('FIREBASE_SA_JSON') || '{}');
  if (sa.project_id) return sa.project_id;
  throw new Error('Missing Script Property: FB_PROJECT_ID');
}

function getAdminCloudOAuthToken_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('AWF_ADMIN_CLOUD_TOKEN');
  if (cached) return cached;

  const saRaw = PropertiesService.getScriptProperties().getProperty('FIREBASE_SA_JSON');
  if (!saRaw) throw new Error('Missing Script Property: FIREBASE_SA_JSON');
  const sa = JSON.parse(saRaw);
  const nowSec = Math.floor(Date.now() / 1000);

  const header = { alg: 'RS256', typ: 'JWT' };
  const claimSet = {
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: nowSec,
    exp: nowSec + 3500
  };

  const toB64Url = function (obj) {
    return Utilities.base64EncodeWebSafe(JSON.stringify(obj)).replace(/=+$/, '');
  };
  const signingInput = toB64Url(header) + '.' + toB64Url(claimSet);
  const privateKey = sa.private_key.replace(/\\n/g, '\n');
  const signatureBytes = Utilities.computeRsaSha256Signature(signingInput, privateKey);
  const jwt = signingInput + '.' + Utilities.base64EncodeWebSafe(signatureBytes).replace(/=+$/, '');

  const resp = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method: 'post',
    payload: {
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt
    },
    muteHttpExceptions: true
  });

  const data = JSON.parse(resp.getContentText());
  if (!data.access_token) {
    throw new Error('Admin OAuth token error: ' + resp.getContentText());
  }

  cache.put('AWF_ADMIN_CLOUD_TOKEN', data.access_token, 3000);
  return data.access_token;
}

function upsertFirestoreDocAdmin_(projectId, adminToken, collectionName, docId, plainObj) {
  const fieldPaths = Object.keys(plainObj)
    .map(function (k) { return 'updateMask.fieldPaths=' + encodeURIComponent(k); })
    .join('&');
  const url =
    'https://firestore.googleapis.com/v1/projects/' +
    encodeURIComponent(projectId) +
    '/databases/(default)/documents/' +
    collectionName +
    '/' +
    encodeURIComponent(docId) +
    '?' +
    fieldPaths;

  UrlFetchApp.fetch(url, {
    method: 'patch',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + adminToken },
    payload: JSON.stringify({ fields: toFsFields_(plainObj) }),
    muteHttpExceptions: true
  });
}

function appendAuditFromWorker_(projectId, adminToken, actorUid, partnerOrgId, action, targetCol, targetDocId, afterObj) {
  const now = Date.now();
  const logId = 'aud_adm_' + now + '_' + Math.floor(Math.random() * 10000);
  upsertFirestoreDocAdmin_(projectId, adminToken, 'audit_logs', logId, {
    id: logId,
    actor_uid: actorUid,
    actor_role: 'super_admin',
    partnerOrgId: partnerOrgId || 'AWF_LLP_HQ',
    action: action,
    target_collection: targetCol,
    target_doc_id: targetDocId,
    after_snapshot_json: JSON.stringify(afterObj || {}),
    createdAt: now
  });
}

function toFsFields_(obj) {
  const fields = {};
  Object.keys(obj).forEach(function (k) {
    const v = obj[k];
    if (v === undefined) return;
    if (v === null) fields[k] = { nullValue: null };
    else if (typeof v === 'boolean') fields[k] = { booleanValue: v };
    else if (typeof v === 'number') {
      fields[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    } else if (typeof v === 'string') fields[k] = { stringValue: v };
    else fields[k] = { stringValue: JSON.stringify(v) };
  });
  return fields;
}

function parseCustomAttrs_(raw) {
  if (!raw) return {};
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (e) {
    return {};
  }
}

function safeParseJson_(raw) {
  try { return JSON.parse(raw || '{}'); } catch (e) { return {}; }
}

function getOrCreateFolder_(parent, name) {
  const iter = parent.getFoldersByName(name);
  if (iter.hasNext()) return iter.next();
  return parent.createFolder(name);
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
