import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildProductReviewId,
  buildWishlistDocId,
  canAutoBanFromUnverifiedReport,
  computeGenuineReviewStats,
  evaluateProductReviewEligibility,
  formatHonestAccountAge,
  isAllowedModerationTransition,
  isValidInternationalPhone,
  isVerificationExpired,
  resolvePublicTrustBadgeState,
  sanitizeVerificationFileName,
  validateVerificationDocumentUpload,
  validateVerificationRequestInput,
} from '../shared/marketplaceTrustEngine.ts';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

const firestoreRules = fs.readFileSync('firestore.rules', 'utf8');
const storageRules = fs.readFileSync('storage.rules', 'utf8');

test('1. Verification document validation accepts PDF/JPG/PNG/WEBP <= 10MB and blocks unsafe files', () => {
  assert.equal(
    validateVerificationDocumentUpload({
      fileName: 'business_cert.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 250_000,
    }).valid,
    true,
  );
  assert.equal(
    validateVerificationDocumentUpload({
      fileName: 'id_card.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 10 * 1024 * 1024,
    }).valid,
    true,
  );
  assert.equal(
    validateVerificationDocumentUpload({
      fileName: 'exploit.exe',
      mimeType: 'application/octet-stream',
      sizeBytes: 1024,
    }).valid,
    false,
  );
  assert.equal(
    validateVerificationDocumentUpload({
      fileName: 'huge.png',
      mimeType: 'image/png',
      sizeBytes: 10 * 1024 * 1024 + 1,
    }).valid,
    false,
  );
  assert.equal(sanitizeVerificationFileName('../../etc/passwd.pdf'), 'passwd.pdf');
});

test('2. Verification request validation enforces individual vs business fields and E.164 phone', () => {
  assert.equal(isValidInternationalPhone('+255712345678'), true);
  assert.equal(isValidInternationalPhone('+971 50 123 4567'), true);
  assert.equal(isValidInternationalPhone('0712345678'), false);

  assert.equal(
    validateVerificationRequestInput({
      entityType: 'business',
      legalName: 'Kigoma Exports Ltd',
      country: 'Tanzania',
      phone: '+255712345678',
      registrationNumber: '',
      documentCount: 1,
    }).valid,
    false,
  );
  assert.equal(
    validateVerificationRequestInput({
      entityType: 'business',
      legalName: 'Kigoma Exports Ltd',
      country: 'Tanzania',
      phone: '+255712345678',
      registrationNumber: 'BRELA-123456',
      documentCount: 2,
    }).valid,
    true,
  );
  assert.equal(
    validateVerificationRequestInput({
      entityType: 'individual',
      legalName: 'Amina Hassan',
      country: 'Kenya',
      phone: '+254712345678',
      documentCount: 0,
    }).valid,
    false,
  );
  assert.equal(
    validateVerificationRequestInput({
      entityType: 'individual',
      legalName: 'Amina Hassan',
      country: 'Kenya',
      phone: '+254712345678',
      documentCount: 6,
    }).valid,
    false,
  );
});

test('3. Verified badge requires human-approved verified status and respects expiry', () => {
  const now = Date.parse('2026-06-01T00:00:00Z');
  assert.equal(resolvePublicTrustBadgeState(null, now), 'unverified');
  assert.equal(resolvePublicTrustBadgeState({ status: 'pending' }, now), 'unverified');
  assert.equal(resolvePublicTrustBadgeState({ status: 'rejected' }, now), 'unverified');
  assert.equal(resolvePublicTrustBadgeState({ status: 'expired' }, now), 'expired');
  assert.equal(
    resolvePublicTrustBadgeState(
      { status: 'verified', expiresAtIso: '2026-05-01T00:00:00Z', entityType: 'business' },
      now,
    ),
    'expired',
  );
  assert.equal(
    resolvePublicTrustBadgeState(
      { status: 'verified', expiresAtIso: '2027-01-01T00:00:00Z', entityType: 'business' },
      now,
    ),
    'verified',
  );
  assert.equal(isVerificationExpired('2026-05-01T00:00:00Z', now), true);
  assert.equal(isVerificationExpired('2027-01-01T00:00:00Z', now), false);
});

test('4. Wishlist IDs are deterministic and Firestore rules enforce strict per-user privacy', () => {
  assert.equal(buildWishlistDocId('userA', 'listing123'), 'userA__listing123');
  assert.match(firestoreRules, /match \/marketplace_wishlists\/\{wishlistId\}/);
  assert.match(firestoreRules, /resource\.data\.userId == request\.auth\.uid/);
  assert.match(firestoreRules, /allow update: if false;/);
});

test('5. Review eligibility blocks self-reviews and verifies purchase only with completed order', () => {
  assert.equal(buildProductReviewId('list1', 'buyer1'), 'list1_buyer1');
  assert.deepEqual(evaluateProductReviewEligibility({ buyerUid: null, sellerOwnerId: 's1' }), {
    canReview: false,
    verifiedPurchase: false,
    reason: 'auth_required',
  });
  assert.deepEqual(evaluateProductReviewEligibility({ buyerUid: 's1', sellerOwnerId: 's1' }), {
    canReview: false,
    verifiedPurchase: false,
    reason: 'self_review_forbidden',
  });
  assert.deepEqual(
    evaluateProductReviewEligibility({ buyerUid: 'b1', sellerOwnerId: 's1', completedOrderId: null }),
    { canReview: true, verifiedPurchase: false, reason: undefined },
  );
  assert.deepEqual(
    evaluateProductReviewEligibility({
      buyerUid: 'b1',
      sellerOwnerId: 's1',
      completedOrderId: 'ord_99',
    }),
    { canReview: true, verifiedPurchase: true, reason: undefined },
  );
});

test('6. Genuine review statistics exclude hidden reviews and never invent ratings', () => {
  const empty = computeGenuineReviewStats([]);
  assert.equal(empty.avgRating, 0);
  assert.equal(empty.reviewCount, 0);
  assert.equal(empty.verifiedPurchaseCount, 0);

  const stats = computeGenuineReviewStats([
    { rating: 5, verifiedPurchase: true, moderationStatus: 'active' },
    { rating: 4, verifiedPurchase: false, moderationStatus: 'active' },
    { rating: 1, verifiedPurchase: false, moderationStatus: 'hidden' },
  ]);
  assert.equal(stats.reviewCount, 2);
  assert.equal(stats.avgRating, 4.5);
  assert.equal(stats.verifiedPurchaseCount, 1);
  assert.equal(stats.distribution[5], 1);
  assert.equal(stats.distribution[4], 1);
  assert.equal(stats.distribution[1], 0);
});

test('7. Honest account age formatter works in EN/SW/FR and returns null for missing dates', () => {
  const now = Date.parse('2026-06-01T00:00:00Z');
  assert.equal(formatHonestAccountAge(null, 'en', now), null);
  assert.equal(formatHonestAccountAge('not-a-date', 'en', now), null);
  assert.equal(formatHonestAccountAge('2024-01-01T00:00:00Z', 'en', now), 'Member since 2024 · 2 yrs');
  assert.equal(formatHonestAccountAge('2024-01-01T00:00:00Z', 'sw', now), 'Mwanachama tangu 2024 · miaka 2');
  assert.equal(formatHonestAccountAge('2024-01-01T00:00:00Z', 'fr', now), 'Membre depuis 2024 · 2 ans');
});

test('8. Fraud reporting and moderation policy never auto-ban from unverified reports', () => {
  assert.equal(canAutoBanFromUnverifiedReport(), false);
  assert.equal(isAllowedModerationTransition('open', 'investigating'), true);
  assert.equal(isAllowedModerationTransition('investigating', 'resolved'), true);
  assert.equal(isAllowedModerationTransition('resolved', 'appealed'), true);
  assert.equal(isAllowedModerationTransition('open', 'appealed'), false);
});

test('9. Firestore and Storage security rules protect docs, badges, reports, and immutable audit logs', () => {
  assert.match(firestoreRules, /match \/seller_verification_requests\/\{requestId\}/);
  assert.match(firestoreRules, /incoming\(\)\.status == 'pending'/);
  assert.match(firestoreRules, /match \/verified_seller_badges\/\{businessId\}/);
  assert.match(firestoreRules, /match \/product_reviews\/\{reviewId\}/);
  assert.match(firestoreRules, /orderStatus == 'completed'/);
  assert.match(firestoreRules, /match \/trust_reports\/\{reportId\}/);
  assert.match(firestoreRules, /resource\.data\.reporterUid == request\.auth\.uid \|\| isAdminCore\(\)/);
  assert.match(firestoreRules, /match \/trust_audit_logs\/\{logId\}/);
  assert.match(firestoreRules, /allow update, delete: if false;/);
  assert.match(storageRules, /match \/verification_documents\/\{uid\}\/\{requestId\}\/\{fileName\}/);
});

console.log(`\nAll ${passed} Marketplace Trust & Verification tests passed!`);
