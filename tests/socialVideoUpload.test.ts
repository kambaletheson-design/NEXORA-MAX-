import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildSocialUploadFingerprint,
  computeScaledVideoDimensions,
  computeUploadEtaSeconds,
  decideVideoCompressionStrategy,
  formatEtaRemaining,
  normalizeVideoMimeType,
  SOCIAL_MAX_RAW_VIDEO_BYTES,
  SOCIAL_MAX_VIDEO_BYTES,
  validateRawSocialVideoFile,
  validateSocialVideoFile,
} from '../shared/nexoraSocialEngine.js';
import {
  createSocialPostUploadPipelineExecutor,
  type PipelineDependencies,
  type SocialPostUploadRequest,
  type SocialUploadJobSnapshot,
} from '../src/services/socialUploadPipeline.js';
import type { UploadTransferProgress } from '../src/lib/mediaOptimizer.js';
import { SocialVideoPlayer } from '../src/components/social/SocialVideoPlayer.js';
import type { SocialPost } from '../src/types/domain.js';

async function runTests() {
  // -------------------------------------------------------------------------
  // 1. Video compression decision & mobile scaling rules
  // -------------------------------------------------------------------------
  assert.equal(normalizeVideoMimeType('VID_20261124.mp4', ''), 'video/mp4');
  assert.equal(
    normalizeVideoMimeType('IMG_0421.MOV', 'application/octet-stream'),
    'video/quicktime',
  );
  assert.equal(normalizeVideoMimeType('clip.webm', 'video/webm'), 'video/webm');

  // Raw file validator allows up to 100 MB raw input, final validator enforces 25 MB
  assert.equal(
    validateRawSocialVideoFile({ size: 48 * 1024 * 1024, type: '', name: 'android_vid.mp4' }, 30)
      .valid,
    true,
  );
  assert.equal(
    validateRawSocialVideoFile(
      { size: SOCIAL_MAX_RAW_VIDEO_BYTES + 1, type: 'video/mp4', name: 'huge.mp4' },
      30,
    ).valid,
    false,
  );
  assert.equal(
    validateSocialVideoFile({ size: 48 * 1024 * 1024, type: 'video/mp4', name: 'raw.mp4' }, 30)
      .valid,
    false,
  );

  // Already-optimized 720p small MP4 must NOT be unnecessarily compressed
  const smallPlan = decideVideoCompressionStrategy({
    sizeBytes: 4.5 * 1024 * 1024,
    durationSec: 25,
    width: 720,
    height: 1280,
    mimeType: 'video/mp4',
    lowBandwidth: false,
  });
  assert.equal(smallPlan.shouldCompress, false);
  assert.equal(smallPlan.reason, 'already_optimized');

  // Large 1080p MP4 MUST be compressed with even 720p dimensions and safe bitrate under 25 MB
  const largePlan = decideVideoCompressionStrategy({
    sizeBytes: 48 * 1024 * 1024,
    durationSec: 30,
    width: 1080,
    height: 1920,
    mimeType: 'video/mp4',
    lowBandwidth: false,
  });
  assert.equal(largePlan.shouldCompress, true);
  assert.equal(largePlan.reason, 'oversize_file');
  assert.equal(largePlan.targetWidth % 2, 0);
  assert.equal(largePlan.targetHeight % 2, 0);
  assert.ok(largePlan.targetWidth <= 720 && largePlan.targetHeight <= 1280);
  const estimatedOutputBytes = (largePlan.targetVideoBitrateBps * 30) / 8;
  assert.ok(estimatedOutputBytes < SOCIAL_MAX_VIDEO_BYTES);

  // 4K video with moderate size still compresses resolution down cleanly
  const uhdPlan = decideVideoCompressionStrategy({
    sizeBytes: 15 * 1024 * 1024,
    durationSec: 20,
    width: 2160,
    height: 3840,
    mimeType: 'video/mp4',
  });
  assert.equal(uhdPlan.shouldCompress, true);
  assert.equal(uhdPlan.reason, 'high_resolution');
  assert.equal(uhdPlan.targetWidth, 720);
  assert.equal(uhdPlan.targetHeight, 1280);

  // Low-bandwidth connection steps down resolution cap to 540p
  const scaledSlow = computeScaledVideoDimensions(1080, 1920, 540);
  assert.equal(scaledSlow.width, 540);
  assert.equal(scaledSlow.height, 960);

  // .mov container triggers cross-browser transcoding
  const movPlan = decideVideoCompressionStrategy({
    sizeBytes: 5 * 1024 * 1024,
    durationSec: 12,
    width: 720,
    height: 1280,
    mimeType: normalizeVideoMimeType('iphone.mov', 'video/quicktime'),
  });
  assert.equal(movPlan.shouldCompress, true);
  assert.equal(movPlan.reason, 'container_transcode');

  // -------------------------------------------------------------------------
  // 2. Real Upload ETA calculations (zero fake ETA before speed measurement)
  // -------------------------------------------------------------------------
  assert.equal(computeUploadEtaSeconds(0, 10_000_000, 0), null);
  assert.equal(computeUploadEtaSeconds(500_000, 10_000_000, 0), null);
  assert.equal(computeUploadEtaSeconds(5_000_000, 10_000_000, 1_000_000), 5);
  assert.equal(formatEtaRemaining(null), null);
  assert.equal(formatEtaRemaining(42), '~42s left');
  assert.equal(formatEtaRemaining(95), '~1m 35s left');

  // -------------------------------------------------------------------------
  // 3. Full Pipeline Simulation: Small Video, Slow Connection, Pause/Resume,
  //    Partial Publish Retry (zero duplicate storage uploads!), & Offline Fallback
  // -------------------------------------------------------------------------
  const makeFakeVideoFile = (name: string, sizeBytes: number, type = 'video/mp4') => {
    const file = new File([new Uint8Array(Math.min(sizeBytes, 1024))], name, {
      type,
      lastModified: 1_732_400_000_000,
    });
    Object.defineProperty(file, 'size', { value: sizeBytes });
    return file;
  };

  const baseReq = (file: File): SocialPostUploadRequest => ({
    uid: 'user_merchant_1',
    businessId: 'biz_1',
    ownerId: 'user_merchant_1',
    businessName: 'Kigali Wholesale Hub',
    businessVerified: true,
    type: 'video',
    category: 'Electronics',
    location: 'Kigali',
    country: 'Rwanda',
    caption: 'Fresh stock shipment arrived today',
    description: 'Order cartons directly.',
    file,
    products: [],
    visibility: 'public',
  });

  // 3A. Happy path with compression + real progress + separate stages
  {
    const stages: string[] = [];
    const uploadPaths: string[] = [];
    const etasSeen: Array<number | null> = [];
    const progressValues: number[] = [];

    const deps: PipelineDependencies = {
      allocateId: () => 'socp_fixed_001',
      isOnline: () => true,
      isLowBandwidth: () => true,
      inspectVideo: async () => ({
        durationSec: 22.4,
        width: 1080,
        height: 1920,
        posterBlob: new Blob(['poster'], { type: 'image/webp' }),
        posterMimeType: 'image/webp',
        posterPreviewUrl: null,
      }),
      compressVideo: async (_file, _meta, opts) => {
        opts.onProgress?.(50);
        opts.onProgress?.(100);
        const compressedBlob = new Blob(['compressed'], { type: 'video/mp4' });
        Object.defineProperty(compressedBlob, 'size', { value: 6_000_000 });
        return {
          blob: compressedBlob,
          mimeType: 'video/mp4',
          originalBytes: 42_000_000,
          sizeBytes: 6_000_000,
          compressed: true,
          width: 540,
          height: 960,
          decision: decideVideoCompressionStrategy({
            sizeBytes: 42_000_000,
            width: 1080,
            height: 1920,
            durationSec: 22.4,
            mimeType: 'video/mp4',
            lowBandwidth: true,
          }),
        };
      },
      optimizeImage: async (f) => ({
        blob: f,
        mimeType: 'image/webp',
        fileName: f.name,
        optimizedBytes: f.size,
        originalBytes: f.size,
      }),
      startStorageUpload: (path, blob, _type, onProgress) => {
        uploadPaths.push(path);
        const promise = (async () => {
          onProgress({
            pct: 25,
            bytesTransferred: Math.round(blob.size * 0.25),
            totalBytes: blob.size,
            bytesPerSecond: 300_000,
            etaSeconds: computeUploadEtaSeconds(blob.size * 0.25, blob.size, 300_000),
          });
          onProgress({
            pct: 75,
            bytesTransferred: Math.round(blob.size * 0.75),
            totalBytes: blob.size,
            bytesPerSecond: 300_000,
            etaSeconds: computeUploadEtaSeconds(blob.size * 0.75, blob.size, 300_000),
          });
          onProgress({
            pct: 100,
            bytesTransferred: blob.size,
            totalBytes: blob.size,
            bytesPerSecond: 300_000,
            etaSeconds: 0,
          });
          return `https://firebasestorage.googleapis.com/v0/b/nexora-max/o/${encodeURIComponent(path)}`;
        })();
        return {
          promise,
          pause: () => true,
          resume: () => true,
          cancel: () => true,
        };
      },
      publishPost: async (p) =>
        ({
          id: p.postId,
          ...p,
          likesCount: 0,
          commentsCount: 0,
          savesCount: 0,
          sharesCount: 0,
          viewsCount: 0,
          shareCode: `nx_${p.postId}`,
          moderationStatus: 'active',
        }) as unknown as SocialPost,
      queueOffline: async () => ({
        queueItemId: 'op_1',
        clientTxId: 'tx_1',
        postId: 'socp_fixed_001',
      }),
      sleep: async () => {},
    };

    const executor = createSocialPostUploadPipelineExecutor(deps);
    const run = executor.startRun(baseReq(makeFakeVideoFile('promo_42mb.mp4', 42_000_000)), (snap) => {
      if (stages[stages.length - 1] !== snap.stage) stages.push(snap.stage);
      if (snap.stage === 'uploading_video') {
        progressValues.push(snap.progressPct);
        etasSeen.push(snap.etaSeconds);
      }
    });

    const finalSnap = await run.promise;
    assert.equal(finalSnap.stage, 'completed');
    assert.equal(finalSnap.compressed, true);
    assert.equal(finalSnap.optimizedBytes, 6_000_000);
    assert.deepEqual(stages, [
      'queued',
      'optimizing',
      'uploading_poster',
      'uploading_video',
      'publishing',
      'completed',
    ]);
    assert.deepEqual(uploadPaths, [
      'social_media/user_merchant_1/posts/posters/socp_fixed_001.webp',
      'social_media/user_merchant_1/posts/videos/socp_fixed_001.mp4',
    ]);
    assert.ok(progressValues.includes(25) && progressValues.includes(75) && progressValues.includes(100));
    assert.ok(etasSeen.some((eta) => typeof eta === 'number' && eta > 0));
  }

  // 3B. Transient Firestore failure after Storage upload -> auto-retry WITHOUT re-uploading video
  {
    let storageUploadCount = 0;
    let firestoreAttempt = 0;
    const stages: string[] = [];

    const deps: PipelineDependencies = {
      allocateId: () => 'socp_retry_002',
      isOnline: () => true,
      isLowBandwidth: () => false,
      inspectVideo: async () => ({
        durationSec: 10,
        width: 720,
        height: 1280,
        posterBlob: new Blob(['poster'], { type: 'image/jpeg' }),
        posterMimeType: 'image/jpeg',
        posterPreviewUrl: null,
      }),
      compressVideo: async (file) => ({
        blob: file,
        mimeType: 'video/mp4',
        originalBytes: file.size,
        sizeBytes: file.size,
        compressed: false,
        width: 720,
        height: 1280,
        decision: decideVideoCompressionStrategy({
          sizeBytes: file.size,
          width: 720,
          height: 1280,
          durationSec: 10,
          mimeType: 'video/mp4',
        }),
      }),
      optimizeImage: async (f) => ({
        blob: f,
        mimeType: 'image/webp',
        fileName: f.name,
        optimizedBytes: f.size,
        originalBytes: f.size,
      }),
      startStorageUpload: (path, blob, _type, onProgress) => {
        storageUploadCount += 1;
        return {
          promise: (async () => {
            onProgress({
              pct: 100,
              bytesTransferred: blob.size,
              totalBytes: blob.size,
              bytesPerSecond: 1_000_000,
              etaSeconds: 0,
            });
            return `https://firebasestorage.googleapis.com/o/${encodeURIComponent(path)}`;
          })(),
          pause: () => true,
          resume: () => true,
          cancel: () => true,
        };
      },
      publishPost: async (p) => {
        firestoreAttempt += 1;
        if (firestoreAttempt === 1) {
          throw new Error('Failed to fetch: temporary Firestore timeout');
        }
        return { id: p.postId, ...p } as unknown as SocialPost;
      },
      queueOffline: async () => ({
        queueItemId: 'op_retry',
        clientTxId: 'tx_retry',
        postId: 'socp_retry_002',
      }),
      sleep: async () => {},
    };

    const executor = createSocialPostUploadPipelineExecutor(deps);
    const run = executor.startRun(
      baseReq(makeFakeVideoFile('small_3mb.mp4', 3_000_000)),
      (s) => {
        stages.push(s.stage);
      },
    );
    const result = await run.promise;
    assert.equal(result.stage, 'completed');
    assert.equal(firestoreAttempt, 2);
    assert.equal(storageUploadCount, 2, 'Poster and video must be uploaded only once across retries');
    assert.ok(stages.includes('retrying'));
  }

  // 3C. Pause/Resume + Offline Drop Recovery into IndexedDB queue
  {
    let online = true;
    let offlineQueuedRecord: {
      postId: string;
      hasCompressedBlob: boolean;
      hasPosterBlob: boolean;
      uploadedPosterUrl?: string;
    } | null = null;
    const snapshots: SocialUploadJobSnapshot[] = [];

    let resolvePausedUpload!: () => void;
    let rejectPausedUpload!: (err: Error) => void;
    let pauseCalled = false;
    let resumeCalled = false;

    const deps: PipelineDependencies = {
      allocateId: () => 'socp_offline_003',
      isOnline: () => online,
      isLowBandwidth: () => true,
      inspectVideo: async () => ({
        durationSec: 18,
        width: 1080,
        height: 1920,
        posterBlob: new Blob(['poster'], { type: 'image/webp' }),
        posterMimeType: 'image/webp',
        posterPreviewUrl: null,
      }),
      compressVideo: async () => {
        const blob = new Blob(['opt_vid'], { type: 'video/mp4' });
        Object.defineProperty(blob, 'size', { value: 4_500_000 });
        return {
          blob,
          mimeType: 'video/mp4',
          originalBytes: 30_000_000,
          sizeBytes: 4_500_000,
          compressed: true,
          width: 540,
          height: 960,
          decision: decideVideoCompressionStrategy({
            sizeBytes: 30_000_000,
            width: 1080,
            height: 1920,
            durationSec: 18,
            mimeType: 'video/mp4',
            lowBandwidth: true,
          }),
        };
      },
      optimizeImage: async (f) => ({
        blob: f,
        mimeType: 'image/webp',
        fileName: f.name,
        optimizedBytes: f.size,
        originalBytes: f.size,
      }),
      startStorageUpload: (path, blob, _type, onProgress) => {
        if (path.includes('/posters/')) {
          return {
            promise: (async () => {
              onProgress({
                pct: 100,
                bytesTransferred: blob.size,
                totalBytes: blob.size,
                bytesPerSecond: 500_000,
                etaSeconds: 0,
              });
              return 'https://firebasestorage.googleapis.com/poster_003.webp';
            })(),
            pause: () => true,
            resume: () => true,
            cancel: () => true,
          };
        }

        // Video upload waits until test exercises pause/resume and offline drop
        const promise = new Promise<string>((resolve, reject) => {
          resolvePausedUpload = () => resolve('https://firebasestorage.googleapis.com/vid_003.mp4');
          rejectPausedUpload = reject;
          onProgress({
            pct: 40,
            bytesTransferred: Math.round(blob.size * 0.4),
            totalBytes: blob.size,
            bytesPerSecond: 200_000,
            etaSeconds: 13,
          });
        });

        return {
          promise,
          pause: () => {
            pauseCalled = true;
            return true;
          },
          resume: () => {
            resumeCalled = true;
            return true;
          },
          cancel: () => true,
        };
      },
      publishPost: async (p) => ({ id: p.postId, ...p }) as unknown as SocialPost,
      queueOffline: async (params) => {
        offlineQueuedRecord = {
          postId: params.postId,
          hasCompressedBlob: Boolean(params.preCompressedVideoBlob),
          hasPosterBlob: Boolean(params.preExtractedPosterBlob),
          uploadedPosterUrl: params.uploadedPosterUrl,
        };
        return {
          queueItemId: `op_${params.postId}`,
          clientTxId: `tx_${params.postId}`,
          postId: params.postId,
        };
      },
      sleep: async () => {},
    };

    const executor = createSocialPostUploadPipelineExecutor(deps);
    const run = executor.startRun(
      baseReq(makeFakeVideoFile('slow_30mb.mp4', 30_000_000)),
      (s) => snapshots.push(s),
    );

    // Wait until video upload stage starts
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(run.pause(), true);
    assert.equal(pauseCalled, true);
    assert.equal(snapshots[snapshots.length - 1].stage, 'paused');

    assert.equal(run.resume(), true);
    assert.equal(resumeCalled, true);
    assert.equal(snapshots[snapshots.length - 1].stage, 'uploading_video');

    // Simulate sudden offline drop mid-upload
    online = false;
    rejectPausedUpload(new Error('network error during upload'));
    const finalSnap = await run.promise;
    assert.equal(finalSnap.stage, 'queued_offline');
    assert.deepEqual(offlineQueuedRecord, {
      postId: 'socp_offline_003',
      hasCompressedBlob: true,
      hasPosterBlob: true,
      uploadedPosterUrl: 'https://firebasestorage.googleapis.com/poster_003.webp',
    });
    assert.ok(typeof resolvePausedUpload === 'function');
  }

  // -------------------------------------------------------------------------
  // 4. Duplicate Upload Prevention & Non-Retryable Invalid File Handling
  // -------------------------------------------------------------------------
  const f1 = makeFakeVideoFile('catalog_clip.mp4', 7_200_000);
  const f2 = makeFakeVideoFile('catalog_clip.mp4', 7_200_000);
  const fp1 = buildSocialUploadFingerprint({
    uid: 'u1',
    businessId: 'b1',
    postType: 'video',
    caption: '  New Arrivals  ',
    fileName: f1.name,
    fileSize: f1.size,
    fileLastModified: f1.lastModified,
  });
  const fp2 = buildSocialUploadFingerprint({
    uid: 'u1',
    businessId: 'b1',
    postType: 'video',
    caption: 'new arrivals',
    fileName: f2.name,
    fileSize: f2.size,
    fileLastModified: f2.lastModified,
  });
  assert.equal(fp1, fp2);

  // Oversized > 100 MB fails immediately without burning retry sleeps
  {
    let sleepCalls = 0;
    const executor = createSocialPostUploadPipelineExecutor({
      ...({} as PipelineDependencies),
      allocateId: () => 'socp_invalid',
      isOnline: () => true,
      isLowBandwidth: () => false,
      inspectVideo: async () => {
        throw new Error('Should not inspect invalid raw file');
      },
      compressVideo: async () => {
        throw new Error('Should not compress invalid raw file');
      },
      optimizeImage: async () => {
        throw new Error('unused');
      },
      startStorageUpload: () => {
        throw new Error('unused');
      },
      publishPost: async () => {
        throw new Error('unused');
      },
      queueOffline: async () => {
        throw new Error('unused');
      },
      sleep: async () => {
        sleepCalls += 1;
      },
    });
    const invalidRun = executor.startRun(
      baseReq(makeFakeVideoFile('too_big.mp4', SOCIAL_MAX_RAW_VIDEO_BYTES + 1024)),
      () => {},
    );
    const failed = await invalidRun.promise;
    assert.equal(failed.stage, 'failed');
    assert.equal(sleepCalls, 0);
  }

  // -------------------------------------------------------------------------
  // 5. Playback Lazy-Loading, Security Rules & Range-Request SW Bypass
  // -------------------------------------------------------------------------
  const playerHtml = renderToStaticMarkup(
    React.createElement(SocialVideoPlayer, {
      src: 'https://firebasestorage.googleapis.com/v0/b/nexora-max.firebasestorage.app/o/social_media%2Fu1%2Fposts%2Fvideos%2Fdemo.mp4',
      posterUrl:
        'https://firebasestorage.googleapis.com/v0/b/nexora-max.firebasestorage.app/o/social_media%2Fu1%2Fposts%2Fposters%2Fdemo.webp',
      durationSec: 18,
      caption: 'Wholesale maize bags',
    }),
  );
  assert.ok(playerHtml.includes('data-nexora-video-player="true"'));
  assert.ok(playerHtml.includes('loading="lazy"'));
  assert.ok(playerHtml.includes('playsInline'));
  assert.ok(playerHtml.includes('aria-label="Play video"'));
  assert.ok(
    !playerHtml.includes('demo.mp4" '),
    'Video <video> tag must NOT eagerly attach src on initial SSR/offscreen mount',
  );

  // Verify Storage Rules security constraints
  const storageRules = readFileSync(resolve(process.cwd(), 'storage.rules'), 'utf8');
  assert.ok(storageRules.includes('request.auth.uid == uid'));
  assert.ok(storageRules.includes('request.auth.token.email_verified == true'));
  assert.ok(storageRules.includes('25 * 1024 * 1024'));
  assert.ok(storageRules.includes('8 * 1024 * 1024'));
  assert.ok(storageRules.includes('allow read, write: if false;'));

  // Verify Vite PWA Workbox skips caching Firebase Storage video / 206 Range requests
  const viteConfig = readFileSync(resolve(process.cwd(), 'vite.config.ts'), 'utf8');
  assert.ok(viteConfig.includes("request.destination === 'video'"));
  assert.ok(viteConfig.includes("request.headers.has('range')"));
  assert.ok(viteConfig.includes("handler: 'NetworkOnly'"));

  // -------------------------------------------------------------------------
  // 6. Concurrent retry() deduplication & mobile decoder/throttling checks
  // -------------------------------------------------------------------------
  {
    let storageUploadStarts = 0;
    let publishCalls = 0;
    let resolveActiveUpload!: (url: string) => void;
    let resumeCalls = 0;

    const executor = createSocialPostUploadPipelineExecutor({
      allocateId: () => 'socp_dedup_retry',
      isOnline: () => true,
      isLowBandwidth: () => false,
      inspectVideo: async () => ({
        durationSec: 12,
        width: 720,
        height: 1280,
        posterBlob: null,
        posterMimeType: 'image/webp',
        posterPreviewUrl: null,
      }),
      compressVideo: async (file, meta) => ({
        blob: file,
        mimeType: 'video/mp4',
        sizeBytes: file.size,
        originalBytes: file.size,
        compressed: false,
        width: meta.width,
        height: meta.height,
        decision: decideVideoCompressionStrategy({
          sizeBytes: file.size,
          width: meta.width,
          height: meta.height,
          durationSec: meta.durationSec,
          mimeType: 'video/mp4',
        }),
      }),
      optimizeImage: async (f) => ({
        blob: f,
        mimeType: 'image/webp',
        fileName: f.name,
        optimizedBytes: f.size,
        originalBytes: f.size,
      }),
      startStorageUpload: () => {
        storageUploadStarts += 1;
        return {
          promise: new Promise<string>((resolve) => {
            resolveActiveUpload = resolve;
          }),
          pause: () => true,
          resume: () => {
            resumeCalls += 1;
            return true;
          },
          cancel: () => true,
        };
      },
      publishPost: async (p) => {
        publishCalls += 1;
        return {
          id: p.postId,
          ...p,
          likesCount: 0,
          commentsCount: 0,
          savesCount: 0,
          sharesCount: 0,
          viewsCount: 0,
          shareCode: `nx_${p.postId}`,
          moderationStatus: 'active',
        } as unknown as SocialPost;
      },
      queueOffline: async () => ({
        queueItemId: 'q1',
        clientTxId: 'tx1',
        postId: 'socp_dedup_retry',
      }),
      sleep: async () => undefined,
    });

    const run = executor.startRun(
      baseReq(makeFakeVideoFile('concurrent_retry.mp4', 4_000_000)),
      () => {},
    );
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(storageUploadStarts, 1);

    // Calling retry() mid-upload must NOT start a second duplicate upload
    const retryActivePromise = run.retry();
    assert.equal(storageUploadStarts, 1);

    // Pause then call retry(): must resume existing controller without starting a second upload
    assert.equal(run.pause(), true);
    const retryPausedPromise = run.retry();
    assert.equal(resumeCalls, 1);
    assert.equal(storageUploadStarts, 1);

    resolveActiveUpload('https://firebasestorage.googleapis.com/v0/b/nexora-max/o/ok.mp4');
    const [done1, done2, done3] = await Promise.all([
      run.promise,
      retryActivePromise,
      retryPausedPromise,
    ]);
    assert.equal(done1.stage, 'completed');
    assert.equal(done2.stage, 'completed');
    assert.equal(done3.stage, 'completed');
    assert.equal(publishCalls, 1);
  }

  const mediaOptimizerSrc = readFileSync(resolve(process.cwd(), 'src/lib/mediaOptimizer.ts'), 'utf8');
  assert.ok(mediaOptimizerSrc.includes("video.removeAttribute('src')"));
  assert.ok(mediaOptimizerSrc.includes('lastProgressEmitMs'));

  const videoCompressorSrc = readFileSync(resolve(process.cwd(), 'src/lib/videoCompressor.ts'), 'utf8');
  assert.ok(videoCompressorSrc.includes('minFrameIntervalMs'));
  assert.ok(videoCompressorSrc.includes("audioCtx.state === 'suspended'"));

  const statusModalsSrc = readFileSync(
    resolve(process.cwd(), 'src/components/social/SocialStatusModals.tsx'),
    'utf8',
  );
  assert.ok(statusModalsSrc.includes('uploadAbortRef'));
  assert.ok(statusModalsSrc.includes('signal: controller.signal'));

  // -------------------------------------------------------------------------
  // 7. Multi-photo upload, retry preservation, unsafe-URL block & .mov fixes
  // -------------------------------------------------------------------------
  {
    const uploadedPaths: string[] = [];
    let publishAttempts = 0;
    let publishedPayload: { mediaUrl?: string; mediaUrls?: string[] } | null = null;
    const p1 = new File([new Uint8Array(512)], 'item_front.jpg', { type: 'image/jpeg' });
    const p2 = new File([new Uint8Array(512)], 'item_side.jpg', { type: 'image/jpeg' });
    const p3 = new File([new Uint8Array(512)], 'item_pack.jpg', { type: 'image/jpeg' });

    const executor = createSocialPostUploadPipelineExecutor({
      allocateId: () => 'socp_multi_001',
      isOnline: () => true,
      isLowBandwidth: () => false,
      inspectVideo: async () => {
        throw new Error('unused');
      },
      compressVideo: async () => {
        throw new Error('unused');
      },
      optimizeImage: async (f) => ({
        blob: f,
        mimeType: 'image/webp',
        fileName: f.name.replace(/\.jpg$/, '.webp'),
        optimizedBytes: f.size,
        originalBytes: f.size,
      }),
      startStorageUpload: (path, blob, _type, onProgress) => {
        uploadedPaths.push(path);
        return {
          promise: (async () => {
            onProgress({
              pct: 100,
              bytesTransferred: blob.size,
              totalBytes: blob.size,
              bytesPerSecond: 100_000,
              etaSeconds: 0,
            });
            return `https://firebasestorage.googleapis.com/v0/b/nexora-max/o/${encodeURIComponent(path)}`;
          })(),
          pause: () => true,
          resume: () => true,
          cancel: () => true,
        };
      },
      publishPost: async (p) => {
        publishAttempts += 1;
        if (publishAttempts === 1) {
          throw new Error('Failed to fetch: temporary Firestore timeout');
        }
        publishedPayload = { mediaUrl: p.mediaUrl, mediaUrls: p.mediaUrls };
        return { id: p.postId, ...p } as unknown as SocialPost;
      },
      queueOffline: async () => ({
        queueItemId: 'q_multi',
        clientTxId: 'tx_multi',
        postId: 'socp_multi_001',
      }),
      sleep: async () => {},
    });

    const run = executor.startRun(
      {
        uid: 'u_seller',
        businessId: 'biz_seller',
        ownerId: 'u_seller',
        businessName: 'Arusha Market',
        businessVerified: false,
        type: 'photo',
        category: 'Wholesale',
        location: 'Arusha',
        country: 'Tanzania',
        caption: '3-angle product set',
        file: p1,
        files: [p1, p2, p3],
        products: [],
        visibility: 'public',
      },
      () => {},
    );
    const done = await run.promise;
    assert.equal(done.stage, 'completed');
    assert.equal(publishAttempts, 2);
    assert.equal(uploadedPaths.length, 3, 'Already-uploaded photos must NOT re-upload on retry');
    const finalPublished = publishedPayload as { mediaUrl?: string; mediaUrls?: string[] } | null;
    assert.equal(finalPublished?.mediaUrls?.length, 3);
    assert.equal(finalPublished?.mediaUrl, finalPublished?.mediaUrls?.[0]);
  }

  // Unsafe/empty storage URL MUST fail publish instead of falsely marking completed
  {
    const executor = createSocialPostUploadPipelineExecutor({
      allocateId: () => 'socp_badurl',
      isOnline: () => true,
      isLowBandwidth: () => false,
      inspectVideo: async () => ({
        durationSec: 10,
        width: 720,
        height: 1280,
        posterBlob: null,
        posterMimeType: 'image/jpeg',
        posterPreviewUrl: null,
      }),
      compressVideo: async (file) => ({
        blob: file,
        mimeType: 'video/mp4',
        originalBytes: file.size,
        sizeBytes: file.size,
        compressed: false,
        width: 720,
        height: 1280,
        decision: decideVideoCompressionStrategy({
          sizeBytes: file.size,
          width: 720,
          height: 1280,
          durationSec: 10,
          mimeType: 'video/mp4',
        }),
      }),
      optimizeImage: async (f) => ({
        blob: f,
        mimeType: 'image/webp',
        fileName: f.name,
        optimizedBytes: f.size,
        originalBytes: f.size,
      }),
      startStorageUpload: () => ({
        promise: Promise.resolve(''),
        pause: () => true,
        resume: () => true,
        cancel: () => true,
      }),
      publishPost: async () => {
        throw new Error('publishPost must never be called without a confirmed storage URL');
      },
      queueOffline: async () => {
        throw new Error('unused');
      },
      sleep: async () => {},
    });
    const run = executor.startRun(
      baseReq(makeFakeVideoFile('clip.mp4', 2_000_000)),
      () => {},
    );
    const snap = await run.promise;
    assert.equal(snap.stage, 'failed');
  }

  assert.ok(
    !videoCompressorSrc.includes("video.crossOrigin = 'anonymous'"),
    'Local blob video decoding must not set crossOrigin=anonymous',
  );
  assert.ok(
    !videoCompressorSrc.includes("normalizedMime !== 'video/quicktime'"),
    'Valid <=25 MB .mov files must fall back cleanly when transcoding fails',
  );
  const firestoreRules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.ok(firestoreRules.includes("'mediaUrls'"));
  assert.ok(firestoreRules.includes('incoming().mediaUrls.size() <= 6'));

  console.log('ALL NEXORA SOCIAL VIDEO UPLOAD & PLAYBACK TESTS PASSED');
}

void runTests();
