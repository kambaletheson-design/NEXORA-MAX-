import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import {
  buildCloudinaryAssetFolder,
  buildCloudinaryCanonicalString,
  normalizeCloudinaryMimeType,
  parseCloudinaryUrlInfo,
  sanitizeCloudinarySegment,
  toCloudinaryAssetDocId,
  validateCloudinaryUploadRequest,
  type CloudinaryMediaScope,
  type CloudinaryResourceType,
} from '../shared/cloudinaryEngine.js';
import { SlidingWindowRateLimiter } from './_securityMiddleware.js';

export interface VerifiedMediaAccount {
  uid: string;
  email: string;
  emailVerified: boolean;
  disabled: boolean;
}

export interface CloudinaryEnvConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  baseFolder: string;
}

export interface ServerMediaAssetSnapshot {
  id: string;
  publicId: string;
  ownerId: string;
  businessId?: string;
  resourceType: CloudinaryResourceType;
  refCount: number;
  references: Array<{ entityType: string; entityId: string }>;
}

export interface CloudinaryGatewayDeps {
  envOverride?: Partial<CloudinaryEnvConfig>;
  verifyToken?: (token: string) => Promise<VerifiedMediaAccount | null>;
  verifyBusinessAccess?: (
    firestoreBase: string,
    token: string,
    uid: string,
    businessId: string,
  ) => Promise<
    { ok: true; ownerId: string; isOwner: boolean } | { ok: false; status: number; error: string }
  >;
  getMediaAssetById?: (
    assetId: string,
    authToken: string,
  ) => Promise<ServerMediaAssetSnapshot | null>;
  deleteMediaAssetDoc?: (assetId: string, authToken: string) => Promise<void>;
  getServiceAccessToken?: () => Promise<string | null>;
  fetchFn?: typeof fetch;
  nowMs?: () => number;
}

export interface RegisterCloudinaryRoutesContext {
  firestoreBase: string;
  verifyFirebaseIdToken: (token: string) => Promise<VerifiedMediaAccount | null>;
  verifyBusinessMemberPermission: (
    firestoreBase: string,
    token: string,
    uid: string,
    businessId: string,
  ) => Promise<
    { ok: true; ownerId: string; isOwner: boolean } | { ok: false; status: number; error: string }
  >;
  decodeFirestoreFields: (
    fields: Record<string, Record<string, unknown>> | undefined,
  ) => Record<string, unknown>;
  mintAdminAccessToken: () => Promise<string | null>;
  deps?: CloudinaryGatewayDeps;
}

const signUploadRequestSchema = z.object({
  scope: z.enum([
    'profile_avatar',
    'business_logo',
    'business_cover',
    'business_document',
    'social_post_image',
    'social_post_video',
    'social_poster',
    'social_status',
    'marketplace_image',
    'marketplace_video',
    'chat_media',
  ]),
  mimeType: z.string().trim().max(120).optional().default(''),
  fileName: z.string().trim().max(180).optional(),
  sizeBytes: z.number().finite().positive().max(80 * 1024 * 1024),
  businessId: z.string().trim().min(1).max(128).optional(),
});

const deleteMediaRequestSchema = z.object({
  publicId: z.string().trim().min(2).max(256).optional(),
  url: z.string().trim().min(10).max(1024).optional(),
  resourceType: z.enum(['image', 'video', 'raw']).optional(),
  assetId: z.string().trim().min(2).max(128).optional(),
});

const PLACEHOLDER_CLOUDINARY_VALUES = new Set([
  'MY_CLOUDINARY_CLOUD_NAME',
  'MY_CLOUDINARY_API_KEY',
  'MY_CLOUDINARY_API_SECRET',
  'YOUR_CLOUD_NAME',
  'YOUR_API_KEY',
  'YOUR_API_SECRET',
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
]);

function cleanCloudinaryEnvValue(raw: string | undefined): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .replace(/[\r\n]+/g, '')
    .trim();
  if (!cleaned) return '';
  if (
    PLACEHOLDER_CLOUDINARY_VALUES.has(cleaned.toUpperCase()) ||
    (/^<.*>$/.test(cleaned) && cleaned.length <= 64)
  ) {
    return '';
  }
  return cleaned;
}

function parseCloudinaryUrlEnv(rawUrl: string | undefined): Partial<CloudinaryEnvConfig> {
  const cleaned = cleanCloudinaryEnvValue(rawUrl);
  if (!cleaned) return {};
  try {
    const normalized = cleaned.startsWith('cloudinary://') ? cleaned : '';
    if (!normalized) return {};
    const parsed = new URL(normalized);
    const cloudName = decodeURIComponent(parsed.hostname || '').trim();
    const apiKey = decodeURIComponent(parsed.username || '').trim();
    const apiSecret = decodeURIComponent(parsed.password || '').trim();
    return {
      ...(cloudName ? { cloudName } : {}),
      ...(apiKey ? { apiKey } : {}),
      ...(apiSecret ? { apiSecret } : {}),
    };
  } catch {
    return {};
  }
}

export function readCloudinaryEnvConfig(override?: Partial<CloudinaryEnvConfig>): CloudinaryEnvConfig {
  const fromUrl = override ? {} : parseCloudinaryUrlEnv(process.env.CLOUDINARY_URL);
  const cloudName =
    override && override.cloudName !== undefined
      ? cleanCloudinaryEnvValue(override.cloudName)
      : cleanCloudinaryEnvValue(process.env.CLOUDINARY_CLOUD_NAME) || fromUrl.cloudName || '';
  const apiKey =
    override && override.apiKey !== undefined
      ? cleanCloudinaryEnvValue(override.apiKey)
      : cleanCloudinaryEnvValue(process.env.CLOUDINARY_API_KEY) || fromUrl.apiKey || '';
  const apiSecret =
    override && override.apiSecret !== undefined
      ? cleanCloudinaryEnvValue(override.apiSecret)
      : cleanCloudinaryEnvValue(process.env.CLOUDINARY_API_SECRET) || fromUrl.apiSecret || '';
  const baseFolder =
    cleanCloudinaryEnvValue(override?.baseFolder ?? process.env.CLOUDINARY_UPLOAD_FOLDER) ||
    'nexoramax';

  return {
    cloudName,
    apiKey,
    apiSecret,
    baseFolder,
  };
}

export function listMissingCloudinaryEnvVars(config: CloudinaryEnvConfig): string[] {
  const missing: string[] = [];
  if (!config.cloudName) missing.push('CLOUDINARY_CLOUD_NAME');
  if (!config.apiKey) missing.push('CLOUDINARY_API_KEY');
  if (!config.apiSecret) missing.push('CLOUDINARY_API_SECRET');
  return missing;
}

export function computeCloudinarySignature(
  params: Record<string, string | number | boolean | undefined | null>,
  apiSecret: string,
): string {
  const canonical = buildCloudinaryCanonicalString(params);
  return crypto.createHash('sha1').update(`${canonical}${apiSecret}`).digest('hex');
}

function extractBearerToken(req: Request): string {
  const authHeader = String(req.headers.authorization || '');
  return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
}

export function registerCloudinaryRoutes(
  app: Express,
  ctx: RegisterCloudinaryRoutesContext,
): void {
  const fetchImpl = ctx.deps?.fetchFn ?? fetch;
  const nowMs = ctx.deps?.nowMs ?? (() => Date.now());
  const verifyToken = ctx.deps?.verifyToken ?? ctx.verifyFirebaseIdToken;
  const verifyBusinessAccess = ctx.deps?.verifyBusinessAccess ?? ctx.verifyBusinessMemberPermission;
  const getServiceToken = ctx.deps?.getServiceAccessToken ?? ctx.mintAdminAccessToken;

  const signRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: 45,
    prefix: 'media_sign',
  });
  const deleteRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: 45,
    prefix: 'media_delete',
  });

  const readMediaAssetSnapshot = async (
    assetId: string,
    authToken: string,
  ): Promise<ServerMediaAssetSnapshot | null> => {
    if (ctx.deps?.getMediaAssetById) {
      return ctx.deps.getMediaAssetById(assetId, authToken);
    }

    const tryFetch = async (bearer: string) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4_000);
      try {
        return await fetchImpl(
          `${ctx.firestoreBase}/documents/media_assets/${encodeURIComponent(assetId)}`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${bearer}` },
            signal: controller.signal,
          },
        );
      } finally {
        clearTimeout(timer);
      }
    };

    let res = await tryFetch(authToken);
    if ((res.status === 401 || res.status === 403) && getServiceToken) {
      const adminToken = await getServiceToken().catch(() => null);
      if (adminToken) {
        res = await tryFetch(adminToken);
      }
    }

    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Firestore read failed with status ${res.status}`);
    }

    const json = (await res.json().catch(() => ({}))) as {
      fields?: Record<string, Record<string, unknown>>;
    };
    const decoded = ctx.decodeFirestoreFields(json.fields);
    const refsRaw = Array.isArray(decoded.references) ? decoded.references : [];
    const references = refsRaw
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        entityType: String(item.entityType || ''),
        entityId: String(item.entityId || ''),
      }))
      .filter((item) => item.entityType && item.entityId);

    return {
      id: String(decoded.id || assetId),
      publicId: String(decoded.publicId || ''),
      ownerId: String(decoded.ownerId || ''),
      businessId: decoded.businessId ? String(decoded.businessId) : undefined,
      resourceType:
        decoded.resourceType === 'video'
          ? 'video'
          : decoded.resourceType === 'raw'
            ? 'raw'
            : 'image',
      refCount: typeof decoded.refCount === 'number' ? decoded.refCount : references.length,
      references,
    };
  };

  const removeMediaAssetDoc = async (assetId: string, authToken: string): Promise<void> => {
    if (ctx.deps?.deleteMediaAssetDoc) {
      await ctx.deps.deleteMediaAssetDoc(assetId, authToken);
      return;
    }

    const tryDelete = async (bearer: string) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4_000);
      try {
        return await fetchImpl(
          `${ctx.firestoreBase}/documents/media_assets/${encodeURIComponent(assetId)}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${bearer}` },
            signal: controller.signal,
          },
        );
      } finally {
        clearTimeout(timer);
      }
    };

    let res = await tryDelete(authToken);
    if ((res.status === 401 || res.status === 403) && getServiceToken) {
      const adminToken = await getServiceToken().catch(() => null);
      if (adminToken) {
        res = await tryDelete(adminToken);
      }
    }
    if (!res.ok && res.status !== 404) {
      console.warn(`[Cloudinary] Unable to delete media_assets/${assetId}: status ${res.status}`);
    }
  };

  app.get('/api/media/config', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ errorCode: 'UNAUTHORIZED', error: 'Authentication required.' });
      return;
    }
    const account = await verifyToken(token);
    if (!account || account.disabled) {
      res.status(401).json({ errorCode: 'UNAUTHORIZED', error: 'Invalid or expired authentication session.' });
      return;
    }

    const config = readCloudinaryEnvConfig(ctx.deps?.envOverride);
    const missingVars = listMissingCloudinaryEnvVars(config);
    res.json({
      configured: missingVars.length === 0,
      cloudName: config.cloudName || null,
      baseFolder: config.baseFolder,
      missingVars,
    });
  });

  app.post('/api/media/sign-upload', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ errorCode: 'UNAUTHORIZED', error: 'Authentication required to upload media.' });
      return;
    }

    const account = await verifyToken(token);
    if (!account || account.disabled) {
      res.status(401).json({ errorCode: 'UNAUTHORIZED', error: 'Invalid or expired authentication session.' });
      return;
    }
    if (!account.emailVerified) {
      res.status(403).json({
        errorCode: 'EMAIL_NOT_VERIFIED',
        error: 'Please verify your email address before uploading media.',
      });
      return;
    }

    const signRate = signRateLimiter.check(account.uid, nowMs());
    if (!signRate.allowed) {
      res.setHeader('Retry-After', String(signRate.retryAfterSec));
      res.status(429).json({
        errorCode: 'RATE_LIMITED',
        error: 'Too many upload requests. Please wait a moment and try again.',
        retryAfterSec: signRate.retryAfterSec,
      });
      return;
    }

    const parsed = signUploadRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        errorCode: 'INVALID_MEDIA_REQUEST',
        error: parsed.error.issues[0]?.message || 'Invalid media upload request.',
      });
      return;
    }

    const config = readCloudinaryEnvConfig(ctx.deps?.envOverride);
    const missingVars = listMissingCloudinaryEnvVars(config);
    if (missingVars.length > 0) {
      console.warn(
        `[Cloudinary] /api/media/sign-upload rejected: missing server env vars: ${missingVars.join(', ')}`,
      );
      res.status(503).json({
        errorCode: 'MEDIA_SERVICE_NOT_CONFIGURED',
        error: `Cloudinary has not been configured on the server (missing: ${missingVars.join(', ')}).`,
        missingVars,
      });
      return;
    }

    const { scope, mimeType, fileName, sizeBytes, businessId } = parsed.data;
    const normalizedMimeType = normalizeCloudinaryMimeType(mimeType, fileName);
    const validation = validateCloudinaryUploadRequest({
      scope: scope as CloudinaryMediaScope,
      mimeType: normalizedMimeType,
      fileName,
      sizeBytes,
    });

    if (!validation.valid || !validation.resourceType) {
      res.status(400).json({
        errorCode: validation.errorCode || 'INVALID_MEDIA_FILE',
        error: validation.reason || 'Unsupported media file.',
      });
      return;
    }

    if (businessId && businessId !== account.uid && businessId !== `transporter_${account.uid}`) {
      const access = await verifyBusinessAccess(ctx.firestoreBase, token, account.uid, businessId);
      if (!access.ok) {
        const errorCode =
          access.status === 503
            ? 'FIREBASE_ACCESS_UNAVAILABLE'
            : access.status === 404
              ? 'BUSINESS_NOT_FOUND'
              : 'FORBIDDEN';
        res.status(access.status).json({
          errorCode,
          error: access.error,
        });
        return;
      }
    }

    const folder = buildCloudinaryAssetFolder(
      config.baseFolder,
      scope as CloudinaryMediaScope,
      account.uid,
      businessId,
    );
    const uniqueSuffix = `${nowMs()}_${crypto.randomBytes(5).toString('hex')}`;
    const safeScopeTag = sanitizeCloudinarySegment(scope, 'media', 24);
    const publicIdLeaf = `${safeScopeTag}_${uniqueSuffix}`;
    const publicId = `${folder}/${publicIdLeaf}`;
    const timestamp = Math.floor(nowMs() / 1000);

    const signature = computeCloudinarySignature(
      {
        folder,
        public_id: publicIdLeaf,
        timestamp,
      },
      config.apiSecret,
    );

    res.json({
      configured: true,
      cloudName: config.cloudName,
      apiKey: config.apiKey,
      timestamp,
      signature,
      folder,
      publicId,
      publicIdLeaf,
      assetId: toCloudinaryAssetDocId(publicId),
      resourceType: validation.resourceType,
      maxSizeBytes: validation.maxSizeBytes,
      uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/${validation.resourceType}/upload`,
    });
  });

  app.post('/api/media/delete', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ errorCode: 'UNAUTHORIZED', error: 'Authentication required to delete media.' });
      return;
    }

    const account = await verifyToken(token);
    if (!account || account.disabled) {
      res.status(401).json({ errorCode: 'UNAUTHORIZED', error: 'Invalid or expired authentication session.' });
      return;
    }
    if (!account.emailVerified) {
      res.status(403).json({
        errorCode: 'EMAIL_NOT_VERIFIED',
        error: 'Please verify your email address before deleting media.',
      });
      return;
    }

    const deleteRate = deleteRateLimiter.check(account.uid, nowMs());
    if (!deleteRate.allowed) {
      res.setHeader('Retry-After', String(deleteRate.retryAfterSec));
      res.status(429).json({
        errorCode: 'RATE_LIMITED',
        error: 'Too many delete requests. Please wait a moment.',
        retryAfterSec: deleteRate.retryAfterSec,
      });
      return;
    }

    const parsed = deleteMediaRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        errorCode: 'INVALID_DELETE_REQUEST',
        error: 'A valid Cloudinary URL or publicId is required.',
      });
      return;
    }

    const config = readCloudinaryEnvConfig(ctx.deps?.envOverride);
    const missingVars = listMissingCloudinaryEnvVars(config);
    if (missingVars.length > 0) {
      console.warn(
        `[Cloudinary] /api/media/delete rejected: missing server env vars: ${missingVars.join(', ')}`,
      );
      res.status(503).json({
        errorCode: 'MEDIA_SERVICE_NOT_CONFIGURED',
        error: `Cloudinary has not been configured on the server (missing: ${missingVars.join(', ')}).`,
        missingVars,
      });
      return;
    }

    let publicId = parsed.data.publicId || '';
    let resourceType: CloudinaryResourceType = parsed.data.resourceType || 'image';

    if (parsed.data.url) {
      const info = parseCloudinaryUrlInfo(parsed.data.url);
      if (!info) {
        res.status(400).json({
          errorCode: 'INVALID_MEDIA_URL',
          error: 'Only Cloudinary media URLs managed by this app can be deleted here.',
        });
        return;
      }
      if (info.cloudName && info.cloudName !== config.cloudName) {
        res.status(403).json({
          errorCode: 'CLOUD_NAME_MISMATCH',
          error: 'Media asset belongs to an external Cloudinary account.',
        });
        return;
      }
      publicId = publicId || info.publicId;
      if (!parsed.data.resourceType) {
        resourceType = info.resourceType;
      }
    }

    if (!publicId) {
      res.status(400).json({
        errorCode: 'MISSING_PUBLIC_ID',
        error: 'Missing publicId for media deletion.',
      });
      return;
    }

    const assetId = parsed.data.assetId || toCloudinaryAssetDocId(publicId);
    let snapshot: ServerMediaAssetSnapshot | null = null;
    try {
      snapshot = await readMediaAssetSnapshot(assetId, token);
    } catch (err) {
      res.status(503).json({
        errorCode: 'MEDIA_METADATA_UNAVAILABLE',
        error: err instanceof Error ? err.message : 'Unable to verify media ownership right now.',
      });
      return;
    }

    if (snapshot) {
      let authorized = snapshot.ownerId === account.uid;
      if (!authorized && snapshot.businessId) {
        const access = await verifyBusinessAccess(
          ctx.firestoreBase,
          token,
          account.uid,
          snapshot.businessId,
        );
        authorized = access.ok && access.isOwner;
      }

      if (!authorized) {
        res.status(403).json({
          errorCode: 'FORBIDDEN',
          error: 'You do not have permission to delete this media asset.',
        });
        return;
      }

      const activeRefs = Math.max(snapshot.refCount, snapshot.references.length);
      if (activeRefs > 0) {
        res.status(409).json({
          deleted: false,
          errorCode: 'MEDIA_STILL_REFERENCED',
          refCount: activeRefs,
          error: 'Media asset is still referenced by active records and cannot be deleted yet.',
        });
        return;
      }

      resourceType = snapshot.resourceType || resourceType;
    } else {
      // If no tracking doc exists (e.g., failed save immediately after upload), require UID namespace ownership
      const safeUid = sanitizeCloudinarySegment(account.uid, 'user', 64);
      if (!publicId.includes(`/${safeUid}/`) && !publicId.startsWith(`${safeUid}/`)) {
        res.status(403).json({
          errorCode: 'FORBIDDEN',
          error: 'Unauthorized media asset deletion request.',
        });
        return;
      }
    }

    const timestamp = Math.floor(nowMs() / 1000);
    const signature = computeCloudinarySignature(
      {
        invalidate: 'true',
        public_id: publicId,
        timestamp,
      },
      config.apiSecret,
    );

    const formBody = new URLSearchParams({
      public_id: publicId,
      api_key: config.apiKey,
      timestamp: String(timestamp),
      invalidate: 'true',
      signature,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const destroyRes = await fetchImpl(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/${resourceType}/destroy`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: formBody.toString(),
          signal: controller.signal,
        },
      );
      const destroyJson = (await destroyRes.json().catch(() => ({}))) as {
        result?: string;
        error?: { message?: string };
      };

      if (!destroyRes.ok) {
        res.status(502).json({
          deleted: false,
          errorCode: 'CLOUDINARY_DELETE_FAILED',
          error: destroyJson.error?.message || 'Cloudinary delete request failed.',
        });
        return;
      }

      if (snapshot) {
        await removeMediaAssetDoc(assetId, token);
      }

      res.json({
        deleted: true,
        publicId,
        assetId,
        resourceType,
        result: destroyJson.result || 'ok',
      });
    } catch (err) {
      res.status(502).json({
        deleted: false,
        errorCode: 'CLOUDINARY_DELETE_NETWORK_ERROR',
        error: err instanceof Error ? err.message : 'Unable to reach Cloudinary delete API.',
      });
    } finally {
      clearTimeout(timer);
    }
  });
}
