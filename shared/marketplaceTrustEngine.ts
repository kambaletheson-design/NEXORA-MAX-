// ---------------------------------------------------------------------------
// NEXORA MARKET — International Buyer & Seller Trust Engine (Pure Shared Logic)
// ---------------------------------------------------------------------------

export type VerificationEntityType = 'individual' | 'business';
export type VerificationStatus = 'pending' | 'verified' | 'rejected' | 'expired';
export type VerificationDocumentType =
  | 'national_id'
  | 'passport'
  | 'business_registration'
  | 'tax_certificate'
  | 'trade_license'
  | 'address_proof';

export const VERIFICATION_MAX_DOC_BYTES = 10 * 1024 * 1024; // 10 MB
export const VERIFICATION_MAX_DOCUMENTS = 5;

export const ALLOWED_VERIFICATION_MIME_TYPES = new Set<string>([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

export const ALLOWED_VERIFICATION_EXTENSIONS = new Set<string>([
  'pdf',
  'jpg',
  'jpeg',
  'png',
  'webp',
]);

export type TrustReportTargetType = 'seller' | 'product' | 'account' | 'review';
export type TrustReportCategory =
  | 'suspected_fraud'
  | 'counterfeit_goods'
  | 'misleading_description'
  | 'suspicious_behavior'
  | 'harassment'
  | 'fake_review'
  | 'other';

export type TrustReportStatus =
  | 'open'
  | 'investigating'
  | 'resolved'
  | 'dismissed'
  | 'appealed';

export type TrustModerationAction =
  | 'none'
  | 'warning'
  | 'listing_hidden'
  | 'review_hidden'
  | 'verification_revoked'
  | 'temporary_suspension';

export type TrustAppealStatus = 'submitted' | 'under_review' | 'upheld' | 'overturned';

export interface VerificationDocValidationInput {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface VerificationDocValidationResult {
  valid: boolean;
  error?: string;
  sanitizedFileName: string;
}

export function sanitizeVerificationFileName(rawName: string): string {
  const base = (rawName || '').split(/[\\/]/).pop() || '';
  return base
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .slice(0, 120);
}

export function validateVerificationDocumentUpload(
  input: VerificationDocValidationInput,
): VerificationDocValidationResult {
  const sanitized = sanitizeVerificationFileName(input.fileName);
  if (!sanitized || sanitized.includes('..') || sanitized.length < 3) {
    return {
      valid: false,
      error: 'Invalid document filename.',
      sanitizedFileName: '',
    };
  }
  const ext = (sanitized.split('.').pop() || '').toLowerCase();
  if (!ALLOWED_VERIFICATION_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      error: 'Allowed formats: PDF, JPG, PNG, or WEBP.',
      sanitizedFileName: sanitized,
    };
  }
  const mime = (input.mimeType || '').trim().toLowerCase();
  if (!ALLOWED_VERIFICATION_MIME_TYPES.has(mime)) {
    return {
      valid: false,
      error: 'Unsupported document content type.',
      sanitizedFileName: sanitized,
    };
  }
  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
    return {
      valid: false,
      error: 'Document file is empty.',
      sanitizedFileName: sanitized,
    };
  }
  if (input.sizeBytes > VERIFICATION_MAX_DOC_BYTES) {
    return {
      valid: false,
      error: 'Each verification document must be 10 MB or smaller.',
      sanitizedFileName: sanitized,
    };
  }
  return { valid: true, sanitizedFileName: sanitized };
}

export function isValidInternationalPhone(raw: string): boolean {
  const cleaned = (raw || '').trim().replace(/[\s\-()]/g, '');
  return /^\+[1-9][0-9]{6,14}$/.test(cleaned);
}

export interface VerificationRequestInput {
  entityType: VerificationEntityType;
  legalName: string;
  country: string;
  city?: string;
  phone: string;
  registrationNumber?: string;
  taxId?: string;
  documentCount: number;
}

export function validateVerificationRequestInput(
  input: VerificationRequestInput,
): { valid: boolean; error?: string } {
  if (input.entityType !== 'individual' && input.entityType !== 'business') {
    return { valid: false, error: 'Select individual or registered business.' };
  }
  const legal = (input.legalName || '').trim();
  if (legal.length < 2 || legal.length > 160) {
    return { valid: false, error: 'Legal name must be between 2 and 160 characters.' };
  }
  if ((input.country || '').trim().length < 2) {
    return { valid: false, error: 'Select the country of registration or residence.' };
  }
  if (!isValidInternationalPhone(input.phone)) {
    return {
      valid: false,
      error: 'Enter a valid international phone number (e.g. +255712345678).',
    };
  }
  if (input.entityType === 'business' && (input.registrationNumber || '').trim().length < 2) {
    return {
      valid: false,
      error: 'Registered businesses must provide a registration or license number.',
    };
  }
  if (input.documentCount < 1) {
    return {
      valid: false,
      error: 'Attach at least one supporting verification document.',
    };
  }
  if (input.documentCount > VERIFICATION_MAX_DOCUMENTS) {
    return {
      valid: false,
      error: `Attach at most ${VERIFICATION_MAX_DOCUMENTS} documents per request.`,
    };
  }
  return { valid: true };
}

export function isVerificationExpired(expiresAtIso?: string, nowMs = Date.now()): boolean {
  if (!expiresAtIso) return false;
  const parsed = Date.parse(expiresAtIso);
  if (!Number.isFinite(parsed)) return false;
  return parsed <= nowMs;
}

export function resolvePublicTrustBadgeState(
  badge: { status?: VerificationStatus; expiresAtIso?: string; entityType?: VerificationEntityType } | null | undefined,
  nowMs = Date.now(),
): 'verified' | 'expired' | 'unverified' {
  if (!badge || badge.status !== 'verified') {
    if (badge?.status === 'expired') return 'expired';
    return 'unverified';
  }
  if (badge.expiresAtIso && isVerificationExpired(badge.expiresAtIso, nowMs)) {
    return 'expired';
  }
  return 'verified';
}

export function buildWishlistDocId(userId: string, listingId: string): string {
  const u = (userId || '').trim();
  const l = (listingId || '').trim();
  if (!u || !l) throw new Error('User ID and listing ID are required.');
  return `${u}__${l}`;
}

export function buildProductReviewId(listingId: string, reviewerUid: string): string {
  const l = (listingId || '').trim();
  const r = (reviewerUid || '').trim();
  if (!l || !r) throw new Error('Listing ID and reviewer UID are required.');
  return `${l}_${r}`;
}

export interface ReviewEligibilityResult {
  canReview: boolean;
  verifiedPurchase: boolean;
  reason?: string;
}

export function evaluateProductReviewEligibility(params: {
  buyerUid?: string | null;
  sellerOwnerId?: string | null;
  existingReviewId?: string | null;
  completedOrderId?: string | null;
}): ReviewEligibilityResult {
  const buyer = (params.buyerUid || '').trim();
  if (!buyer) {
    return { canReview: false, verifiedPurchase: false, reason: 'auth_required' };
  }
  if (params.sellerOwnerId && buyer === params.sellerOwnerId) {
    return { canReview: false, verifiedPurchase: false, reason: 'self_review_forbidden' };
  }
  const hasOrder = Boolean(params.completedOrderId && params.completedOrderId.trim().length > 0);
  return {
    canReview: true,
    verifiedPurchase: hasOrder,
    reason: params.existingReviewId ? 'update_existing' : undefined,
  };
}

export interface GenuineReviewStats {
  avgRating: number;
  reviewCount: number;
  verifiedPurchaseCount: number;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
}

export function computeGenuineReviewStats(
  reviews: Array<{ rating: number; verifiedPurchase?: boolean; moderationStatus?: string }>,
): GenuineReviewStats {
  const distribution: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  let count = 0;
  let verifiedCount = 0;
  for (const r of reviews) {
    if (r.moderationStatus === 'hidden') continue;
    const star = Math.min(5, Math.max(1, Math.round(r.rating))) as 1 | 2 | 3 | 4 | 5;
    if (!Number.isFinite(star)) continue;
    distribution[star] += 1;
    sum += star;
    count += 1;
    if (r.verifiedPurchase) verifiedCount += 1;
  }
  return {
    avgRating: count > 0 ? Math.round((sum / count) * 10) / 10 : 0,
    reviewCount: count,
    verifiedPurchaseCount: verifiedCount,
    distribution,
  };
}

function toMs(val: unknown): number | null {
  if (!val) return null;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof val === 'object' && val !== null) {
    const rec = val as { toMillis?: () => number; seconds?: number };
    if (typeof rec.toMillis === 'function') {
      const m = rec.toMillis();
      return Number.isFinite(m) ? m : null;
    }
    if (typeof rec.seconds === 'number' && Number.isFinite(rec.seconds)) {
      return rec.seconds * 1000;
    }
  }
  return null;
}

export function formatHonestAccountAge(
  createdAt: unknown,
  language: 'en' | 'sw' | 'fr' | string = 'en',
  nowMs = Date.now(),
): string | null {
  const createdMs = toMs(createdAt);
  if (createdMs === null || createdMs > nowMs + 60_000) return null;
  const diffDays = Math.max(0, Math.floor((nowMs - createdMs) / (24 * 60 * 60 * 1000)));
  const year = new Date(createdMs).getUTCFullYear();
  const lang = (language || 'en').slice(0, 2);

  if (diffDays >= 365) {
    const yrs = Math.floor(diffDays / 365);
    if (lang === 'sw') return `Mwanachama tangu ${year} · miaka ${yrs}`;
    if (lang === 'fr') return `Membre depuis ${year} · ${yrs} an${yrs > 1 ? 's' : ''}`;
    return `Member since ${year} · ${yrs} yr${yrs > 1 ? 's' : ''}`;
  }
  if (diffDays >= 30) {
    const mos = Math.floor(diffDays / 30);
    if (lang === 'sw') return `Mwanachama tangu ${year} · miezi ${mos}`;
    if (lang === 'fr') return `Membre depuis ${year} · ${mos} mois`;
    return `Member since ${year} · ${mos} mo`;
  }
  if (lang === 'sw') return `Akaunti mpya · siku ${diffDays}`;
  if (lang === 'fr') return `Nouveau compte · ${diffDays} j`;
  return `New account · ${diffDays}d`;
}

export function canAutoBanFromUnverifiedReport(): false {
  // Policy invariant: unverified reports must NEVER trigger automatic bans or accusations.
  return false;
}

export function isAllowedModerationTransition(
  currentStatus: TrustReportStatus,
  nextStatus: TrustReportStatus,
): boolean {
  if (currentStatus === nextStatus) return true;
  if (currentStatus === 'open') {
    return nextStatus === 'investigating' || nextStatus === 'resolved' || nextStatus === 'dismissed';
  }
  if (currentStatus === 'investigating') {
    return nextStatus === 'resolved' || nextStatus === 'dismissed';
  }
  if (currentStatus === 'resolved' || currentStatus === 'dismissed') {
    return nextStatus === 'appealed' || nextStatus === 'investigating';
  }
  if (currentStatus === 'appealed') {
    return nextStatus === 'investigating' || nextStatus === 'resolved' || nextStatus === 'dismissed';
  }
  return false;
}
