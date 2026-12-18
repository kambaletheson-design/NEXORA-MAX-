export type CloudinaryMediaScope =
  | 'profile_avatar'
  | 'business_logo'
  | 'business_cover'
  | 'business_document'
  | 'social_post_image'
  | 'social_post_video'
  | 'social_poster'
  | 'social_status'
  | 'marketplace_image'
  | 'marketplace_video'
  | 'chat_media';

export type CloudinaryResourceType = 'image' | 'video' | 'raw';

export const CLOUDINARY_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/heic',
  'image/heif',
]);

export const CLOUDINARY_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/mov',
  'video/x-m4v',
  'video/3gpp',
]);

export const CLOUDINARY_RAW_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

export const CLOUDINARY_SCOPE_MAX_BYTES: Record<CloudinaryMediaScope, number> = {
  profile_avatar: 10 * 1024 * 1024,
  business_logo: 10 * 1024 * 1024,
  business_cover: 10 * 1024 * 1024,
  business_document: 10 * 1024 * 1024,
  social_post_image: 10 * 1024 * 1024,
  social_poster: 10 * 1024 * 1024,
  social_post_video: 60 * 1024 * 1024,
  social_status: 40 * 1024 * 1024,
  marketplace_image: 10 * 1024 * 1024,
  marketplace_video: 60 * 1024 * 1024,
  chat_media: 40 * 1024 * 1024,
};

const VALID_SCOPES = new Set<CloudinaryMediaScope>([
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
]);

export function isValidCloudinaryScope(value: unknown): value is CloudinaryMediaScope {
  return typeof value === 'string' && VALID_SCOPES.has(value as CloudinaryMediaScope);
}

export function sanitizeCloudinarySegment(input: string, fallback = 'item', maxLen = 48): string {
  const cleaned = String(input || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}

export function normalizeCloudinaryMimeType(mimeType?: string | null, fileName?: string | null): string {
  const base = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (base === 'image/jpg') return 'image/jpeg';
  if (base === 'video/x-m4v') return 'video/mp4';
  if (base === 'video/mov') return 'video/quicktime';
  if (base && base !== 'application/octet-stream') {
    return base;
  }

  const ext = String(fileName || '').split('.').pop()?.trim().toLowerCase() || '';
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
    case 'avif':
      return 'image/avif';
    case 'heic':
      return 'image/heic';
    case 'heif':
      return 'image/heif';
    case 'mp4':
    case 'm4v':
      return 'video/mp4';
    case 'webm':
      return 'video/webm';
    case 'mov':
      return 'video/quicktime';
    case '3gp':
    case '3gpp':
      return 'video/3gpp';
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
    default:
      return base || '';
  }
}

export function inferCloudinaryScopeFromPath(
  storagePath: string,
  mimeType = '',
): CloudinaryMediaScope {
  const lower = String(storagePath || '').trim().toLowerCase();
  const segments = lower.split('/').filter(Boolean);
  const dirSegments = segments.length > 1 ? segments.slice(0, -1) : segments;
  const normalizedMime = normalizeCloudinaryMimeType(mimeType, segments[segments.length - 1]);
  const isVideo = normalizedMime.startsWith('video/');

  if (dirSegments.includes('profile_pictures') || dirSegments.includes('avatars') || dirSegments.includes('avatar')) {
    return 'profile_avatar';
  }
  if (dirSegments.includes('logos')) {
    return 'business_logo';
  }
  if (dirSegments.includes('covers')) {
    return 'business_cover';
  }
  if (dirSegments.includes('documents')) {
    return 'business_document';
  }
  if (dirSegments.includes('posters')) {
    return 'social_poster';
  }
  if (dirSegments.includes('statuses')) {
    return 'social_status';
  }
  if (dirSegments.includes('products') || dirSegments.includes('marketplace')) {
    return isVideo ? 'marketplace_video' : 'marketplace_image';
  }
  if (dirSegments.includes('messaging') || dirSegments.includes('chat')) {
    return 'chat_media';
  }
  if (dirSegments.includes('posts') || dirSegments.includes('videos')) {
    return isVideo ? 'social_post_video' : 'social_post_image';
  }
  return isVideo ? 'social_post_video' : 'social_post_image';
}

export function resolveCloudinaryResourceType(
  scope: CloudinaryMediaScope,
  mimeType: string,
  fileName?: string,
): CloudinaryResourceType | null {
  const normalized = normalizeCloudinaryMimeType(mimeType, fileName);

  if (
    scope === 'profile_avatar' ||
    scope === 'business_logo' ||
    scope === 'business_cover' ||
    scope === 'social_post_image' ||
    scope === 'social_poster' ||
    scope === 'marketplace_image'
  ) {
    return CLOUDINARY_IMAGE_MIMES.has(normalized) ? 'image' : null;
  }

  if (scope === 'social_post_video' || scope === 'marketplace_video') {
    return CLOUDINARY_VIDEO_MIMES.has(normalized) ? 'video' : null;
  }

  if (scope === 'business_document') {
    if (CLOUDINARY_IMAGE_MIMES.has(normalized)) return 'image';
    if (CLOUDINARY_RAW_MIMES.has(normalized)) return 'raw';
    return null;
  }

  if (scope === 'social_status') {
    if (CLOUDINARY_VIDEO_MIMES.has(normalized)) return 'video';
    if (CLOUDINARY_IMAGE_MIMES.has(normalized)) return 'image';
    return null;
  }

  if (scope === 'chat_media') {
    if (CLOUDINARY_IMAGE_MIMES.has(normalized)) return 'image';
    if (CLOUDINARY_VIDEO_MIMES.has(normalized)) return 'video';
    if (CLOUDINARY_RAW_MIMES.has(normalized)) return 'raw';
    return null;
  }

  return null;
}

export interface ValidateCloudinaryUploadInput {
  scope: CloudinaryMediaScope;
  mimeType: string;
  fileName?: string;
  sizeBytes: number;
}

export interface ValidateCloudinaryUploadResult {
  valid: boolean;
  errorCode?: 'UNSUPPORTED_MIME' | 'FILE_TOO_LARGE' | 'INVALID_SIZE' | 'INVALID_SCOPE';
  reason?: string;
  resourceType?: CloudinaryResourceType;
  maxSizeBytes?: number;
}

export function validateCloudinaryUploadRequest(
  input: ValidateCloudinaryUploadInput,
): ValidateCloudinaryUploadResult {
  if (!isValidCloudinaryScope(input.scope)) {
    return {
      valid: false,
      errorCode: 'INVALID_SCOPE',
      reason: 'Unsupported media upload scope.',
    };
  }

  const size = Number(input.sizeBytes);
  if (!Number.isFinite(size) || size <= 0) {
    return {
      valid: false,
      errorCode: 'INVALID_SIZE',
      reason: 'File size must be a positive number.',
    };
  }

  const resourceType = resolveCloudinaryResourceType(input.scope, input.mimeType, input.fileName);
  if (!resourceType) {
    return {
      valid: false,
      errorCode: 'UNSUPPORTED_MIME',
      reason: `Unsupported file type "${input.mimeType || 'unknown'}" for ${input.scope}.`,
    };
  }

  let maxSizeBytes = CLOUDINARY_SCOPE_MAX_BYTES[input.scope];
  if (input.scope === 'social_status' && resourceType === 'image') {
    maxSizeBytes = 10 * 1024 * 1024;
  } else if (input.scope === 'chat_media') {
    maxSizeBytes =
      resourceType === 'video'
        ? 40 * 1024 * 1024
        : 10 * 1024 * 1024;
  }

  if (size > maxSizeBytes) {
    const maxMb = Math.round((maxSizeBytes / (1024 * 1024)) * 10) / 10;
    return {
      valid: false,
      errorCode: 'FILE_TOO_LARGE',
      reason: `File exceeds maximum allowed size of ${maxMb} MB.`,
      resourceType,
      maxSizeBytes,
    };
  }

  return {
    valid: true,
    resourceType,
    maxSizeBytes,
  };
}

export function buildCloudinaryAssetFolder(
  baseFolder: string,
  scope: CloudinaryMediaScope,
  uid: string,
  businessId?: string,
): string {
  const root = sanitizeCloudinarySegment(baseFolder || 'nexoramax', 'nexoramax', 32);
  const safeUid = sanitizeCloudinarySegment(uid, 'user', 64);
  const safeBiz = businessId ? sanitizeCloudinarySegment(businessId, 'biz', 64) : '';

  switch (scope) {
    case 'profile_avatar':
      return `${root}/users/${safeUid}/avatars`;
    case 'business_logo':
      return `${root}/businesses/${safeBiz || safeUid}/logos`;
    case 'business_cover':
      return `${root}/businesses/${safeBiz || safeUid}/covers`;
    case 'business_document':
      return `${root}/businesses/${safeBiz || safeUid}/documents`;
    case 'marketplace_image':
    case 'marketplace_video':
      return `${root}/marketplace/${safeUid}/${safeBiz || safeUid}`;
    case 'social_status':
      return `${root}/social/${safeUid}/statuses`;
    case 'social_poster':
      return `${root}/social/${safeUid}/posters`;
    case 'chat_media':
      return `${root}/messaging/${safeUid}`;
    case 'social_post_video':
    case 'social_post_image':
    default:
      return `${root}/social/${safeUid}/posts`;
  }
}

export function buildCloudinaryCanonicalString(
  params: Record<string, string | number | boolean | undefined | null>,
): string {
  const excluded = new Set(['file', 'api_key', 'resource_type', 'signature', 'cloud_name']);
  const entries: Array<[string, string]> = [];
  for (const [key, raw] of Object.entries(params)) {
    if (excluded.has(key)) continue;
    if (raw === undefined || raw === null) continue;
    const value = String(raw).trim();
    if (!value) continue;
    entries.push([key, value]);
  }
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return entries.map(([k, v]) => `${k}=${v}`).join('&');
}

export function toCloudinaryAssetDocId(publicId: string): string {
  const normalized = String(publicId || '')
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .replace(/\//g, '__')
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!normalized) return '';
  if (normalized.length <= 128) return normalized;
  return normalized.slice(normalized.length - 128);
}

export function isCloudinaryUrl(url: string): boolean {
  const raw = String(url || '').trim();
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'res.cloudinary.com' || parsed.hostname.endsWith('.cloudinary.com'))
    );
  } catch {
    return false;
  }
}

export interface ParsedCloudinaryUrlInfo {
  cloudName: string;
  resourceType: CloudinaryResourceType;
  publicId: string;
  assetId: string;
}

export function parseCloudinaryUrlInfo(url: string): ParsedCloudinaryUrlInfo | null {
  if (!isCloudinaryUrl(url)) return null;
  try {
    const parsed = new URL(url.trim());
    // Format: /<cloudName>/<resourceType>/upload/(transformations/)?(v1234/)?<publicId>(.ext)?
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length < 4) return null;

    const cloudName = segments[0];
    const rtRaw = segments[1];
    const resourceType: CloudinaryResourceType =
      rtRaw === 'video' ? 'video' : rtRaw === 'raw' ? 'raw' : 'image';

    const uploadIdx = segments.indexOf('upload');
    if (uploadIdx < 1 || uploadIdx + 1 >= segments.length) return null;

    let rest = segments.slice(uploadIdx + 1);
    // Drop optional signature or version segment (v1234567890) and transformation segments before version
    const versionIdx = rest.findIndex((seg) => /^v\d+$/.test(seg));
    if (versionIdx >= 0) {
      rest = rest.slice(versionIdx + 1);
    } else if (rest.length > 1 && rest[0].includes(',')) {
      rest = rest.slice(1);
    }

    if (rest.length === 0) return null;
    const joined = rest.join('/');
    // Strip extension on the final segment for image/video, preserve clean public_id
    const lastSlash = joined.lastIndexOf('/');
    const dir = lastSlash >= 0 ? joined.slice(0, lastSlash + 1) : '';
    const last = lastSlash >= 0 ? joined.slice(lastSlash + 1) : joined;
    const publicId =
      resourceType === 'raw' ? `${dir}${last}` : `${dir}${last.replace(/\.[a-zA-Z0-9]{1,8}$/, '')}`;

    const decodedPublicId = decodeURIComponent(publicId);
    const assetId = toCloudinaryAssetDocId(decodedPublicId);
    if (!decodedPublicId || !assetId) return null;

    return {
      cloudName,
      resourceType,
      publicId: decodedPublicId,
      assetId,
    };
  } catch {
    return null;
  }
}
