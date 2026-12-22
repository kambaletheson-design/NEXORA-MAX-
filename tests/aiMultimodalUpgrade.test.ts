import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  detectVisualIntent,
  dropTrailingLoneSurrogate,
  extractAndStripVisualQuery,
  extractFallbackVisualQuery,
  normalizeRichMarkdownForChat,
  sanitizeStreamingVisualMarker,
} from '../shared/aiVisualTypes.js';
import { aiChatRequestSchema } from '../api/_securityMiddleware.js';
import { createApiApp } from '../api/_app.js';

async function withTestServer(
  app: ReturnType<typeof createApiApp>,
  fn: (baseUrl: string) => Promise<void>,
) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
}

async function runTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('extractAndStripVisualQuery extracts first tag and strips all occurrences and unclosed markers', () => {
    const empty = extractAndStripVisualQuery('');
    assert.equal(empty.cleanText, '');
    assert.equal(empty.visualQuery, null);

    const single = extractAndStripVisualQuery(
      'Here is how solar irrigation works. ☀️\n[[VISUAL_QUERY: solar water pump farm]]',
    );
    assert.equal(single.visualQuery, 'solar water pump farm');
    assert.equal(single.cleanText, 'Here is how solar irrigation works. ☀️');

    const multiple = extractAndStripVisualQuery(
      'Step 1\n[[VISUAL_QUERY: "maize" <drying>]]\nStep 2\n[[VISUAL_QUERY: second query]]\n[[VISUAL_QUERY: unclosed',
    );
    assert.equal(multiple.visualQuery, 'maize drying');
    assert.equal(multiple.cleanText, 'Step 1\n\nStep 2');
  });

  await test('sanitizeStreamingVisualMarker hides partial tags and never splits emoji surrogate pairs', () => {
    assert.equal(
      sanitizeStreamingVisualMarker('Tip: use fertilizer correctly [[VIS'),
      'Tip: use fertilizer correctly',
    );
    assert.equal(
      sanitizeStreamingVisualMarker('Summary [[VISUAL_QUERY: drip irrigation'),
      'Summary',
    );
    assert.equal(
      sanitizeStreamingVisualMarker('Done [[VISUAL_QUERY: coffee beans]]!'),
      'Done !',
    );
    assert.equal(
      sanitizeStreamingVisualMarker('Check [Sales Report] for TZS 100,000'),
      'Check [Sales Report] for TZS 100,000',
    );
    const completeEmoji = 'Habari! 📦';
    assert.equal(dropTrailingLoneSurrogate(completeEmoji), completeEmoji);
    const splitEmoji = completeEmoji.slice(0, completeEmoji.length - 1);
    assert.equal(dropTrailingLoneSurrogate(splitEmoji), 'Habari! ');
    assert.equal(sanitizeStreamingVisualMarker(splitEmoji), 'Habari!');
  });

  await test('detectVisualIntent and extractFallbackVisualQuery handle EN/SW/FR without triggering on ledger questions', () => {
    assert.deepEqual(detectVisualIntent('Mauzo ya leo yakoje?'), {
      requestsGeneratedImage: false,
      requestsVisual: false,
    });
    assert.deepEqual(detectVisualIntent('What are my sales and profit this month?'), {
      requestsGeneratedImage: false,
      requestsVisual: false,
    });
    assert.deepEqual(detectVisualIntent('Nionyeshe picha ya drip irrigation shambani'), {
      requestsGeneratedImage: false,
      requestsVisual: true,
    });
    assert.deepEqual(detectVisualIntent('Generate an AI image of a modern coffee shop'), {
      requestsGeneratedImage: true,
      requestsVisual: true,
    });
    assert.deepEqual(detectVisualIntent('Nitengenezee picha ya AI ya duka la kilimo'), {
      requestsGeneratedImage: true,
      requestsVisual: true,
    });
    assert.deepEqual(detectVisualIntent('Montre-moi une photo de panneaux solaires'), {
      requestsGeneratedImage: false,
      requestsVisual: true,
    });
    const fallback = extractFallbackVisualQuery('Show me a photo of solar panel roof');
    assert.ok(fallback && fallback.toLowerCase().includes('solar panel'));
  });

  await test('normalizeRichMarkdownForChat keeps Markdown structure and emojis while stripping scripts and visual tags', () => {
    const raw = [
      '## Sales Summary 📊',
      '',
      '**Total:** TZS 250,000',
      '',
      '| Item | Qty |',
      '| --- | --- |',
      '| Maize | 5 |',
      '',
      '1. Restock fast movers ✅',
      '<script>alert(1)</script>',
      '<style>.x{color:red}</style>',
      '[[VISUAL_QUERY: maize flour bag]]',
    ].join('\n');
    const clean = normalizeRichMarkdownForChat(raw);
    assert.ok(clean.includes('## Sales Summary 📊'));
    assert.ok(clean.includes('**Total:** TZS 250,000'));
    assert.ok(clean.includes('| Item | Qty |'));
    assert.ok(clean.includes('1. Restock fast movers ✅'));
    assert.ok(!clean.includes('<script>'));
    assert.ok(!clean.includes('<style>'));
    assert.ok(!clean.includes('VISUAL_QUERY'));
  });

  await test('aiChatRequestSchema validates base64 images and includeVisuals flag', () => {
    const validBase64 = Buffer.from('fake-jpeg-bytes-123456').toString('base64');
    const ok = aiChatRequestSchema.safeParse({
      message: 'Describe this product',
      includeVisuals: false,
      image: {
        data: validBase64,
        mimeType: 'image/jpeg',
        name: 'receipt.jpg',
      },
    });
    assert.equal(ok.success, true);

    const badMime = aiChatRequestSchema.safeParse({
      message: 'Describe this',
      image: {
        data: validBase64,
        mimeType: 'image/svg+xml',
      },
    });
    assert.equal(badMime.success, false);

    const badBase64 = aiChatRequestSchema.safeParse({
      message: 'Describe this',
      image: {
        data: 'not!valid@base64#data!!!',
        mimeType: 'image/png',
      },
    });
    assert.equal(badBase64.success, false);
  });

  await test('POST /api/ai/chat preserves Markdown & emojis, strips visual tag, and forwards image inlineData', async () => {
    const capturedContents: Array<unknown> = [];
    const sampleBase64 = Buffer.from('hello-image-payload-bytes').toString('base64');
    const app = createApiApp({
      aiDeps: {
        verifyToken: async () => ({
          uid: 'u-test-1',
          email: 'tester@example.com',
          emailVerified: true,
          disabled: false,
        }),
        generateContent: async (params) => {
          capturedContents.push(params.contents);
          return {
            text: '## Product Review 📦\n\nLooks like **clean maize flour** ✅.\n[[VISUAL_QUERY: maize flour packaging]]',
          };
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer mock-token',
        },
        body: JSON.stringify({
          message: 'What is in this photo?',
          language: 'en',
          includeVisuals: true,
          image: {
            data: sampleBase64,
            mimeType: 'image/jpeg',
            name: 'bag.jpg',
          },
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { reply?: string; visuals?: unknown[] };
      assert.ok(body.reply?.includes('## Product Review 📦'));
      assert.ok(body.reply?.includes('**clean maize flour** ✅'));
      assert.ok(!body.reply?.includes('VISUAL_QUERY'));
      assert.equal((body.visuals ?? []).length, 0);

      assert.equal(capturedContents.length, 1);
      const turns = capturedContents[0] as Array<{
        role: string;
        parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
      }>;
      const lastTurn = turns[turns.length - 1];
      assert.equal(lastTurn.role, 'user');
      const inlinePart = lastTurn.parts.find((p) => p.inlineData);
      assert.ok(inlinePart?.inlineData);
      assert.equal(inlinePart.inlineData.mimeType, 'image/jpeg');
      assert.equal(inlinePart.inlineData.data, sampleBase64);
    });
  });

  await test('POST /api/ai/chat attaches real reference photo via fallback query and discloses unconfigured AI generation honestly', async () => {
    const samplePhoto = {
      id: 'vis_test_1',
      title: 'Drip irrigation in field',
      imageUrl: 'https://api.openverse.org/v1/images/abc/thumb/',
      thumbnailUrl: 'https://api.openverse.org/v1/images/abc/thumb/',
      sourceUrl: 'https://openverse.org/image/abc',
      sourceLabel: 'Openverse' as const,
      attribution: 'Farmer Photo · CC BY 2.0',
      license: 'CC BY 2.0',
      isAiGenerated: false,
      alt: 'Drip irrigation',
    };

    const app = createApiApp({
      aiDeps: {
        verifyToken: async () => ({
          uid: 'u-vis-1',
          email: 'vis@example.com',
          emailVerified: true,
          disabled: false,
        }),
        generateContent: async () => ({
          text: 'Drip irrigation delivers water directly to plant roots 💧🌱.',
        }),
        searchVisuals: async () => ({
          visuals: [samplePhoto],
          status: 'ok',
          providersTried: ['openverse'],
          hadProviderError: false,
        }),
      },
    });

    await withTestServer(app, async (baseUrl) => {
      // Explicit real photo request even without Gemini emitting [[VISUAL_QUERY:...]]
      const resPhoto = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({
          message: 'Show me a photo of drip irrigation',
          language: 'en',
        }),
      });
      assert.equal(resPhoto.status, 200);
      const photoBody = (await resPhoto.json()) as {
        reply?: string;
        visuals?: Array<{ isAiGenerated: boolean; sourceLabel: string }>;
        visualStatus?: string;
      };
      assert.ok(photoBody.reply?.includes('💧🌱'));
      assert.equal(photoBody.visualStatus, 'ok');
      assert.equal(photoBody.visuals?.length, 1);
      assert.equal(photoBody.visuals?.[0].isAiGenerated, false);
      assert.equal(photoBody.visuals?.[0].sourceLabel, 'Openverse');

      // Explicit AI image generation request when generation isn't configured
      const resGen = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({
          message: 'Generate an AI image of drip irrigation system',
          language: 'en',
        }),
      });
      assert.equal(resGen.status, 200);
      const genBody = (await resGen.json()) as {
        visualStatus?: string;
        visualNotice?: string;
      };
      assert.equal(genBody.visualStatus, 'generation_not_configured');
      assert.ok(genBody.visualNotice?.toLowerCase().includes('not enabled'));
    });
  });

  await test('POST /api/ai/chat returns honest unavailable notice when visual lookup fails and marks generated images accurately', async () => {
    const appFail = createApiApp({
      aiDeps: {
        verifyToken: async () => ({
          uid: 'u-vis-fail',
          email: 'vis@example.com',
          emailVerified: true,
          disabled: false,
        }),
        generateContent: async () => ({
          text: 'Solar panels convert sunlight to electricity ☀️⚡.',
        }),
        searchVisuals: async () => ({
          visuals: [],
          status: 'unavailable',
          providersTried: ['openverse', 'wikimedia_commons', 'wikipedia'],
          hadProviderError: true,
        }),
      },
    });

    await withTestServer(appFail, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({
          message: 'Nionyeshe picha ya solar panel',
          language: 'sw',
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { visualStatus?: string; visualNotice?: string };
      assert.equal(body.visualStatus, 'unavailable');
      assert.ok(body.visualNotice?.toLowerCase().includes('haipatikani'));
    });

    const appGen = createApiApp({
      aiDeps: {
        verifyToken: async () => ({
          uid: 'u-gen-ok',
          email: 'gen@example.com',
          emailVerified: true,
          disabled: false,
        }),
        generateContent: async () => ({
          text: 'Here is a generated concept illustration 🎨.',
        }),
        generateImage: async () => ({
          ok: true,
          visual: {
            id: 'vis_ai_1',
            title: 'Modern solar kiosk',
            imageUrl: 'data:image/png;base64,iVBORw0KGgo=',
            thumbnailUrl: 'data:image/png;base64,iVBORw0KGgo=',
            sourceUrl: '',
            sourceLabel: 'NEXORA AI',
            attribution: 'AI-generated illustration (NEXORA AI)',
            isAiGenerated: true,
            alt: 'Modern solar kiosk',
          },
        }),
      },
    });

    await withTestServer(appGen, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({
          message: 'Generate an image of a modern solar kiosk',
          language: 'en',
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        visualStatus?: string;
        visuals?: Array<{ isAiGenerated: boolean; sourceLabel: string }>;
      };
      assert.equal(body.visualStatus, 'ok');
      assert.equal(body.visuals?.length, 1);
      assert.equal(body.visuals?.[0].isAiGenerated, true);
      assert.equal(body.visuals?.[0].sourceLabel, 'NEXORA AI');
    });
  });

  console.log(`\nALL ${passed} AI MULTIMODAL UPGRADE TESTS PASSED`);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
