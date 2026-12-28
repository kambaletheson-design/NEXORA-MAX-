export interface MarketplaceCategorySeed {
  id: string;
  name: string;
  slug: string;
  description: string;
  active: boolean;
  sortOrder: number;
}

export const DEFAULT_MARKETPLACE_CATEGORIES: MarketplaceCategorySeed[] = [
  { id: 'agriculture', name: 'Agriculture', slug: 'agriculture', description: 'Crops, grains, seeds, produce, and farm inputs.', active: true, sortOrder: 1 },
  { id: 'food-and-beverages', name: 'Food and Beverages', slug: 'food-and-beverages', description: 'Packaged foods, drinks, spices, dairy, and wholesale groceries.', active: true, sortOrder: 2 },
  { id: 'electronics', name: 'Electronics', slug: 'electronics', description: 'Phones, appliances, solar kits, computers, and accessories.', active: true, sortOrder: 3 },
  { id: 'clothing-and-fashion', name: 'Clothing and Fashion', slug: 'clothing-and-fashion', description: 'Apparel, footwear, textiles, bags, and wholesale fashion.', active: true, sortOrder: 4 },
  { id: 'construction-materials', name: 'Construction Materials', slug: 'construction-materials', description: 'Cement, steel, timber, tiles, plumbing, and hardware.', active: true, sortOrder: 5 },
  { id: 'vehicles-and-spare-parts', name: 'Vehicles and Spare Parts', slug: 'vehicles-and-spare-parts', description: 'Vehicles, motorcycles, tyres, batteries, and spare parts.', active: true, sortOrder: 6 },
  { id: 'machinery-and-equipment', name: 'Machinery and Equipment', slug: 'machinery-and-equipment', description: 'Industrial machines, generators, pumps, and commercial tools.', active: true, sortOrder: 7 },
  { id: 'furniture', name: 'Furniture', slug: 'furniture', description: 'Home, office, hospitality, and custom commercial furniture.', active: true, sortOrder: 8 },
  { id: 'general-products', name: 'General Products', slug: 'general-products', description: 'Everyday wholesale goods, packaging, and other supplies.', active: true, sortOrder: 9 },
];

export const MARKETPLACE_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MARKETPLACE_MAX_VIDEO_BYTES = 25 * 1024 * 1024;
export const MARKETPLACE_MAX_LISTING_IMAGES = 6;

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const ALLOWED_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

const ALLOWED_IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);
const ALLOWED_VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v']);

export function slugifyCategoryName(name: string): string {
  const cleaned = String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return cleaned || 'category';
}

export interface CategoryLike {
  id: string;
  name: string;
  slug: string;
  description?: string;
  active: boolean;
  sortOrder: number;
}

/**
 * Merges built-in marketplace categories with admin-managed Firestore records.
 * Admin records override defaults with the same id/slug (including deactivating them).
 */
export function mergeMarketplaceCategories(
  defaults: CategoryLike[] = DEFAULT_MARKETPLACE_CATEGORIES,
  adminRecords: CategoryLike[] = [],
): CategoryLike[] {
  const byKey = new Map<string, CategoryLike>();
  for (const d of defaults) {
    byKey.set(d.slug.toLowerCase(), { ...d });
  }
  for (const rec of adminRecords) {
    const key = (rec.slug || rec.id || '').toLowerCase();
    if (!key) continue;
    byKey.set(key, {
      id: rec.id,
      name: rec.name,
      slug: rec.slug || key,
      description: rec.description || '',
      active: rec.active !== false,
      sortOrder: Number.isFinite(rec.sortOrder) ? rec.sortOrder : 99,
    });
  }
  return Array.from(byKey.values()).sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.name.localeCompare(b.name);
  });
}

export interface ListingFilterable {
  id: string;
  businessId: string;
  ownerId?: string;
  title: string;
  description?: string;
  category: string;
  listingType: 'agricultural' | 'wholesale' | 'industrial';
  unitPrice: number;
  availableQty: number;
  sellerName: string;
  originCountry: string;
  city?: string;
  region?: string;
  district?: string;
  sellerRoleType?: string;
  negotiable?: boolean;
  deliveryOptions?: string;
  agriSubcategory?: string;
  currency?: string;
  status: 'active' | 'paused' | 'sold_out';
  availability?: 'in_stock' | 'low_stock' | 'out_of_stock' | 'made_to_order';
  moderationStatus?: 'active' | 'removed';
  avgRating?: number;
  reviewCount?: number;
  createdAt?: unknown;
}

export type MarketplaceSortOption = 'newest' | 'price_asc' | 'price_desc' | 'rating_desc' | 'qty_desc';

export interface MarketplaceFilterParams {
  search?: string;
  category?: string;
  country?: string;
  city?: string;
  region?: string;
  district?: string;
  sellerRoleType?: string;
  negotiable?: 'all' | 'yes' | 'no';
  agriSubcategory?: string;
  currency?: string;
  listingType?: 'all' | 'agricultural' | 'wholesale' | 'industrial';
  availability?: 'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'made_to_order';
  minPrice?: number | null;
  maxPrice?: number | null;
  sort?: MarketplaceSortOption;
  includeInactiveForOwnerId?: string;
}

function toTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof val === 'object' && val !== null) {
    const rec = val as { toMillis?: () => number; seconds?: number };
    if (typeof rec.toMillis === 'function') return rec.toMillis();
    if (typeof rec.seconds === 'number') return rec.seconds * 1000;
  }
  return 0;
}

export function deriveListingAvailability(item: Pick<ListingFilterable, 'availability' | 'availableQty' | 'status'>): 'in_stock' | 'low_stock' | 'out_of_stock' | 'made_to_order' {
  if (item.availability) return item.availability;
  if (item.status === 'sold_out' || item.availableQty <= 0) return 'out_of_stock';
  if (item.availableQty <= 5) return 'low_stock';
  return 'in_stock';
}

export function filterAndSortListings<T extends ListingFilterable>(
  listings: T[],
  params: MarketplaceFilterParams = {},
): T[] {
  const q = (params.search || '').trim().toLowerCase();
  const cat = (params.category || '').trim().toLowerCase();
  const country = (params.country || '').trim().toLowerCase();
  const city = (params.city || '').trim().toLowerCase();
  const currency = (params.currency || '').trim().toUpperCase();
  const minP = typeof params.minPrice === 'number' && Number.isFinite(params.minPrice) ? params.minPrice : null;
  const maxP = typeof params.maxPrice === 'number' && Number.isFinite(params.maxPrice) ? params.maxPrice : null;

  const filtered = listings.filter((item) => {
    if (item.moderationStatus === 'removed') return false;
    const isOwn = Boolean(params.includeInactiveForOwnerId && item.ownerId === params.includeInactiveForOwnerId);
    if (!isOwn && item.status !== 'active') return false;

    if (params.listingType && params.listingType !== 'all' && item.listingType !== params.listingType) {
      return false;
    }

    if (cat && cat !== 'all' && item.category.trim().toLowerCase() !== cat) {
      return false;
    }

    if (country && country !== 'all' && item.originCountry.trim().toLowerCase() !== country) {
      return false;
    }

    if (city && !((item.city || '').toLowerCase().includes(city))) {
      return false;
    }

    if (params.region && params.region.trim()) {
      const reg = params.region.trim().toLowerCase();
      if (!((item.region || item.city || '').toLowerCase().includes(reg))) return false;
    }

    if (params.district && params.district.trim()) {
      const dist = params.district.trim().toLowerCase();
      if (!((item.district || '').toLowerCase().includes(dist))) return false;
    }

    if (params.sellerRoleType && params.sellerRoleType !== 'all') {
      if ((item.sellerRoleType || '') !== params.sellerRoleType) return false;
    }

    if (params.negotiable === 'yes' && !item.negotiable) return false;
    if (params.negotiable === 'no' && item.negotiable) return false;

    if (params.agriSubcategory && params.agriSubcategory !== 'all') {
      if ((item.agriSubcategory || '').toLowerCase() !== params.agriSubcategory.toLowerCase()) {
        return false;
      }
    }

    if (currency && currency !== 'ALL' && (item.currency || '').trim().toUpperCase() !== currency) {
      return false;
    }

    if (params.availability && params.availability !== 'all') {
      if (deriveListingAvailability(item) !== params.availability) return false;
    }

    if (minP !== null && item.unitPrice < minP) return false;
    if (maxP !== null && item.unitPrice > maxP) return false;

    if (q) {
      const haystack = [
        item.title,
        item.description || '',
        item.sellerName,
        item.category,
        item.originCountry,
        item.city || '',
        item.region || '',
        item.district || '',
        item.sellerRoleType || '',
        item.agriSubcategory || '',
        item.listingType,
      ].join(' ').toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  const sort = params.sort || 'newest';
  return [...filtered].sort((a, b) => {
    if (sort === 'price_asc') return a.unitPrice - b.unitPrice;
    if (sort === 'price_desc') return b.unitPrice - a.unitPrice;
    if (sort === 'qty_desc') return b.availableQty - a.availableQty;
    if (sort === 'rating_desc') {
      const ra = a.avgRating || 0;
      const rb = b.avgRating || 0;
      if (rb !== ra) return rb - ra;
      return (b.reviewCount || 0) - (a.reviewCount || 0);
    }
    return toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt);
  });
}

export function computeRecommendedListings<T extends ListingFilterable>(
  listings: T[],
  opts: {
    excludeId?: string;
    preferredCategory?: string;
    preferredCountry?: string;
    limit?: number;
  } = {},
): T[] {
  const limit = Math.max(1, Math.min(opts.limit || 6, 12));
  const prefCat = (opts.preferredCategory || '').trim().toLowerCase();
  const prefCountry = (opts.preferredCountry || '').trim().toLowerCase();

  const candidates = listings.filter((item) => {
    if (item.moderationStatus === 'removed') return false;
    if (item.status !== 'active') return false;
    if (opts.excludeId && item.id === opts.excludeId) return false;
    return true;
  });

  const scored = candidates.map((item) => {
    let score = 0;
    if (prefCat && item.category.trim().toLowerCase() === prefCat) score += 4;
    if (prefCountry && item.originCountry.trim().toLowerCase() === prefCountry) score += 2;
    const avail = deriveListingAvailability(item);
    if (avail === 'in_stock') score += 1.5;
    else if (avail === 'low_stock' || avail === 'made_to_order') score += 0.75;
    if ((item.avgRating || 0) > 0) score += Math.min(2, (item.avgRating || 0) * 0.4);
    if ((item.reviewCount || 0) > 0) score += Math.min(1, (item.reviewCount || 0) * 0.2);
    const ts = toTimestampMs(item.createdAt);
    return { item, score, ts };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.ts - a.ts;
  });

  return scored.slice(0, limit).map((s) => s.item);
}

export interface ReportSignal {
  targetType: string;
  targetId: string;
  status: string;
  reason?: string;
}

export interface SuspiciousListingFlag {
  listingId: string;
  title: string;
  sellerName: string;
  ownerId?: string;
  reasons: string[];
  severity: 'medium' | 'high';
}

export function detectSuspiciousListings(
  listings: ListingFilterable[],
  reports: ReportSignal[],
): SuspiciousListingFlag[] {
  const openReportsByListing = new Map<string, number>();
  const fraudReportsByListing = new Map<string, number>();

  for (const r of reports) {
    if (r.targetType !== 'listing') continue;
    if (r.status === 'dismissed' || r.status === 'resolved') continue;
    openReportsByListing.set(r.targetId, (openReportsByListing.get(r.targetId) || 0) + 1);
    if (r.reason === 'fraud' || r.reason === 'spam') {
      fraudReportsByListing.set(r.targetId, (fraudReportsByListing.get(r.targetId) || 0) + 1);
    }
  }

  const titleCounts = new Map<string, number>();
  for (const l of listings) {
    if (l.moderationStatus === 'removed') continue;
    const key = `${(l.ownerId || '').toLowerCase()}::${l.title.trim().toLowerCase()}`;
    if (key.endsWith('::')) continue;
    titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
  }

  const flags: SuspiciousListingFlag[] = [];
  for (const l of listings) {
    if (l.moderationStatus === 'removed') continue;
    const reasons: string[] = [];
    const openCount = openReportsByListing.get(l.id) || 0;
    const fraudCount = fraudReportsByListing.get(l.id) || 0;

    if (openCount >= 2) reasons.push(`${openCount} open reports`);
    else if (openCount === 1) reasons.push('1 open report');
    if (fraudCount >= 1) reasons.push('Flagged as fraud or spam');
    if (l.unitPrice <= 0) reasons.push('Zero or negative unit price');

    const dupKey = `${(l.ownerId || '').toLowerCase()}::${l.title.trim().toLowerCase()}`;
    const dupCount = titleCounts.get(dupKey) || 0;
    if (dupCount >= 3) reasons.push(`Duplicate title posted ${dupCount} times by seller`);

    if (reasons.length > 0) {
      flags.push({
        listingId: l.id,
        title: l.title,
        sellerName: l.sellerName,
        ownerId: l.ownerId,
        reasons,
        severity: openCount >= 2 || fraudCount >= 1 || dupCount >= 3 ? 'high' : 'medium',
      });
    }
  }

  return flags.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'high' ? -1 : 1));
}

export interface UploadValidationInput {
  kind: 'image' | 'video';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  scope?: 'listing' | 'post' | 'status';
}

export interface UploadValidationResult {
  valid: boolean;
  error?: string;
  maxBytes: number;
  sanitizedFileName: string;
}

export function validateMarketplaceUploadRequest(input: UploadValidationInput): UploadValidationResult {
  const kind = input.kind;
  const maxBytes = kind === 'video' ? MARKETPLACE_MAX_VIDEO_BYTES : MARKETPLACE_MAX_IMAGE_BYTES;
  const rawName = String(input.fileName || '').trim();
  const mime = String(input.mimeType || '').trim().toLowerCase();
  const sizeBytes = Number(input.sizeBytes);

  if (!rawName) {
    return { valid: false, error: 'File name is required.', maxBytes, sanitizedFileName: '' };
  }
  if (rawName.includes('..') || rawName.includes('/') || rawName.includes('\\')) {
    return { valid: false, error: 'Invalid file name.', maxBytes, sanitizedFileName: '' };
  }

  const sanitizedFileName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 140);
  const dotIdx = sanitizedFileName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? sanitizedFileName.slice(dotIdx + 1).toLowerCase() : '';

  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { valid: false, error: 'File is empty or unreadable (0 bytes).', maxBytes, sanitizedFileName };
  }
  if (sizeBytes > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    return {
      valid: false,
      error: `File exceeds the maximum ${kind} upload limit of ${maxMb} MB.`,
      maxBytes,
      sanitizedFileName,
    };
  }

  if (kind === 'image') {
    if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
      return { valid: false, error: 'Unsupported image format. Use JPG, PNG, WebP, or GIF.', maxBytes, sanitizedFileName };
    }
    if (ext && !ALLOWED_IMAGE_EXTS.has(ext)) {
      return { valid: false, error: 'Image file extension does not match supported formats.', maxBytes, sanitizedFileName };
    }
    return { valid: true, maxBytes, sanitizedFileName };
  }

  if (!ALLOWED_VIDEO_MIME_TYPES.has(mime)) {
    return { valid: false, error: 'Unsupported video format. Use MP4, WebM, or MOV.', maxBytes, sanitizedFileName };
  }
  if (ext && !ALLOWED_VIDEO_EXTS.has(ext)) {
    return { valid: false, error: 'Video file extension does not match supported formats.', maxBytes, sanitizedFileName };
  }
  return { valid: true, maxBytes, sanitizedFileName };
}

export function buildSafeWhatsAppUrl(phone: string | undefined, message?: string): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d]/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  const query = message ? `?text=${encodeURIComponent(message.slice(0, 400))}` : '';
  return `https://wa.me/${digits}${query}`;
}

export function buildSafeTelUrl(phone: string | undefined): string | null {
  if (!phone) return null;
  const cleaned = phone.replace(/[^\d+]/g, '');
  if (cleaned.replace(/\+/g, '').length < 7 || cleaned.length > 18) return null;
  return `tel:${cleaned}`;
}

export function buildSafeMailtoUrl(email: string | undefined, subject?: string): string | null {
  if (!email) return null;
  const trimmed = email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return null;
  const q = subject ? `?subject=${encodeURIComponent(subject.slice(0, 120))}` : '';
  return `mailto:${trimmed}${q}`;
}

export function isSafeHttpUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
