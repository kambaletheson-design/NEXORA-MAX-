import { optimizeImageForUpload } from './imageOptimizer';
import {
  buildBusinessMediaPath,
  classifyStorageError,
  createResumableStorageUploadTask,
  normalizeUploadMimeType,
  sanitizeStorageSegment,
  uploadBlobWithRetry,
} from './storageUpload';
import { compressVideoIfNeeded } from './videoCompressor';
import {
  isSafeHttpUrl,
  validateRawSocialVideoFile,
  validateSocialImageFile,
  validateSocialVideoFile,
} from '../../shared/nexoraSocialEngine';

export interface VideoMetadataResult {
  durationSec: number;
  width: number;
  height: number;
  posterBlob: Blob | null;
  posterMimeType: string;
  posterPreviewUrl: string | null;
}

export interface UploadTransferProgress {
  pct: number;
  bytesTransferred: number;
  totalBytes: number;
  bytesPerSecond: number;
  etaSeconds: number | null;
}

export interface ResumableUploadController {
  promise: Promise<string>;
  pause: () => boolean;
  resume: () => boolean;
  cancel: () => boolean;
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    const win = typeof window !== 'undefined' ? (window as Window & { requestIdleCallback?: (cb: () => void) => number }) : null;
    if (win && typeof win.requestIdleCallback === 'function') {
      win.requestIdleCallback(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

async function encodeCanvasFrame(
  video: HTMLVideoElement,
  dstW: number,
  dstH: number,
): Promise<{ blob: Blob | null; mimeType: string }> {
  if (typeof OffscreenCanvas !== 'undefined') {
    try {
      const offscreen = new OffscreenCanvas(dstW, dstH);
      const ctx = offscreen.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, dstW, dstH);
        try {
          const webpBlob = await offscreen.convertToBlob({ type: 'image/webp', quality: 0.78 });
          if (webpBlob && webpBlob.size > 0) {
            return { blob: webpBlob, mimeType: 'image/webp' };
          }
        } catch {
          // Fall back to JPEG below
        }
        const jpgBlob = await offscreen.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
        if (jpgBlob && jpgBlob.size > 0) {
          return { blob: jpgBlob, mimeType: 'image/jpeg' };
        }
      }
    } catch {
      // Fall back cleanly to HTMLCanvasElement
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = dstW;
  canvas.height = dstH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { blob: null, mimeType: 'image/jpeg' };
  ctx.drawImage(video, 0, 0, dstW, dstH);

  const webpBlob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/webp', 0.78),
  );
  if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size > 0) {
    return { blob: webpBlob, mimeType: 'image/webp' };
  }
  const jpgBlob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.8),
  );
  return { blob: jpgBlob, mimeType: 'image/jpeg' };
}

/**
 * Inspects a selected video file in the browser without uploading it:
 * reads real duration + dimensions and extracts a compressed WebP/JPEG poster frame.
 */
export async function inspectVideoAndExtractPoster(
  file: File | Blob,
): Promise<VideoMetadataResult> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  try {
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = objectUrl;

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error('Video metadata inspection timed out.')),
        12000,
      );
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Unsupported or corrupted video file.'));
      };
    });

    const durationSec = Number.isFinite(video.duration) ? video.duration : 0;
    const width = video.videoWidth || 720;
    const height = video.videoHeight || 1280;

    // Seek slightly past frame 0 so black intro frames are skipped when possible
    let posterBlob: Blob | null = null;
    let posterMimeType = 'image/jpeg';
    try {
      const seekTarget = durationSec > 1 ? 0.5 : 0;
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => resolve(), 3500);
        video.onseeked = () => {
          window.clearTimeout(timer);
          resolve();
        };
        video.currentTime = seekTarget;
      });

      await yieldToMainThread();

      const maxDim = 720;
      const scale = Math.min(1, maxDim / Math.max(1, width, height));
      const dstW = Math.max(1, Math.round(width * scale));
      const dstH = Math.max(1, Math.round(height * scale));
      const encoded = await encodeCanvasFrame(video, dstW, dstH);
      posterBlob = encoded.blob;
      posterMimeType = encoded.mimeType;
    } catch {
      posterBlob = null;
    }

    const posterPreviewUrl = posterBlob ? URL.createObjectURL(posterBlob) : null;
    return {
      durationSec,
      width,
      height,
      posterBlob,
      posterMimeType,
      posterPreviewUrl,
    };
  } finally {
    try {
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // Ignore video element cleanup errors
    }
    URL.revokeObjectURL(objectUrl);
  }
}

export interface UploadedSocialMedia {
  mediaUrl: string;
  posterUrl?: string;
  mimeType: string;
  sizeBytes: number;
  originalBytes?: number;
  compressed?: boolean;
  durationSec?: number;
}

export function createResumableStorageUpload(
  path: string,
  blob: Blob,
  contentType: string,
  onProgress?: (progress: UploadTransferProgress) => void,
  options?: {
    expectedUid?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): ResumableUploadController {
  let lastProgressEmitMs = 0;
  return createResumableStorageUploadTask({
    path,
    blob,
    contentType: normalizeUploadMimeType(contentType, path),
    expectedUid: options?.expectedUid,
    signal: options?.signal,
    timeoutMs: options?.timeoutMs,
    onProgress: onProgress
      ? (info) => {
          const now = Date.now();
          if (info.pct === 100 || now - lastProgressEmitMs >= 150) {
            lastProgressEmitMs = now;
            onProgress(info);
          }
        }
      : undefined,
  });
}

export function uploadBlobWithProgress(
  path: string,
  blob: Blob,
  contentType: string,
  onProgress?: (pct: number) => void,
  options?: {
    expectedUid?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
  },
): Promise<string> {
  return uploadBlobWithRetry(
    {
      path,
      blob,
      contentType: normalizeUploadMimeType(contentType, path),
      expectedUid: options?.expectedUid,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
      onProgress: onProgress ? (info) => onProgress(info.pct) : undefined,
    },
    options?.maxRetries ?? 2,
  );
}

export async function uploadSocialImage(
  uid: string,
  file: File,
  folder: 'posts' | 'products' | 'statuses' | 'logos',
  onProgress?: (pct: number) => void,
  deterministicId?: string,
  options?: { signal?: AbortSignal },
): Promise<UploadedSocialMedia> {
  const validation = validateSocialImageFile(file);
  if (!validation.valid) {
    throw new Error(validation.message || 'Invalid image file.');
  }

  const optimized = await optimizeImageForUpload(file, {
    maxDimension: folder === 'logos' ? 512 : 1280,
    quality: 0.78,
    preferWebp: true,
  });

  if (!optimized.blob || optimized.blob.size <= 0) {
    throw new Error('Optimized image is empty. Please select another photo.');
  }

  const safeBaseName = sanitizeStorageSegment(optimized.fileName, 'image.webp', 80);
  const safeName = deterministicId
    ? `${sanitizeStorageSegment(deterministicId, 'post', 64)}_${safeBaseName}`
    : `${Date.now()}_${safeBaseName}`;
  const path = `social_media/${uid}/${folder}/${safeName}`;
  const mediaUrl = await uploadBlobWithProgress(
    path,
    optimized.blob,
    optimized.mimeType,
    onProgress,
    { expectedUid: uid, signal: options?.signal },
  );

  if (!isSafeHttpUrl(mediaUrl)) {
    throw new Error('Image upload did not return a confirmed storage URL.');
  }

  return {
    mediaUrl,
    mimeType: optimized.mimeType,
    sizeBytes: optimized.optimizedBytes,
  };
}

export async function uploadSocialVideo(
  uid: string,
  file: File,
  folder: 'posts' | 'statuses',
  onProgress?: (pct: number) => void,
  options?: {
    deterministicId?: string;
    onStageChange?: (stage: 'optimizing' | 'uploading_poster' | 'uploading_video', info?: UploadTransferProgress) => void;
    signal?: AbortSignal;
  },
): Promise<UploadedSocialMedia> {
  const meta = await inspectVideoAndExtractPoster(file);
  if (meta.posterPreviewUrl) {
    URL.revokeObjectURL(meta.posterPreviewUrl);
  }

  const rawCheck = validateRawSocialVideoFile(file, meta.durationSec);
  if (!rawCheck.valid) {
    throw new Error(rawCheck.message || 'Invalid video file.');
  }

  options?.onStageChange?.('optimizing');
  const compressed = await compressVideoIfNeeded(file, meta, {
    signal: options?.signal,
    onProgress: (p) => onProgress?.(Math.round(p * 0.15)),
  });

  const finalCheck = validateSocialVideoFile(
    { size: compressed.sizeBytes, type: compressed.mimeType, name: file.name },
    meta.durationSec,
  );
  if (!finalCheck.valid) {
    throw new Error(finalCheck.message || 'Video exceeds allowed size after compression.');
  }

  const ext =
    compressed.mimeType === 'video/webm'
      ? 'webm'
      : compressed.mimeType === 'video/quicktime'
        ? 'mov'
        : 'mp4';
  const baseStamp =
    options?.deterministicId || `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  if (options?.signal?.aborted) {
    throw new DOMException('Upload cancelled', 'AbortError');
  }

  if (!compressed.blob || compressed.blob.size <= 0) {
    throw new Error('Prepared video file is empty. Please choose another clip.');
  }

  let posterUrl: string | undefined;
  if (meta.posterBlob && meta.posterBlob.size > 0) {
    const posterExt = meta.posterMimeType === 'image/webp' ? 'webp' : 'jpg';
    options?.onStageChange?.('uploading_poster');
    try {
      const posterController = createResumableStorageUpload(
        `social_media/${uid}/${folder}/posters/${baseStamp}.${posterExt}`,
        meta.posterBlob,
        meta.posterMimeType,
        (info) => onProgress?.(15 + Math.round(info.pct * 0.1)),
        { expectedUid: uid, signal: options?.signal },
      );
      const uploadedPoster = await posterController.promise;
      if (isSafeHttpUrl(uploadedPoster)) {
        posterUrl = uploadedPoster;
      }
    } catch (posterErr) {
      const kind = classifyStorageError(posterErr).kind;
      if (
        kind === 'canceled' ||
        kind === 'bucket_not_found' ||
        kind === 'auth_required' ||
        kind === 'permission_denied'
      ) {
        throw posterErr;
      }
      // Continue uploading video if only thumbnail upload failed transiently
    }
  }

  if (options?.signal?.aborted) {
    throw new DOMException('Upload cancelled', 'AbortError');
  }

  const videoStartPct = posterUrl ? 25 : 15;
  const controller = createResumableStorageUpload(
    `social_media/${uid}/${folder}/videos/${baseStamp}.${ext}`,
    compressed.blob,
    compressed.mimeType,
    (info) => {
      options?.onStageChange?.('uploading_video', info);
      onProgress?.(videoStartPct + Math.round((info.pct / 100) * (100 - videoStartPct)));
    },
    { expectedUid: uid, signal: options?.signal },
  );
  const mediaUrl = await controller.promise;

  if (!isSafeHttpUrl(mediaUrl)) {
    throw new Error('Video upload did not return a confirmed storage URL.');
  }

  return {
    mediaUrl,
    posterUrl,
    mimeType: compressed.mimeType,
    sizeBytes: compressed.sizeBytes,
    originalBytes: compressed.originalBytes,
    compressed: compressed.compressed,
    durationSec: Math.round(meta.durationSec * 10) / 10,
  };
}

const ALLOWED_DOCUMENT_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'text/plain',
]);

export async function uploadBusinessDocument(params: {
  uid: string;
  businessId: string;
  file: File;
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
}): Promise<{ url: string; mimeType: string; sizeBytes: number }> {
  const mimeType = normalizeUploadMimeType(params.file.type, params.file.name);
  if (!ALLOWED_DOCUMENT_TYPES.has(mimeType) && !mimeType.startsWith('image/')) {
    throw new Error('Unsupported document type. Upload PDF, Word, Excel, CSV, TXT, or an image.');
  }
  if (params.file.size <= 0) {
    throw new Error('Selected document is empty (0 bytes).');
  }
  if (params.file.size > 15 * 1024 * 1024) {
    throw new Error('Document must be 15 MB or smaller.');
  }
  const path = buildBusinessMediaPath(params.uid, params.businessId, 'documents', params.file.name);
  const url = await uploadBlobWithProgress(path, params.file, mimeType, params.onProgress, {
    expectedUid: params.uid,
    signal: params.signal,
  });
  return { url, mimeType, sizeBytes: params.file.size };
}
