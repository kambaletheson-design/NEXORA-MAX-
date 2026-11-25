import {
  getDownloadURL,
  ref,
  uploadBytesResumable,
  type UploadTask,
} from 'firebase/storage';
import { storage } from './firebase';
import { optimizeImageForUpload } from './imageOptimizer';
import { compressVideoIfNeeded } from './videoCompressor';
import {
  computeUploadEtaSeconds,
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
): ResumableUploadController {
  const storageRef = ref(storage, path);
  const task: UploadTask = uploadBytesResumable(storageRef, blob, {
    contentType,
    cacheControl: 'public, max-age=31536000',
  });

  let lastSampleTimeMs = Date.now();
  let lastSampleBytes = 0;
  let smoothedBytesPerSec = 0;
  let lastEmittedPct = -1;
  let lastProgressEmitMs = 0;

  const promise = new Promise<string>((resolve, reject) => {
    task.on(
      'state_changed',
      (snapshot) => {
        const now = Date.now();
        const elapsedSec = (now - lastSampleTimeMs) / 1000;
        const deltaBytes = snapshot.bytesTransferred - lastSampleBytes;

        if (elapsedSec >= 0.35 && deltaBytes >= 0) {
          const instantRate = deltaBytes / elapsedSec;
          smoothedBytesPerSec =
            smoothedBytesPerSec > 0
              ? smoothedBytesPerSec * 0.65 + instantRate * 0.35
              : instantRate;
          lastSampleTimeMs = now;
          lastSampleBytes = snapshot.bytesTransferred;
        }

        if (snapshot.totalBytes > 0 && onProgress) {
          const pct = Math.min(
            99,
            Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100),
          );
          if (pct !== lastEmittedPct || now - lastProgressEmitMs >= 250) {
            lastEmittedPct = pct;
            lastProgressEmitMs = now;
            const etaSeconds = computeUploadEtaSeconds(
              snapshot.bytesTransferred,
              snapshot.totalBytes,
              smoothedBytesPerSec,
            );
            onProgress({
              pct,
              bytesTransferred: snapshot.bytesTransferred,
              totalBytes: snapshot.totalBytes,
              bytesPerSecond: smoothedBytesPerSec,
              etaSeconds,
            });
          }
        }
      },
      (error) => {
        reject(error);
      },
      async () => {
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          onProgress?.({
            pct: 100,
            bytesTransferred: blob.size,
            totalBytes: blob.size,
            bytesPerSecond: smoothedBytesPerSec,
            etaSeconds: 0,
          });
          resolve(url);
        } catch (err) {
          reject(err);
        }
      },
    );
  });

  return {
    promise,
    pause: () => task.pause(),
    resume: () => task.resume(),
    cancel: () => task.cancel(),
  };
}

export function uploadBlobWithProgress(
  path: string,
  blob: Blob,
  contentType: string,
  onProgress?: (pct: number) => void,
): Promise<string> {
  return createResumableStorageUpload(path, blob, contentType, (info) =>
    onProgress?.(info.pct),
  ).promise;
}

export async function uploadSocialImage(
  uid: string,
  file: File,
  folder: 'posts' | 'products' | 'statuses' | 'logos',
  onProgress?: (pct: number) => void,
  deterministicId?: string,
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

  const safeName = deterministicId
    ? `${deterministicId}_${optimized.fileName}`
    : `${Date.now()}_${optimized.fileName}`;
  const path = `social_media/${uid}/${folder}/${safeName}`;
  const mediaUrl = await uploadBlobWithProgress(
    path,
    optimized.blob,
    optimized.mimeType,
    onProgress,
  );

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

  let posterUrl: string | undefined;
  if (meta.posterBlob) {
    const posterExt = meta.posterMimeType === 'image/webp' ? 'webp' : 'jpg';
    options?.onStageChange?.('uploading_poster');
    const posterController = createResumableStorageUpload(
      `social_media/${uid}/${folder}/posters/${baseStamp}.${posterExt}`,
      meta.posterBlob,
      meta.posterMimeType,
      (info) => onProgress?.(15 + Math.round(info.pct * 0.1)),
    );
    const onPosterAbort = () => posterController.cancel();
    options?.signal?.addEventListener('abort', onPosterAbort, { once: true });
    try {
      posterUrl = await posterController.promise;
    } finally {
      options?.signal?.removeEventListener('abort', onPosterAbort);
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
  );
  const onVideoAbort = () => controller.cancel();
  options?.signal?.addEventListener('abort', onVideoAbort, { once: true });
  let mediaUrl: string;
  try {
    mediaUrl = await controller.promise;
  } finally {
    options?.signal?.removeEventListener('abort', onVideoAbort);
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
