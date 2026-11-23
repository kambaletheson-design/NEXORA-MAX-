import {
  getDownloadURL,
  ref,
  uploadBytesResumable,
  type UploadTask,
} from 'firebase/storage';
import { storage } from './firebase';
import { optimizeImageForUpload } from './imageOptimizer';
import {
  validateSocialImageFile,
  validateSocialVideoFile,
} from '../../shared/nexoraSocialEngine';

export interface VideoMetadataResult {
  durationSec: number;
  width: number;
  height: number;
  posterBlob: Blob | null;
  posterPreviewUrl: string | null;
}

/**
 * Inspects a selected video file in the browser without uploading it:
 * reads real duration + dimensions and extracts a compressed WebP/JPEG poster frame.
 */
export async function inspectVideoAndExtractPoster(
  file: File,
): Promise<VideoMetadataResult> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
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

      const maxDim = 720;
      const scale = Math.min(1, maxDim / Math.max(1, width, height));
      const dstW = Math.max(1, Math.round(width * scale));
      const dstH = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = dstW;
      canvas.height = dstH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, dstW, dstH);
        posterBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', 0.78),
        );
      }
    } catch {
      posterBlob = null;
    }

    const posterPreviewUrl = posterBlob ? URL.createObjectURL(posterBlob) : null;
    return {
      durationSec,
      width,
      height,
      posterBlob,
      posterPreviewUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface UploadedSocialMedia {
  mediaUrl: string;
  posterUrl?: string;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
}

export function uploadBlobWithProgress(
  path: string,
  blob: Blob,
  contentType: string,
  onProgress?: (pct: number) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const storageRef = ref(storage, path);
    const task: UploadTask = uploadBytesResumable(storageRef, blob, {
      contentType,
      cacheControl: 'public, max-age=31536000',
    });

    task.on(
      'state_changed',
      (snapshot) => {
        if (snapshot.totalBytes > 0 && onProgress) {
          const pct = Math.min(
            99,
            Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100),
          );
          onProgress(pct);
        }
      },
      (error) => {
        reject(error);
      },
      async () => {
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          onProgress?.(100);
          resolve(url);
        } catch (err) {
          reject(err);
        }
      },
    );
  });
}

export async function uploadSocialImage(
  uid: string,
  file: File,
  folder: 'posts' | 'products' | 'statuses' | 'logos',
  onProgress?: (pct: number) => void,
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

  const safeName = `${Date.now()}_${optimized.fileName}`;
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
): Promise<UploadedSocialMedia> {
  const meta = await inspectVideoAndExtractPoster(file);
  if (meta.posterPreviewUrl) {
    URL.revokeObjectURL(meta.posterPreviewUrl);
  }

  const validation = validateSocialVideoFile(file, meta.durationSec);
  if (!validation.valid) {
    throw new Error(validation.message || 'Invalid video file.');
  }

  const ext = file.name.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'mp4';
  const baseStamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  let posterUrl: string | undefined;
  if (meta.posterBlob) {
    posterUrl = await uploadBlobWithProgress(
      `social_media/${uid}/${folder}/posters/${baseStamp}.jpg`,
      meta.posterBlob,
      'image/jpeg',
      (p) => onProgress?.(Math.round(p * 0.15)),
    );
  }

  const mediaUrl = await uploadBlobWithProgress(
    `social_media/${uid}/${folder}/videos/${baseStamp}.${ext}`,
    file,
    file.type || 'video/mp4',
    (p) => onProgress?.(posterUrl ? 15 + Math.round(p * 0.85) : p),
  );

  return {
    mediaUrl,
    posterUrl,
    mimeType: file.type || 'video/mp4',
    sizeBytes: file.size,
    durationSec: Math.round(meta.durationSec * 10) / 10,
  };
}
