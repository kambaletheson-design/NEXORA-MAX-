import { optimizeImageForUpload } from '../lib/imageOptimizer';
import {
  createResumableStorageUpload,
  inspectVideoAndExtractPoster,
  uploadBlobWithProgress,
  type ResumableUploadController,
  type UploadTransferProgress,
} from '../lib/mediaOptimizer';
import { normalizeUploadMimeType, sanitizeStorageSegment } from '../lib/storageUpload';
import {
  normalizeVideoMimeType,
  validateRawSocialVideoFile,
  validateSocialImageFile,
} from '../../shared/nexoraSocialEngine';
import {
  MARKETPLACE_MAX_IMAGE_BYTES,
  MARKETPLACE_MAX_VIDEO_BYTES,
  validateMarketplaceUploadRequest,
} from '../../shared/marketplaceEngine';

export interface OptimizedProductMedia {
  blob: Blob;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  originalBytes: number;
  compressed: boolean;
}

export interface PreparedProductVideo {
  videoBlob: Blob;
  videoMimeType: string;
  videoFileName: string;
  videoSizeBytes: number;
  posterBlob: Blob | null;
  posterMimeType: string;
  durationSec: number;
}

/**
 * Validates and compresses a product photo before uploading to Firebase Storage
 * or persisting inside IndexedDB for offline upload replay.
 * Never returns an empty blob; falls back to the original file if compression fails within limits.
 */
export async function prepareProductImageBlob(file: File): Promise<OptimizedProductMedia> {
  if (!file || file.size <= 0) {
    throw new Error('Selected image file is empty (0 bytes).');
  }

  const normalizedMime = normalizeUploadMimeType(file.type, file.name);
  const sharedCheck = validateMarketplaceUploadRequest({
    kind: 'image',
    fileName: file.name,
    mimeType: normalizedMime,
    sizeBytes: file.size,
    scope: 'listing',
  });
  if (!sharedCheck.valid) {
    throw new Error(sharedCheck.error || 'Please select a valid JPG, PNG, WebP, or GIF image (max 10 MB).');
  }

  const validation = validateSocialImageFile(file);
  if (!validation.valid && file.size > MARKETPLACE_MAX_IMAGE_BYTES) {
    throw new Error(validation.message || 'Please select a valid JPG, PNG, WebP, or GIF image (max 10 MB).');
  }

  try {
    const optimized = await optimizeImageForUpload(file, {
      maxDimension: 1280,
      quality: 0.8,
      preferWebp: true,
    });
    if (optimized.blob && optimized.blob.size > 0 && optimized.blob.size <= MARKETPLACE_MAX_IMAGE_BYTES) {
      return {
        blob: optimized.blob,
        mimeType: optimized.mimeType,
        fileName: optimized.fileName,
        sizeBytes: optimized.optimizedBytes,
        originalBytes: file.size,
        compressed: optimized.optimizedBytes < file.size,
      };
    }
  } catch {
    // Safe fallback to original validated file
  }

  if (file.size > MARKETPLACE_MAX_IMAGE_BYTES) {
    throw new Error('Image exceeds the 10 MB upload limit and could not be compressed.');
  }

  return {
    blob: file,
    mimeType: normalizedMime,
    fileName: sharedCheck.sanitizedFileName || file.name,
    sizeBytes: file.size,
    originalBytes: file.size,
    compressed: false,
  };
}

export async function prepareProductVideoFile(file: File): Promise<PreparedProductVideo> {
  if (!file || file.size <= 0) {
    throw new Error('Selected video file is empty (0 bytes).');
  }

  const normalizedMime = normalizeVideoMimeType(file.name, file.type);
  const sharedCheck = validateMarketplaceUploadRequest({
    kind: 'video',
    fileName: file.name,
    mimeType: normalizedMime,
    sizeBytes: file.size,
    scope: 'listing',
  });
  if (!sharedCheck.valid) {
    throw new Error(sharedCheck.error || 'Please select an MP4, WebM, or MOV video up to 25 MB.');
  }

  const rawCheck = validateRawSocialVideoFile(file);
  if (!rawCheck.valid && file.size > MARKETPLACE_MAX_VIDEO_BYTES) {
    throw new Error(rawCheck.message || 'Video exceeds the 25 MB upload limit.');
  }

  let posterBlob: Blob | null = null;
  let posterMimeType = 'image/jpeg';
  let durationSec = 0;

  try {
    const meta = await inspectVideoAndExtractPoster(file);
    durationSec = Number.isFinite(meta.durationSec) ? Math.max(0, meta.durationSec) : 0;
    if (meta.posterBlob && meta.posterBlob.size > 0) {
      posterBlob = meta.posterBlob;
      posterMimeType = meta.posterMimeType || 'image/jpeg';
    }
  } catch {
    // Poster extraction failure is non-fatal — continue with the verified video file
  }

  return {
    videoBlob: file,
    videoMimeType: normalizedMime,
    videoFileName: sharedCheck.sanitizedFileName || file.name,
    videoSizeBytes: file.size,
    posterBlob,
    posterMimeType,
    durationSec,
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
  if (!params.blob || params.blob.size <= 0) {
    throw new Error('Cannot upload an empty image file.');
  }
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

export function startProductMediaResumableUpload(params: {
  uid: string;
  businessId?: string;
  listingId: string;
  blob: Blob;
  mimeType: string;
  fileName: string;
  onProgress?: (info: UploadTransferProgress) => void;
}): ResumableUploadController {
  const safeListingId = sanitizeStorageSegment(params.listingId, 'listing', 64);
  const safeName = sanitizeStorageSegment(params.fileName, 'media', 80);
  const path = params.businessId
    ? `business_media/${params.uid}/${sanitizeStorageSegment(params.businessId, 'biz', 64)}/products/${safeListingId}_${safeName}`
    : `social_media/${params.uid}/products/${safeListingId}_${safeName}`;
  const normalizedMime = normalizeUploadMimeType(params.mimeType, safeName);
  return createResumableStorageUpload(path, params.blob, normalizedMime, params.onProgress, {
    expectedUid: params.uid,
  });
}
