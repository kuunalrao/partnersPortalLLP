// src/lib/utils/driveUpload.ts — Zero-Cost Google Drive Vault Uploader (Spark Free-Tier)

import { auth } from '@/lib/firebase/config';
import { compressImageToWebP } from '@/lib/utils/imageCompress';

export type VaultCategory = 'PARTNER_INVOICE' | 'KYC_CHEQUE' | 'FORM_16A';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB ceiling for GAS Web App

export function isDriveUploaderConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_DRIVE_UPLOAD_URL?.trim());
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Failed to encode file for Drive upload.'));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error('Could not read selected file.'));
    reader.readAsDataURL(blob);
  });
}

export async function uploadFileToDriveVault(params: {
  file: File;
  partnerOrgId: string;
  category: VaultCategory;
  filePrefix: string;
}): Promise<{ url: string; fileId: string; fileName: string }> {
  const endpoint = process.env.NEXT_PUBLIC_DRIVE_UPLOAD_URL?.trim();
  if (!endpoint) {
    throw new Error(
      'Drive auto-uploader is not configured yet. Please paste a Google Drive link instead.'
    );
  }

  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Active authenticated session required for upload.');
  }

  // L-14 compliance: auto-compress images to <80KB WebP; PDFs pass through unchanged
  const prepared = await compressImageToWebP(params.file, 1280, 0.78);
  if (prepared.blob.size > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds 5 MB limit. Compress the PDF or paste a Google Drive link.');
  }

  const [base64Data, idToken] = await Promise.all([
    blobToBase64(prepared.blob),
    currentUser.getIdToken(),
  ]);

  const safePrefix = params.filePrefix.replace(/[^a-zA-Z0-9._-]/g, '_');
  const fileName = `${safePrefix}.${prepared.extension}`;

  // text/plain avoids CORS OPTIONS preflight (required for Google Apps Script Web Apps)
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      idToken,
      partnerOrgId: params.partnerOrgId,
      category: params.category,
      fileName,
      mimeType: prepared.contentType,
      base64Data,
    }),
  });

  const data = (await resp.json()) as {
    ok?: boolean;
    url?: string;
    fileId?: string;
    fileName?: string;
    error?: string;
  };

  if (!resp.ok || !data.ok || !data.url) {
    throw new Error(data.error || 'Google Drive upload failed.');
  }

  return {
    url: data.url,
    fileId: data.fileId || '',
    fileName: data.fileName || fileName,
  };
}
