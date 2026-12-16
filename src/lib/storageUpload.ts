import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytesResumable,
  type UploadTask,
} from 'firebase/storage';
import {
  auth,
  firebaseStorageInfo,
  getCandidateStorageBuckets,
  getStorageForBucket,
  storage,
} from './firebase';
import { isDevLoggingEnabled, logDevError, logDevWarn } from './friendlyError';
import { computeUploadEtaSeconds } from '../../shared/nexoraSocialEngine';

export interface StorageTransferProgress {
  pct: number;
  bytesTransferred: number;
  totalBytes: number;
  bytesPerSecond: number;
  etaSeconds: number | null;
}

export interface ResilientUploadController {
  promise: Promise<string>;
  pause: () => boolean;
  resume: () => boolean;
  cancel: () => boolean;
}

export type ClassifiedStorageErrorKind =
  | 'bucket_not_found'
  | 'config_mismatch'
  | 'no_internet'
  | 'permission_denied'
  | 'auth_required'
  | 'file_too_large'
  | 'unsupported_type'
  | 'canceled'
  | 'interrupted'
  | 'unknown';

export interface StorageErrorClassification {
  kind: ClassifiedStorageErrorKind;
  code: string;
  httpStatus: number | null;
  serverResponse: string;
  retryable: boolean;
}

const activeUploadPromises = new Map<string, Promise<string>>();

const BUCKET_PROBE_CACHE_TTL_MS = 60_000;
const bucketProbeCache = new Map<string, { missing: boolean; checkedAtMs: number }>();
const inFlightBucketProbes = new Map<string, Promise<boolean>>();
let resolvedActiveBucket: string | null = null;

export function createBucketNotFoundError(bucket?: string): Error & {
  code: string;
  customData: { serverResponse: string };
} {
  const bucketLabel = bucket ? ` (${bucket})` : '';
  const err = new Error(
    `Firebase Storage bucket is not enabled yet${bucketLabel}.`,
  ) as Error & {
    code: string;
    customData: { serverResponse: string };
  };
  err.code = 'storage/bucket-not-found';
  err.customData = {
    serverResponse: JSON.stringify({
      error: {
        code: 404,
        message: 'The specified bucket does not exist.',
      },
    }),
  };
  return err;
}

/**
 * Checks the GCS bucket metadata endpoint only when needed (e.g. after `storage/unknown`
 * without a `serverResponse` payload). Returns `true` only when the endpoint definitively
 * reports HTTP 404 ("The specified bucket does not exist.").
 * Returns `false` on 401/403 (bucket exists, just private), 200, or network errors.
 */
export async function probeStorageBucketMissing(
  bucket: string,
  fetchImpl: typeof fetch | undefined = typeof fetch === 'function' ? fetch : undefined,
): Promise<boolean> {
  const cleanBucket = (bucket || '').trim().replace(/^gs:\/\//i, '').replace(/\/+$/, '');
  if (!cleanBucket || !fetchImpl) return false;

  const now = Date.now();
  const cached = bucketProbeCache.get(cleanBucket);
  if (cached && now - cached.checkedAtMs < BUCKET_PROBE_CACHE_TTL_MS) {
    return cached.missing;
  }

  const pending = inFlightBucketProbes.get(cleanBucket);
  if (pending) return pending;

  const probePromise = (async () => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;
    try {
      const res = await fetchImpl(
        `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(cleanBucket)}`,
        {
          method: 'GET',
          signal: controller?.signal,
        },
      );
      if (res.status === 404) {
        const bodyText = await res.text().catch(() => '');
        const confirmedMissing =
          !bodyText || bodyText.toLowerCase().includes('does not exist') || bodyText.toLowerCase().includes('notfound');
        bucketProbeCache.set(cleanBucket, { missing: confirmedMissing, checkedAtMs: Date.now() });
        return confirmedMissing;
      }
      // 401/403/200 all confirm the bucket exists in Google Cloud Storage
      if (res.status === 200 || res.status === 401 || res.status === 403) {
        bucketProbeCache.set(cleanBucket, { missing: false, checkedAtMs: Date.now() });
      }
      return false;
    } catch {
      return false;
    } finally {
      if (timer !== null) clearTimeout(timer);
      inFlightBucketProbes.delete(cleanBucket);
    }
  })();

  inFlightBucketProbes.set(cleanBucket, probePromise);
  return probePromise;
}

export async function findExistingCandidateBucket(
  candidates: string[] = getCandidateStorageBuckets(),
  fetchImpl: typeof fetch | undefined = typeof fetch === 'function' ? fetch : undefined,
): Promise<string | null> {
  if (!fetchImpl) return null;
  for (const candidate of candidates) {
    const clean = (candidate || '').trim().replace(/^gs:\/\//i, '').replace(/\/+$/, '');
    if (!clean) continue;
    const isMissing = await probeStorageBucketMissing(clean, fetchImpl);
    const cached = bucketProbeCache.get(clean);
    if (!isMissing && cached && cached.missing === false) {
      return clean;
    }
  }
  return null;
}

export function resetBucketProbeCacheForTests(): void {
  bucketProbeCache.clear();
  inFlightBucketProbes.clear();
  resolvedActiveBucket = null;
}

/**
 * Strips MIME parameters like `;codecs=vp8,opus` and normalizes common mobile aliases
 * (`image/jpg`, `audio/x-m4a`, or missing MIME inferred from file extension).
 */
export function normalizeUploadMimeType(mimeType?: string | null, fileName?: string | null): string {
  const base = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (base === 'image/jpg') return 'image/jpeg';
  if (base === 'video/x-m4v') return 'video/mp4';
  if (base === 'audio/m4a' || base === 'audio/x-m4a') return 'audio/mp4';
  if (base === 'audio/mp3') return 'audio/mpeg';
  if (base && base !== 'application/octet-stream') {
    return base;
  }

  const ext = (fileName || '').split('.').pop()?.trim().toLowerCase() || '';
  switch (ext) {
    case 'jpg':
    case 'jpeg':
    case 'jfif':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'mp4':
    case 'm4v':
      return 'video/mp4';
    case 'webm':
      return 'video/webm';
    case 'mov':
      return 'video/quicktime';
    case 'pdf':
      return 'application/pdf';
    case 'doc':
      return 'application/msword';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'xls':
      return 'application/vnd.ms-excel';
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'csv':
      return 'text/csv';
    case 'txt':
      return 'text/plain';
    case 'ogg':
      return 'audio/ogg';
    case 'm4a':
      return 'audio/mp4';
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'aac':
      return 'audio/aac';
    default:
      return base || 'application/octet-stream';
  }
}

export function sanitizeStorageSegment(raw: string, fallback = 'item', maxLen = 80): string {
  const cleaned = String(raw || '')
    .replace(/\.\./g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '')
    .slice(0, maxLen);
  return cleaned.length >= 1 ? cleaned : fallback;
}

export function buildUserProfilePicturePath(uid: string, fileName: string): string {
  const safeUid = sanitizeStorageSegment(uid, 'user', 128);
  const safeName = sanitizeStorageSegment(fileName, 'avatar.webp', 80);
  return `profile_pictures/${safeUid}/${Date.now()}_${safeName}`;
}

export function buildBusinessMediaPath(
  uid: string,
  businessId: string,
  folder: 'logos' | 'covers' | 'products' | 'posts' | 'documents',
  fileName: string,
): string {
  const safeUid = sanitizeStorageSegment(uid, 'user', 128);
  const safeBiz = sanitizeStorageSegment(businessId, 'biz', 96);
  const safeName = sanitizeStorageSegment(fileName, 'media', 80);
  return `business_media/${safeUid}/${safeBiz}/${folder}/${Date.now()}_${safeName}`;
}

function extractServerResponse(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const customData = (error as { customData?: { serverResponse?: unknown } }).customData;
  if (customData && typeof customData.serverResponse === 'string') {
    return customData.serverResponse;
  }
  if ('serverResponse' in error && typeof (error as { serverResponse?: unknown }).serverResponse === 'string') {
    return (error as { serverResponse: string }).serverResponse;
  }
  return '';
}

function extractHttpStatusFromServerResponse(serverResponse: string): number | null {
  if (!serverResponse) return null;
  try {
    const parsed = JSON.parse(serverResponse) as { error?: { code?: number } };
    if (typeof parsed?.error?.code === 'number') {
      return parsed.error.code;
    }
  } catch {
    // Non-JSON response body
  }
  const match = serverResponse.match(/\b(400|401|403|404|412|413|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : null;
}

/**
 * Accurately classifies Firebase Storage SDK errors—specifically distinguishing
 * `storage/unknown` caused by an uninitialized bucket (HTTP 404) or CORS/rules failure
 * from genuine transient network drops.
 */
export function classifyStorageError(error: unknown): StorageErrorClassification {
  const code =
    error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code.toLowerCase()
      : '';
  const name =
    error && typeof error === 'object' && 'name' in error && typeof (error as { name?: unknown }).name === 'string'
      ? (error as { name: string }).name
      : '';
  const rawMessage = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  const serverResponse = extractServerResponse(error);
  const serverLower = serverResponse.toLowerCase();
  const httpStatus = extractHttpStatusFromServerResponse(serverResponse);

  if (name === 'AbortError' || code === 'storage/canceled') {
    return { kind: 'canceled', code: code || 'storage/canceled', httpStatus, serverResponse, retryable: false };
  }

  if (
    code === 'storage/app-not-authorized' ||
    code === 'storage/project-not-found' ||
    code === 'storage/no-default-bucket' ||
    rawMessage.includes('storage bucket is not configured')
  ) {
    return {
      kind: 'config_mismatch',
      code: code || 'storage/no-default-bucket',
      httpStatus,
      serverResponse,
      retryable: false,
    };
  }

  if (
    code === 'storage/bucket-not-found' ||
    serverLower.includes('specified bucket does not exist') ||
    (code === 'storage/unknown' && (httpStatus === 404 || serverLower.includes('"code": 404') || serverLower.includes('not found'))) ||
    rawMessage.includes('specified bucket does not exist')
  ) {
    return {
      kind: 'bucket_not_found',
      code: code || 'storage/bucket-not-found',
      httpStatus: httpStatus ?? 404,
      serverResponse,
      retryable: false,
    };
  }

  if (
    code === 'storage/unauthenticated' ||
    code === 'auth/unauthenticated' ||
    code === 'auth/user-token-expired' ||
    httpStatus === 401 ||
    rawMessage.includes('sign in again') ||
    rawMessage.includes('not authenticated')
  ) {
    return {
      kind: 'auth_required',
      code: code || 'storage/unauthenticated',
      httpStatus: httpStatus ?? 401,
      serverResponse,
      retryable: false,
    };
  }

  if (
    code === 'storage/unauthorized' ||
    code === 'permission-denied' ||
    code === 'auth/email-not-verified' ||
    httpStatus === 403 ||
    serverLower.includes('permission denied') ||
    rawMessage.includes('verify your email') ||
    rawMessage.includes('email not verified') ||
    rawMessage.includes('permission denied')
  ) {
    return {
      kind: 'permission_denied',
      code: code || 'storage/unauthorized',
      httpStatus: httpStatus ?? 403,
      serverResponse,
      retryable: false,
    };
  }

  if (
    code === 'storage/quota-exceeded' ||
    httpStatus === 413 ||
    rawMessage.includes('exceeds') ||
    rawMessage.includes('too large') ||
    rawMessage.includes('max ')
  ) {
    return {
      kind: 'file_too_large',
      code: code || 'storage/quota-exceeded',
      httpStatus: httpStatus ?? 413,
      serverResponse,
      retryable: false,
    };
  }

  if (
    code === 'storage/invalid-argument' ||
    rawMessage.includes('unsupported') ||
    rawMessage.includes('only jpeg') ||
    rawMessage.includes('only image') ||
    rawMessage.includes('only mp4') ||
    rawMessage.includes('empty')
  ) {
    return {
      kind: 'unsupported_type',
      code: code || 'storage/invalid-argument',
      httpStatus: httpStatus ?? 400,
      serverResponse,
      retryable: false,
    };
  }

  if (
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    code === 'storage/retry-limit-exceeded' ||
    code === 'auth/network-request-failed' ||
    rawMessage.includes('offline') ||
    rawMessage.includes('network') ||
    rawMessage.includes('failed to fetch') ||
    rawMessage.includes('timed out') ||
    rawMessage.includes('timeout')
  ) {
    return {
      kind: 'no_internet',
      code: code || 'storage/retry-limit-exceeded',
      httpStatus,
      serverResponse,
      retryable: true,
    };
  }

  if (
    code === 'storage/invalid-checksum' ||
    code === 'storage/server-file-wrong-size' ||
    code === 'storage/unknown'
  ) {
    return {
      kind: 'interrupted',
      code: code || 'storage/unknown',
      httpStatus,
      serverResponse,
      retryable: true,
    };
  }

  return {
    kind: 'unknown',
    code,
    httpStatus,
    serverResponse,
    retryable: false,
  };
}

export function isStorageErrorRetryable(error: unknown): boolean {
  return classifyStorageError(error).retryable;
}

/**
 * Ensures the Firebase Auth session is active, matches the expected UID (if given),
 * has verified email claims, and holds a fresh ID token before contacting Firebase Storage.
 */
export async function ensureVerifiedUploadSession(
  expectedUid?: string,
  forceTokenRefresh = false,
): Promise<{ uid: string }> {
  if (!firebaseStorageInfo.bucket) {
    const err = new Error('Firebase Storage bucket is not configured.') as Error & { code: string };
    err.code = 'storage/bucket-not-found';
    throw err;
  }

  const currentUser = auth.currentUser;
  if (!currentUser) {
    const err = new Error('User must be signed in before uploading files.') as Error & { code: string };
    err.code = 'storage/unauthenticated';
    throw err;
  }

  if (expectedUid && currentUser.uid !== expectedUid) {
    const err = new Error('Upload path does not match the authenticated user.') as Error & { code: string };
    err.code = 'storage/unauthorized';
    throw err;
  }

  let justVerified = false;
  if (!currentUser.emailVerified) {
    await currentUser.reload().catch(() => undefined);
    if (!currentUser.emailVerified) {
      const err = new Error('Please verify your email address before uploading media.') as Error & { code: string };
      err.code = 'auth/email-not-verified';
      throw err;
    }
    justVerified = true;
  }

  await currentUser.getIdToken(forceTokenRefresh || justVerified);
  return { uid: currentUser.uid };
}

function attachStorageDiagnostics(
  err: unknown,
  context: { path: string; contentType: string; sizeBytes: number },
): Error {
  const baseErr =
    err instanceof Error
      ? err
      : new Error(typeof err === 'string' ? err : 'Firebase Storage upload failed.');
  const classification = classifyStorageError(err);
  const serverResponse = extractServerResponse(err);

  if (isDevLoggingEnabled()) {
    const payload = {
      code: classification.code || 'unknown',
      kind: classification.kind,
      message: baseErr.message,
      bucket: firebaseStorageInfo.bucket,
      path: context.path,
      contentType: context.contentType,
      sizeBytes: context.sizeBytes,
      ...(serverResponse ? { serverResponse } : {}),
    };
    if (classification.kind === 'bucket_not_found' || classification.kind === 'canceled') {
      logDevWarn('firebaseStorageUpload', payload);
    } else {
      logDevError('firebaseStorageUpload', payload);
    }
  }

  return baseErr;
}

export function createResumableStorageUploadTask(options: {
  path: string;
  blob: Blob;
  contentType: string;
  expectedUid?: string;
  forceTokenRefresh?: boolean;
  cacheControl?: string;
  customMetadata?: Record<string, string>;
  onProgress?: (progress: StorageTransferProgress) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}): ResilientUploadController {
  const normalizedContentType = normalizeUploadMimeType(options.contentType, options.path);
  let activeTask: UploadTask | null = null;
  let cancelled = false;
  let paused = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    activeUploadPromises.delete(options.path);
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    if (options.signal) {
      options.signal.removeEventListener('abort', onAbortSignal);
    }
  };

  const onAbortSignal = () => {
    cancelled = true;
    if (activeTask) {
      try {
        activeTask.cancel();
      } catch {
        // ignore cancel error
      }
    }
  };

  if (options.signal) {
    if (options.signal.aborted) {
      cancelled = true;
    } else {
      options.signal.addEventListener('abort', onAbortSignal, { once: true });
    }
  }

  const promise = (async (): Promise<string> => {
    if (cancelled) {
      throw new DOMException('Upload cancelled', 'AbortError');
    }

    if (!options.blob || options.blob.size <= 0) {
      const emptyErr = new Error('Selected file is empty (0 bytes).') as Error & { code: string };
      emptyErr.code = 'storage/invalid-argument';
      throw emptyErr;
    }

    const existingInFlight = activeUploadPromises.get(options.path);
    if (existingInFlight) {
      logDevWarn('firebaseStorageUpload', `Reusing active upload for path: ${options.path}`);
      return await existingInFlight;
    }

    const { uid } = await ensureVerifiedUploadSession(options.expectedUid, options.forceTokenRefresh);

    const activeBucket = resolvedActiveBucket || firebaseStorageInfo.bucket;
    const cachedActiveProbe = activeBucket ? bucketProbeCache.get(activeBucket) : undefined;
    if (
      cachedActiveProbe &&
      cachedActiveProbe.missing &&
      Date.now() - cachedActiveProbe.checkedAtMs < BUCKET_PROBE_CACHE_TTL_MS
    ) {
      const alternateBucket = await findExistingCandidateBucket(
        getCandidateStorageBuckets().filter((b) => b !== activeBucket),
      );
      if (alternateBucket) {
        resolvedActiveBucket = alternateBucket;
      } else {
        throw attachStorageDiagnostics(createBucketNotFoundError(activeBucket), {
          path: options.path,
          contentType: normalizedContentType,
          sizeBytes: options.blob.size,
        });
      }
    }

    if (cancelled) {
      throw new DOMException('Upload cancelled', 'AbortError');
    }

    const effectiveBucket = resolvedActiveBucket || firebaseStorageInfo.bucket;
    const targetStorage = effectiveBucket ? getStorageForBucket(effectiveBucket) : storage;
    const storageRef = ref(targetStorage, options.path);
    const task = uploadBytesResumable(storageRef, options.blob, {
      contentType: normalizedContentType,
      cacheControl: options.cacheControl || 'public, max-age=31536000',
      customMetadata: {
        ownerUid: uid,
        ...(options.customMetadata || {}),
      },
    });
    activeTask = task;

    if (paused) {
      task.pause();
    }

    return await new Promise<string>((resolve, reject) => {
      let lastSampleTimeMs = Date.now();
      let lastSampleBytes = 0;
      let smoothedBytesPerSec = 0;
      let lastEmittedPct = -1;
      let lastProgressEmitMs = 0;

      if (typeof options.timeoutMs === 'number' && options.timeoutMs > 0) {
        timeoutId = setTimeout(() => {
          cancelled = true;
          try {
            task.cancel();
          } catch {
            // ignore
          }
          cleanup();
          const tErr = new Error('Upload timed out while transferring file.') as Error & { code: string };
          tErr.code = 'storage/retry-limit-exceeded';
          reject(
            attachStorageDiagnostics(tErr, {
              path: options.path,
              contentType: normalizedContentType,
              sizeBytes: options.blob.size,
            }),
          );
        }, options.timeoutMs);
      }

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

          if (snapshot.totalBytes > 0 && options.onProgress) {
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
              options.onProgress({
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
          cleanup();
          const initialClass = classifyStorageError(error);
          if (
            (initialClass.kind === 'bucket_not_found' ||
              (initialClass.kind === 'interrupted' &&
                initialClass.code === 'storage/unknown' &&
                !initialClass.httpStatus)) &&
            effectiveBucket
          ) {
            void probeStorageBucketMissing(effectiveBucket).then(async (isMissing) => {
              if (isMissing) {
                const alternateBucket = await findExistingCandidateBucket(
                  getCandidateStorageBuckets().filter((b) => b !== effectiveBucket),
                );
                if (alternateBucket && !cancelled) {
                  resolvedActiveBucket = alternateBucket;
                  try {
                    const retryTask = createResumableStorageUploadTask({
                      ...options,
                      forceTokenRefresh: false,
                    });
                    const url = await retryTask.promise;
                    resolve(url);
                    return;
                  } catch (retryErr) {
                    reject(
                      attachStorageDiagnostics(retryErr, {
                        path: options.path,
                        contentType: normalizedContentType,
                        sizeBytes: options.blob.size,
                      }),
                    );
                    return;
                  }
                }
              }
              const finalErr = isMissing
                ? createBucketNotFoundError(effectiveBucket)
                : error;
              reject(
                attachStorageDiagnostics(finalErr, {
                  path: options.path,
                  contentType: normalizedContentType,
                  sizeBytes: options.blob.size,
                }),
              );
            });
            return;
          }
          reject(
            attachStorageDiagnostics(error, {
              path: options.path,
              contentType: normalizedContentType,
              sizeBytes: options.blob.size,
            }),
          );
        },
        async () => {
          try {
            const url = await getDownloadURL(task.snapshot.ref);
            cleanup();
            options.onProgress?.({
              pct: 100,
              bytesTransferred: options.blob.size,
              totalBytes: options.blob.size,
              bytesPerSecond: smoothedBytesPerSec,
              etaSeconds: 0,
            });
            resolve(url);
          } catch (err) {
            cleanup();
            reject(
              attachStorageDiagnostics(err, {
                path: options.path,
                contentType: normalizedContentType,
                sizeBytes: options.blob.size,
              }),
            );
          }
        },
      );
    });
  })();

  activeUploadPromises.set(options.path, promise);
  promise.finally(() => {
    if (activeUploadPromises.get(options.path) === promise) {
      activeUploadPromises.delete(options.path);
    }
  });

  return {
    promise,
    pause: () => {
      paused = true;
      return activeTask ? activeTask.pause() : true;
    },
    resume: () => {
      paused = false;
      return activeTask ? activeTask.resume() : true;
    },
    cancel: () => {
      cancelled = true;
      cleanup();
      return activeTask ? activeTask.cancel() : true;
    },
  };
}

export async function uploadBlobWithRetry(
  options: {
    path: string;
    blob: Blob;
    contentType: string;
    expectedUid?: string;
    cacheControl?: string;
    customMetadata?: Record<string, string>;
    onProgress?: (progress: StorageTransferProgress) => void;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
  maxRetries = 2,
): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (options.signal?.aborted) {
      throw new DOMException('Upload cancelled', 'AbortError');
    }
    try {
      const controller = createResumableStorageUploadTask({
        ...options,
        forceTokenRefresh: attempt > 0,
      });
      return await controller.promise;
    } catch (err) {
      lastError = err;
      const classification = classifyStorageError(err);
      if (!classification.retryable || attempt >= maxRetries) {
        throw err;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw err;
      }
      const delayMs = 900 * Math.pow(2, attempt);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          options.signal?.removeEventListener('abort', onAbort);
          resolve();
        }, delayMs);
        const onAbort = () => {
          clearTimeout(timer);
          reject(new DOMException('Upload cancelled', 'AbortError'));
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Storage upload failed.');
}

function isFirebaseStorageDownloadUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'firebasestorage.googleapis.com' ||
        parsed.hostname.endsWith('.firebasestorage.app') ||
        parsed.hostname === 'storage.googleapis.com')
    );
  } catch {
    return false;
  }
}

/**
 * Safely deletes an uploaded media object from Firebase Storage by its download URL
 * (or storage path). Ignores missing objects and non-Firebase URLs so Firestore
 * deletes never fail due to an already-removed file.
 */
export async function deleteStorageMediaByUrl(urlOrPath?: string | null): Promise<boolean> {
  const target = (urlOrPath || '').trim();
  if (!target) return false;
  if (target.startsWith('http') && !isFirebaseStorageDownloadUrl(target)) {
    return false;
  }
  try {
    const storageRef = ref(storage, target);
    await deleteObject(storageRef);
    return true;
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
        ? (err as { code: string }).code.toLowerCase()
        : '';
    if (code === 'storage/object-not-found') {
      return false;
    }
    logDevWarn('deleteStorageMediaByUrl skipped', { code, target: target.slice(0, 120) });
    return false;
  }
}

export async function deleteStorageMediaUrls(urls: Array<string | undefined | null>): Promise<void> {
  const unique = Array.from(new Set(urls.map((u) => (u || '').trim()).filter(Boolean)));
  if (unique.length === 0) return;
  await Promise.allSettled(unique.map((u) => deleteStorageMediaByUrl(u)));
}
