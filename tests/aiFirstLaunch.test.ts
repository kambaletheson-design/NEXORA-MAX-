import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FEATURE_FLAGS } from '../src/config/featureFlags.ts';
import { formatAiErrorForUser, normalizeAiLanguage } from '../src/lib/aiClient.ts';

test('launch feature flags keep live tracking, Marketplace, and Social active while hiding legacy Community and Logistics modules', () => {
  assert.equal(FEATURE_FLAGS.ENABLE_LIVE_TRACKING, true);
  assert.equal(FEATURE_FLAGS.ENABLE_MARKETPLACE, true);
  assert.equal(FEATURE_FLAGS.ENABLE_COMMUNITY, false);
  assert.equal(FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL, true);
  assert.equal(FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD, true);
  assert.equal(FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE, false);
  assert.equal(FEATURE_FLAGS.ENABLE_DELIVERY_MODULE, false);
  assert.equal(FEATURE_FLAGS.ENABLE_TRANSPORTATION_MODULE, false);
});

test('normalizeAiLanguage preserves all 15 supported languages including BCP-47 tags', () => {
  const cases: Array<[string | null | undefined, string]> = [
    ['en', 'en'],
    ['en-US', 'en'],
    ['sw', 'sw'],
    ['sw-TZ', 'sw'],
    ['fr-FR', 'fr'],
    ['ar-EG', 'ar'],
    ['es-ES', 'es'],
    ['pt-BR', 'pt'],
    ['de-DE', 'de'],
    ['zh-CN', 'zh'],
    ['ja-JP', 'ja'],
    ['hi-IN', 'hi'],
    ['it-IT', 'it'],
    ['ru-RU', 'ru'],
    ['tr-TR', 'tr'],
    ['id-ID', 'id'],
    ['ko-KR', 'ko'],
    ['xx-UNKNOWN', 'en'],
    [null, 'en'],
  ];

  for (const [input, expected] of cases) {
    assert.equal(normalizeAiLanguage(input), expected, `Expected ${input} -> ${expected}`);
  }
});

test('formatAiErrorForUser falls back safely for multilingual locales', () => {
  const swMsg = formatAiErrorForUser({ errorCode: 'AI_TIMEOUT', isTimeout: true, language: 'sw-TZ' });
  const frMsg = formatAiErrorForUser({ errorCode: 'AI_TIMEOUT', isTimeout: true, language: 'fr-FR' });
  const arFallbackMsg = formatAiErrorForUser({ errorCode: 'AI_TIMEOUT', isTimeout: true, language: 'ar-EG' });
  assert.match(swMsg, /AI/i);
  assert.match(frMsg, /IA/i);
  assert.match(arFallbackMsg, /timed out/i);
});
