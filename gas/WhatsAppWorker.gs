/**
 * AUTOWORKFLOW Partner Portal MVP — Async WhatsApp & Email Dispatch Worker
 * Processes Firestore alert_queue where status == 'PENDING'
 * Batch Capacity: 25 messages per run | Inter-dispatch Sleep: 1,500ms
 *
 * Optional WhatsApp Script Properties (for Meta Cloud API):
 *   WA_PHONE_NUMBER_ID = <Meta WhatsApp Phone Number ID>
 *   WA_ACCESS_TOKEN    = <Permanent Meta System User Token>
 */

const WA_BATCH_CAPACITY = 25;
const WA_DISPATCH_SLEEP_MS = 1500;
const WA_MAX_RETRIES = 3;

/**
 * Trigger: Schedule every 5 or 10 minutes.
 */
function processWhatsAppAlertQueue() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    Logger.log('Skipping WhatsAppWorker: another execution holds the lock.');
    return;
  }

  const startedAt = Date.now();
  let processed = 0;
  let errorCount = 0;

  try {
    const projectId = getProjectId_();
    const token = getFirestoreOAuthToken_();
    const pendingAlerts = queryPendingAlerts_(projectId, token, WA_BATCH_CAPACITY);

    if (pendingAlerts.length === 0) return;

    const props = PropertiesService.getScriptProperties();
    const waPhoneId = props.getProperty('WA_PHONE_NUMBER_ID') || '';
    const waToken = props.getProperty('WA_ACCESS_TOKEN') || '';

    for (let i = 0; i < pendingAlerts.length; i++) {
      const alert = pendingAlerts[i];
      const now = Date.now();
      const messageBody = renderAlertMessage_(alert.template_code, alert.payload_json);

      try {
        // 1. Dispatch WhatsApp (if channel is WHATSAPP or BOTH and Meta keys configured)
        if (
          (alert.channel === 'WHATSAPP' || alert.channel === 'BOTH') &&
          alert.recipient_phone_e164 &&
          waPhoneId &&
          waToken
        ) {
          dispatchMetaWhatsAppText_(waPhoneId, waToken, alert.recipient_phone_e164, messageBody);
        }

        // 2. Dispatch Email via Google Workspace MailApp
        if ((alert.channel === 'EMAIL' || alert.channel === 'BOTH') && alert.recipient_email) {
          MailApp.sendEmail({
            to: alert.recipient_email,
            subject: '[AUTOWORKFLOW Partner Portal] ' + alert.template_code.replace(/_/g, ' '),
            body: messageBody + '\n\n—\nAUTOWORKFLOW Partner Operations\npartners.autoworkflow.in | DHHANASHRI AUTOWORKFLOW LLP'
          });
        }

        patchFirestoreDoc_(projectId, token, 'alert_queue', alert.id, {
          status: 'SENT',
          sent_at: now,
          updatedAt: now
        });
        processed++;
      } catch (dispatchErr) {
        errorCount++;
        const nextRetry = Number(alert.retry_count || 0) + 1;
        patchFirestoreDoc_(projectId, token, 'alert_queue', alert.id, {
          status: nextRetry >= WA_MAX_RETRIES ? 'FAILED' : 'PENDING',
          retry_count: nextRetry,
          last_error: String(dispatchErr.message || dispatchErr).slice(0, 300),
          updatedAt: now
        });
      }

      // Mandatory 1,500ms rate-limit sleep between dispatches
      if (i < pendingAlerts.length - 1) {
        Utilities.sleep(WA_DISPATCH_SLEEP_MS);
      }
    }

    // Record telemetry
    const finishedAt = Date.now();
    const telId = 'tel_wa_' + startedAt;
    patchFirestoreDoc_(projectId, token, 'sync_telemetry', telId, {
      id: telId,
      job_name: 'WhatsAppWorker',
      started_at: startedAt,
      finished_at: finishedAt,
      docs_processed: processed,
      errors_count: errorCount,
      last_watermark_ms: finishedAt,
      status: errorCount === 0 ? 'SUCCESS' : processed > 0 ? 'PARTIAL' : 'FAILED',
      notes: 'Batch ' + pendingAlerts.length + ' | Sent ' + processed + ' | Err ' + errorCount
    });
  } finally {
    lock.releaseLock();
  }
}

function queryPendingAlerts_(projectId, token, limitCount) {
  const url =
    'https://firestore.googleapis.com/v1/projects/' +
    projectId +
    '/databases/(default)/documents:runQuery';

  const payload = {
    structuredQuery: {
      from: [{ collectionId: 'alert_queue' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'status' },
          op: 'EQUAL',
          value: { stringValue: 'PENDING' }
        }
      },
      orderBy: [{ field: { fieldPath: 'updatedAt' }, direction: 'ASCENDING' }],
      limit: limitCount
    }
  };

  const resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  if (resp.getResponseCode() >= 300) {
    throw new Error('alert_queue query failed: ' + resp.getContentText());
  }

  const rows = JSON.parse(resp.getContentText());
  const alerts = [];
  rows.forEach((item) => {
    if (item.document && item.document.fields) {
      const parsed = fromFirestoreFields_(item.document.fields);
      if (!parsed.id) parsed.id = item.document.name.split('/').pop();
      alerts.push(parsed);
    }
  });
  return alerts;
}

function dispatchMetaWhatsAppText_(phoneNumberId, accessToken, toE164, bodyText) {
  const digits = String(toE164).replace(/\D/g, '');
  const url = 'https://graph.facebook.com/v21.0/' + phoneNumberId + '/messages';

  const resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + accessToken },
    payload: JSON.stringify({
      messaging_product: 'whatsapp',
      to: digits,
      type: 'text',
      text: { body: bodyText }
    }),
    muteHttpExceptions: true
  });

  if (resp.getResponseCode() >= 300) {
    throw new Error('WhatsApp API ' + resp.getResponseCode() + ': ' + resp.getContentText());
  }
}

function renderAlertMessage_(templateCode, payloadJson) {
  let p = {};
  try {
    p = JSON.parse(payloadJson || '{}');
  } catch (e) {
    p = {};
  }

  switch (templateCode) {
    case 'DEAL_REGISTERED':
      return 'AUTOWORKFLOW Partner Alert: Deal ' + (p.deal_code || '') + ' (' + (p.company_name || '') + ') has been registered and locked for 90 days.';
    case 'DEAL_CONFLICT_HOLD':
      return 'AUTOWORKFLOW Conflict Hold: Deal ' + (p.deal_code || '') + ' (' + (p.company_name || '') + ') matched an existing lock and has been queued for HQ arbitration.';
    case 'DEAL_LOCK_EXPIRY_WARNING':
      return 'AUTOWORKFLOW Lock Reminder: Deal ' + (p.deal_code || '') + ' (' + (p.company_name || '') + ') expires in ' + p.days_left + ' days. Log in to partners.autoworkflow.in for status updates.';
    case 'INVOICE_WINDOW_REMINDER':
      return 'AUTOWORKFLOW Invoice SLA Reminder: Entry ' + (p.entry_code || '') + ' (INR ' + p.gross_commission_inr + ') has ' + p.days_left + ' days left in the 60-day invoicing window.';
    case 'BANK_CHANGE_FREEZE':
      return 'SECURITY ALERT: Bank account updated for partner ' + (p.partner_code || '') + ' (' + (p.bank_account_no_masked || '') + '). Payout freeze is active pending L2 Finance CA verification.';
    case 'INVOICE_SUBMITTED':
      return 'Partner Invoice ' + (p.invoice_number || '') + ' (INR ' + (p.gross_total_inr || 0) + ') submitted for L1 Ops & L2 Finance approval.';
    case 'PAYOUT_RELEASED':
      return 'AUTOWORKFLOW Payout Released: Invoice ' + (p.invoice_number || '') + ' (Net INR ' + (p.net_transfer_inr || 0) + ') transferred via UTR ' + (p.utr_number || '') + '.';
    case 'TIER2_UPGRADE':
      return 'Congratulations! ' + (p.org_name || 'Your organization') + ' reached ' + p.active_clients + ' active retained clients and unlocked Tier-2 Co-Sell (15% recurring commission).';
    default:
      return 'AUTOWORKFLOW Partner Portal Notification (' + templateCode + '): ' + JSON.stringify(p);
  }
}
