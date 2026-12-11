import type {
  SocialBusinessProfile,
  SocialPost,
  SocialPostType,
  SocialProductItem,
  SocialStatus,
  SupportedCurrency,
} from '../src/types/domain.js';

export const SOCIAL_MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB pre-optimization source limit
export const SOCIAL_MAX_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB final upload limit
export const SOCIAL_MAX_RAW_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB raw camera input limit before compression
export const SOCIAL_MAX_VIDEO_DURATION_SEC = 90; // Short-form vertical commerce video cap
export const SOCIAL_MAX_PRODUCTS_PER_POST = 10;
export const SOCIAL_STATUS_TTL_HOURS = 24;

export const ALLOWED_SOCIAL_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;

export const ALLOWED_SOCIAL_VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
] as const;

export const SOCIAL_CATEGORIES = [
  'Retail',
  'Wholesale',
  'Agriculture',
  'Fashion & Apparel',
  'Electronics',
  'Food & Beverage',
  'Health & Beauty',
  'Home & Living',
  'Logistics & Transport',
  'Construction & Hardware',
  'Services',
] as const;

export type SocialCategory = (typeof SOCIAL_CATEGORIES)[number];

export interface FileValidationResult {
  valid: boolean;
  errorCode?:
    | 'empty_file'
    | 'invalid_mime'
    | 'file_too_large'
    | 'duration_exceeded';
  message?: string;
}

export function normalizeImageMimeType(fileName?: string, mimeType?: string): string {
  const cleanMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (cleanMime === 'image/jpg') return 'image/jpeg';
  if ((ALLOWED_SOCIAL_IMAGE_MIME_TYPES as readonly string[]).includes(cleanMime)) {
    return cleanMime;
  }
  if (!cleanMime || cleanMime === 'application/octet-stream') {
    const ext = (fileName || '').split('.').pop()?.trim().toLowerCase();
    if (ext === 'jpg' || ext === 'jpeg' || ext === 'jfif') return 'image/jpeg';
    if (ext === 'png') return 'image/png';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'gif') return 'image/gif';
  }
  return cleanMime;
}

export function normalizeVideoMimeType(fileName?: string, mimeType?: string): string {
  const cleanMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (cleanMime === 'video/x-m4v') return 'video/mp4';
  if ((ALLOWED_SOCIAL_VIDEO_MIME_TYPES as readonly string[]).includes(cleanMime)) {
    return cleanMime;
  }
  // Android gallery pickers sometimes omit MIME or use generic octet-stream for valid MP4/MOV/WebM clips
  if (!cleanMime || cleanMime === 'application/octet-stream') {
    const ext = (fileName || '').split('.').pop()?.trim().toLowerCase();
    if (ext === 'mp4' || ext === 'm4v') return 'video/mp4';
    if (ext === 'webm') return 'video/webm';
    if (ext === 'mov') return 'video/quicktime';
  }
  return cleanMime;
}

export function validateSocialImageFile(file: {
  size: number;
  type: string;
  name?: string;
}): FileValidationResult {
  if (!file || file.size <= 0) {
    return { valid: false, errorCode: 'empty_file', message: 'Image file is empty.' };
  }
  const normalizedType = normalizeImageMimeType(file.name, file.type);
  if (!(ALLOWED_SOCIAL_IMAGE_MIME_TYPES as readonly string[]).includes(normalizedType)) {
    return {
      valid: false,
      errorCode: 'invalid_mime',
      message: 'Only JPEG, PNG, WebP, or GIF images are allowed.',
    };
  }
  if (file.size > SOCIAL_MAX_IMAGE_BYTES) {
    return {
      valid: false,
      errorCode: 'file_too_large',
      message: `Image must be smaller than ${Math.round(SOCIAL_MAX_IMAGE_BYTES / (1024 * 1024))} MB.`,
    };
  }
  return { valid: true };
}

export function validateSocialVideoFile(
  file: { size: number; type: string; name?: string },
  durationSec?: number,
  options?: { maxBytes?: number },
): FileValidationResult {
  if (!file || file.size <= 0) {
    return { valid: false, errorCode: 'empty_file', message: 'Video file is empty.' };
  }
  const normalizedType = normalizeVideoMimeType(file.name, file.type);
  if (!(ALLOWED_SOCIAL_VIDEO_MIME_TYPES as readonly string[]).includes(normalizedType)) {
    return {
      valid: false,
      errorCode: 'invalid_mime',
      message: 'Only MP4, WebM, or MOV short videos are supported.',
    };
  }
  const maxBytes = options?.maxBytes ?? SOCIAL_MAX_VIDEO_BYTES;
  if (file.size > maxBytes) {
    return {
      valid: false,
      errorCode: 'file_too_large',
      message: `Video exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
    };
  }
  if (
    typeof durationSec === 'number' &&
    Number.isFinite(durationSec) &&
    durationSec > SOCIAL_MAX_VIDEO_DURATION_SEC
  ) {
    return {
      valid: false,
      errorCode: 'duration_exceeded',
      message: `Short videos must be ${SOCIAL_MAX_VIDEO_DURATION_SEC} seconds or less.`,
    };
  }
  return { valid: true };
}

export function validateRawSocialVideoFile(
  file: { size: number; type: string; name?: string },
  durationSec?: number,
): FileValidationResult {
  return validateSocialVideoFile(file, durationSec, { maxBytes: SOCIAL_MAX_RAW_VIDEO_BYTES });
}

export interface VideoCompressionDecision {
  shouldCompress: boolean;
  reason:
    | 'already_optimized'
    | 'oversize_file'
    | 'high_resolution'
    | 'high_bitrate'
    | 'container_transcode';
  targetMaxShortSide: number;
  targetVideoBitrateBps: number;
  targetAudioBitrateBps: number;
  targetFps: number;
  estimatedSourceBitrateBps: number;
  targetWidth: number;
  targetHeight: number;
}

export function computeScaledVideoDimensions(
  width: number,
  height: number,
  maxShortSide: number = 720,
): { width: number; height: number } {
  const safeW = Math.max(2, Math.round(width || 720));
  const safeH = Math.max(2, Math.round(height || 1280));
  const shortSide = Math.min(safeW, safeH);
  const longSide = Math.max(safeW, safeH);
  const maxLongSide = Math.round((maxShortSide * 16) / 9);
  const scale = Math.min(1, maxShortSide / shortSide, maxLongSide / longSide);
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return {
    width: even(safeW * scale),
    height: even(safeH * scale),
  };
}

export function decideVideoCompressionStrategy(params: {
  sizeBytes: number;
  width: number;
  height: number;
  durationSec: number;
  mimeType: string;
  lowBandwidth?: boolean;
}): VideoCompressionDecision {
  const duration = Math.max(1, Number.isFinite(params.durationSec) ? params.durationSec : 1);
  const estimatedSourceBitrateBps = Math.round((params.sizeBytes * 8) / duration);
  const shortSide = Math.min(params.width || 720, params.height || 1280);
  const longSide = Math.max(params.width || 720, params.height || 1280);
  const normalizedMime = (params.mimeType || '').toLowerCase();
  const isQuickTime = normalizedMime === 'video/quicktime';

  const targetMaxShortSide = params.lowBandwidth ? 540 : 720;
  // Cap bitrate cleanly so 90s videos stay comfortably under 15 MB even at max duration
  const durationAwareMaxBps = Math.min(
    params.lowBandwidth ? 850_000 : 1_350_000,
    Math.max(450_000, Math.floor(((18 * 1024 * 1024 * 8) / duration) * 0.85)),
  );
  const targetAudioBitrateBps = params.lowBandwidth ? 64_000 : 96_000;
  const targetFps = params.lowBandwidth ? 24 : 30;
  const scaled = computeScaledVideoDimensions(params.width, params.height, targetMaxShortSide);

  let reason: VideoCompressionDecision['reason'] = 'already_optimized';
  let shouldCompress = false;

  if (params.sizeBytes > SOCIAL_MAX_VIDEO_BYTES) {
    shouldCompress = true;
    reason = 'oversize_file';
  } else if (isQuickTime) {
    shouldCompress = true;
    reason = 'container_transcode';
  } else if (shortSide > 720 || longSide > 1280) {
    shouldCompress = true;
    reason = 'high_resolution';
  } else if (params.sizeBytes > 3.5 * 1024 * 1024 && estimatedSourceBitrateBps > 1_750_000) {
    shouldCompress = true;
    reason = 'high_bitrate';
  } else if (params.lowBandwidth && params.sizeBytes > 8 * 1024 * 1024) {
    shouldCompress = true;
    reason = 'high_bitrate';
  }

  return {
    shouldCompress,
    reason,
    targetMaxShortSide,
    targetVideoBitrateBps: durationAwareMaxBps,
    targetAudioBitrateBps,
    targetFps,
    estimatedSourceBitrateBps,
    targetWidth: scaled.width,
    targetHeight: scaled.height,
  };
}

export function computeUploadEtaSeconds(
  bytesTransferred: number,
  totalBytes: number,
  bytesPerSecond: number,
): number | null {
  if (
    !Number.isFinite(bytesTransferred) ||
    !Number.isFinite(totalBytes) ||
    !Number.isFinite(bytesPerSecond) ||
    totalBytes <= 0 ||
    bytesTransferred >= totalBytes ||
    bytesPerSecond <= 512
  ) {
    return null;
  }
  const remainingBytes = totalBytes - bytesTransferred;
  return Math.max(1, Math.ceil(remainingBytes / bytesPerSecond));
}

export function formatEtaRemaining(seconds: number | null | undefined): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }
  if (seconds < 60) return `~${Math.round(seconds)}s left`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return secs > 0 ? `~${mins}m ${secs}s left` : `~${mins}m left`;
}

export function buildSocialUploadFingerprint(params: {
  uid: string;
  businessId: string;
  postType: string;
  caption: string;
  fileName?: string;
  fileSize?: number;
  fileLastModified?: number;
}): string {
  const parts = [
    params.uid,
    params.businessId,
    params.postType,
    params.caption.trim().toLowerCase().slice(0, 80),
    params.fileName || '',
    String(params.fileSize || 0),
    String(params.fileLastModified || 0),
  ];
  return parts.join('::');
}

/**
 * Ensures external/media URLs only use safe https/http protocols (prevents javascript: or data: XSS).
 */
export function isSafeHttpUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizePublicText(text: string | undefined | null, maxLen: number): string {
  const clean = String(text || '')
    .replace(/\u0000/g, '')
    .trim();
  return clean.slice(0, maxLen);
}

/**
 * Computes timestamp in milliseconds from Firestore Timestamp, Date, ISO string, or number.
 */
export function toEpochMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : 0;
  }
  if (value && typeof value === 'object') {
    const rec = value as { toMillis?: () => number; seconds?: number };
    if (typeof rec.toMillis === 'function') {
      return rec.toMillis();
    }
    if (typeof rec.seconds === 'number') {
      return rec.seconds * 1000;
    }
  }
  return 0;
}

export function compute24HourExpiryIso(nowMs: number = Date.now()): string {
  return new Date(nowMs + SOCIAL_STATUS_TTL_HOURS * 60 * 60 * 1000).toISOString();
}

export function isStatusActive(status: SocialStatus, nowMs: number = Date.now()): boolean {
  if (status.moderationStatus && status.moderationStatus !== 'active') return false;
  if (!status.expiresAtIso) return true;
  const expiresMs = Date.parse(status.expiresAtIso);
  if (!Number.isFinite(expiresMs)) return true;
  return expiresMs > nowMs;
}

export function computeSocialPostEngagementScore(
  post: Pick<
    SocialPost,
    'likesCount' | 'commentsCount' | 'savesCount' | 'sharesCount' | 'viewsCount' | 'createdAt'
  >,
  nowMs: number = Date.now(),
): number {
  const baseEngagement =
    Math.max(0, post.likesCount || 0) * 3 +
    Math.max(0, post.commentsCount || 0) * 4 +
    Math.max(0, post.savesCount || 0) * 5 +
    Math.max(0, post.sharesCount || 0) * 4 +
    Math.min(500, Math.max(0, post.viewsCount || 0)) * 0.1;

  const createdMs = toEpochMs(post.createdAt);
  const ageHours = createdMs > 0 ? Math.max(0, (nowMs - createdMs) / 3_600_000) : 24;
  // Mild time decay so recent active commerce posts surface naturally without zeroing classics
  const decayFactor = 1 / Math.pow(1 + ageHours / 48, 0.45);
  return Number((baseEngagement * decayFactor).toFixed(2));
}

export interface TrendingProductEntry {
  postId: string;
  businessId: string;
  businessName: string;
  businessVerified: boolean;
  location: string;
  country: string;
  product: SocialProductItem;
  engagementScore: number;
  likesCount: number;
  commentsCount: number;
  savesCount: number;
  viewsCount: number;
  postType: SocialPostType;
  createdAtMs: number;
}

/**
 * Extracts and ranks trending products purely from real Firestore post engagement metrics.
 */
export function extractTrendingProducts(
  posts: SocialPost[],
  blockedOwnerIds: Set<string> = new Set(),
  nowMs: number = Date.now(),
  limitCount: number = 12,
): TrendingProductEntry[] {
  const entries: TrendingProductEntry[] = [];

  for (const post of posts) {
    if (post.moderationStatus !== 'active') continue;
    if (post.visibility !== 'public') continue;
    if (blockedOwnerIds.has(post.ownerId)) continue;
    if (!Array.isArray(post.products) || post.products.length === 0) continue;

    const score = computeSocialPostEngagementScore(post, nowMs);
    const createdAtMs = toEpochMs(post.createdAt);

    for (const product of post.products) {
      if (!product.name) continue;
      entries.push({
        postId: post.id,
        businessId: post.businessId,
        businessName: post.businessName,
        businessVerified: Boolean(post.businessVerified),
        location: product.location || post.location,
        country: post.country,
        product,
        engagementScore: score,
        likesCount: post.likesCount || 0,
        commentsCount: post.commentsCount || 0,
        savesCount: post.savesCount || 0,
        viewsCount: post.viewsCount || 0,
        postType: post.type,
        createdAtMs,
      });
    }
  }

  return entries
    .sort((a, b) => {
      if (b.engagementScore !== a.engagementScore) {
        return b.engagementScore - a.engagementScore;
      }
      return b.createdAtMs - a.createdAtMs;
    })
    .slice(0, limitCount);
}

export interface SocialFeedFilterOptions {
  feedTab: 'discover' | 'following' | 'saved' | 'videos';
  searchQuery: string;
  category: string;
  locationFilter: string;
  followedBusinessIds: Set<string>;
  savedPostIds: Set<string>;
  blockedOwnerIds: Set<string>;
  currentUid?: string;
}

export function filterSocialPosts(
  posts: SocialPost[],
  opts: SocialFeedFilterOptions,
): SocialPost[] {
  const q = opts.searchQuery.trim().toLowerCase();
  const cat = opts.category.trim().toLowerCase();
  const loc = opts.locationFilter.trim().toLowerCase();

  return posts.filter((post) => {
    if (post.moderationStatus !== 'active') return false;
    if (opts.blockedOwnerIds.has(post.ownerId)) return false;

    const isOwnPost = Boolean(opts.currentUid && post.ownerId === opts.currentUid);
    const isFollowed = opts.followedBusinessIds.has(post.businessId);

    if (post.visibility === 'followers' && !isOwnPost && !isFollowed) {
      return false;
    }

    if (opts.feedTab === 'following' && !isFollowed && !isOwnPost) {
      return false;
    }
    if (opts.feedTab === 'saved' && !opts.savedPostIds.has(post.id)) {
      return false;
    }
    if (opts.feedTab === 'videos' && post.type !== 'video') {
      return false;
    }

    if (cat && cat !== 'all') {
      const postCatMatch = post.category.toLowerCase() === cat;
      const productCatMatch = post.products.some((p) => p.category.toLowerCase() === cat);
      if (!postCatMatch && !productCatMatch) return false;
    }

    if (loc && loc !== 'all') {
      const postLoc = `${post.location} ${post.country}`.toLowerCase();
      const prodLoc = post.products.some((p) => p.location.toLowerCase().includes(loc));
      if (!postLoc.includes(loc) && !prodLoc) return false;
    }

    if (q) {
      const inCaption =
        post.caption.toLowerCase().includes(q) ||
        (post.description || '').toLowerCase().includes(q) ||
        post.businessName.toLowerCase().includes(q) ||
        post.category.toLowerCase().includes(q) ||
        post.location.toLowerCase().includes(q) ||
        post.country.toLowerCase().includes(q);
      const inProducts = post.products.some(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.location.toLowerCase().includes(q),
      );
      if (!inCaption && !inProducts) return false;
    }

    return true;
  });
}

export function filterSocialBusinesses(
  profiles: SocialBusinessProfile[],
  searchQuery: string,
  category: string,
  locationFilter: string,
  blockedOwnerIds: Set<string> = new Set(),
): SocialBusinessProfile[] {
  const q = searchQuery.trim().toLowerCase();
  const cat = category.trim().toLowerCase();
  const loc = locationFilter.trim().toLowerCase();

  return profiles.filter((b) => {
    if (blockedOwnerIds.has(b.ownerId)) return false;
    if (cat && cat !== 'all' && b.category.toLowerCase() !== cat) return false;
    if (
      loc &&
      loc !== 'all' &&
      !`${b.location} ${b.country}`.toLowerCase().includes(loc)
    ) {
      return false;
    }
    if (!q) return true;
    return (
      b.businessName.toLowerCase().includes(q) ||
      b.bio.toLowerCase().includes(q) ||
      b.category.toLowerCase().includes(q) ||
      b.location.toLowerCase().includes(q) ||
      b.country.toLowerCase().includes(q)
    );
  });
}

export function buildSocialShareUrl(
  origin: string,
  params: { postId?: string; businessId?: string },
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  if (params.postId) {
    return `${cleanOrigin}/social?post=${encodeURIComponent(params.postId)}`;
  }
  if (params.businessId) {
    return `${cleanOrigin}/social?biz=${encodeURIComponent(params.businessId)}`;
  }
  return `${cleanOrigin}/social`;
}

export function formatVideoDuration(seconds: number | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return '0:00';
  }
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatMoneyCompact(amount: number, currency: SupportedCurrency): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: currency === 'TZS' || currency === 'UGX' || currency === 'JPY' ? 0 : 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
}
