import {
  buildSocialUploadFingerprint,
  isSafeHttpUrl,
  normalizeVideoMimeType,
  validateRawSocialVideoFile,
  validateSocialImageFile,
  validateSocialVideoFile,
} from '../../shared/nexoraSocialEngine';
import { isLikelyNetworkFailure } from '../../shared/offlineSyncEngine';
import { optimizeImageForUpload } from '../lib/imageOptimizer';
import { getFriendlyStorageErrorMessage } from '../lib/friendlyError';
import { classifyStorageError } from '../lib/storageUpload';
import {
  createResumableStorageUpload,
  inspectVideoAndExtractPoster,
  type ResumableUploadController,
  type UploadTransferProgress,
  type VideoMetadataResult,
} from '../lib/mediaOptimizer';
import {
  compressVideoIfNeeded,
  isLowBandwidthConnection,
  type VideoCompressionResult,
} from '../lib/videoCompressor';
import type {
  SocialPost,
  SocialPostType,
  SocialProductItem,
  SocialVisibility,
} from '../types/domain';
import { allocateSocialPostId, createSocialPost } from './nexoraSocialService';
import { isNavigatorOffline, queueOfflineSocialPost } from './offlineSyncService';

export type SocialUploadStage =
  | 'queued'
  | 'optimizing'
  | 'uploading_poster'
  | 'uploading_video'
  | 'uploading_photo'
  | 'publishing'
  | 'paused'
  | 'retrying'
  | 'queued_offline'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface SocialPostUploadRequest {
  uid: string;
  businessId: string;
  ownerId: string;
  businessName: string;
  businessLogoUrl?: string;
  businessVerified: boolean;
  type: SocialPostType;
  category: string;
  location: string;
  country: string;
  caption: string;
  description?: string;
  file: File | null;
  files?: File[];
  videoDurationSec?: number;
  products: SocialProductItem[];
  visibility: SocialVisibility;
}

export interface SocialUploadJobSnapshot {
  jobId: string;
  postId: string;
  fingerprint: string;
  type: SocialPostType;
  caption: string;
  fileName?: string;
  stage: SocialUploadStage;
  progressPct: number;
  bytesTransferred: number;
  totalBytes: number;
  bytesPerSecond: number;
  etaSeconds: number | null;
  compressed: boolean;
  originalBytes?: number;
  optimizedBytes?: number;
  retryAttempt: number;
  maxRetries: number;
  errorMessage?: string;
  createdPost?: SocialPost;
  updatedAtMs: number;
}

export interface PipelinePreparedMedia {
  postId: string;
  mediaBlob: Blob;
  mediaMimeType: string;
  mediaFileName: string;
  mediaItems?: Array<{
    blob: Blob;
    mimeType: string;
    fileName: string;
    optimizedBytes: number;
    originalBytes: number;
    uploadedUrl?: string;
  }>;
  posterBlob: Blob | null;
  posterMimeType: string;
  durationSec?: number;
  compressed: boolean;
  originalBytes: number;
  optimizedBytes: number;
  uploadedPosterUrl?: string;
  uploadedMediaUrl?: string;
  uploadedMediaUrls?: string[];
}

export interface PipelineDependencies {
  allocateId: () => string;
  isOnline: () => boolean;
  isLowBandwidth: () => boolean;
  inspectVideo: (file: File | Blob) => Promise<VideoMetadataResult>;
  compressVideo: (
    file: File,
    meta: VideoMetadataResult,
    opts: {
      lowBandwidth: boolean;
      onProgress?: (pct: number) => void;
      signal?: AbortSignal;
    },
  ) => Promise<VideoCompressionResult>;
  optimizeImage: (
    file: File,
  ) => Promise<{ blob: Blob; mimeType: string; fileName: string; optimizedBytes: number; originalBytes: number }>;
  startStorageUpload: (
    path: string,
    blob: Blob,
    contentType: string,
    onProgress: (info: UploadTransferProgress) => void,
  ) => ResumableUploadController;
  publishPost: (params: {
    postId: string;
    businessId: string;
    ownerId: string;
    authorUid: string;
    businessName: string;
    businessLogoUrl?: string;
    businessVerified: boolean;
    type: SocialPostType;
    category: string;
    location: string;
    country: string;
    caption: string;
    description?: string;
    mediaUrl?: string;
    mediaUrls?: string[];
    posterUrl?: string;
    mediaMimeType?: string;
    mediaSizeBytes?: number;
    videoDurationSec?: number;
    products: SocialProductItem[];
    visibility: SocialVisibility;
  }) => Promise<SocialPost>;
  queueOffline: (params: {
    postId: string;
    businessId: string;
    ownerId: string;
    authorUid: string;
    businessName: string;
    businessLogoUrl?: string;
    businessVerified: boolean;
    type: SocialPostType;
    category: string;
    location: string;
    country: string;
    caption: string;
    description?: string;
    selectedFile: File | null;
    selectedFiles?: File[];
    videoDurationSec?: number;
    preCompressedVideoBlob?: Blob;
    preCompressedMimeType?: string;
    preExtractedPosterBlob?: Blob | null;
    preExtractedPosterMimeType?: string;
    uploadedMediaUrl?: string;
    uploadedMediaUrls?: string[];
    uploadedPosterUrl?: string;
    products: SocialProductItem[];
    visibility: SocialVisibility;
  }) => Promise<{ queueItemId: string; clientTxId: string; postId: string }>;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const DEFAULT_MAX_RETRIES = 3;
const RETRY_BACKOFF_MS = [1200, 3000, 6500];

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Upload aborted.', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Upload aborted.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function isNonRetryableMediaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const classified = classifyStorageError(err);
  if (
    classified.kind === 'canceled' ||
    classified.kind === 'bucket_not_found' ||
    classified.kind === 'auth_required' ||
    classified.kind === 'permission_denied' ||
    classified.kind === 'file_too_large' ||
    classified.kind === 'unsupported_type'
  ) {
    return true;
  }
  const e = err as { code?: string; name?: string; message?: string };
  const msg = (e.message || '').toLowerCase();
  if (
    msg.includes('exceeds') ||
    msg.includes('unsupported') ||
    msg.includes('invalid video') ||
    msg.includes('invalid image') ||
    msg.includes('verification')
  ) {
    return true;
  }
  return false;
}

export function createDefaultPipelineDeps(): PipelineDependencies {
  return {
    allocateId: allocateSocialPostId,
    isOnline: () => !isNavigatorOffline(),
    isLowBandwidth: () => isLowBandwidthConnection(),
    inspectVideo: inspectVideoAndExtractPoster,
    compressVideo: (file, meta, opts) =>
      compressVideoIfNeeded(file, meta, {
        lowBandwidth: opts.lowBandwidth,
        onProgress: opts.onProgress,
        signal: opts.signal,
      }),
    optimizeImage: (file) =>
      optimizeImageForUpload(file, {
        maxDimension: 1280,
        quality: 0.78,
        preferWebp: true,
      }),
    startStorageUpload: createResumableStorageUpload,
    publishPost: createSocialPost,
    queueOffline: queueOfflineSocialPost,
    sleep: defaultSleep,
  };
}

export interface ManagedUploadRun {
  jobId: string;
  postId: string;
  fingerprint: string;
  promise: Promise<SocialUploadJobSnapshot>;
  pause: () => boolean;
  resume: () => boolean;
  cancel: () => boolean;
  retry: () => Promise<SocialUploadJobSnapshot>;
}

/**
 * Creates a recoverable, non-blocking, idempotent upload executor for NEXORA SOCIAL.
 * Designed with injectable dependencies so tests can deterministically exercise
 * compression, chunked progress, ETA, pause/resume, network retries, offline queueing,
 * and duplicate-upload prevention.
 */
export function createSocialPostUploadPipelineExecutor(
  deps: PipelineDependencies = createDefaultPipelineDeps(),
) {
  function buildRequestFingerprint(req: SocialPostUploadRequest): string {
    const primaryFile = req.files && req.files.length > 0 ? req.files[0] : req.file;
    const totalSize =
      req.files && req.files.length > 0
        ? req.files.reduce((acc, f) => acc + f.size, 0)
        : req.file?.size;
    return buildSocialUploadFingerprint({
      uid: req.uid,
      businessId: req.businessId,
      postType: req.type,
      caption: req.caption,
      fileName: primaryFile?.name,
      fileSize: totalSize,
      fileLastModified: primaryFile?.lastModified,
    });
  }

  function startRun(
    req: SocialPostUploadRequest,
    onSnapshot: (snap: SocialUploadJobSnapshot) => void,
    options?: { existingPostId?: string; maxRetries?: number },
  ): ManagedUploadRun {
    const postId = options?.existingPostId || deps.allocateId();
    const jobId = `job_${postId}`;
    const fingerprint = buildRequestFingerprint(req);
    const maxRetries = options?.maxRetries ?? DEFAULT_MAX_RETRIES;

    let abortController = new AbortController();
    let activeController: ResumableUploadController | null = null;
    let userPaused = false;
    let userCancelled = false;
    let prepared: PipelinePreparedMedia | null = null;

    let snapshot: SocialUploadJobSnapshot = {
      jobId,
      postId,
      fingerprint,
      type: req.type,
      caption: req.caption,
      fileName: req.file?.name,
      stage: 'queued',
      progressPct: 0,
      bytesTransferred: 0,
      totalBytes: req.file?.size || 0,
      bytesPerSecond: 0,
      etaSeconds: null,
      compressed: false,
      originalBytes: req.file?.size,
      retryAttempt: 0,
      maxRetries,
      updatedAtMs: Date.now(),
    };

    const emit = (patch: Partial<SocialUploadJobSnapshot>) => {
      snapshot = {
        ...snapshot,
        ...patch,
        updatedAtMs: Date.now(),
      };
      onSnapshot(snapshot);
    };

    emit({});

    const fallbackToOfflineQueue = async (reason?: string): Promise<SocialUploadJobSnapshot> => {
      await deps.queueOffline({
        postId,
        businessId: req.businessId,
        ownerId: req.ownerId,
        authorUid: req.uid,
        businessName: req.businessName,
        businessLogoUrl: req.businessLogoUrl,
        businessVerified: req.businessVerified,
        type: req.type,
        category: req.category,
        location: req.location,
        country: req.country,
        caption: req.caption,
        description: req.description,
        selectedFile: req.file,
        selectedFiles: req.type === 'photo' ? (req.files && req.files.length > 0 ? req.files : req.file ? [req.file] : undefined) : undefined,
        videoDurationSec: prepared?.durationSec ?? req.videoDurationSec,
        preCompressedVideoBlob: req.type === 'video' ? prepared?.mediaBlob : undefined,
        preCompressedMimeType: req.type === 'video' ? prepared?.mediaMimeType : undefined,
        preExtractedPosterBlob: req.type === 'video' ? prepared?.posterBlob : undefined,
        preExtractedPosterMimeType: req.type === 'video' ? prepared?.posterMimeType : undefined,
        uploadedMediaUrl: prepared?.uploadedMediaUrl,
        uploadedMediaUrls: prepared?.uploadedMediaUrls,
        uploadedPosterUrl: prepared?.uploadedPosterUrl,
        products: req.products,
        visibility: req.visibility,
      });

      emit({
        stage: 'queued_offline',
        etaSeconds: null,
        errorMessage: reason,
      });
      return snapshot;
    };

    const prepareMediaIfNeeded = async (): Promise<PipelinePreparedMedia | null> => {
      if (prepared) return prepared;
      const photoList =
        req.type === 'photo'
          ? (req.files && req.files.length > 0 ? req.files : req.file ? [req.file] : []).slice(0, 6)
          : [];
      if (req.type === 'photo' && photoList.length > 0) {
        for (const f of photoList) {
          const check = validateSocialImageFile(f);
          if (!check.valid) throw new Error(check.message || 'Invalid image file.');
        }

        emit({
          stage: 'optimizing',
          progressPct: 0,
          etaSeconds: null,
        });

        const mediaItems: NonNullable<PipelinePreparedMedia['mediaItems']> = [];
        let origSum = 0;
        let optSum = 0;
        for (let i = 0; i < photoList.length; i++) {
          const opt = await deps.optimizeImage(photoList[i]);
          origSum += opt.originalBytes;
          optSum += opt.optimizedBytes;
          mediaItems.push({
            blob: opt.blob,
            mimeType: opt.mimeType,
            fileName: opt.fileName,
            optimizedBytes: opt.optimizedBytes,
            originalBytes: opt.originalBytes,
          });
          emit({
            stage: 'optimizing',
            progressPct: Math.round(((i + 1) / photoList.length) * 100),
          });
        }

        prepared = {
          postId,
          mediaBlob: mediaItems[0].blob,
          mediaMimeType: mediaItems[0].mimeType,
          mediaFileName: mediaItems[0].fileName,
          mediaItems,
          posterBlob: null,
          posterMimeType: 'image/webp',
          compressed: optSum < origSum,
          originalBytes: origSum,
          optimizedBytes: optSum,
          uploadedMediaUrls: [],
        };
        emit({
          compressed: prepared.compressed,
          originalBytes: prepared.originalBytes,
          optimizedBytes: prepared.optimizedBytes,
          totalBytes: prepared.optimizedBytes,
        });
        return prepared;
      }
      if (!req.file) return null;

      if (req.type === 'video') {
        const rawPrelim = validateRawSocialVideoFile(req.file);
        if (!rawPrelim.valid) throw new Error(rawPrelim.message || 'Invalid video file.');

        emit({
          stage: 'optimizing',
          progressPct: 0,
          etaSeconds: null,
        });

        const meta = await deps.inspectVideo(req.file);
        if (meta.posterPreviewUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(meta.posterPreviewUrl);
        }

        const rawCheck = validateRawSocialVideoFile(req.file, meta.durationSec);
        if (!rawCheck.valid) {
          throw new Error(rawCheck.message || 'Video exceeds maximum duration or format rules.');
        }

        const compression = await deps.compressVideo(req.file, meta, {
          lowBandwidth: deps.isLowBandwidth(),
          signal: abortController.signal,
          onProgress: (pct) => {
            if (userCancelled) return;
            emit({
              stage: 'optimizing',
              progressPct: Math.min(99, Math.max(0, Math.round(pct))),
              etaSeconds: null,
            });
          },
        });

        const finalMime = normalizeVideoMimeType(req.file.name, compression.mimeType);
        const finalCheck = validateSocialVideoFile(
          { size: compression.sizeBytes, type: finalMime, name: req.file.name },
          meta.durationSec,
        );
        if (!finalCheck.valid) {
          throw new Error(finalCheck.message || 'Video exceeds 25 MB upload limit after optimization.');
        }

        prepared = {
          postId,
          mediaBlob: compression.blob,
          mediaMimeType: finalMime,
          mediaFileName: req.file.name,
          posterBlob: meta.posterBlob,
          posterMimeType: meta.posterMimeType || 'image/jpeg',
          durationSec: Math.round(meta.durationSec * 10) / 10,
          compressed: compression.compressed,
          originalBytes: compression.originalBytes,
          optimizedBytes: compression.sizeBytes,
        };

        emit({
          compressed: prepared.compressed,
          originalBytes: prepared.originalBytes,
          optimizedBytes: prepared.optimizedBytes,
          totalBytes: prepared.optimizedBytes,
        });
        return prepared;
      }

      return null;
    };

    const runAttemptOnce = async (): Promise<SocialUploadJobSnapshot> => {
      if (userCancelled) {
        emit({ stage: 'cancelled', etaSeconds: null });
        return snapshot;
      }

      const media = await prepareMediaIfNeeded();

      if (!deps.isOnline()) {
        return fallbackToOfflineQueue('Offline detected — saved locally for automatic sync.');
      }

      if (media && req.type === 'video') {
        if (media.posterBlob && !media.uploadedPosterUrl) {
          emit({
            stage: 'uploading_poster',
            progressPct: 0,
            bytesTransferred: 0,
            totalBytes: media.posterBlob.size,
            etaSeconds: null,
          });
          const posterExt = media.posterMimeType === 'image/webp' ? 'webp' : 'jpg';
          const posterPath = `social_media/${req.uid}/posts/posters/${postId}.${posterExt}`;
          activeController = deps.startStorageUpload(
            posterPath,
            media.posterBlob,
            media.posterMimeType,
            (info) => {
              if (userPaused || userCancelled) return;
              emit({
                stage: 'uploading_poster',
                progressPct: info.pct,
                bytesTransferred: info.bytesTransferred,
                totalBytes: info.totalBytes,
                bytesPerSecond: info.bytesPerSecond,
                etaSeconds: info.etaSeconds,
              });
            },
          );
          try {
            media.uploadedPosterUrl = await activeController.promise;
          } catch (posterErr) {
            activeController = null;
            if (userCancelled || userPaused) throw posterErr;
            const classified = classifyStorageError(posterErr);
            if (
              classified.kind === 'auth_required' ||
              classified.kind === 'permission_denied' ||
              classified.kind === 'bucket_not_found'
            ) {
              throw posterErr;
            }
            // Poster thumbnail is optional; continue uploading the video itself.
            media.uploadedPosterUrl = undefined;
          }
          activeController = null;
        }

        if (!media.uploadedMediaUrl) {
          const ext =
            media.mediaMimeType === 'video/webm'
              ? 'webm'
              : media.mediaMimeType === 'video/quicktime'
                ? 'mov'
                : 'mp4';
          const videoPath = `social_media/${req.uid}/posts/videos/${postId}.${ext}`;
          emit({
            stage: 'uploading_video',
            progressPct: 0,
            bytesTransferred: 0,
            totalBytes: media.mediaBlob.size,
            bytesPerSecond: 0,
            etaSeconds: null,
          });
          activeController = deps.startStorageUpload(
            videoPath,
            media.mediaBlob,
            media.mediaMimeType,
            (info) => {
              if (userPaused || userCancelled) return;
              emit({
                stage: 'uploading_video',
                progressPct: info.pct,
                bytesTransferred: info.bytesTransferred,
                totalBytes: info.totalBytes,
                bytesPerSecond: info.bytesPerSecond,
                etaSeconds: info.etaSeconds,
              });
            },
          );
          media.uploadedMediaUrl = await activeController.promise;
          activeController = null;
        }
      } else if (media && req.type === 'photo') {
        const items =
          media.mediaItems && media.mediaItems.length > 0
            ? media.mediaItems
            : [
                {
                  blob: media.mediaBlob,
                  mimeType: media.mediaMimeType,
                  fileName: media.mediaFileName,
                  optimizedBytes: media.optimizedBytes,
                  originalBytes: media.originalBytes,
                  uploadedUrl: media.uploadedMediaUrl,
                },
              ];
        const totalPhotoBytes = Math.max(
          1,
          items.reduce((acc, it) => acc + (it.blob.size || it.optimizedBytes || 0), 0),
        );
        let bytesBeforeCurrent = 0;
        const confirmedUrls: string[] = [];

        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (item.uploadedUrl && isSafeHttpUrl(item.uploadedUrl)) {
            confirmedUrls.push(item.uploadedUrl);
            bytesBeforeCurrent += item.blob.size || item.optimizedBytes || 0;
            continue;
          }
          const photoPath =
            items.length === 1
              ? `social_media/${req.uid}/posts/${postId}_${item.fileName}`
              : `social_media/${req.uid}/posts/${postId}_${i}_${item.fileName}`;
          emit({
            stage: 'uploading_photo',
            progressPct: Math.round((bytesBeforeCurrent / totalPhotoBytes) * 100),
            bytesTransferred: bytesBeforeCurrent,
            totalBytes: totalPhotoBytes,
            bytesPerSecond: 0,
            etaSeconds: null,
          });
          activeController = deps.startStorageUpload(
            photoPath,
            item.blob,
            item.mimeType,
            (info) => {
              if (userPaused || userCancelled) return;
              const combinedBytes = bytesBeforeCurrent + info.bytesTransferred;
              emit({
                stage: 'uploading_photo',
                progressPct: Math.min(100, Math.round((combinedBytes / totalPhotoBytes) * 100)),
                bytesTransferred: combinedBytes,
                totalBytes: totalPhotoBytes,
                bytesPerSecond: info.bytesPerSecond,
                etaSeconds: info.etaSeconds,
              });
            },
          );
          const url = await activeController.promise;
          activeController = null;
          if (!isSafeHttpUrl(url)) {
            throw new Error('Photo upload did not return a confirmed storage URL.');
          }
          item.uploadedUrl = url;
          confirmedUrls.push(url);
          bytesBeforeCurrent += item.blob.size || item.optimizedBytes || 0;
          media.uploadedMediaUrls = [...confirmedUrls];
          if (!media.uploadedMediaUrl) media.uploadedMediaUrl = confirmedUrls[0];
        }
        media.uploadedMediaUrls = confirmedUrls;
        media.uploadedMediaUrl = confirmedUrls[0];
      }

      if (userCancelled) {
        emit({ stage: 'cancelled', etaSeconds: null });
        return snapshot;
      }

      if (req.type === 'video' && !isSafeHttpUrl(media?.uploadedMediaUrl)) {
        throw new Error('Video upload did not return a confirmed storage URL. Post was not published.');
      }
      if (
        req.type === 'photo' &&
        (!media?.uploadedMediaUrls || media.uploadedMediaUrls.filter((u) => isSafeHttpUrl(u)).length === 0)
      ) {
        throw new Error('Photo upload did not return a confirmed storage URL. Post was not published.');
      }

      emit({
        stage: 'publishing',
        progressPct: 100,
        bytesTransferred: media?.optimizedBytes || snapshot.totalBytes,
        totalBytes: media?.optimizedBytes || snapshot.totalBytes,
        etaSeconds: null,
      });

      const created = await deps.publishPost({
        postId,
        businessId: req.businessId,
        ownerId: req.ownerId,
        authorUid: req.uid,
        businessName: req.businessName,
        businessLogoUrl: req.businessLogoUrl,
        businessVerified: req.businessVerified,
        type: req.type,
        category: req.category,
        location: req.location,
        country: req.country,
        caption: req.caption,
        description: req.description,
        mediaUrl: media?.uploadedMediaUrl,
        mediaUrls: req.type === 'photo' ? media?.uploadedMediaUrls : undefined,
        posterUrl: media?.uploadedPosterUrl,
        mediaMimeType: media?.mediaMimeType,
        mediaSizeBytes: media?.optimizedBytes,
        videoDurationSec: media?.durationSec ?? req.videoDurationSec,
        products: req.products,
        visibility: req.visibility,
      });

      emit({
        stage: 'completed',
        progressPct: 100,
        etaSeconds: 0,
        errorMessage: undefined,
        createdPost: created,
      });
      return snapshot;
    };

    const ACTIVE_UPLOAD_STAGES = new Set<SocialUploadStage>([
      'queued',
      'optimizing',
      'uploading_poster',
      'uploading_video',
      'uploading_photo',
      'publishing',
      'retrying',
    ]);
    let isRunning = false;

    const executeWithRecovery = async (): Promise<SocialUploadJobSnapshot> => {
      isRunning = true;
      try {
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          if (userCancelled) {
            emit({ stage: 'cancelled', etaSeconds: null });
            return snapshot;
          }
          try {
            return await runAttemptOnce();
          } catch (err) {
            activeController = null;
            if (userCancelled) {
              emit({ stage: 'cancelled', etaSeconds: null });
              return snapshot;
            }
            if (isNonRetryableMediaError(err)) {
              const msg = getFriendlyStorageErrorMessage(err);
              emit({ stage: 'failed', errorMessage: msg, etaSeconds: null });
              return snapshot;
            }

            // If device went offline mid-upload, preserve progress & blob cleanly in IndexedDB
            if (!deps.isOnline()) {
              return fallbackToOfflineQueue('Connection lost — saved locally and will auto-resume when back online.');
            }

            if (attempt < maxRetries && isLikelyNetworkFailure(err)) {
              const delayMs = RETRY_BACKOFF_MS[Math.min(attempt, RETRY_BACKOFF_MS.length - 1)];
              emit({
                stage: 'retrying',
                retryAttempt: attempt + 1,
                etaSeconds: null,
                errorMessage: `Temporary connection issue — retrying (${attempt + 1}/${maxRetries})...`,
              });
              await deps.sleep(delayMs, abortController.signal);
              continue;
            }

            // Final network failure fallback -> persist in offline queue if prepared/file present
            if (isLikelyNetworkFailure(err)) {
              try {
                return await fallbackToOfflineQueue(
                  'Upload interrupted by weak connection — saved in offline queue for recovery.',
                );
              } catch {
                // Fall through to failed state if IndexedDB quota is full
              }
            }

            const msg = getFriendlyStorageErrorMessage(err);
            emit({ stage: 'failed', errorMessage: msg, etaSeconds: null });
            return snapshot;
          }
        }
        return snapshot;
      } finally {
        isRunning = false;
      }
    };

    let currentPromise = executeWithRecovery();

    return {
      jobId,
      postId,
      fingerprint,
      promise: currentPromise,
      pause: () => {
        if (!activeController) return false;
        const ok = activeController.pause();
        if (ok) {
          userPaused = true;
          emit({ stage: 'paused', etaSeconds: null });
        }
        return ok;
      },
      resume: () => {
        if (!activeController) return false;
        const ok = activeController.resume();
        if (ok) {
          userPaused = false;
          emit({
            stage: req.type === 'video' ? 'uploading_video' : 'uploading_photo',
          });
        }
        return ok;
      },
      cancel: () => {
        userCancelled = true;
        abortController.abort();
        const cancelledTask = activeController ? activeController.cancel() : true;
        activeController = null;
        emit({ stage: 'cancelled', etaSeconds: null });
        return cancelledTask;
      },
      retry: async () => {
        if (snapshot.stage === 'completed' || snapshot.stage === 'queued_offline') {
          return snapshot;
        }
        if (snapshot.stage === 'paused' && activeController) {
          activeController.resume();
          userPaused = false;
          emit({
            stage: req.type === 'video' ? 'uploading_video' : 'uploading_photo',
          });
          return currentPromise;
        }
        if (isRunning || ACTIVE_UPLOAD_STAGES.has(snapshot.stage)) {
          return currentPromise;
        }
        userCancelled = false;
        userPaused = false;
        abortController = new AbortController();
        emit({ retryAttempt: 0, errorMessage: undefined });
        currentPromise = executeWithRecovery();
        return currentPromise;
      },
    };
  }

  return {
    buildRequestFingerprint,
    startRun,
  };
}
