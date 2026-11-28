import { optimizeImageForUpload } from '../lib/imageOptimizer';
import { uploadBlobWithProgress } from '../lib/mediaOptimizer';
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
}): Promise<string> {
  const safeName = params.fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'product.webp';
  const path = `social_media/${params.uid}/products/${params.productId}_${safeName}`;
  return uploadBlobWithProgress(path, params.blob, params.mimeType, params.onProgress);
}
