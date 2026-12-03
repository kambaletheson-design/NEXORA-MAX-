import assert from 'node:assert/strict';
import {
  classifyErrorKind,
  containsSensitiveOrTechnicalDetails,
  getFriendlyAuthErrorMessage,
  getFriendlyErrorMessage,
} from '../src/lib/friendlyError.js';

async function runTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('containsSensitiveOrTechnicalDetails flags raw Firestore JSON, UIDs, emails, and paths', () => {
    const rawFirestoreJson = JSON.stringify({
      error: 'Missing or insufficient permissions.',
      authInfo: {
        userId: 'EtJj5pc1w6XqHPMnQ8vTN4O4Y8T2',
        email: 'nexora.apphp@gmail.com',
        emailVerified: true,
      },
      operationType: 'write',
      path: 'daily_business_reports/rep_biz_mwgydr05_acd37720349e4a7e_20261129',
    });

    assert.equal(containsSensitiveOrTechnicalDetails(rawFirestoreJson), true);
    assert.equal(
      containsSensitiveOrTechnicalDetails('FirebaseError: Missing or insufficient permissions.'),
      true,
    );
    assert.equal(containsSensitiveOrTechnicalDetails('Contact owner@example.com'), true);
    assert.equal(containsSensitiveOrTechnicalDetails('daily_business_reports/abc_20261129'), true);
    assert.equal(containsSensitiveOrTechnicalDetails('TypeError: Cannot read properties of null'), true);
    assert.equal(containsSensitiveOrTechnicalDetails('Tafadhali weka tarehe sahihi.'), false);
  });

  await test('getFriendlyErrorMessage strips sensitive Firestore JSON and returns friendly Swahili/English permission errors', () => {
    const rawFirestoreJson = JSON.stringify({
      error: 'Missing or insufficient permissions.',
      authInfo: {
        userId: 'EtJj5pc1w6XqHPMnQ8vTN4O4Y8T2',
        email: 'nexora.apphp@gmail.com',
        emailVerified: true,
        isAnonymous: false,
      },
      operationType: 'write',
      path: 'daily_business_reports/rep_biz_mwgydr05_acd37720349e4a7e_20261129',
    });

    const swMsg = getFriendlyErrorMessage(new Error(rawFirestoreJson), { language: 'sw' });
    assert.equal(swMsg, 'Huna ruhusa ya kuona taarifa hizi.');
    assert.equal(swMsg.includes('EtJj5pc1w6XqHPMnQ8vTN4O4Y8T2'), false);
    assert.equal(swMsg.includes('nexora.apphp@gmail.com'), false);
    assert.equal(swMsg.includes('daily_business_reports'), false);
    assert.equal(swMsg.includes('Missing or insufficient permissions'), false);

    const enMsg = getFriendlyErrorMessage(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      { language: 'en' },
    );
    assert.equal(enMsg, 'You do not have permission to view this information.');

    assert.equal(
      getFriendlyErrorMessage(
        { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
        { language: 'sw', operation: 'write' },
      ),
      'Huna ruhusa ya kuhifadhi au kubadilisha taarifa hizi.',
    );
    assert.equal(
      getFriendlyErrorMessage(
        { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
        { language: 'en', operation: 'write' },
      ),
      'You do not have permission to save or update this information.',
    );
  });

  await test('getFriendlyErrorMessage maps auth-required, missing report, and general errors to Swahili/English', () => {
    assert.equal(
      getFriendlyErrorMessage({ code: 'unauthenticated', message: 'Not signed in' }, { language: 'sw' }),
      'Tafadhali ingia tena kwenye akaunti yako.',
    );
    assert.equal(
      getFriendlyErrorMessage(
        { code: 'auth/requires-recent-login', message: 'Re-auth required' },
        { language: 'en' },
      ),
      'Please sign in again to your account.',
    );

    assert.equal(
      getFriendlyErrorMessage(
        { code: 'not-found', message: 'No document to update' },
        { language: 'sw', context: 'report' },
      ),
      'Hakuna ripoti iliyopatikana kwa tarehe hii.',
    );
    assert.equal(
      getFriendlyErrorMessage(
        { code: 'not-found', message: 'Not found' },
        { language: 'en', context: 'report' },
      ),
      'No report was found for this date.',
    );

    assert.equal(
      getFriendlyErrorMessage(new Error('TypeError: undefined is not an object'), { language: 'sw' }),
      'Tatizo la kupata taarifa. Jaribu tena.',
    );
    assert.equal(classifyErrorKind({ code: 'unavailable', message: 'client is offline' }), 'network');
  });

  await test('getFriendlyErrorMessage respects allowCleanValidationMessage only when safe', () => {
    assert.equal(
      getFriendlyErrorMessage(new Error('Tafadhali chagua bidhaa kwanza.'), {
        language: 'sw',
        allowCleanValidationMessage: true,
      }),
      'Tafadhali chagua bidhaa kwanza.',
    );

    assert.equal(
      getFriendlyErrorMessage(new Error('Firebase: userId=abc123 failed on users/abc123'), {
        language: 'sw',
        allowCleanValidationMessage: true,
      }),
      'Tatizo la kupata taarifa. Jaribu tena.',
    );
  });

  await test('getFriendlyAuthErrorMessage hides raw auth error codes and project IDs', () => {
    const res1 = getFriendlyAuthErrorMessage({ code: 'auth/wrong-password', message: 'Firebase: Error (auth/wrong-password).' }, 'sw');
    assert.equal(res1.message.includes('auth/'), false);
    assert.equal(res1.message.includes('Firebase'), false);
    assert.equal(res1.message, 'Barua pepe au nenosiri si sahihi. Tafadhali hakikisha na ujaribu tena.');

    const res2 = getFriendlyAuthErrorMessage({ code: 'auth/network-request-failed', message: 'Network failed' }, 'en');
    assert.equal(res2.message, 'Network error. Please check your internet connection and try again.');

    const res3 = getFriendlyAuthErrorMessage({ code: 'auth/requires-recent-login', message: 'Session expired' }, 'sw');
    assert.equal(res3.message, 'Tafadhali ingia tena kwenye akaunti yako.');
  });

  console.log(`\nAll ${passed} friendlyError tests passed.`);
}

void runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
