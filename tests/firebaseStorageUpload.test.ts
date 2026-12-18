import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildBusinessMediaPath,
  buildUserProfilePicturePath,
  classifyStorageError,
  createBucketNotFoundError,
  findExistingCandidateBucket,
  isStorageErrorRetryable,
  normalizeUploadMimeType,
  probeStorageBucketMissing,
  resetBucketProbeCacheForTests,
  sanitizeStorageSegment,
} from '../src/lib/storageUpload.js';
import {
  containsSensitiveOrTechnicalDetails,
  getFriendlyErrorMessage,
  getFriendlyStorageErrorMessage,
} from '../src/lib/friendlyError.js';
import { isLikelyNetworkFailure } from '../shared/offlineSyncEngine.js';
import {
  normalizeImageMimeType,
  validateSocialImageFile,
} from '../shared/nexoraSocialEngine.js';
import { isNonRetryableMediaError } from '../src/services/socialUploadPipeline.js';

async function runTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('normalizeUploadMimeType normalizes mobile aliases, strips codecs, and infers missing MIME', () => {
    assert.equal(normalizeUploadMimeType('video/webm;codecs=vp8,opus', 'clip.webm'), 'video/webm');
    assert.equal(normalizeUploadMimeType('image/jpg', 'photo.jpg'), 'image/jpeg');
    assert.equal(normalizeUploadMimeType('video/x-m4v', 'clip.m4v'), 'video/mp4');
    assert.equal(normalizeUploadMimeType('audio/x-m4a', 'voice.m4a'), 'audio/mp4');
    assert.equal(normalizeUploadMimeType('', 'IMG_1024.PNG'), 'image/png');
    assert.equal(normalizeUploadMimeType('application/octet-stream', 'invoice.pdf'), 'application/pdf');
    assert.equal(normalizeUploadMimeType('', 'catalog_clip.mov'), 'video/quicktime');

    assert.equal(normalizeImageMimeType('IMG_2026.WEBP', ''), 'image/webp');
    assert.equal(normalizeImageMimeType('photo.jpg', 'image/jpg'), 'image/jpeg');
  });

  await test('validateSocialImageFile accepts mobile images with empty MIME type via extension', () => {
    const mobileJpg = validateSocialImageFile({
      size: 1024 * 512,
      type: '',
      name: 'IMG_20260405.JPG',
    });
    assert.equal(mobileJpg.valid, true);

    const emptyFile = validateSocialImageFile({
      size: 0,
      type: 'image/jpeg',
      name: 'empty.jpg',
    });
    assert.equal(emptyFile.valid, false);
  });

  await test('sanitizeStorageSegment and path builders block directory traversal', () => {
    assert.equal(sanitizeStorageSegment('../../etc/passwd'), 'etc_passwd');
    const avatarPath = buildUserProfilePicturePath('uid_123', '../my avatar?.png');
    assert.ok(avatarPath.startsWith('profile_pictures/uid_123/'));
    assert.equal(avatarPath.includes('..'), false);

    const bizDocPath = buildBusinessMediaPath('uid_123', 'biz_9', 'documents', '../../report 2026.pdf');
    assert.ok(bizDocPath.startsWith('business_media/uid_123/biz_9/documents/'));
    assert.equal(bizDocPath.includes('..'), false);
  });

  await test('classifyStorageError maps 404 bucket storage/unknown accurately and marks non-retryable', () => {
    const missingBucketErr = {
      code: 'storage/unknown',
      message: 'Firebase Storage: An unknown error occurred, please check the error payload for server response.',
      customData: {
        serverResponse: JSON.stringify({
          error: {
            code: 404,
            message: 'The specified bucket does not exist.',
          },
        }),
      },
    };

    const classified = classifyStorageError(missingBucketErr);
    assert.equal(classified.kind, 'bucket_not_found');
    assert.equal(classified.retryable, false);
    assert.equal(isStorageErrorRetryable(missingBucketErr), false);
    assert.equal(isLikelyNetworkFailure(missingBucketErr), false);
    assert.equal(isNonRetryableMediaError(missingBucketErr), true);

    const enFriendly = getFriendlyStorageErrorMessage(missingBucketErr, 'en');
    const swFriendly = getFriendlyStorageErrorMessage(missingBucketErr, 'sw');
    assert.ok(enFriendly.includes('Central media storage (Cloudinary) is not configured'));
    assert.ok(swFriendly.includes('Huduma ya kuhifadhi picha na video'));
    assert.equal(containsSensitiveOrTechnicalDetails(enFriendly), false);
    assert.equal(containsSensitiveOrTechnicalDetails(swFriendly), false);
    assert.equal(getFriendlyErrorMessage(missingBucketErr, { language: 'en' }), enFriendly);
  });

  await test('classifyStorageError distinguishes permission, auth, size, type, canceled, and retryable network errors', () => {
    const emailUnverified = {
      code: 'auth/email-not-verified',
      message: 'Please verify your email address before uploading media.',
    };
    assert.equal(classifyStorageError(emailUnverified).kind, 'permission_denied');
    assert.equal(isStorageErrorRetryable(emailUnverified), false);
    assert.equal(isLikelyNetworkFailure(emailUnverified), false);
    assert.equal(isNonRetryableMediaError(emailUnverified), true);

    const unauthorized = { code: 'storage/unauthorized', message: 'User does not have permission.' };
    assert.equal(classifyStorageError(unauthorized).kind, 'permission_denied');
    assert.equal(isLikelyNetworkFailure(unauthorized), false);

    const unauth = { code: 'storage/unauthenticated', message: 'User is unauthenticated.' };
    assert.equal(classifyStorageError(unauth).kind, 'auth_required');
    assert.equal(isLikelyNetworkFailure(unauth), false);

    const tooBig = { code: 'storage/quota-exceeded', message: 'Quota exceeded.' };
    assert.equal(classifyStorageError(tooBig).kind, 'file_too_large');
    assert.equal(isNonRetryableMediaError(tooBig), true);

    const netDrop = { code: 'storage/retry-limit-exceeded', message: 'Max retry time exceeded.' };
    assert.equal(classifyStorageError(netDrop).kind, 'no_internet');
    assert.equal(isStorageErrorRetryable(netDrop), true);
    assert.equal(isLikelyNetworkFailure(netDrop), true);
    assert.equal(isNonRetryableMediaError(netDrop), false);

    const canceled = new DOMException('Upload cancelled', 'AbortError');
    assert.equal(classifyStorageError(canceled).kind, 'canceled');
    assert.equal(isStorageErrorRetryable(canceled), false);
    assert.equal(isNonRetryableMediaError(canceled), true);
  });

  await test('firebase.ts and storage.rules declare explicit bucket URL, valid rules, and no (default) DB lookups', () => {
    const firebaseSrc = readFileSync(resolve(process.cwd(), 'src/lib/firebase.ts'), 'utf8');
    assert.ok(firebaseSrc.includes('getStorage(app, STORAGE_BUCKET_URL)'));
    assert.ok(firebaseSrc.includes('storage.maxUploadRetryTime'));

    const storageRules = readFileSync(resolve(process.cwd(), 'storage.rules'), 'utf8');
    assert.ok(storageRules.includes('match /profile_pictures/{uid}/{fileName}'));
    assert.ok(storageRules.includes('match /business_media/{uid}/{businessId}/{folder}/{fileName}'));
    assert.ok(storageRules.includes('match /social_media/{uid}/{folder}/videos/{fileName}'));
    assert.ok(storageRules.includes('match /community_posts/{uid}/{fileName}'));
    assert.ok(storageRules.includes('match /chat_media/{uid}/{targetId}/{fileName}'));
    assert.ok(storageRules.includes('match /chat_groups/{uid}/{groupId}/{fileName}'));
    assert.equal(
      storageRules.includes('firestore.get('),
      false,
      'storage.rules must not call firestore.get() because project uses named Firestore database',
    );
  });

  await test('probeStorageBucketMissing detects 404 missing bucket without misclassifying 403 or network errors', async () => {
    resetBucketProbeCacheForTests();
    const missing = await probeStorageBucketMissing(
      'missing.firebasestorage.app',
      async () =>
        new Response(
          JSON.stringify({
            error: { code: 404, message: 'The specified bucket does not exist.' },
          }),
          { status: 404 },
        ),
    );
    assert.equal(missing, true);

    const err = createBucketNotFoundError('missing.firebasestorage.app');
    assert.equal(classifyStorageError(err).kind, 'bucket_not_found');
    assert.equal(isStorageErrorRetryable(err), false);
    assert.equal(isNonRetryableMediaError(err), true);

    resetBucketProbeCacheForTests();
    const existingPrivate = await probeStorageBucketMissing(
      'exists.firebasestorage.app',
      async () => new Response('Forbidden', { status: 403 }),
    );
    assert.equal(existingPrivate, false);

    resetBucketProbeCacheForTests();
    const offline = await probeStorageBucketMissing('offline.firebasestorage.app', async () => {
      throw new Error('Failed to fetch');
    });
    assert.equal(offline, false);
    resetBucketProbeCacheForTests();
  });

  await test('findExistingCandidateBucket falls back to alternate project bucket when primary returns 404', async () => {
    resetBucketProbeCacheForTests();
    const found = await findExistingCandidateBucket(
      ['nexora-max.firebasestorage.app', 'nexora-max.appspot.com'],
      async (input) => {
        const url = String(input);
        if (url.includes('nexora-max.appspot.com')) {
          return new Response('Forbidden', { status: 403 });
        }
        return new Response(
          JSON.stringify({ error: { code: 404, message: 'The specified bucket does not exist.' } }),
          { status: 404 },
        );
      },
    );
    assert.equal(found, 'nexora-max.appspot.com');

    resetBucketProbeCacheForTests();
    const noneFound = await findExistingCandidateBucket(
      ['nexora-max.firebasestorage.app', 'nexora-max.appspot.com'],
      async () =>
        new Response(
          JSON.stringify({ error: { code: 404, message: 'The specified bucket does not exist.' } }),
          { status: 404 },
        ),
    );
    assert.equal(noneFound, null);
    resetBucketProbeCacheForTests();
  });

  await test('config_mismatch, permission, and network errors produce distinct localized messages without leaks', () => {
    const mismatch = { code: 'storage/no-default-bucket', message: 'No default bucket' };
    assert.equal(classifyStorageError(mismatch).kind, 'config_mismatch');
    const enMismatch = getFriendlyStorageErrorMessage(mismatch, 'en');
    const swMismatch = getFriendlyStorageErrorMessage(mismatch, 'sw');
    const frMismatch = getFriendlyStorageErrorMessage(mismatch, 'fr');
    assert.ok(enMismatch.includes('Central media upload configuration is incomplete'));
    assert.notEqual(enMismatch, swMismatch);
    assert.notEqual(enMismatch, frMismatch);
    assert.equal(containsSensitiveOrTechnicalDetails(enMismatch), false);
    assert.equal(containsSensitiveOrTechnicalDetails(swMismatch), false);
    assert.equal(containsSensitiveOrTechnicalDetails(frMismatch), false);

    const pickerSrc = readFileSync(resolve(process.cwd(), 'src/components/profile/ProfilePhotoPicker.tsx'), 'utf8');
    assert.ok(pickerSrc.includes('URL.createObjectURL'));
    assert.ok(pickerSrc.includes('URL.revokeObjectURL'));
    assert.ok(pickerSrc.includes('successMessage'));
    assert.ok(pickerSrc.includes('errorMessage'));

    const settingsSrc = readFileSync(resolve(process.cwd(), 'src/pages/ProfileSettingsPage.tsx'), 'utf8');
    assert.ok(settingsSrc.includes("context: 'storage'"));
    const firebaseSrc = readFileSync(resolve(process.cwd(), 'src/lib/firebase.ts'), 'utf8');
    assert.ok(firebaseSrc.includes('VITE_FIREBASE_STORAGE_BUCKET'));
    assert.ok(firebaseSrc.includes('getCandidateStorageBuckets'));
  });

  console.log(`\nAll ${passed} firebaseStorageUpload tests passed.`);
}

void runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
