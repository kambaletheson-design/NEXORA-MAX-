import { optimizeImageForUpload } from '../lib/imageOptimizer';
import { uploadBlobWithProgress } from '../lib/mediaOptimizer';
import { normalizeUploadMimeType, sanitizeStorageSegment } from '../lib/storageUpload';
import { validateSocialImageFile } from '../../shared/nexoraSocialEngine';

export interface OptimizedProductMedia {
  blob: Blob;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
}

/**
 * Validates and compresses a product photo before uploading to Firebase Storage
 * or persisting inside IndexedDB for offline upload replay.
 */
export async function prepareProductImageBlob(file: File): Promise<OptimizedProductMedia> {
  const validation = validateSocialImageFile(file);
  if (!validation.valid) {
    throw new Error(validation.message || 'Please select a valid JPG, PNG, WebP, or GIF image (max 8 MB).');
  }

  const optimized = await optimizeImageForUpload(file, {
    maxDimension: 960,
    quality: 0.78,
    preferWebp: true,
  });

  return {
    blob: optimized.blob,
    mimeType: optimized.mimeType,
    fileName: optimized.fileName,
    sizeBytes: optimized.optimizedBytes,
  };
}

/**
 * Uploads an already-compressed product image blob to the verified Storage path
 * `social_media/{uid}/products/{productId}_{fileName}` permitted by storage.rules.
 */
export async function uploadProductImageBlob(params: {
  uid: string;
  productId: string;
  blob: Blob;
  mimeType: string;
  fileName: string;
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<string> {
  const safeProductId = sanitizeStorageSegment(params.productId, 'prod', 64);
  const safeName = sanitizeStorageSegment(params.fileName, 'product.webp', 64);
  const path = `social_media/${params.uid}/products/${safeProductId}_${safeName}`;
  const normalizedMime = normalizeUploadMimeType(params.mimeType, safeName);
  return uploadBlobWithProgress(path, params.blob, normalizedMime, params.onProgress, {
    expectedUid: params.uid,
    signal: params.signal,
    timeoutMs: params.timeoutMs,
  });
}
