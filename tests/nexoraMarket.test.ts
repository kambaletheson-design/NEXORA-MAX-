import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FEATURE_FLAGS } from '../src/config/featureFlags';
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
  validateMarketplaceUploadRequest,
  type ListingFilterable,
} from '../shared/marketplaceEngine';
import { en } from '../src/locales/en';
import { sw } from '../src/locales/sw';
import { fr } from '../src/locales/fr';

let passed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    throw err;
  }
}

test('feature flags temporarily pause NEXORA MARKET and keep Kilimo hidden while preserving module code', () => {
  assert.equal(FEATURE_FLAGS.ENABLE_MARKETPLACE, false);
  assert.equal(FEATURE_FLAGS.ENABLE_AGRICULTURE_MODULE, false);
  assert.equal(FEATURE_FLAGS.ENABLE_LIVE_TRACKING, true);
});

test('upload validation enforces MIME types, extensions, sizes, and safe filenames', () => {
  const validImg = validateMarketplaceUploadRequest({
    kind: 'image',
    fileName: 'product_photo.webp',
    mimeType: 'image/webp',
    sizeBytes: 256_000,
  });
  assert.equal(validImg.valid, true);

  const validVid = validateMarketplaceUploadRequest({
    kind: 'video',
    fileName: 'demo.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 5 * 1024 * 1024,
  });
  assert.equal(validVid.valid, true);

  assert.equal(
    validateMarketplaceUploadRequest({
      kind: 'image',
      fileName: '../evil.png',
      mimeType: 'image/png',
      sizeBytes: 1000,
    }).valid,
    false,
  );
  assert.equal(
    validateMarketplaceUploadRequest({
      kind: 'image',
      fileName: 'huge.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: MARKETPLACE_MAX_IMAGE_BYTES + 1,
    }).valid,
    false,
  );
  assert.equal(
    validateMarketplaceUploadRequest({
      kind: 'video',
      fileName: 'huge.mp4',
      mimeType: 'video/mp4',
      sizeBytes: MARKETPLACE_MAX_VIDEO_BYTES + 1,
    }).valid,
    false,
  );
  assert.equal(
    validateMarketplaceUploadRequest({
      kind: 'image',
      fileName: 'empty.png',
      mimeType: 'image/png',
      sizeBytes: 0,
    }).valid,
    false,
  );
  assert.equal(
    validateMarketplaceUploadRequest({
      kind: 'image',
      fileName: 'script.svg',
      mimeType: 'image/svg+xml',
      sizeBytes: 500,
    }).valid,
    false,
  );
});

test('filtering, sorting, and recommendations handle moderation and owner visibility', () => {
  const sample: ListingFilterable[] = [
    {
      id: 'l1',
      businessId: 'b1',
      ownerId: 'u1',
      title: 'Solar Pump Kit',
      category: 'Electronics',
      listingType: 'wholesale',
      unitPrice: 120,
      availableQty: 15,
      sellerName: 'Acme Energy',
      originCountry: 'Tanzania',
      city: 'Dar es Salaam',
      status: 'active',
      avgRating: 4.8,
      reviewCount: 5,
      createdAt: 1000,
    },
    {
      id: 'l2',
      businessId: 'b2',
      ownerId: 'u2',
      title: 'Commercial Blender',
      category: 'Electronics',
      listingType: 'wholesale',
      unitPrice: 65,
      availableQty: 3,
      sellerName: 'HomePro',
      originCountry: 'Kenya',
      city: 'Nairobi',
      status: 'active',
      avgRating: 4.2,
      reviewCount: 2,
      createdAt: 2000,
    },
    {
      id: 'l3',
      businessId: 'b1',
      ownerId: 'u1',
      title: 'Paused Draft Item',
      category: 'General Products',
      listingType: 'wholesale',
      unitPrice: 10,
      availableQty: 5,
      sellerName: 'Acme Energy',
      originCountry: 'Tanzania',
      status: 'paused',
      createdAt: 3000,
    },
    {
      id: 'l4',
      businessId: 'b3',
      ownerId: 'u3',
      title: 'Removed Spam Item',
      category: 'Electronics',
      listingType: 'wholesale',
      unitPrice: 1,
      availableQty: 99,
      sellerName: 'Bad Actor',
      originCountry: 'Tanzania',
      status: 'active',
      moderationStatus: 'removed',
      createdAt: 4000,
    },
  ];

  const publicView = filterAndSortListings(sample, { sort: 'price_asc' });
  assert.deepEqual(publicView.map((x) => x.id), ['l2', 'l1']);

  const ownerView = filterAndSortListings(sample, { includeInactiveForOwnerId: 'u1', sort: 'newest' });
  assert.deepEqual(ownerView.map((x) => x.id), ['l3', 'l2', 'l1']);

  const tzLowStock = filterAndSortListings(sample, { country: 'Kenya', availability: 'low_stock' });
  assert.deepEqual(tzLowStock.map((x) => x.id), ['l2']);

  const recs = computeRecommendedListings(sample, {
    preferredCategory: 'Electronics',
    preferredCountry: 'Tanzania',
    limit: 2,
  });
  assert.equal(recs[0].id, 'l1');
  assert.equal(recs.length, 2);
  assert.ok(DEFAULT_MARKETPLACE_CATEGORIES.length >= 9);
});

test('suspicious listing detection flags fraud reports, zero price, and duplicate spam', () => {
  const listings: ListingFilterable[] = [
    {
      id: 's1',
      businessId: 'bx',
      ownerId: 'ux',
      title: 'Free Phone',
      category: 'Electronics',
      listingType: 'wholesale',
      unitPrice: 0,
      availableQty: 10,
      sellerName: 'Spammer',
      originCountry: 'Tanzania',
      status: 'active',
    },
    {
      id: 's2',
      businessId: 'bx',
      ownerId: 'ux',
      title: 'Free Phone',
      category: 'Electronics',
      listingType: 'wholesale',
      unitPrice: 10,
      availableQty: 10,
      sellerName: 'Spammer',
      originCountry: 'Tanzania',
      status: 'active',
    },
    {
      id: 's3',
      businessId: 'bx',
      ownerId: 'ux',
      title: 'Free Phone',
      category: 'Electronics',
      listingType: 'wholesale',
      unitPrice: 10,
      availableQty: 10,
      sellerName: 'Spammer',
      originCountry: 'Tanzania',
      status: 'active',
    },
  ];
  const flags = detectSuspiciousListings(listings, [
    { targetType: 'listing', targetId: 's1', status: 'open', reason: 'fraud' },
  ]);
  assert.equal(flags.length, 3);
  assert.equal(flags[0].severity, 'high');
  assert.ok(flags.find((f) => f.listingId === 's1')?.reasons.some((r) => r.includes('fraud')));
});

test('safe contact and media URL builders block dangerous schemes', () => {
  assert.equal(buildSafeWhatsAppUrl('+255 712 345 678', 'Hello'), 'https://wa.me/255712345678?text=Hello');
  assert.equal(buildSafeWhatsAppUrl('123'), null);
  assert.equal(buildSafeTelUrl('+255 712 345 678'), 'tel:+255712345678');
  assert.equal(buildSafeMailtoUrl('sales@example.com', 'Order'), 'mailto:sales@example.com?subject=Order');
  assert.equal(buildSafeMailtoUrl('invalid-email'), null);
  assert.equal(isSafeHttpUrl('https://firebasestorage.googleapis.com/v0/b/x/o/y.webp'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<h1>x</h1>'), false);
});

test('EN/SW/FR marketplace locale keys have full parity and NEXORA MARKET title', () => {
  const enKeys = Object.keys(en.marketplace).sort();
  const swKeys = Object.keys(sw.marketplace).sort();
  const frKeys = Object.keys(fr.marketplace).sort();
  assert.deepEqual(swKeys, enKeys);
  assert.deepEqual(frKeys, enKeys);
  assert.equal(en.marketplace.title, 'NEXORA MARKET');
  assert.equal(sw.marketplace.title, 'NEXORA MARKET');
  assert.equal(fr.marketplace.title, 'NEXORA MARKET');
  assert.equal(en.serviceHub.marketplaceTitle, 'NEXORA MARKET');
  assert.equal(sw.serviceHub.marketplaceTitle, 'NEXORA MARKET');
  assert.equal(fr.serviceHub.marketplaceTitle, 'NEXORA MARKET');
});

test('firestore.rules covers coverUrl and contact privacy fields for business profiles', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.ok(rules.includes("'coverUrl'"));
  assert.ok(rules.includes("'contactPhone'"));
  assert.ok(rules.includes("'contactWhatsApp'"));
  assert.ok(rules.includes("'contactEmail'"));
  assert.ok(rules.includes("'showContactPublicly'"));
});

console.log(`\nAll ${passed} NEXORA MARKET tests passed.`);
