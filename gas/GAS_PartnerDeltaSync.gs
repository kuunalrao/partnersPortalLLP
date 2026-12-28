/**
 * AUTOWORKFLOW Partner Portal MVP — Background Delta Sync & Daily Alerts Engine
 * Entity: DHHANASHRI AUTOWORKFLOW LLP (LLPIN: ACL-3502)
 * Firebase Project: partnersportalllp
 *
 * Required Script Properties (Project Settings -> Script Properties):
 *   FB_PROJECT_ID        = partnersportalllp
 *   FIREBASE_SA_JSON     = { ...full downloaded Firebase Service Account JSON... }
 *   REPORTING_SHEET_ID   = <Google Sheet ID of AWF_Partner_Master_Reporting>
 *   OPS_NOTIFY_EMAIL     = partners@autoworkflow.in
 */

const SYNC_BATCH_LIMIT = 500;
const IST_TZ = 'Asia/Kolkata';

const TAB_SPECS = [
  {
    tabName: 'Partner_Master',
    collection: 'partners',
    watermarkField: 'updatedAt',
    headers: [
      'id', 'partner_code', 'org_name', 'partner_type', 'primary_contact_name',
      'email', 'phone_e164', 'city', 'current_tier', 'commission_rate_pct',
      'kyc_status', 'payout_freeze', 'active_client_count', 'total_deals_registered',
      'total_deals_won', 'total_earned_inr', 'total_paid_inr', 'pending_eligible_inr',
      'quality_score_pct', 'status', 'createdAt_IST', 'updatedAt_IST', 'updatedAt'
    ]
  },
  {
    tabName: 'Partner_KYC_Status',
    collection: 'partner_private',
    watermarkField: 'updatedAt',
    // Restricted View: Masked banking details only (DPDP compliant)
    headers: [
      'id', 'partnerOrgId', 'legal_entity_name', 'pan_number', 'gst_registered',
      'gstin', 'gov_id_type', 'bank_name', 'bank_account_no_masked', 'bank_ifsc',
      'tds_section', 'tds_rate_pct', 'verified_by_finance_uid', 'verified_at_IST',
      'status', 'createdAt_IST', 'updatedAt_IST', 'updatedAt'
    ]
  },
  {
    tabName: 'Deal_Pipeline',
    collection: 'deal_registrations',
    watermarkField: 'updatedAt',
    headers: [
      'id', 'deal_code', 'partnerOrgId', 'submitted_by_uid', 'company_name',
      'company_domain_norm', 'industry_vertical', 'city', 'decision_maker_name',
      'decision_maker_title', 'contact_phone_e164', 'staff_count_band',
      'primary_pain_modules', 'estimated_monthly_inr', 'partner_role_mode',
      'tier_snapshot_pct', 'extension_used', 'registered_at_IST', 'lock_expires_at_IST',
      'status', 'updatedAt_IST', 'updatedAt'
    ]
  },
  {
    tabName: 'Active_Retainers',
    collection: 'active_retainers',
    watermarkField: 'updatedAt',
    headers: [
      'id', 'retainer_code', 'partnerOrgId', 'deal_id', 'client_display_name',
      'client_staff_band', 'contract_type', 'base_monthly_retainer_inr',
      'commission_pct_locked', 'flat_referral_reward_inr', 'reward_mode',
      'cap_months', 'months_paid_count', 'billing_start_month',
      'clawback_until_month', 'status', 'updatedAt_IST', 'updatedAt'
    ]
  },
  {
    tabName: 'Commission_Ledger',
    collection: 'commission_ledger',
    watermarkField: 'updatedAt',
    headers: [
      'id', 'entry_code', 'partnerOrgId', 'retainer_id', 'billing_month',
      'month_index', 'client_collected_base_inr', 'client_gst_excluded_inr',
      'client_paid_date', 'entry_type', 'commission_pct', 'gross_commission_inr',
      'partner_gst_inr', 'tds_section', 'tds_deducted_inr', 'net_payable_inr',
      'invoice_id', 'invoice_deadline_IST', 'utr_number', 'paid_at_IST',
      'status', 'updatedAt_IST', 'updatedAt'
    ]
  },
  {
    tabName: 'Payout_Invoices',
    collection: 'partner_invoices',
    watermarkField: 'updatedAt',
    headers: [
      'id', 'partnerOrgId', 'invoice_number', 'invoice_date', 'ledger_entry_ids',
      'subtotal_inr', 'gst_amount_inr', 'gross_total_inr', 'tds_amount_inr',
      'net_transfer_inr', 'utr_number', 'invoice_pdf_url', 'form_16a_pdf_url',
      'status', 'updatedAt_IST', 'updatedAt'
    ]
  },
  {
    tabName: 'Approval_SLA_Log',
    collection: 'approval_queue',
    watermarkField: 'updatedAt',
    headers: [
      'id', 'partnerOrgId', 'approval_type', 'target_collection', 'target_doc_id',
      'required_role', 'amount_inr', 'sla_due_at_IST', 'decided_by_uid',
      'decision_note', 'decided_at_IST', 'status', 'createdAt_IST', 'updatedAt_IST', 'updatedAt'
    ]
  },
  {
    tabName: 'WA_Audit_Log',
    collection: 'alert_queue',
    watermarkField: 'updatedAt',
    headers: [
      'id', 'branchId', 'channel', 'recipient_phone_e164', 'recipient_email',
      'template_code', 'retry_count', 'last_error', 'sent_at_IST', 'status',
      'createdAt_IST', 'updatedAt_IST', 'updatedAt'
    ]
  },
  {
    tabName: 'Audit_Trail',
    collection: 'audit_logs',
    watermarkField: 'createdAt',
    headers: [
      'id', 'actor_uid', 'actor_role', 'partnerOrgId', 'action',
      'target_collection', 'target_doc_id', 'before_snapshot_json',
      'after_snapshot_json', 'createdAt_IST', 'createdAt'
    ]
  },
  {
    tabName: 'System_Sync_Health',
    collection: 'sync_telemetry',
    watermarkField: 'started_at',
    headers: [
      'id', 'job_name', 'started_at_IST', 'finished_at_IST',
      'docs_processed', 'errors_count', 'last_watermark_ms', 'status', 'notes'
    ]
  }
];

/**
 * 1. One-time setup: Creates all 10 tabs in AWF_Partner_Master_Reporting with headers.
 */
function initializeReportingSheets() {
  const ss = getReportingSpreadsheet_();
  TAB_SPECS.forEach((spec) => {
    let sheet = ss.getSheetByName(spec.tabName);
    if (!sheet) {
      sheet = ss.insertSheet(spec.tabName);
    }
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, spec.headers.length).setValues([spec.headers]);
      sheet.getRange(1, 1, 1, spec.headers.length)
        .setFontWeight('bold')
        .setBackground('#1E293B')
        .setFontColor('#FFFFFF');
      sheet.setFrozenRows(1);
    }
  });
  SpreadsheetApp.flush();
  Logger.log('All 10 reporting sheets initialized successfully.');
}

/**
 * 2. Primary Delta Sync Trigger (Schedule: Every 15 or 30 minutes).
 */
function runPartnerDeltaSync() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    Logger.log('Skipping runPartnerDeltaSync: another execution holds the lock.');
    return;
  }

  const startedAt = Date.now();
  let totalProcessed = 0;
  let errorCount = 0;
  let maxWatermarkSeen = 0;
  const notes = [];

  try {
    const props = PropertiesService.getScriptProperties();
    const projectId = getProjectId_();
    const token = getFirestoreOAuthToken_();
    const ss = getReportingSpreadsheet_();

    TAB_SPECS.forEach((spec) => {
      try {
        const propKey = 'LAST_SYNC_TS_' + spec.collection;
        const lastTs = Number(props.getProperty(propKey) || '0');

        const docs = queryFirestoreDelta_(
          projectId,
          token,
          spec.collection,
          spec.watermarkField,
          lastTs,
          SYNC_BATCH_LIMIT
        );

        if (docs.length === 0) return;

        let sheet = ss.getSheetByName(spec.tabName);
        if (!sheet) {
          sheet = ss.insertSheet(spec.tabName);
          sheet.getRange(1, 1, 1, spec.headers.length).setValues([spec.headers]);
          sheet.setFrozenRows(1);
        }

        const newWatermark = upsertRowsById_(sheet, spec, docs);

        // Mandatory flush BEFORE advancing watermark
        SpreadsheetApp.flush();

        if (newWatermark > lastTs) {
          props.setProperty(propKey, String(newWatermark));
          if (newWatermark > maxWatermarkSeen) maxWatermarkSeen = newWatermark;
        }

        totalProcessed += docs.length;
      } catch (colErr) {
        errorCount++;
        notes.push(spec.collection + ': ' + colErr.message);
        Logger.log('Error syncing ' + spec.collection + ': ' + colErr.message);
      }
    });

    // Write telemetry record back to Firestore + local sheet
    const finishedAt = Date.now();
    const telId = 'tel_sync_' + startedAt;
    const telemetry = {
      id: telId,
      job_name: 'GAS_PartnerDeltaSync',
      started_at: startedAt,
      finished_at: finishedAt,
      docs_processed: totalProcessed,
      errors_count: errorCount,
      last_watermark_ms: maxWatermarkSeen || finishedAt,
      status: errorCount === 0 ? 'SUCCESS' : totalProcessed > 0 ? 'PARTIAL' : 'FAILED',
      notes: notes.join(' | ') || 'OK'
    };

    patchFirestoreDoc_(projectId, token, 'sync_telemetry', telId, telemetry);
  } finally {
    lock.releaseLock();
  }
}

/**
 * 3. Daily 09:30 AM IST Automation Pass:
 *    - 90-day Deal Lock expiry warnings (15d & 5d left)
 *    - 60-day Invoice Window reminders (30d, 15d, 5d left) + auto FORFEITED_60D
 *    - Tier-2 Upgrade alert when active retained clients reach >= 3
 */
function runDailyAlerts0930IST() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;

  try {
    const projectId = getProjectId_();
    const token = getFirestoreOAuthToken_();
    const opsEmail = PropertiesService.getScriptProperties().getProperty('OPS_NOTIFY_EMAIL') || 'partners@autoworkflow.in';
    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;

    const partners = queryAllDocs_(projectId, token, 'partners', 500);
    const partnerById = {};
    partners.forEach((p) => { partnerById[p.id] = p; });

    // A. Deal Lock Expiry Warnings (15 days & 5 days prior)
    const deals = queryAllDocs_(projectId, token, 'deal_registrations', 500);
    const activeLockStatuses = {
      APPROVED_LOCKED_90D: true,
      DISCOVERY: true,
      DEMO_DONE: true,
      PROPOSAL_SENT: true
    };

    deals.forEach((d) => {
      if (!activeLockStatuses[d.status] || !d.lock_expires_at_ms) return;
      const daysLeft = Math.ceil((d.lock_expires_at_ms - now) / DAY_MS);
      if (daysLeft === 15 || daysLeft === 5) {
        const partner = partnerById[d.partnerOrgId] || {};
        enqueueAlertFromGas_(projectId, token, {
          branchId: d.partnerOrgId,
          channel: 'BOTH',
          recipient_phone_e164: partner.phone_e164 || '',
          recipient_email: partner.email || opsEmail,
          template_code: 'DEAL_LOCK_EXPIRY_WARNING',
          payload: {
            deal_code: d.deal_code,
            company_name: d.company_name,
            days_left: daysLeft,
            status: d.status
          }
        });
      }
    });

    // B. 60-Day Invoice Window Reminders (30, 15, 5 days remaining) & Auto-Forfeit
    const ledger = queryAllDocs_(projectId, token, 'commission_ledger', 500);
    ledger.forEach((row) => {
      if (row.status !== 'CLIENT_PAID_ELIGIBLE' || !row.invoice_deadline_ms) return;
      const daysLeft = Math.ceil((row.invoice_deadline_ms - now) / DAY_MS);
      const partner = partnerById[row.partnerOrgId] || {};

      if (daysLeft <= 0) {
        patchFirestoreDoc_(projectId, token, 'commission_ledger', row.id, {
          status: 'FORFEITED_60D',
          updatedAt: now
        });
      } else if (daysLeft === 30 || daysLeft === 15 || daysLeft === 5) {
        enqueueAlertFromGas_(projectId, token, {
          branchId: row.partnerOrgId,
          channel: 'BOTH',
          recipient_phone_e164: partner.phone_e164 || '',
          recipient_email: partner.email || opsEmail,
          template_code: 'INVOICE_WINDOW_REMINDER',
          payload: {
            entry_code: row.entry_code,
            gross_commission_inr: row.gross_commission_inr,
            days_left: daysLeft
          }
        });
      }
    });

    // C. Tier-2 Upgrade Confirmation (>=3 Active Clients)
    const retainers = queryAllDocs_(projectId, token, 'active_retainers', 500);
    const activeCountByOrg = {};
    retainers.forEach((r) => {
      if (r.status === 'ACTIVE') {
        activeCountByOrg[r.partnerOrgId] = (activeCountByOrg[r.partnerOrgId] || 0) + 1;
      }
    });

    partners.forEach((p) => {
      const liveActive = activeCountByOrg[p.id] || 0;
      if (p.current_tier === 'TIER1_INTRO_10' && liveActive >= 3) {
        patchFirestoreDoc_(projectId, token, 'partners', p.id, {
          current_tier: 'TIER2_COSELL_15',
          commission_rate_pct: 15,
          active_client_count: liveActive,
          updatedAt: now
        });
        enqueueAlertFromGas_(projectId, token, {
          branchId: p.id,
          channel: 'BOTH',
          recipient_phone_e164: p.phone_e164 || '',
          recipient_email: p.email || opsEmail,
          template_code: 'TIER2_UPGRADE',
          payload: {
            partner_code: p.partner_code,
            org_name: p.org_name,
            active_clients: liveActive,
            new_rate_pct: 15
          }
        });
      }
    });
  } finally {
    lock.releaseLock();
  }
}

/* ==================== SHEET UPSERT ENGINE ==================== */

function upsertRowsById_(sheet, spec, docs) {
  const lastRow = sheet.getLastRow();
  const idToRow = {};

  if (lastRow > 1) {
    const existingIds = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < existingIds.length; i++) {
      const val = String(existingIds[i][0] || '').trim();
      if (val) idToRow[val] = i + 2;
    }
  }

  let maxTs = 0;
  const rowsToAppend = [];

  docs.forEach((doc) => {
    const ts = Number(doc[spec.watermarkField] || 0);
    if (ts > maxTs) maxTs = ts;

    const rowArray = spec.headers.map((col) => formatCellValue_(doc, col));
    const existingRowNum = idToRow[doc.id];

    if (existingRowNum) {
      sheet.getRange(existingRowNum, 1, 1, spec.headers.length).setValues([rowArray]);
    } else {
      rowsToAppend.push(rowArray);
    }
  });

  if (rowsToAppend.length > 0) {
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, rowsToAppend.length, spec.headers.length).setValues(rowsToAppend);
  }

  return maxTs;
}

function formatCellValue_(doc, col) {
  if (col.endsWith('_IST')) {
    const baseKey = col.replace(/_IST$/, '');
    const ms = Number(doc[baseKey] || 0);
    return ms > 0 ? Utilities.formatDate(new Date(ms), IST_TZ, 'yyyy-MM-dd HH:mm:ss') : '';
  }
  const val = doc[col];
  if (val === undefined || val === null) return '';
  if (Array.isArray(val)) return val.join(', ');
  if (typeof val === 'object') return JSON.stringify(val);
  return val;
}

/* ==================== FIRESTORE REST & OAUTH2 HELPERS ==================== */

function getReportingSpreadsheet_() {
  const sheetId = PropertiesService.getScriptProperties().getProperty('REPORTING_SHEET_ID');
  if (sheetId) return SpreadsheetApp.openById(sheetId);
  return SpreadsheetApp.getActiveSpreadsheet();
}

function getProjectId_() {
  const props = PropertiesService.getScriptProperties();
  const explicit = props.getProperty('FB_PROJECT_ID');
  if (explicit) return explicit.trim();
  const sa = JSON.parse(props.getProperty('FIREBASE_SA_JSON') || '{}');
  if (sa.project_id) return sa.project_id;
  throw new Error('Missing Script Property: FB_PROJECT_ID (set to partnersportalllp).');
}

function getFirestoreOAuthToken_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('AWF_FS_ACCESS_TOKEN');
  if (cached) return cached;

  const saRaw = PropertiesService.getScriptProperties().getProperty('FIREBASE_SA_JSON');
  if (!saRaw) {
    throw new Error('Missing Script Property: FIREBASE_SA_JSON');
  }
  const sa = JSON.parse(saRaw);
  const nowSec = Math.floor(Date.now() / 1000);

  const header = { alg: 'RS256', typ: 'JWT' };
  const claimSet = {
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: nowSec,
    exp: nowSec + 3500
  };

  const toB64Url = (obj) =>
    Utilities.base64EncodeWebSafe(JSON.stringify(obj)).replace(/=+$/, '');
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
    throw new Error('OAuth token exchange failed: ' + resp.getContentText());
  }

  cache.put('AWF_FS_ACCESS_TOKEN', data.access_token, 3000);
  return data.access_token;
}

function queryFirestoreDelta_(projectId, token, collectionName, watermarkField, lastTs, limitCount) {
  const url =
    'https://firestore.googleapis.com/v1/projects/' +
    projectId +
    '/databases/(default)/documents:runQuery';

  const structuredQuery = {
    from: [{ collectionId: collectionName }],
    orderBy: [{ field: { fieldPath: watermarkField }, direction: 'ASCENDING' }],
    limit: limitCount
  };

  if (lastTs > 0) {
    structuredQuery.where = {
      fieldFilter: {
        field: { fieldPath: watermarkField },
        op: 'GREATER_THAN',
        value: { integerValue: String(lastTs) }
      }
    };
  }

  const resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ structuredQuery: structuredQuery }),
    muteHttpExceptions: true
  });

  if (resp.getResponseCode() >= 300) {
    throw new Error('Firestore query failed (' + resp.getResponseCode() + '): ' + resp.getContentText());
  }

  const rows = JSON.parse(resp.getContentText());
  const docs = [];
  rows.forEach((item) => {
    if (item.document && item.document.fields) {
      const parsed = fromFirestoreFields_(item.document.fields);
      if (!parsed.id) {
        parsed.id = item.document.name.split('/').pop();
      }
      docs.push(parsed);
    }
  });
  return docs;
}

function queryAllDocs_(projectId, token, collectionName, limitCount) {
  return queryFirestoreDelta_(projectId, token, collectionName, 'updatedAt', 0, limitCount);
}

function patchFirestoreDoc_(projectId, token, collectionName, docId, plainObj) {
  const fieldPaths = Object.keys(plainObj)
    .map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k))
    .join('&');
  const url =
    'https://firestore.googleapis.com/v1/projects/' +
    projectId +
    '/databases/(default)/documents/' +
    collectionName +
    '/' +
    encodeURIComponent(docId) +
    '?' +
    fieldPaths;

  const resp = UrlFetchApp.fetch(url, {
    method: 'patch',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ fields: toFirestoreFields_(plainObj) }),
    muteHttpExceptions: true
  });

  if (resp.getResponseCode() >= 300) {
    throw new Error('Firestore patch failed: ' + resp.getContentText());
  }
}

function enqueueAlertFromGas_(projectId, token, input) {
  const now = Date.now();
  const alertId = 'alert_gas_' + now + '_' + Math.floor(Math.random() * 10000);
  patchFirestoreDoc_(projectId, token, 'alert_queue', alertId, {
    id: alertId,
    module: 'alert_queue',
    branchId: input.branchId || 'AWF_LLP_HQ',
    channel: input.channel || 'BOTH',
    recipient_phone_e164: input.recipient_phone_e164 || '',
    recipient_email: input.recipient_email || '',
    template_code: input.template_code,
    payload_json: JSON.stringify(input.payload || {}),
    retry_count: 0,
    status: 'PENDING',
    createdAt: now,
    updatedAt: now,
    createdBy: 'GAS_SYSTEM',
    synced: 1,
    isDeleted: false
  });
}

function fromFirestoreFields_(fields) {
  const out = {};
  Object.keys(fields).forEach((key) => {
    out[key] = decodeFirestoreValue_(fields[key]);
  });
  return out;
}

function decodeFirestoreValue_(val) {
  if (!val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map(decodeFirestoreValue_);
  }
  if ('mapValue' in val) {
    return fromFirestoreFields_(val.mapValue.fields || {});
  }
  return null;
}

function toFirestoreFields_(obj) {
  const fields = {};
  Object.keys(obj).forEach((key) => {
    const v = obj[key];
    if (v === undefined) return;
    if (v === null) fields[key] = { nullValue: null };
    else if (typeof v === 'boolean') fields[key] = { booleanValue: v };
    else if (typeof v === 'number') {
      fields[key] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    } else if (typeof v === 'string') fields[key] = { stringValue: v };
    else fields[key] = { stringValue: JSON.stringify(v) };
  });
  return fields;
}
