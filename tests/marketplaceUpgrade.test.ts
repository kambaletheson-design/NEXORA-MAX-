import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildSafeMailtoUrl,
  buildSafeTelUrl,
  buildSafeWhatsAppUrl,
  computeRecommendedListings,
  DEFAULT_MARKETPLACE_CATEGORIES,
  detectSuspiciousListings,
  filterAndSortListings,
  isSafeHttpUrl,
  MARKETPLACE_MAX_IMAGE_BYTES,
  MARKETPLACE_MAX_VIDEO_BYTES,
  mergeMarketplaceCategories,
  validateMarketplaceUploadRequest,
} from '../shared/marketplaceEngine';

test('default marketplace categories include all 9 required global categories', () => {
  const names = DEFAULT_MARKETPLACE_CATEGORIES.map((c) => c.name);
  for (const required of [
    'Agriculture',
    'Food and Beverages',
    'Electronics',
    'Clothing and Fashion',
    'Construction Materials',
    'Vehicles and Spare Parts',
    'Machinery and Equipment',
    'Furniture',
    'General Products',
  ]) {
    assert.ok(names.includes(required), `Missing category: ${required}`);
  }
});

test('mergeMarketplaceCategories lets admin override visibility and add new categories', () => {
  const merged = mergeMarketplaceCategories(DEFAULT_MARKETPLACE_CATEGORIES, [
    { id: 'furniture', name: 'Furniture', slug: 'furniture', active: false, sortOrder: 8 },
    { id: 'medical-supplies', name: 'Medical Supplies', slug: 'medical-supplies', active: true, sortOrder: 10 },
  ]);
  const furniture = merged.find((c) => c.slug === 'furniture');
  const med = merged.find((c) => c.slug === 'medical-supplies');
  assert.equal(furniture?.active, false);
  assert.equal(med?.name, 'Medical Supplies');
  assert.equal(med?.active, true);
});

test('filterAndSortListings filters by search, category, country, availability, price and sorts cleanly', () => {
  const sample = [
    {
      id: '1',
      businessId: 'b1',
      ownerId: 'u1',
      title: 'Solar Inverter 5kVA',
      category: 'Electronics',
      listingType: 'wholesale' as const,
      unitPrice: 450,
      availableQty: 12,
      sellerName: 'Helios Trade',
      originCountry: 'Kenya',
      city: 'Nairobi',
      status: 'active' as const,
      availability: 'in_stock' as const,
      avgRating: 4.8,
      reviewCount: 5,
      createdAt: 1000,
    },
    {
      id: '2',
      businessId: 'b2',
      ownerId: 'u2',
      title: 'Maize Grain 50kg Bag',
      category: 'Agriculture',
      listingType: 'agricultural' as const,
      unitPrice: 35,
      availableQty: 0,
      sellerName: 'Rift Farms',
      originCountry: 'Tanzania',
      city: 'Arusha',
      status: 'active' as const,
      availability: 'out_of_stock' as const,
      createdAt: 2000,
    },
    {
      id: '3',
      businessId: 'b3',
      ownerId: 'u3',
      title: 'Removed Scam Item',
      category: 'Electronics',
      listingType: 'wholesale' as const,
      unitPrice: 10,
      availableQty: 100,
      sellerName: 'Bad Actor',
      originCountry: 'Kenya',
      status: 'active' as const,
      moderationStatus: 'removed' as const,
      createdAt: 3000,
    },
  ];

  // Removed items never leak into discovery
  const all = filterAndSortListings(sample);
  assert.equal(all.length, 2);
  assert.equal(all.some((x) => x.id === '3'), false);

  // Price filter + availability
  const filtered = filterAndSortListings(sample, {
    category: 'Electronics',
    availability: 'in_stock',
    minPrice: 100,
    maxPrice: 500,
    country: 'Kenya',
  });
  assert.deepEqual(filtered.map((x) => x.id), ['1']);

  // Price ascending
  const asc = filterAndSortListings(sample, { sort: 'price_asc' });
  assert.deepEqual(asc.map((x) => x.id), ['2', '1']);
});

test('computeRecommendedListings ranks same category/country/in-stock first and excludes current item', () => {
  const listings = [
    {
      id: 'curr', businessId: 'b1', title: 'Cement Bag', category: 'Construction Materials',
      listingType: 'wholesale' as const, unitPrice: 10, availableQty: 100, sellerName: 'S1', originCountry: 'Tanzania', status: 'active' as const,
    },
    {
      id: 'same_cat_country', businessId: 'b2', title: 'Steel Rods', category: 'Construction Materials',
      listingType: 'wholesale' as const, unitPrice: 20, availableQty: 50, sellerName: 'S2', originCountry: 'Tanzania', status: 'active' as const,
    },
    {
      id: 'other', businessId: 'b3', title: 'Desk Chair', category: 'Furniture',
      listingType: 'wholesale' as const, unitPrice: 80, availableQty: 10, sellerName: 'S3', originCountry: 'UAE', status: 'active' as const,
    },
  ];
  const recs = computeRecommendedListings(listings, {
    excludeId: 'curr',
    preferredCategory: 'Construction Materials',
    preferredCountry: 'Tanzania',
    limit: 2,
  });
  assert.equal(recs.some((r) => r.id === 'curr'), false);
  assert.equal(recs[0]?.id, 'same_cat_country');
});

test('detectSuspiciousListings flags fraud reports, zero price, and duplicate seller spam titles', () => {
  const listings = [
    {
      id: 'l1', businessId: 'b1', ownerId: 'u1', title: 'Too Good Phone', category: 'Electronics',
      listingType: 'wholesale' as const, unitPrice: 0, availableQty: 5, sellerName: 'Spam Co', originCountry: 'Nigeria', status: 'active' as const,
    },
    {
      id: 'l2', businessId: 'b1', ownerId: 'u1', title: 'Dup Item', category: 'General Products',
      listingType: 'wholesale' as const, unitPrice: 5, availableQty: 5, sellerName: 'Spam Co', originCountry: 'Nigeria', status: 'active' as const,
    },
    {
      id: 'l3', businessId: 'b1', ownerId: 'u1', title: 'Dup Item', category: 'General Products',
      listingType: 'wholesale' as const, unitPrice: 5, availableQty: 5, sellerName: 'Spam Co', originCountry: 'Nigeria', status: 'active' as const,
    },
    {
      id: 'l4', businessId: 'b1', ownerId: 'u1', title: 'Dup Item', category: 'General Products',
      listingType: 'wholesale' as const, unitPrice: 5, availableQty: 5, sellerName: 'Spam Co', originCountry: 'Nigeria', status: 'active' as const,
    },
  ];
  const reports = [
    { targetType: 'listing', targetId: 'l1', status: 'open', reason: 'fraud' },
  ];
  const flags = detectSuspiciousListings(listings, reports);
  assert.ok(flags.some((f) => f.listingId === 'l1' && f.severity === 'high'));
  assert.ok(flags.some((f) => f.listingId === 'l2' && f.reasons.some((r) => r.includes('Duplicate title'))));
});

test('validateMarketplaceUploadRequest blocks empty, oversized, path traversal, and invalid MIME uploads', () => {
  assert.equal(validateMarketplaceUploadRequest({ kind: 'image', fileName: 'pic.webp', mimeType: 'image/webp', sizeBytes: 1024 }).valid, true);
  assert.equal(validateMarketplaceUploadRequest({ kind: 'video', fileName: 'clip.mp4', mimeType: 'video/mp4', sizeBytes: 5_000_000 }).valid, true);
  assert.equal(validateMarketplaceUploadRequest({ kind: 'image', fileName: 'empty.jpg', mimeType: 'image/jpeg', sizeBytes: 0 }).valid, false);
  assert.equal(validateMarketplaceUploadRequest({ kind: 'image', fileName: '../evil.jpg', mimeType: 'image/jpeg', sizeBytes: 100 }).valid, false);
  assert.equal(validateMarketplaceUploadRequest({ kind: 'image', fileName: 'big.png', mimeType: 'image/png', sizeBytes: MARKETPLACE_MAX_IMAGE_BYTES + 1 }).valid, false);
  assert.equal(validateMarketplaceUploadRequest({ kind: 'video', fileName: 'big.mp4', mimeType: 'video/mp4', sizeBytes: MARKETPLACE_MAX_VIDEO_BYTES + 1 }).valid, false);
  assert.equal(validateMarketplaceUploadRequest({ kind: 'image', fileName: 'script.svg', mimeType: 'image/svg+xml', sizeBytes: 200 }).valid, false);
  assert.equal(validateMarketplaceUploadRequest({ kind: 'video', fileName: 'doc.pdf', mimeType: 'application/pdf', sizeBytes: 200 }).valid, false);
});

test('safe URL builders reject javascript: and data: schemes', () => {
  assert.equal(isSafeHttpUrl('https://firebasestorage.googleapis.com/v0/b/x/o/y'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>'), false);
  assert.equal(buildSafeWhatsAppUrl('+255 712 345 678', 'Hello'), 'https://wa.me/255712345678?text=Hello');
  assert.equal(buildSafeTelUrl('+255 712 345 678'), 'tel:+255712345678');
  assert.equal(buildSafeMailtoUrl('sales@nexora.test', 'Order'), 'mailto:sales@nexora.test?subject=Order');
  assert.equal(buildSafeMailtoUrl('invalid-email'), null);
});

test('storage.rules allows product videos on both business_media and social_media product paths', () => {
  const rules = fs.readFileSync('storage.rules', 'utf8');
  assert.ok(rules.includes("(folder == 'products' && (isValidSocialImage() || isValidSocialVideo()))"));
  assert.ok(rules.includes("(folder in ['statuses', 'products'] && isValidSocialVideo())"));
});
