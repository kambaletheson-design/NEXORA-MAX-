import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isChunkLoadError, retryDynamicImport } from '../src/lib/lazyWithRetry.ts';

test('isChunkLoadError detects Vite, Safari, and Webpack dynamic import errors', () => {
  assert.equal(
    isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://example.com/ServiceHubPage.tsx')),
    true,
  );
  assert.equal(
    isChunkLoadError(new Error('Importing a module script failed.')),
    true,
  );
  const chunkErr = new Error('Loading chunk 42 failed');
  chunkErr.name = 'ChunkLoadError';
  assert.equal(isChunkLoadError(chunkErr), true);

  assert.equal(isChunkLoadError(new Error('Cannot read properties of undefined')), false);
  assert.equal(isChunkLoadError(new Error('Permission denied')), false);
});

test('retryDynamicImport succeeds after transient dynamic import failure', async () => {
  let attempts = 0;
  let cleared = false;
  let reloaded = false;
  const delays: number[] = [];

  const result = await retryDynamicImport(
    async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new TypeError('Failed to fetch dynamically imported module: /src/pages/ServiceHubPage.tsx');
      }
      return { ok: true };
    },
    {
      delaysMs: [10, 20],
      sleep: async (ms) => {
        delays.push(ms);
      },
      onSuccess: () => {
        cleared = true;
      },
      onFinalChunkError: () => {
        reloaded = true;
        return true;
      },
    },
  );

  assert.deepEqual(result, { ok: true });
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [10, 20]);
  assert.equal(cleared, true);
  assert.equal(reloaded, false);
});

test('retryDynamicImport does not retry non-chunk errors', async () => {
  let attempts = 0;
  let reloaded = false;

  await assert.rejects(
    retryDynamicImport(
      async () => {
        attempts += 1;
        throw new Error('Unexpected syntax error inside component');
      },
      {
        delaysMs: [10, 20],
        sleep: async () => {},
        onFinalChunkError: () => {
          reloaded = true;
          return true;
        },
      },
    ),
    /Unexpected syntax error/,
  );

  assert.equal(attempts, 1);
  assert.equal(reloaded, false);
});
