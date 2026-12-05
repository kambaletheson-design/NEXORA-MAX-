import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../api/_app.js';
import { validatePasswordStrength } from '../shared/securityHardening.js';
import { getFriendlyAuthErrorMessage } from '../src/lib/friendlyError.js';
import { en } from '../src/locales/en.js';
import { sw } from '../src/locales/sw.js';
import { fr } from '../src/locales/fr.js';

async function runAuthAuditAndRepairTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('1. Password strength validator enforces complexity and rejects common passwords', () => {
    const weakShort = validatePasswordStrength('Ab1!');
    assert.equal(weakShort.valid, false);
    assert.equal(weakShort.checks.minLength, false);

    const common = validatePasswordStrength('Passw0rd!');
    assert.equal(common.valid, false);
    assert.equal(common.checks.notCommon, false);

    const missingSymbol = validatePasswordStrength('NexoraBiz2026');
    assert.equal(missingSymbol.valid, false);
    assert.equal(missingSymbol.checks.hasSymbol, false);

    const strong = validatePasswordStrength('Kibo#2026Market!');
    assert.equal(strong.valid, true);
    assert.equal(strong.score, 100);
  });

  await test('2. getFriendlyAuthErrorMessage covers mobile popup, action code, and duplicate account errors in EN & SW without exposing raw codes', () => {
    const cases: Array<[string, string, string]> = [
      ['auth/popup-blocked', 'en', 'allow popups'],
      ['auth/popup-blocked', 'sw', 'madirisha ibukizi'],
      ['auth/cancelled-popup-request', 'en', 'tap again'],
      ['auth/operation-not-supported-in-this-environment', 'en', 'not supported'],
      ['auth/expired-action-code', 'sw', 'kimeisha muda'],
      ['auth/invalid-action-code', 'en', 'expired or already been used'],
      ['auth/missing-password', 'en', 'Please enter your password'],
      ['auth/email-already-in-use', 'en', 'already exists'],
      ['auth/email-already-in-use', 'sw', 'tayari ipo'],
      ['auth/too-many-requests', 'en', 'Too many attempts'],
    ];

    for (const [code, lang, snippet] of cases) {
      const res = getFriendlyAuthErrorMessage({ code, message: `Firebase: Error (${code}).` }, lang);
      assert.equal(res.code, code);
      assert.ok(
        res.message.toLowerCase().includes(snippet.toLowerCase()),
        `Expected "${res.message}" to contain "${snippet}" for ${code} (${lang})`,
      );
      assert.equal(res.message.includes('Firebase:'), false);
    }
  });

  await test('3. Auth locale keys stay 100% in sync across EN, SW, and FR', () => {
    const enAuthKeys = Object.keys(en.auth).sort();
    const swAuthKeys = Object.keys(sw.auth).sort();
    const frAuthKeys = Object.keys(fr.auth).sort();
    assert.deepEqual(swAuthKeys, enAuthKeys);
    assert.deepEqual(frAuthKeys, enAuthKeys);
  });

  await test('4. Express protected API routes reject missing, malformed, or forged Bearer tokens with 401/403', async () => {
    const app = createApiApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));

    try {
      const addr = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${addr.port}`;

      const protectedRequests: Array<{ method: 'GET' | 'POST'; path: string; body?: unknown }> = [
        { method: 'GET', path: '/api/admin/session' },
        { method: 'GET', path: '/api/notifications/push-status' },
        { method: 'POST', path: '/api/notifications/send-push', body: { title: 'x', body: 'y', tokens: ['a'.repeat(20)] } },
        { method: 'POST', path: '/api/ai/analyze', body: { businessContext: { businessName: 'Test' } } },
        { method: 'POST', path: '/api/ai/chat', body: { message: 'hello' } },
        { method: 'POST', path: '/api/messaging/notify', body: { eventType: 'direct_message', targetId: 'c1', messageId: 'm1', senderName: 'A' } },
        { method: 'POST', path: '/api/security/evaluate', body: {} },
        { method: 'POST', path: '/api/security/validate-action', body: {} },
        { method: 'POST', path: '/api/logistics/tracking-code', body: { businessId: 'biz_1' } },
        { method: 'POST', path: '/api/admin/users/u_test/status', body: { accountStatus: 'suspended' } },
      ];

      for (const reqSpec of protectedRequests) {
        const unauthRes = await fetch(`${base}${reqSpec.path}`, {
          method: reqSpec.method,
          headers: reqSpec.body ? { 'Content-Type': 'application/json' } : undefined,
          body: reqSpec.body ? JSON.stringify(reqSpec.body) : undefined,
        });
        assert.equal(unauthRes.status, 401, `${reqSpec.method} ${reqSpec.path} should reject missing token with 401`);

        const forgedRes = await fetch(`${base}${reqSpec.path}`, {
          method: reqSpec.method,
          headers: {
            Authorization: 'Bearer forged.jwt.token',
            ...(reqSpec.body ? { 'Content-Type': 'application/json' } : {}),
          },
          body: reqSpec.body ? JSON.stringify(reqSpec.body) : undefined,
        });
        assert.equal(forgedRes.status, 401, `${reqSpec.method} ${reqSpec.path} should reject forged token with 401`);
      }

      // Public cron endpoints without valid secret reject with 401/503 (never 200)
      const cronRes = await fetch(`${base}/api/notifications/cron`);
      assert.ok(cronRes.status === 401 || cronRes.status === 503);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });

  await test('5. Auth infrastructure invariants hold in source, Firestore rules, and PWA config', () => {
    const root = process.cwd();
    const firebaseTs = readFileSync(path.join(root, 'src/lib/firebase.ts'), 'utf8');
    const authPageTsx = readFileSync(path.join(root, 'src/pages/AuthPage.tsx'), 'utf8');
    const adminPageTsx = readFileSync(path.join(root, 'src/pages/AdminLoginPage.tsx'), 'utf8');
    const firestoreServiceTs = readFileSync(path.join(root, 'src/services/firestoreService.ts'), 'utf8');
    const authContextTsx = readFileSync(path.join(root, 'src/contexts/AuthContext.tsx'), 'utf8');
    const viteConfigTs = readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
    const rulesText = readFileSync(path.join(root, 'firestore.rules'), 'utf8');

    // IndexedDB-first Auth persistence initialized synchronously
    assert.ok(firebaseTs.includes('initializeAuth('));
    assert.ok(firebaseTs.includes('indexedDBLocalPersistence'));
    assert.ok(firebaseTs.includes('browserPopupRedirectResolver'));

    // Mobile popup gesture preserved: no await authPersistencePromise immediately before signInWithPopup
    assert.equal(/await\s+authPersistencePromise[\s\S]{0,80}signInWithPopup/.test(authPageTsx), false);
    assert.equal(/await\s+authPersistencePromise[\s\S]{0,80}signInWithPopup/.test(adminPageTsx), false);

    // Transactional duplicate-profile protection
    assert.ok(firestoreServiceTs.includes('runTransaction(db, async (tx)'));
    assert.ok(authContextTsx.includes('getDocFromServer(doc(db, \'users\', user.uid))'));

    // Workbox SW excludes /__/ Firebase Auth routes
    assert.ok(viteConfigTs.includes('/^\\/__\\//'));

    // Firestore rules harden user role/status immutability & PII privacy & canBizUpdate
    assert.ok(rulesText.includes('function canBizUpdate(perm, keys) {\n      return isAdmin() ||'));
    assert.ok(rulesText.includes('incoming().role == existing().role'));
    assert.ok(rulesText.includes('allow list: if false;'));
  });

  console.log(`\nALL AUTH AUDIT & REPAIR TESTS PASSED (${passed}/${passed})`);
}

void runAuthAuditAndRepairTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
