import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildSocialShareUrl,
  compute24HourExpiryIso,
  computeSocialPostEngagementScore,
  extractTrendingProducts,
  filterSocialBusinesses,
  filterSocialPosts,
  formatMoneyCompact,
  formatVideoDuration,
  isSafeHttpUrl,
  isStatusActive,
  SOCIAL_MAX_IMAGE_BYTES,
  SOCIAL_MAX_VIDEO_BYTES,
  SOCIAL_MAX_VIDEO_DURATION_SEC,
  validateSocialImageFile,
  validateSocialVideoFile,
} from '../shared/nexoraSocialEngine.js';
import type {
  SocialBusinessProfile,
  SocialPost,
  SocialStatus,
} from '../src/types/domain.js';

// 1. Media validation limits (size, MIME, duration)
assert.equal(validateSocialImageFile({ size: 0, type: 'image/jpeg' }).valid, false);
assert.equal(validateSocialImageFile({ size: 2048, type: 'image/svg+xml' }).valid, false);
assert.equal(
  validateSocialImageFile({ size: SOCIAL_MAX_IMAGE_BYTES + 1, type: 'image/jpeg' }).valid,
  false,
);
assert.equal(validateSocialImageFile({ size: 512_000, type: 'image/webp' }).valid, true);
assert.equal(validateSocialImageFile({ size: 512_000, type: 'image/png' }).valid, true);

assert.equal(validateSocialVideoFile({ size: 1024, type: 'video/x-msvideo' }).valid, false);
assert.equal(
  validateSocialVideoFile({ size: SOCIAL_MAX_VIDEO_BYTES + 1, type: 'video/mp4' }, 15).valid,
  false,
);
assert.equal(
  validateSocialVideoFile({ size: 5_000_000, type: 'video/mp4' }, SOCIAL_MAX_VIDEO_DURATION_SEC + 1)
    .valid,
  false,
);
assert.equal(validateSocialVideoFile({ size: 5_000_000, type: 'video/mp4' }, 45).valid, true);
assert.equal(validateSocialVideoFile({ size: 3_000_000, type: 'video/webm' }, 30).valid, true);

// 2. Safe URL sanitization (prevents javascript: or data: XSS)
assert.equal(isSafeHttpUrl('https://firebasestorage.googleapis.com/v0/b/x/o/img.webp'), true);
assert.equal(isSafeHttpUrl('http://localhost:3000/sample.mp4'), true);
assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
assert.equal(isSafeHttpUrl(''), false);

// 3. Business status 24h TTL & moderation filtering
const nowMs = Date.parse('2026-11-23T12:00:00.000Z');
const permanentStatus: SocialStatus = {
  id: 'st_1',
  businessId: 'biz_a',
  ownerId: 'uid_a',
  authorUid: 'uid_a',
  businessName: 'Kilimanjaro Roasters',
  statusType: 'text',
  caption: 'Fresh Arabica batch ready',
  privacy: 'public',
  viewsCount: 12,
  moderationStatus: 'active',
};
const active24hStatus: SocialStatus = {
  ...permanentStatus,
  id: 'st_2',
  expiresAtIso: compute24HourExpiryIso(nowMs),
};
const expired24hStatus: SocialStatus = {
  ...permanentStatus,
  id: 'st_3',
  expiresAtIso: new Date(nowMs - 60_000).toISOString(),
};
const removedStatus: SocialStatus = {
  ...permanentStatus,
  id: 'st_4',
  moderationStatus: 'removed',
};

assert.equal(isStatusActive(permanentStatus, nowMs), true);
assert.equal(isStatusActive(active24hStatus, nowMs), true);
assert.equal(isStatusActive(expired24hStatus, nowMs), false);
assert.equal(isStatusActive(removedStatus, nowMs), false);

// 4. Trending products ranking & blocking isolation
const postHigh: SocialPost = {
  id: 'post_high',
  businessId: 'biz_a',
  ownerId: 'uid_a',
  authorUid: 'uid_a',
  businessName: 'Kilimanjaro Roasters',
  businessVerified: true,
  type: 'product_list',
  category: 'Agriculture',
  location: 'Arusha',
  country: 'Tanzania',
  caption: 'Wholesale Coffee Beans',
  products: [
    {
      id: 'prod_coffee',
      name: 'Peaberry Arabica 50kg',
      price: 280,
      currency: 'USD',
      availableQty: 40,
      description: 'Washed AA beans',
      category: 'Agriculture',
      location: 'Arusha',
    },
  ],
  likesCount: 25,
  commentsCount: 8,
  savesCount: 12,
  sharesCount: 4,
  viewsCount: 200,
  shareCode: 'nx_post_high',
  visibility: 'public',
  moderationStatus: 'active',
  createdAt: new Date(nowMs - 2 * 3_600_000).toISOString(),
};

const postLow: SocialPost = {
  ...postHigh,
  id: 'post_low',
  businessId: 'biz_b',
  ownerId: 'uid_b',
  authorUid: 'uid_b',
  businessName: 'Dar Textiles',
  businessVerified: false,
  type: 'video',
  category: 'Fashion & Apparel',
  location: 'Dar es Salaam',
  caption: 'Kitenge New Arrivals',
  products: [
    {
      id: 'prod_cloth',
      name: 'Cotton Wax Print Bundle',
      price: 45000,
      currency: 'TZS',
      availableQty: 15,
      description: '6-yard roll',
      category: 'Fashion & Apparel',
      location: 'Dar es Salaam',
    },
  ],
  likesCount: 2,
  commentsCount: 0,
  savesCount: 1,
  sharesCount: 0,
  viewsCount: 15,
};

const postFollowersOnly: SocialPost = {
  ...postLow,
  id: 'post_followers',
  businessId: 'biz_c',
  ownerId: 'uid_c',
  authorUid: 'uid_c',
  visibility: 'followers',
  likesCount: 100,
};

assert.ok(
  computeSocialPostEngagementScore(postHigh, nowMs) >
    computeSocialPostEngagementScore(postLow, nowMs),
);

const trending = extractTrendingProducts(
  [postLow, postHigh, postFollowersOnly],
  new Set(),
  nowMs,
  10,
);
assert.equal(trending.length, 2, 'Followers-only posts must never leak into public trending');
assert.equal(trending[0].product.id, 'prod_coffee');
assert.equal(trending[1].product.id, 'prod_cloth');

// Blocked owner is excluded from trending & feed & business discovery
const trendingAfterBlock = extractTrendingProducts(
  [postLow, postHigh],
  new Set(['uid_a']),
  nowMs,
  10,
);
assert.equal(trendingAfterBlock.length, 1);
assert.equal(trendingAfterBlock[0].businessId, 'biz_b');

// 5. Feed filtering: search, category, location, followers visibility, saved, videos
const filteredVideo = filterSocialPosts([postHigh, postLow, postFollowersOnly], {
  feedTab: 'videos',
  searchQuery: 'kitenge',
  category: 'all',
  locationFilter: 'Dar',
  followedBusinessIds: new Set(),
  savedPostIds: new Set(),
  blockedOwnerIds: new Set(),
  currentUid: 'viewer_1',
});
assert.equal(filteredVideo.length, 1);
assert.equal(filteredVideo[0].id, 'post_low');

const filteredFollowingHidden = filterSocialPosts([postHigh, postLow, postFollowersOnly], {
  feedTab: 'discover',
  searchQuery: '',
  category: 'all',
  locationFilter: '',
  followedBusinessIds: new Set(),
  savedPostIds: new Set(),
  blockedOwnerIds: new Set(),
  currentUid: 'viewer_1',
});
assert.equal(filteredFollowingHidden.some((p) => p.id === 'post_followers'), false);

const filteredFollowingVisible = filterSocialPosts([postHigh, postLow, postFollowersOnly], {
  feedTab: 'following',
  searchQuery: '',
  category: 'all',
  locationFilter: '',
  followedBusinessIds: new Set(['biz_c']),
  savedPostIds: new Set(),
  blockedOwnerIds: new Set(),
  currentUid: 'viewer_1',
});
assert.equal(filteredFollowingVisible.length, 1);
assert.equal(filteredFollowingVisible[0].id, 'post_followers');

const bizList: SocialBusinessProfile[] = [
  {
    id: 'biz_a',
    businessId: 'biz_a',
    ownerId: 'uid_a',
    businessName: 'Kilimanjaro Roasters',
    bio: 'Specialty Tanzanian Coffee',
    category: 'Agriculture',
    location: 'Arusha',
    country: 'Tanzania',
    currency: 'USD',
    followerCount: 18,
    postCount: 4,
    videoCount: 1,
    verified: true,
    inquiryEnabled: true,
  },
  {
    id: 'biz_blocked',
    businessId: 'biz_blocked',
    ownerId: 'uid_bad',
    businessName: 'Spam Co',
    bio: 'Blocked store',
    category: 'Retail',
    location: 'Nowhere',
    country: 'Global',
    currency: 'USD',
    followerCount: 0,
    postCount: 1,
    videoCount: 0,
    verified: false,
    inquiryEnabled: true,
  },
];
const visibleBusinesses = filterSocialBusinesses(
  bizList,
  'coffee',
  'Agriculture',
  'Arusha',
  new Set(['uid_bad']),
);
assert.equal(visibleBusinesses.length, 1);
assert.equal(visibleBusinesses[0].businessId, 'biz_a');

// 6. Share URL & Formatting helpers
assert.equal(
  buildSocialShareUrl('https://nexora.app/', { postId: 'abc123' }),
  'https://nexora.app/social?post=abc123',
);
assert.equal(formatVideoDuration(75), '1:15');
assert.ok(formatMoneyCompact(45000, 'TZS').includes('45,000'));

// 7. Firestore Security Rules regression & isolation verification
const rulesText = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
const requiredCollections = [
  'match /social_business_profiles/{businessId}',
  'match /social_posts/{postId}',
  'match /social_statuses/{statusId}',
  'match /social_likes/{likeId}',
  'match /social_saves/{saveId}',
  'match /social_follows/{followId}',
  'match /social_status_views/{viewId}',
  'match /social_comments/{commentId}',
  'match /social_inquiries/{inquiryId}',
  'match /social_reports/{reportId}',
  'match /social_blocks/{blockId}',
];
for (const col of requiredCollections) {
  assert.ok(rulesText.includes(col), `Missing Firestore rules block: ${col}`);
}
assert.ok(
  rulesText.includes('incoming().verified == false'),
  'Users must not self-assign verified badge on profile creation',
);
assert.ok(
  rulesText.includes('incoming().verified == existing().verified'),
  'Non-admins must not modify verified badge on profile update',
);
assert.ok(
  rulesText.includes('resource.data.senderUid == request.auth.uid || resource.data.recipientOwnerId == request.auth.uid'),
  'Inquiries must remain strictly private between sender and recipient business owner',
);
assert.ok(
  rulesText.includes('incoming().blockerUid != incoming().blockedOwnerUid'),
  'Users must not block themselves',
);

console.log('ALL NEXORA SOCIAL TESTS PASSED');
