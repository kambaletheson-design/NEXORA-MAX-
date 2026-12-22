import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  extractAndStripVisualQuery,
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
      'Here is how solar irrigation works.\n[[VISUAL_QUERY: solar water pump farm]]',
    );
    assert.equal(single.visualQuery, 'solar water pump farm');
    assert.equal(single.cleanText, 'Here is how solar irrigation works.');

    const multiple = extractAndStripVisualQuery(
      'Step 1\n[[VISUAL_QUERY: "maize" <drying>]]\nStep 2\n[[VISUAL_QUERY: second query]]\n[[VISUAL_QUERY: unclosed',
    );
    assert.equal(multiple.visualQuery, 'maize drying');
    assert.equal(multiple.cleanText, 'Step 1\n\nStep 2');
  });

  await test('sanitizeStreamingVisualMarker hides partial trailing marker without breaking normal brackets', () => {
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

      // Verify inlineData was passed to Gemini in the final user turn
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

  console.log(`\nALL ${passed} AI MULTIMODAL UPGRADE TESTS PASSED`);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
