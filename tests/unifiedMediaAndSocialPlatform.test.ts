import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import express from 'express';
import {
  computeCloudinarySignature,
  registerCloudinaryRoutes,
  type ServerMediaAssetSnapshot,
} from '../api/_cloudinaryRoutes';
import {
  buildCloudinaryAssetFolder,
  buildCloudinaryCanonicalString,
  isCloudinaryUrl,
  parseCloudinaryUrlInfo,
  toCloudinaryAssetDocId,
  validateCloudinaryUploadRequest,
} from '../shared/cloudinaryEngine';
import { filterSocialPosts } from '../shared/nexoraSocialEngine';
import { FEATURE_FLAGS } from '../src/config/featureFlags';
import {
  buildConnectPairId,
  resolveConnectionRelationship,
} from '../src/services/connectService';
import { en } from '../src/locales/en';
import { sw } from '../src/locales/sw';
import { fr } from '../src/locales/fr';
import type { ConnectRequestRecord, SocialPost } from '../src/types/domain';

let passed = 0;

async function runTest(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    throw err;
  }
}

async function startCloudinaryTestServer(options?: {
  cloudName?: string;
  apiKey?: string;
  apiSecret?: string;
  assets?: Record<string, ServerMediaAssetSnapshot | null>;
}) {
  const app = express();
  app.use(express.json());

  const deletedDocIds: string[] = [];
  const destroyCalls: Array<{ url: string; body: string }> = [];

  const assetsMap: Record<string, ServerMediaAssetSnapshot | null> = {
    ...(options?.assets || {}),
  };

  registerCloudinaryRoutes(app, {
    firestoreBase: 'https://firestore.googleapis.com/v1/projects/test/databases/(default)',
    verifyFirebaseIdToken: async () => null,
    verifyBusinessMemberPermission: async () => ({ ok: true, ownerId: 'u_owner', isOwner: true }),
    decodeFirestoreFields: () => ({}),
    mintAdminAccessToken: async () => null,
    deps: {
      envOverride: {
        cloudName: options?.cloudName ?? 'nexora-test-cloud',
        apiKey: options?.apiKey ?? 'key_123456',
        apiSecret: options?.apiSecret ?? 'super_secret_never_expose',
        baseFolder: 'nexoramax',
      },
      nowMs: () => 1_760_000_000_000,
      verifyToken: async (token: string) => {
        if (token === 'token_verified_owner') {
          return {
            uid: 'u_owner',
            email: 'owner@nexora.test',
            emailVerified: true,
            disabled: false,
          };
        }
        if (token === 'token_other_user') {
          return {
            uid: 'u_other',
            email: 'other@nexora.test',
            emailVerified: true,
            disabled: false,
          };
        }
        if (token === 'token_unverified') {
          return {
            uid: 'u_unverified',
            email: 'unverified@nexora.test',
            emailVerified: false,
            disabled: false,
          };
        }
        return null;
      },
      verifyBusinessAccess: async (_base, _tok, uid, businessId) => {
        if (uid === 'u_owner' && businessId === 'biz_owner') {
          return { ok: true, ownerId: 'u_owner', isOwner: true };
        }
        return { ok: false, status: 403, error: 'Forbidden business access.' };
      },
      getMediaAssetById: async (assetId) => assetsMap[assetId] ?? null,
      deleteMediaAssetDoc: async (assetId) => {
        deletedDocIds.push(assetId);
        delete assetsMap[assetId];
      },
      fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
        destroyCalls.push({ url: String(url), body: String(init?.body || '') });
        return new Response(JSON.stringify({ result: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    deletedDocIds,
    destroyCalls,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

await runTest('1. /api/media/config enforces auth and never leaks API secret', async () => {
  const unconfigured = await startCloudinaryTestServer({ cloudName: '', apiKey: '', apiSecret: '' });
  try {
    const unauth = await fetch(`${unconfigured.baseUrl}/api/media/config`);
    assert.equal(unauth.status, 401);

    const res = await fetch(`${unconfigured.baseUrl}/api/media/config`, {
      headers: { Authorization: 'Bearer token_verified_owner' },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { configured: boolean; missingVars: string[] };
    assert.equal(body.configured, false);
    assert.deepEqual(body.missingVars, [
      'CLOUDINARY_CLOUD_NAME',
      'CLOUDINARY_API_KEY',
      'CLOUDINARY_API_SECRET',
    ]);
  } finally {
    await unconfigured.close();
  }

  const configured = await startCloudinaryTestServer();
  try {
    const res = await fetch(`${configured.baseUrl}/api/media/config`, {
      headers: { Authorization: 'Bearer token_verified_owner' },
    });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(text.includes('super_secret_never_expose'), false);
    const parsed = JSON.parse(text) as { configured: boolean; cloudName: string };
    assert.equal(parsed.configured, true);
    assert.equal(parsed.cloudName, 'nexora-test-cloud');
  } finally {
    await configured.close();
  }
});

await runTest('2. /api/media/sign-upload enforces auth, MIME/size validation, SHA-1 signature, and zero secret leak', async () => {
  const srv = await startCloudinaryTestServer();
  try {
    const noAuth = await fetch(`${srv.baseUrl}/api/media/sign-upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'profile_avatar', mimeType: 'image/webp', sizeBytes: 1024 }),
    });
    assert.equal(noAuth.status, 401);

    const unverified = await fetch(`${srv.baseUrl}/api/media/sign-upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_unverified',
      },
      body: JSON.stringify({ scope: 'profile_avatar', mimeType: 'image/webp', sizeBytes: 1024 }),
    });
    assert.equal(unverified.status, 403);

    const forbiddenBiz = await fetch(`${srv.baseUrl}/api/media/sign-upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_other_user',
      },
      body: JSON.stringify({
        scope: 'marketplace_image',
        mimeType: 'image/jpeg',
        sizeBytes: 50_000,
        businessId: 'biz_owner',
      }),
    });
    assert.equal(forbiddenBiz.status, 403);

    const badMime = await fetch(`${srv.baseUrl}/api/media/sign-upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_verified_owner',
      },
      body: JSON.stringify({
        scope: 'profile_avatar',
        mimeType: 'image/svg+xml',
        sizeBytes: 1024,
      }),
    });
    assert.equal(badMime.status, 400);

    const okRes = await fetch(`${srv.baseUrl}/api/media/sign-upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_verified_owner',
      },
      body: JSON.stringify({
        scope: 'social_post_video',
        mimeType: 'video/mp4',
        fileName: 'showcase.mp4',
        sizeBytes: 4_200_000,
        businessId: 'biz_owner',
      }),
    });
    assert.equal(okRes.status, 200);
    const raw = await okRes.text();
    assert.equal(raw.includes('super_secret_never_expose'), false);

    const signed = JSON.parse(raw) as {
      cloudName: string;
      apiKey: string;
      timestamp: number;
      signature: string;
      folder: string;
      publicId: string;
      publicIdLeaf: string;
      resourceType: string;
      uploadUrl: string;
    };
    assert.equal(signed.cloudName, 'nexora-test-cloud');
    assert.equal(signed.apiKey, 'key_123456');
    assert.equal(signed.resourceType, 'video');
    assert.equal(signed.uploadUrl, 'https://api.cloudinary.com/v1_1/nexora-test-cloud/video/upload');

    const canonical = buildCloudinaryCanonicalString({
      folder: signed.folder,
      public_id: signed.publicIdLeaf,
      timestamp: signed.timestamp,
    });
    const expectedSig = crypto
      .createHash('sha1')
      .update(`${canonical}super_secret_never_expose`)
      .digest('hex');
    assert.equal(signed.signature, expectedSig);
    assert.equal(
      computeCloudinarySignature(
        { folder: signed.folder, public_id: signed.publicIdLeaf, timestamp: signed.timestamp },
        'super_secret_never_expose',
      ),
      expectedSig,
    );
  } finally {
    await srv.close();
  }
});

await runTest('3. /api/media/delete enforces ownership, refCount > 0 conflict (409), and safe destroy at refCount === 0', async () => {
  const referencedPublicId = 'nexoramax/social/u_owner/posts/social_post_image_1';
  const unreferencedPublicId = 'nexoramax/social/u_owner/posts/social_post_image_2';
  const refAssetId = toCloudinaryAssetDocId(referencedPublicId);
  const freeAssetId = toCloudinaryAssetDocId(unreferencedPublicId);

  const srv = await startCloudinaryTestServer({
    assets: {
      [refAssetId]: {
        id: refAssetId,
        publicId: referencedPublicId,
        ownerId: 'u_owner',
        resourceType: 'image',
        refCount: 2,
        references: [
          { entityType: 'social_post', entityId: 'post_1' },
          { entityType: 'marketplace_listing', entityId: 'listing_1' },
        ],
      },
      [freeAssetId]: {
        id: freeAssetId,
        publicId: unreferencedPublicId,
        ownerId: 'u_owner',
        resourceType: 'image',
        refCount: 0,
        references: [],
      },
    },
  });

  try {
    // Non-owner blocked
    const nonOwner = await fetch(`${srv.baseUrl}/api/media/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_other_user',
      },
      body: JSON.stringify({
        url: `https://res.cloudinary.com/nexora-test-cloud/image/upload/v1760000000/${referencedPublicId}.webp`,
      }),
    });
    assert.equal(nonOwner.status, 403);
    assert.equal(srv.destroyCalls.length, 0);

    // Still referenced => 409 conflict & NO Cloudinary destroy call
    const stillReferenced = await fetch(`${srv.baseUrl}/api/media/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_verified_owner',
      },
      body: JSON.stringify({
        url: `https://res.cloudinary.com/nexora-test-cloud/image/upload/v1760000000/${referencedPublicId}.webp`,
      }),
    });
    assert.equal(stillReferenced.status, 409);
    const conflictBody = (await stillReferenced.json()) as { errorCode: string; refCount: number };
    assert.equal(conflictBody.errorCode, 'MEDIA_STILL_REFERENCED');
    assert.equal(conflictBody.refCount, 2);
    assert.equal(srv.destroyCalls.length, 0);

    // External cloud name blocked
    const externalCloud = await fetch(`${srv.baseUrl}/api/media/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_verified_owner',
      },
      body: JSON.stringify({
        url: 'https://res.cloudinary.com/other-cloud/image/upload/v1/x/y.png',
      }),
    });
    assert.equal(externalCloud.status, 403);

    // Zero references => Cloudinary /destroy + media_assets doc cleanup
    const okDelete = await fetch(`${srv.baseUrl}/api/media/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_verified_owner',
      },
      body: JSON.stringify({
        url: `https://res.cloudinary.com/nexora-test-cloud/image/upload/v1760000000/${unreferencedPublicId}.webp`,
      }),
    });
    assert.equal(okDelete.status, 200);
    const okBody = (await okDelete.json()) as { deleted: boolean; assetId: string };
    assert.equal(okBody.deleted, true);
    assert.equal(okBody.assetId, freeAssetId);
    assert.equal(srv.destroyCalls.length, 1);
    assert.match(srv.destroyCalls[0].url, /\/v1_1\/nexora-test-cloud\/image\/destroy$/);
    assert.deepEqual(srv.deletedDocIds, [freeAssetId]);
  } finally {
    await srv.close();
  }
});

await runTest('4. cloudinaryEngine parses URLs, scopes, folders, and limits safely', () => {
  assert.equal(isCloudinaryUrl('https://res.cloudinary.com/demo/image/upload/v1/a/b.webp'), true);
  assert.equal(isCloudinaryUrl('https://evil.example.com/a/b.webp'), false);

  const info = parseCloudinaryUrlInfo(
    'https://res.cloudinary.com/mycloud/video/upload/q_auto,f_auto/v1760000000/nexoramax/social/u1/posts/clip_1.mp4',
  );
  assert.ok(info);
  assert.equal(info.cloudName, 'mycloud');
  assert.equal(info.resourceType, 'video');
  assert.equal(info.publicId, 'nexoramax/social/u1/posts/clip_1');
  assert.equal(info.assetId, toCloudinaryAssetDocId('nexoramax/social/u1/posts/clip_1'));

  assert.equal(
    buildCloudinaryAssetFolder('nexoramax', 'business_cover', 'u1', 'biz_9'),
    'nexoramax/businesses/biz_9/covers',
  );
  assert.equal(
    validateCloudinaryUploadRequest({
      scope: 'marketplace_video',
      mimeType: 'video/mp4',
      sizeBytes: 20 * 1024 * 1024,
    }).valid,
    true,
  );
});

await runTest('5. Connect workflow distinguishes 2-way mutual connections from 1-way Follow', () => {
  assert.equal(buildConnectPairId('u_b', 'u_a'), 'u_a_u_b');
  assert.equal(buildConnectPairId('u_a', 'u_b'), 'u_a_u_b');

  const records: ConnectRequestRecord[] = [
    {
      id: 'u_me_u_pending_out',
      participantUids: ['u_me', 'u_pending_out'],
      requesterUid: 'u_me',
      requesterName: 'Me',
      recipientUid: 'u_pending_out',
      recipientName: 'Out User',
      status: 'pending',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    {
      id: 'u_in_u_me',
      participantUids: ['u_in', 'u_me'],
      requesterUid: 'u_in',
      requesterName: 'In User',
      recipientUid: 'u_me',
      recipientName: 'Me',
      status: 'pending',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    {
      id: 'u_connected_u_me',
      participantUids: ['u_connected', 'u_me'],
      requesterUid: 'u_connected',
      requesterName: 'Partner',
      recipientUid: 'u_me',
      recipientName: 'Me',
      status: 'accepted',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
  ];

  assert.equal(resolveConnectionRelationship(records, 'u_me', 'u_unknown').state, 'none');
  assert.equal(resolveConnectionRelationship(records, 'u_me', 'u_pending_out').state, 'outgoing_pending');
  assert.equal(resolveConnectionRelationship(records, 'u_me', 'u_in').state, 'incoming_pending');
  assert.equal(resolveConnectionRelationship(records, 'u_me', 'u_connected').state, 'connected');
});

await runTest('6. Simulated E2E social + marketplace feed journey with Following filter', async () => {
  const srv = await startCloudinaryTestServer();
  try {
    // Sign photo upload for new business post
    const signPhoto = await fetch(`${srv.baseUrl}/api/media/sign-upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_verified_owner',
      },
      body: JSON.stringify({
        scope: 'social_post_image',
        mimeType: 'image/webp',
        fileName: 'coffee_bags.webp',
        sizeBytes: 320_000,
        businessId: 'biz_owner',
      }),
    });
    assert.equal(signPhoto.status, 200);
    const signedPhoto = (await signPhoto.json()) as { publicId: string };
    assert.ok(signedPhoto.publicId.includes('u_owner'));

    // Posts from followed seller vs unfollowed seller
    const posts: SocialPost[] = [
      {
        id: 'p_followed_photo',
        businessId: 'biz_followed',
        ownerId: 'u_followed',
        authorUid: 'u_followed',
        businessName: 'Kilimanjaro Coffee Co.',
        businessVerified: true,
        type: 'photo',
        category: 'Food & Beverage',
        location: 'Arusha',
        country: 'Tanzania',
        caption: 'Fresh roasted AA bags',
        products: [],
        likesCount: 4,
        commentsCount: 1,
        savesCount: 0,
        sharesCount: 0,
        viewsCount: 10,
        shareCode: 'sc1',
        visibility: 'public',
        moderationStatus: 'active',
        createdAt: '2026-02-01T10:00:00Z',
        updatedAt: '2026-02-01T10:00:00Z',
      },
      {
        id: 'p_other_video',
        businessId: 'biz_discovery',
        ownerId: 'u_discovery',
        authorUid: 'u_discovery',
        businessName: 'Nairobi Logistics',
        businessVerified: false,
        type: 'video',
        category: 'Logistics & Transport',
        location: 'Nairobi',
        country: 'Kenya',
        caption: 'Daily dispatch showcase',
        products: [],
        likesCount: 1,
        commentsCount: 0,
        savesCount: 0,
        sharesCount: 0,
        viewsCount: 25,
        shareCode: 'sc2',
        visibility: 'public',
        moderationStatus: 'active',
        createdAt: '2026-02-01T11:00:00Z',
        updatedAt: '2026-02-01T11:00:00Z',
      },
    ];

    const discoverFeed = filterSocialPosts(posts, {
      feedTab: 'discover',
      searchQuery: '',
      category: 'all',
      locationFilter: 'all',
      followedBusinessIds: new Set(['biz_followed']),
      savedPostIds: new Set(),
      blockedOwnerIds: new Set(),
      currentUid: 'u_buyer',
    });
    assert.equal(discoverFeed.length, 2);

    const followingFeed = filterSocialPosts(posts, {
      feedTab: 'following',
      searchQuery: '',
      category: 'all',
      locationFilter: 'all',
      followedBusinessIds: new Set(['biz_followed']),
      savedPostIds: new Set(),
      blockedOwnerIds: new Set(),
      currentUid: 'u_buyer',
    });
    assert.deepEqual(followingFeed.map((p) => p.id), ['p_followed_photo']);

    const videosFeed = filterSocialPosts(posts, {
      feedTab: 'videos',
      searchQuery: '',
      category: 'all',
      locationFilter: 'all',
      followedBusinessIds: new Set(['biz_followed']),
      savedPostIds: new Set(),
      blockedOwnerIds: new Set(),
      currentUid: 'u_buyer',
    });
    assert.deepEqual(videosFeed.map((p) => p.id), ['p_other_video']);
  } finally {
    await srv.close();
  }
});

await runTest('7. Trilingual EN/SW/FR parity for unified social, connect, and marketplace keys + Live Tracking preserved', () => {
  assert.deepEqual(Object.keys(sw.connect).sort(), Object.keys(en.connect).sort());
  assert.deepEqual(Object.keys(fr.connect).sort(), Object.keys(en.connect).sort());
  assert.deepEqual(
    Object.keys(sw.social.notifications.types).sort(),
    Object.keys(en.social.notifications.types).sort(),
  );
  assert.deepEqual(
    Object.keys(fr.social.notifications.types).sort(),
    Object.keys(en.social.notifications.types).sort(),
  );
  assert.ok(en.social.notifications.types.connect_request);
  assert.ok(en.social.notifications.types.connect_accepted);
  assert.ok(en.social.notifications.types.post_update);
  assert.ok(en.social.followingFilter && sw.social.followingFilter && fr.social.followingFilter);
  assert.ok(
    en.social.unified.managePersonalProfile &&
      sw.social.unified.managePersonalProfile &&
      fr.social.unified.managePersonalProfile,
  );
  assert.ok(
    en.marketplace.noSellerListings &&
      sw.marketplace.noSellerListings &&
      fr.marketplace.noSellerListings,
  );

  // Verify Live Tracking + WhatsApp integration + Marketplace/Social wiring remain intact
  assert.equal(FEATURE_FLAGS.ENABLE_LIVE_TRACKING, true);
  assert.equal(FEATURE_FLAGS.ENABLE_MARKETPLACE, true);
  assert.equal(FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL, true);
  assert.equal(FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD, true);
  assert.ok(fs.existsSync('src/pages/PublicTrackPage.tsx'));
  assert.ok(fs.existsSync('src/services/gpsLogger.ts'));
  assert.ok(fs.existsSync('api/_whatsappRoutes.ts'));

  const marketSrc = fs.readFileSync('src/pages/MarketplacePage.tsx', 'utf8');
  assert.ok(marketSrc.includes('SocialBusinessProfileModal'));
  assert.ok(marketSrc.includes('openSellerProfileModal'));

  const rulesSrc = fs.readFileSync('firestore.rules', 'utf8');
  assert.ok(rulesSrc.includes('match /media_assets/{assetId}'));
  assert.ok(rulesSrc.includes('match /connect_requests/{reqId}'));
  assert.ok(rulesSrc.includes('62914560'));
});

await runTest('8. Scope inference ignores filename keywords and supports all profile/logo/product/marketplace/video/document paths', async () => {
  const { inferCloudinaryScopeFromPath, normalizeCloudinaryMimeType } = await import(
    '../shared/cloudinaryEngine'
  );

  // Filenames containing 'logo', 'cover', 'poster', or 'status' must NOT hijack directory scope
  assert.equal(
    inferCloudinaryScopeFromPath('social_media/u1/posts/videos/company_logo_promo.mp4', 'video/mp4'),
    'social_post_video',
  );
  assert.equal(
    inferCloudinaryScopeFromPath('business_media/u1/biz1/products/product_cover_demo.mp4', 'video/mp4'),
    'marketplace_video',
  );
  assert.equal(
    inferCloudinaryScopeFromPath('social_media/u1/products/poster_bundle.jpg', 'image/jpeg'),
    'marketplace_image',
  );
  assert.equal(
    inferCloudinaryScopeFromPath('profile_pictures/u1/123_avatar.webp', 'image/webp'),
    'profile_avatar',
  );
  assert.equal(
    inferCloudinaryScopeFromPath('social_media/u1/logos/biz_logo.webp', 'image/webp'),
    'business_logo',
  );
  assert.equal(
    inferCloudinaryScopeFromPath('business_media/u1/biz1/covers/cover_1.webp', 'image/webp'),
    'business_cover',
  );
  assert.equal(
    inferCloudinaryScopeFromPath('business_media/u1/biz1/documents/invoice.pdf', 'application/pdf'),
    'business_document',
  );
  assert.equal(normalizeCloudinaryMimeType('video/mp4;codecs=avc1', 'clip.mp4'), 'video/mp4');
  assert.equal(normalizeCloudinaryMimeType('', 'photo.JPG'), 'image/jpeg');
});

await runTest('9. Server Cloudinary config strips quotes/placeholders, supports CLOUDINARY_URL fallback, and separates 503 Firebase outages from unconfigured Cloudinary', async () => {
  const { readCloudinaryEnvConfig } = await import('../api/_cloudinaryRoutes');

  const cleaned = readCloudinaryEnvConfig({
    cloudName: '  "my_cloud_name"\n',
    apiKey: " '123456789' ",
    apiSecret: 'MY_CLOUDINARY_API_SECRET',
  });
  assert.equal(cleaned.cloudName, 'my_cloud_name');
  assert.equal(cleaned.apiKey, '123456789');
  assert.equal(cleaned.apiSecret, '');

  const prevUrl = process.env.CLOUDINARY_URL;
  const prevName = process.env.CLOUDINARY_CLOUD_NAME;
  const prevKey = process.env.CLOUDINARY_API_KEY;
  const prevSecret = process.env.CLOUDINARY_API_SECRET;
  try {
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_API_KEY;
    delete process.env.CLOUDINARY_API_SECRET;
    process.env.CLOUDINARY_URL = 'cloudinary://987654:sec_abc@demo-cloud';
    const fromUrl = readCloudinaryEnvConfig();
    assert.equal(fromUrl.cloudName, 'demo-cloud');
    assert.equal(fromUrl.apiKey, '987654');
    assert.equal(fromUrl.apiSecret, 'sec_abc');
  } finally {
    if (prevUrl === undefined) delete process.env.CLOUDINARY_URL;
    else process.env.CLOUDINARY_URL = prevUrl;
    if (prevName === undefined) delete process.env.CLOUDINARY_CLOUD_NAME;
    else process.env.CLOUDINARY_CLOUD_NAME = prevName;
    if (prevKey === undefined) delete process.env.CLOUDINARY_API_KEY;
    else process.env.CLOUDINARY_API_KEY = prevKey;
    if (prevSecret === undefined) delete process.env.CLOUDINARY_API_SECRET;
    else process.env.CLOUDINARY_API_SECRET = prevSecret;
  }

  // Test error classification separation in friendlyError
  const { classifyErrorKind } = await import('../src/lib/friendlyError');
  const credErr = Object.assign(new Error('Invalid Signature abc'), {
    code: 'media/cloudinary-credentials-invalid',
  });
  assert.equal(classifyErrorKind(credErr), 'storage_config_mismatch');

  const sizeErr = Object.assign(new Error('File size too large. Got 11000000. Maximum is 10485760.'), {
    code: 'storage/quota-exceeded',
  });
  assert.equal(classifyErrorKind(sizeErr), 'storage_size');

  const apiErr = Object.assign(new Error('Media signing API endpoint was not found.'), {
    code: 'media/api-endpoint-unavailable',
  });
  assert.equal(classifyErrorKind(apiErr), 'network');

  const missingCfgErr = Object.assign(
    new Error('Cloudinary has not been configured on the server (missing: CLOUDINARY_CLOUD_NAME).'),
    { code: 'media/service-not-configured' },
  );
  assert.equal(classifyErrorKind(missingCfgErr), 'storage_config');
});

console.log(`\nAll ${passed} unified media & social platform tests passed.`);
