/**
 * AUTOWORKFLOW Partner Portal — Zero-Cost Google Drive Vault Uploader
 * Replaces Firebase Storage so the Firebase project stays 100% on Spark (₹0 Free Plan).
 *
 * Required Script Properties (Project Settings -> Script Properties):
 *   KYC_VAULT_FOLDER_ID  = <Google Drive Folder ID of 03_KYC_Vault_&_Signed_Agreements>
 *   FIREBASE_WEB_API_KEY = AIzaSyCwJWcP9OR7cy_N7MyATv47EVmBr6DJC2g
 *
 * Deploy as Web App:
 *   Execute as: Me (partners@autoworkflow.in)
 *   Who has access: Anyone (requests are strictly verified via Firebase Auth idToken)
 */

const CATEGORY_FOLDERS = {
  PARTNER_INVOICE: 'Partner_Invoices',
  KYC_CHEQUE: 'KYC_Cheques',
  FORM_16A: 'Form_16A'
};

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const idToken = String(body.idToken || '').trim();
    const partnerOrgId = String(body.partnerOrgId || 'GENERAL').replace(/[^a-zA-Z0-9_-]/g, '_');
    const category = String(body.category || 'PARTNER_INVOICE');
    const fileName = String(body.fileName || 'document.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
    const mimeType = String(body.mimeType || 'application/pdf');
    const base64Data = String(body.base64Data || '');

    if (!idToken || !base64Data) {
      return jsonResponse_({ ok: false, error: 'Missing authentication token or file payload.' });
    }

    // 1. Verify Firebase Auth ID Token against partnersportalllp
    const verifiedUser = verifyFirebaseIdToken_(idToken);
    if (!verifiedUser) {
      return jsonResponse_({ ok: false, error: 'Invalid or expired Firebase session token.' });
    }

    // 2. Resolve destination folder inside 03_KYC_Vault_&_Signed_Agreements/
    const rootFolderId = PropertiesService.getScriptProperties().getProperty('KYC_VAULT_FOLDER_ID');
    if (!rootFolderId) {
      return jsonResponse_({ ok: false, error: 'Missing Script Property: KYC_VAULT_FOLDER_ID' });
    }

    const rootFolder = DriveApp.getFolderById(rootFolderId);
    const categoryName = CATEGORY_FOLDERS[category] || 'Misc_Uploads';
    const categoryFolder = getOrCreateSubfolder_(rootFolder, categoryName);
    const orgFolder = getOrCreateSubfolder_(categoryFolder, partnerOrgId);

    // 3. Decode Base64 & save file inside entity Google Drive
    const decodedBytes = Utilities.base64Decode(base64Data);
    const blob = Utilities.newBlob(decodedBytes, mimeType, fileName);
    const savedFile = orgFolder.createFile(blob);

    // Restrict to view-only via link so Founder, Finance CA, and Partner Admin can inspect PDF
    savedFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    savedFile.setDescription('Uploaded via Partner Portal by ' + (verifiedUser.email || verifiedUser.localId));

    return jsonResponse_({
      ok: true,
      fileId: savedFile.getId(),
      fileName: savedFile.getName(),
      url: savedFile.getUrl()
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err.message || err) });
  }
}

function verifyFirebaseIdToken_(idToken) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('FIREBASE_WEB_API_KEY');
  if (!apiKey) {
    throw new Error('Missing Script Property: FIREBASE_WEB_API_KEY');
  }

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

function getOrCreateSubfolder_(parentFolder, name) {
  const iter = parentFolder.getFoldersByName(name);
  if (iter.hasNext()) return iter.next();
  return parentFolder.createFolder(name);
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
