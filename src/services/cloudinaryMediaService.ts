import {
  deleteDoc,
  doc,
  runTransaction,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import {
  isCloudinaryUrl,
  parseCloudinaryUrlInfo,
  toCloudinaryAssetDocId,
  type CloudinaryMediaScope,
  type CloudinaryResourceType,
} from '../../shared/cloudinaryEngine';
import { computeUploadEtaSeconds } from '../../shared/nexoraSocialEngine';
import type { MediaAssetEntityType, MediaAssetReference } from '../types/domain';
import { logDevWarn } from '../lib/friendlyError';

export interface CloudinaryTransferProgress {
  pct: number;
  bytesTransferred: number;
  totalBytes: number;
  bytesPerSecond: number;
  etaSeconds: number | null;
}

export interface SignedUploadInitResponse {
  configured: boolean;
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  publicId: string;
  publicIdLeaf: string;
  assetId: string;
  resourceType: CloudinaryResourceType;
  maxSizeBytes?: number;
  uploadUrl: string;
  errorCode?: string;
  error?: string;
}

export interface CloudinaryUploadResult {
  url: string;
  publicId: string;
  assetId: string;
  resourceType: CloudinaryResourceType;
  bytes: number;
}

function makeMediaError(
  message: string,
  code: string,
  httpStatus?: number,
): Error & { code: string; customData?: { serverResponse: string } } {
  const err = new Error(message) as Error & {
    code: string;
    customData?: { serverResponse: string };
  };
  err.code = code;
  if (httpStatus) {
    err.customData = {
      serverResponse: JSON.stringify({ error: { code: httpStatus, message } }),
    };
  }
  return err;
}

async function getVerifiedAuthToken(expectedUid?: string, forceRefresh = false): Promise<{
  uid: string;
  token: string;
}> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw makeMediaError('User must be signed in before uploading files.', 'storage/unauthenticated', 401);
  }
  if (expectedUid && currentUser.uid !== expectedUid) {
    throw makeMediaError('Upload path does not match the authenticated user.', 'storage/unauthorized', 403);
  }
  let refreshed = forceRefresh;
  if (!currentUser.emailVerified) {
    await currentUser.reload().catch(() => undefined);
    if (!currentUser.emailVerified) {
      throw makeMediaError(
        'Please verify your email address before uploading media.',
        'auth/email-not-verified',
        403,
      );
    }
    refreshed = true;
  }
  const token = await currentUser.getIdToken(refreshed);
  return { uid: currentUser.uid, token };
}

function mapServerSignError(status: number, body: { errorCode?: string; error?: string }): Error {
  const code = body.errorCode || '';
  const msg = body.error || 'Media upload initialization failed.';

  if (code === 'MEDIA_SERVICE_NOT_CONFIGURED') {
    return makeMediaError(msg, 'media/service-not-configured', 503);
  }
  if (code === 'FIREBASE_ACCESS_UNAVAILABLE' || status === 503 || status === 502 || status === 504) {
    return makeMediaError(msg, 'storage/retry-limit-exceeded', status);
  }
  if (code === 'BUSINESS_NOT_FOUND') {
    return makeMediaError(msg, 'storage/object-not-found', 404);
  }
  if (status === 401 || code === 'UNAUTHORIZED') {
    return makeMediaError(msg, 'storage/unauthenticated', 401);
  }
  if (code === 'EMAIL_NOT_VERIFIED') {
    return makeMediaError(msg, 'auth/email-not-verified', 403);
  }
  if (status === 403 || code === 'FORBIDDEN') {
    return makeMediaError(msg, 'storage/unauthorized', 403);
  }
  if (code === 'FILE_TOO_LARGE' || status === 413) {
    return makeMediaError(msg, 'storage/quota-exceeded', 413);
  }
  if (
    code === 'UNSUPPORTED_MIME' ||
    code === 'INVALID_SIZE' ||
    code === 'INVALID_MEDIA_FILE' ||
    code === 'INVALID_MEDIA_REQUEST' ||
    status === 400
  ) {
    return makeMediaError(msg, 'storage/invalid-argument', 400);
  }
  if (status === 429) {
    return makeMediaError(msg, 'storage/retry-limit-exceeded', 429);
  }
  if (status === 404) {
    return makeMediaError('Media signing API endpoint was not found.', 'media/api-endpoint-unavailable', 404);
  }
  return makeMediaError(msg, 'storage/unknown', status);
}

export async function uploadBlobToCloudinarySigned(options: {
  scope: CloudinaryMediaScope;
  blob: Blob;
  mimeType: string;
  fileName: string;
  expectedUid?: string;
  businessId?: string;
  forceTokenRefresh?: boolean;
  onProgress?: (progress: CloudinaryTransferProgress) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<CloudinaryUploadResult> {
  if (!options.blob || options.blob.size <= 0) {
    throw makeMediaError('Selected file is empty (0 bytes).', 'storage/invalid-argument', 400);
  }
  if (options.signal?.aborted) {
    throw new DOMException('Upload cancelled', 'AbortError');
  }

  const { uid, token } = await getVerifiedAuthToken(options.expectedUid, options.forceTokenRefresh);

  let signData: SignedUploadInitResponse;
  try {
    const signRes = await fetch('/api/media/sign-upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        scope: options.scope,
        mimeType: options.mimeType,
        fileName: options.fileName,
        sizeBytes: options.blob.size,
        ...(options.businessId ? { businessId: options.businessId } : {}),
      }),
      signal: options.signal,
    });
    const parsed = (await signRes.json().catch(() => ({}))) as SignedUploadInitResponse;
    if (!signRes.ok) {
      throw mapServerSignError(signRes.status, parsed);
    }
    if (!parsed.signature || !parsed.uploadUrl) {
      throw makeMediaError(
        'Media signing endpoint returned an invalid response.',
        'media/api-endpoint-unavailable',
        502,
      );
    }
    signData = parsed;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    if (err && typeof err === 'object' && 'code' in err) throw err;
    throw makeMediaError(
      err instanceof Error ? err.message : 'Network error initializing media upload.',
      'storage/retry-limit-exceeded',
    );
  }

  if (options.signal?.aborted) {
    throw new DOMException('Upload cancelled', 'AbortError');
  }

  const uploadedJson = await new Promise<{
    secure_url?: string;
    public_id?: string;
    bytes?: number;
    resource_type?: string;
    error?: { message?: string };
  }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;
    let lastSampleMs = Date.now();
    let lastBytes = 0;
    let smoothedBps = 0;
    let lastPct = -1;
    let lastEmitMs = 0;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      options.signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        xhr.abort();
      } catch {
        // ignore
      }
      reject(new DOMException('Upload cancelled', 'AbortError'));
    };

    options.signal?.addEventListener('abort', onAbort, { once: true });

    if (typeof options.timeoutMs === 'number' && options.timeoutMs > 0) {
      timeoutId = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          xhr.abort();
        } catch {
          // ignore
        }
        reject(makeMediaError('Upload timed out while transferring media.', 'storage/retry-limit-exceeded'));
      }, options.timeoutMs);
    }

    xhr.upload.onprogress = (ev) => {
      if (!ev.lengthComputable || !options.onProgress) return;
      const now = Date.now();
      const elapsedSec = (now - lastSampleMs) / 1000;
      const deltaBytes = ev.loaded - lastBytes;
      if (elapsedSec >= 0.35 && deltaBytes >= 0) {
        const instantBps = deltaBytes / elapsedSec;
        smoothedBps = smoothedBps > 0 ? smoothedBps * 0.65 + instantBps * 0.35 : instantBps;
        lastSampleMs = now;
        lastBytes = ev.loaded;
      }
      const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
      if (pct !== lastPct || now - lastEmitMs >= 200) {
        lastPct = pct;
        lastEmitMs = now;
        options.onProgress({
          pct,
          bytesTransferred: ev.loaded,
          totalBytes: ev.total,
          bytesPerSecond: smoothedBps,
          etaSeconds: computeUploadEtaSeconds(ev.loaded, ev.total, smoothedBps),
        });
      }
    };

    xhr.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(makeMediaError('Network error uploading file to media server.', 'storage/retry-limit-exceeded'));
    };

    xhr.onabort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('Upload cancelled', 'AbortError'));
    };

    xhr.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      let payload: {
        secure_url?: string;
        public_id?: string;
        bytes?: number;
        resource_type?: string;
        error?: { message?: string };
      } = {};
      try {
        payload = JSON.parse(xhr.responseText || '{}');
      } catch {
        payload = {};
      }
      if (xhr.status < 200 || xhr.status >= 300 || !payload.secure_url) {
        const errMsg = payload.error?.message || `Media upload failed (HTTP ${xhr.status}).`;
        const errLower = errMsg.toLowerCase();
        const isCredentialError =
          xhr.status === 401 ||
          xhr.status === 403 ||
          xhr.status === 404 ||
          errLower.includes('invalid signature') ||
          errLower.includes('unknown api key') ||
          errLower.includes('cloud_name') ||
          errLower.includes('disabled');
        const isSizeError =
          xhr.status === 413 ||
          errLower.includes('file size too large') ||
          errLower.includes('maximum is') ||
          errLower.includes('too large');
        const code = isCredentialError
          ? 'media/cloudinary-credentials-invalid'
          : isSizeError
            ? 'storage/quota-exceeded'
            : xhr.status === 400
              ? 'storage/invalid-argument'
              : xhr.status >= 500 || xhr.status === 429
                ? 'storage/retry-limit-exceeded'
                : 'storage/unknown';
        reject(makeMediaError(errMsg, code, xhr.status));
        return;
      }
      options.onProgress?.({
        pct: 100,
        bytesTransferred: options.blob.size,
        totalBytes: options.blob.size,
        bytesPerSecond: smoothedBps,
        etaSeconds: 0,
      });
      resolve(payload);
    };

    const formData = new FormData();
    formData.append('file', options.blob, options.fileName || 'media');
    formData.append('api_key', signData.apiKey);
    formData.append('timestamp', String(signData.timestamp));
    formData.append('signature', signData.signature);
    formData.append('folder', signData.folder);
    formData.append('public_id', signData.publicIdLeaf);

    xhr.open('POST', signData.uploadUrl);
    xhr.send(formData);
  });

  const finalUrl = String(uploadedJson.secure_url || '').trim();
  const finalPublicId = String(uploadedJson.public_id || signData.publicId).trim();
  const finalAssetId = toCloudinaryAssetDocId(finalPublicId) || signData.assetId;
  const finalResourceType: CloudinaryResourceType =
    uploadedJson.resource_type === 'video'
      ? 'video'
      : uploadedJson.resource_type === 'raw'
        ? 'raw'
        : signData.resourceType;

  if (!isCloudinaryUrl(finalUrl)) {
    throw makeMediaError('Uploaded media URL is not valid.', 'storage/unknown');
  }

  // Register ownership & zero initial references in Firestore media_assets cleanly
  try {
    await setDoc(doc(db, 'media_assets', finalAssetId), {
      id: finalAssetId,
      publicId: finalPublicId,
      url: finalUrl,
      resourceType: finalResourceType,
      scope: options.scope,
      ownerId: uid,
      ...(options.businessId ? { businessId: options.businessId } : {}),
      mimeType: options.mimeType.slice(0, 80),
      sizeBytes: Math.max(0, Math.round(uploadedJson.bytes || options.blob.size)),
      refCount: 0,
      references: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (regErr) {
    logDevWarn('media_assets registration skipped', regErr);
  }

  return {
    url: finalUrl,
    publicId: finalPublicId,
    assetId: finalAssetId,
    resourceType: finalResourceType,
    bytes: uploadedJson.bytes || options.blob.size,
  };
}

function sameReference(a: MediaAssetReference, b: MediaAssetReference): boolean {
  return a.entityType === b.entityType && a.entityId === b.entityId;
}

export async function attachMediaReference(params: {
  url: string;
  entityType: MediaAssetEntityType;
  entityId: string;
  ownerId: string;
  businessId?: string;
}): Promise<void> {
  const info = parseCloudinaryUrlInfo(params.url);
  if (!info || !params.entityId || !params.ownerId) return;

  const assetRef = doc(db, 'media_assets', info.assetId);
  const newRef: MediaAssetReference = {
    entityType: params.entityType,
    entityId: params.entityId,
  };

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(assetRef);
      if (!snap.exists()) {
        tx.set(assetRef, {
          id: info.assetId,
          publicId: info.publicId,
          url: params.url.trim(),
          resourceType: info.resourceType,
          scope: params.entityType,
          ownerId: params.ownerId,
          ...(params.businessId ? { businessId: params.businessId } : {}),
          sizeBytes: 0,
          refCount: 1,
          references: [newRef],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return;
      }

      const data = snap.data() as { references?: MediaAssetReference[]; ownerId?: string };
      if (data.ownerId && data.ownerId !== params.ownerId) return;
      const existingRefs = Array.isArray(data.references) ? data.references : [];
      if (existingRefs.some((r) => sameReference(r, newRef))) return;
      const nextRefs = [...existingRefs, newRef].slice(0, 25);
      tx.update(assetRef, {
        references: nextRefs,
        refCount: nextRefs.length,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    logDevWarn('attachMediaReference skipped', err);
  }
}

async function requestServerCloudinaryDestroy(params: {
  url?: string;
  publicId: string;
  resourceType: CloudinaryResourceType;
  assetId: string;
}): Promise<boolean> {
  const user = auth.currentUser;
  if (!user) return false;
  try {
    const token = await user.getIdToken();
    const res = await fetch('/api/media/delete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        ...(params.url ? { url: params.url } : {}),
        publicId: params.publicId,
        resourceType: params.resourceType,
        assetId: params.assetId,
      }),
    });
    if (res.status === 409) {
      // Still referenced elsewhere — preserve media safely
      return false;
    }
    return res.ok;
  } catch (err) {
    logDevWarn('requestServerCloudinaryDestroy skipped', err);
    return false;
  }
}

export async function detachMediaReferenceAndCleanup(params: {
  url?: string | null;
  entityType?: MediaAssetEntityType;
  entityId?: string;
}): Promise<boolean> {
  const rawUrl = String(params.url || '').trim();
  if (!rawUrl) return false;

  const info = parseCloudinaryUrlInfo(rawUrl);
  if (!info) return false;

  const assetRef = doc(db, 'media_assets', info.assetId);
  let shouldDestroy = false;
  let resourceType: CloudinaryResourceType = info.resourceType;
  let publicId = info.publicId;

  try {
    const txOutcome = await runTransaction(db, async (tx) => {
      const snap = await tx.get(assetRef);
      if (!snap.exists()) {
        return { existed: false, remainingCount: 0, publicId: info.publicId, resourceType: info.resourceType };
      }
      const data = snap.data() as {
        references?: MediaAssetReference[];
        refCount?: number;
        publicId?: string;
        resourceType?: CloudinaryResourceType;
      };
      const existingRefs = Array.isArray(data.references) ? data.references : [];
      const nextRefs =
        params.entityType && params.entityId
          ? existingRefs.filter(
              (r) => !(r.entityType === params.entityType && r.entityId === params.entityId),
            )
          : existingRefs;
      const remainingCount = nextRefs.length;

      if (params.entityType && params.entityId && nextRefs.length !== existingRefs.length) {
        tx.update(assetRef, {
          references: nextRefs,
          refCount: remainingCount,
          updatedAt: serverTimestamp(),
        });
      }

      return {
        existed: true,
        remainingCount,
        publicId: data.publicId || info.publicId,
        resourceType: data.resourceType || info.resourceType,
      };
    });

    shouldDestroy = txOutcome.remainingCount === 0;
    publicId = txOutcome.publicId;
    resourceType = txOutcome.resourceType;
  } catch (err) {
    logDevWarn('detachMediaReference tx skipped', err);
    return false;
  }

  if (!shouldDestroy) {
    return false;
  }

  const destroyed = await requestServerCloudinaryDestroy({
    url: rawUrl,
    publicId,
    resourceType,
    assetId: info.assetId,
  });

  if (destroyed) {
    await deleteDoc(assetRef).catch(() => undefined);
  }
  return destroyed;
}

export async function syncEntityMediaReferences(params: {
  ownerId: string;
  businessId?: string;
  entityType: MediaAssetEntityType;
  entityId: string;
  nextUrls: Array<string | undefined | null>;
  previousUrls?: Array<string | undefined | null>;
}): Promise<void> {
  if (!params.entityId || !params.ownerId) return;

  const cleanList = (list: Array<string | undefined | null> | undefined) =>
    Array.from(
      new Set(
        (list || [])
          .map((u) => String(u || '').trim())
          .filter((u) => isCloudinaryUrl(u)),
      ),
    );

  const nextSet = new Set(cleanList(params.nextUrls));
  const prevSet = new Set(cleanList(params.previousUrls));

  const toAttach = Array.from(nextSet).filter((u) => !prevSet.has(u));
  const toDetach = Array.from(prevSet).filter((u) => !nextSet.has(u));

  await Promise.allSettled([
    ...toAttach.map((url) =>
      attachMediaReference({
        url,
        entityType: params.entityType,
        entityId: params.entityId,
        ownerId: params.ownerId,
        businessId: params.businessId,
      }),
    ),
    ...toDetach.map((url) =>
      detachMediaReferenceAndCleanup({
        url,
        entityType: params.entityType,
        entityId: params.entityId,
      }),
    ),
  ]);
}
