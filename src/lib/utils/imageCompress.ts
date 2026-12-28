// src/lib/utils/imageCompress.ts — Locked Architecture L-14 (<80KB WebP)

export interface PreparedUploadFile {
  blob: Blob;
  contentType: string;
  extension: string;
}

const TARGET_MAX_BYTES = 80 * 1024; // 80 KB target ceiling

/**
 * Compresses image files to WebP (<80KB target) before Firebase Storage upload.
 * Non-image files (e.g., application/pdf) are passed through unchanged.
 */
export async function compressImageToWebP(
  file: File,
  maxDimension = 1280,
  initialQuality = 0.78
): Promise<PreparedUploadFile> {
  if (!file.type.startsWith('image/')) {
    const ext = file.name.split('.').pop()?.toLowerCase() || 'pdf';
    return {
      blob: file,
      contentType: file.type || 'application/pdf',
      extension: ext,
    };
  }

  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return { blob: file, contentType: file.type, extension: 'jpg' };
  }

  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const canvasToWebP = (q: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', q));

  const qualities = [initialQuality, 0.65, 0.52, 0.42];
  let bestBlob: Blob | null = null;

  for (const q of qualities) {
    const candidate = await canvasToWebP(q);
    if (!candidate) continue;
    bestBlob = candidate;
    if (candidate.size <= TARGET_MAX_BYTES) break;
  }

  if (!bestBlob) {
    return { blob: file, contentType: file.type, extension: 'jpg' };
  }

  return {
    blob: bestBlob,
    contentType: 'image/webp',
    extension: 'webp',
  };
}
