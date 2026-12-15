import assert from 'node:assert/strict';
import fs from 'node:fs';
import { en } from '../src/locales/en';
import { sw } from '../src/locales/sw';
import { fr } from '../src/locales/fr';
import {
  getFriendlyAuthErrorMessage,
  getFriendlyErrorMessage,
} from '../src/lib/friendlyError';

function flatten(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj || {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(out, flatten(value as Record<string, unknown>, path));
    } else {
      out[path] = String(value ?? '');
    }
  }
  return out;
}

// 1. 100% recursive key parity and non-empty values across EN, SW, FR
const enFlat = flatten(en as unknown as Record<string, unknown>);
const swFlat = flatten(sw as unknown as Record<string, unknown>);
const frFlat = flatten(fr as unknown as Record<string, unknown>);

const enKeys = Object.keys(enFlat);
assert.ok(enKeys.length > 2700, `Expected > 2700 EN keys, got ${enKeys.length}`);

const missingInSw = enKeys.filter((k) => !(k in swFlat));
const missingInFr = enKeys.filter((k) => !(k in frFlat));
const extraInSw = Object.keys(swFlat).filter((k) => !(k in enFlat));
const extraInFr = Object.keys(frFlat).filter((k) => !(k in enFlat));
const emptyInEn = enKeys.filter((k) => !enFlat[k].trim());
const emptyInSw = Object.keys(swFlat).filter((k) => !swFlat[k].trim());
const emptyInFr = Object.keys(frFlat).filter((k) => !frFlat[k].trim());

assert.deepEqual(missingInSw, [], `Missing in SW: ${missingInSw.slice(0, 5).join(', ')}`);
assert.deepEqual(missingInFr, [], `Missing in FR: ${missingInFr.slice(0, 5).join(', ')}`);
assert.deepEqual(extraInSw, [], `Extra in SW: ${extraInSw.slice(0, 5).join(', ')}`);
assert.deepEqual(extraInFr, [], `Extra in FR: ${extraInFr.slice(0, 5).join(', ')}`);
assert.deepEqual(emptyInEn, [], `Empty in EN: ${emptyInEn.slice(0, 5).join(', ')}`);
assert.deepEqual(emptyInSw, [], `Empty in SW: ${emptyInSw.slice(0, 5).join(', ')}`);
assert.deepEqual(emptyInFr, [], `Empty in FR: ${emptyInFr.slice(0, 5).join(', ')}`);
console.log(`PASS: 1. EN/SW/FR dictionaries maintain 100% parity (${enKeys.length} keys each, 0 empty)`);

// 2. Friendly error messages & auth error messages return distinct EN, SW, and FR text
for (const langCase of [
  { code: 'permission-denied', opts: { operation: 'write' as const } },
  { code: 'not-found', opts: { context: 'report' as const } },
  { code: 'unauthenticated', opts: {} },
  { code: 'unknown', opts: {} },
]) {
  const err = Object.assign(new Error('err'), { code: langCase.code });
  const msgEn = getFriendlyErrorMessage(err, { ...langCase.opts, language: 'en' });
  const msgSw = getFriendlyErrorMessage(err, { ...langCase.opts, language: 'sw' });
  const msgFr = getFriendlyErrorMessage(err, { ...langCase.opts, language: 'fr' });
  assert.notEqual(msgEn, msgSw, `Expected distinct EN vs SW for ${langCase.code}`);
  assert.notEqual(msgEn, msgFr, `Expected distinct EN vs FR for ${langCase.code}`);
  assert.notEqual(msgSw, msgFr, `Expected distinct SW vs FR for ${langCase.code}`);
}

for (const authCode of [
  'auth/invalid-credential',
  'auth/invalid-email',
  'auth/email-already-in-use',
  'auth/weak-password',
  'auth/too-many-requests',
  'auth/network-request-failed',
]) {
  const err = Object.assign(new Error('auth'), { code: authCode });
  const mEn = getFriendlyAuthErrorMessage(err, 'en').message;
  const mSw = getFriendlyAuthErrorMessage(err, 'sw').message;
  const mFr = getFriendlyAuthErrorMessage(err, 'fr').message;
  assert.notEqual(mEn, mSw, `Expected distinct EN vs SW auth error for ${authCode}`);
  assert.notEqual(mEn, mFr, `Expected distinct EN vs FR auth error for ${authCode}`);
  assert.notEqual(mSw, mFr, `Expected distinct SW vs FR auth error for ${authCode}`);
}
console.log('PASS: 2. General and auth error messages localize distinctly in EN, SW, and FR');

// 3. Server AI Chat strictly locks responses to selected system language
const apiAppSrc = fs.readFileSync('api/_app.ts', 'utf8');
assert.ok(apiAppSrc.includes('SYSTEM LANGUAGE LOCK'), 'Expected SYSTEM LANGUAGE LOCK in api/_app.ts');
assert.ok(
  !apiAppSrc.includes('Automatically detect the language the user wrote in'),
  'Old language-override rule must be removed from api/_app.ts',
);
assert.ok(
  apiAppSrc.includes('Do NOT translate product names, customer names, company names'),
  'Expected verbatim business-record preservation rule in api/_app.ts',
);
assert.ok(
  apiAppSrc.includes("language: (body.language as SupportedLanguage) || 'en'"),
  'Push notification fallback should not force Swahili',
);
console.log('PASS: 3. Server AI Chat enforces strict system-language lock and preserves user records');

// 4. AuthContext persists registration language, syncs auth.languageCode, and protects user language on business switch
const authCtxSrc = fs.readFileSync('src/contexts/AuthContext.tsx', 'utf8');
assert.ok(authCtxSrc.includes('auth.languageCode = language'), 'AuthContext must sync auth.languageCode');
assert.ok(authCtxSrc.includes("localStorage.getItem('nexora_pending_lang')"), 'AuthContext must honor nexora_pending_lang');
assert.ok(
  !authCtxSrc.includes('await changeLanguage(targetBiz.language)'),
  'switchBusiness must not overwrite user personal language preference',
);
const authPageSrc = fs.readFileSync('src/pages/AuthPage.tsx', 'utf8');
assert.ok(authPageSrc.includes("localStorage.setItem('nexora_pending_lang', chosenLang)"), 'AuthPage must save nexora_pending_lang');
console.log('PASS: 4. Registration language, Auth email language, and per-user isolation verified');

// 5. No hardcoded Swahili debt labels in analytics snapshot or English AI error fallback in WeeklyTopProductsCard
const analyticsSrc = fs.readFileSync('src/lib/analytics.ts', 'utf8');
assert.ok(!analyticsSrc.includes("label: 'MADENI YA WATEJA'"), 'analytics.ts should not hardcode Swahili debt label');
assert.ok(!analyticsSrc.includes("label: 'MADENI YA BIASHARA'"), 'analytics.ts should not hardcode Swahili debt label');
const weeklyCardSrc = fs.readFileSync('src/components/dashboard/WeeklyTopProductsCard.tsx', 'utf8');
assert.ok(
  !weeklyCardSrc.includes("setAiError('Unable to reach MY BUSINESS BRAIN right now.');"),
  'WeeklyTopProductsCard error fallback must be localized',
);
const scannerSrc = fs.readFileSync('src/components/inventory/AiSmartScannerModal.tsx', 'utf8');
assert.ok(!scannerSrc.includes('placeholder="Category"'), 'AiSmartScannerModal category placeholder must be localized');
const notifPrefSrc = fs.readFileSync('src/components/ui/NotificationPreferences.tsx', 'utf8');
assert.ok(!notifPrefSrc.includes("defaultValue: 'MIPANGILIO YA TAARIFA'"), 'NotificationPreferences must not hardcode Swahili defaultValue');
console.log('PASS: 5. Localized analytics debt labels, Weekly Top Products, Smart Scanner, and Notification Preferences verified');

console.log('ALL GLOBAL LANGUAGE SYNCHRONIZATION TESTS PASSED (5/5).');
