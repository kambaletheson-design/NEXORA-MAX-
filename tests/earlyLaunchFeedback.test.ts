import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FEATURE_FLAGS } from '../src/config/featureFlags';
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

test('unified platform enables Marketplace and Social while preserving Live Tracking and keeping legacy Community/Kilimo off', () => {
  assert.equal(FEATURE_FLAGS.ENABLE_MARKETPLACE, true);
  assert.equal(FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL, true);
  assert.equal(FEATURE_FLAGS.ENABLE_COMMUNITY, false);
  assert.equal(FEATURE_FLAGS.ENABLE_AGRICULTURE_MODULE, false);
  assert.equal(FEATURE_FLAGS.ENABLE_LIVE_TRACKING, true);
});

test('Marketplace code, routes, and services are preserved for future reactivation', () => {
  assert.ok(fs.existsSync('src/pages/MarketplacePage.tsx'));
  assert.ok(fs.existsSync('src/components/marketplace/SellerDashboardPanel.tsx'));
  assert.ok(fs.existsSync('src/services/marketplaceService.ts'));
  assert.ok(fs.existsSync('shared/marketplaceEngine.ts'));
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.ok(appSrc.includes('FEATURE_FLAGS.ENABLE_MARKETPLACE'));
  assert.ok(appSrc.includes('path="/feedback"'));
});

test('firestore.rules enforces private user_feedback access and strict validation', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.ok(rules.includes('match /user_feedback/{feedbackId}'));
  assert.ok(rules.includes('resource.data.userId == request.auth.uid || isAdminCore()'));
  assert.ok(rules.includes("incoming().status == 'new'"));
  assert.ok(rules.includes('incoming().rating >= 1 && incoming().rating <= 5'));
});

test('AuthContext gates marketplace Firestore listeners on ENABLE_MARKETPLACE', () => {
  const authSrc = fs.readFileSync('src/contexts/AuthContext.tsx', 'utf8');
  assert.ok(authSrc.includes('if (FEATURE_FLAGS.ENABLE_MARKETPLACE)'));
  assert.ok(authSrc.includes('!FEATURE_FLAGS.ENABLE_MARKETPLACE || !authReady'));
});

test('EN/SW/FR feedback translations have complete parity', () => {
  assert.deepEqual(Object.keys(sw.feedback).sort(), Object.keys(en.feedback).sort());
  assert.deepEqual(Object.keys(fr.feedback).sort(), Object.keys(en.feedback).sort());
  assert.deepEqual(Object.keys(sw.feedback.categories).sort(), Object.keys(en.feedback.categories).sort());
  assert.deepEqual(Object.keys(fr.feedback.categories).sort(), Object.keys(en.feedback.categories).sort());
  assert.deepEqual(Object.keys(sw.feedback.features).sort(), Object.keys(en.feedback.features).sort());
  assert.deepEqual(Object.keys(fr.feedback.features).sort(), Object.keys(en.feedback.features).sort());
  assert.ok(en.more.items.feedback);
  assert.ok(sw.more.items.feedback);
  assert.ok(fr.more.items.feedback);
});

console.log(`\nAll ${passed} early-launch & feedback tests passed.`);
