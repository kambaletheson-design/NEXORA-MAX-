import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CANONICAL_APP_ORIGIN,
  buildReferralLink,
  buildReferralShareMessage,
  buildWhatsAppShareHref,
  getDisplayReferralCode,
  parseReferralUidFromSearch,
} from '../src/lib/referral';
import {
  buildCustomerTrackingWhatsAppHref,
  buildCustomerTrackingWhatsAppMessage,
  buildPublicTrackingUrl,
} from '../src/lib/trackingShare';

// 1. Referral code, link & parser helpers
{
  const uid = 'Abc123Xyz999';
  assert.equal(getDisplayReferralCode(uid), 'NXR-ABC123');
  assert.equal(buildReferralLink(uid), `${CANONICAL_APP_ORIGIN}/?ref=${uid}`);
  assert.equal(parseReferralUidFromSearch(`?ref=${uid}&utm_source=wa`), uid);
  assert.equal(parseReferralUidFromSearch('?ref=bad'), null);
  assert.equal(parseReferralUidFromSearch('?ref=<script>'), null);

  const msgSw = buildReferralShareMessage({ uid, businessName: 'Kariakoo Traders', language: 'sw' });
  assert.ok(msgSw.includes(buildReferralLink(uid)));
  assert.ok(msgSw.includes('NXR-ABC123'));
  assert.ok(msgSw.includes('Kariakoo Traders'));

  const msgEn = buildReferralShareMessage({ uid, language: 'en' });
  assert.ok(msgEn.includes('Karibu NEXORA MAX'));

  const msgFr = buildReferralShareMessage({ uid, language: 'fr' });
  assert.ok(msgFr.includes('Code : NXR-ABC123'));

  const waHref = buildWhatsAppShareHref(msgSw);
  assert.ok(waHref.startsWith('https://wa.me/?text='));
  assert.ok(waHref.includes(encodeURIComponent(buildReferralLink(uid))));
}
console.log('PASS: 1. Referral link, code, parser, and WhatsApp message builders verified');

// 2. Public tracking URL & WhatsApp customer share helpers
{
  const bareCanonical = buildPublicTrackingUrl('nx-2026-ab12', { canonicalOrigin: true });
  assert.equal(bareCanonical, `${CANONICAL_APP_ORIGIN}/track/NX-2026-AB12`);

  const tokenized = buildPublicTrackingUrl('nx-2026-ab12', {
    token: 'tok_secret_123',
    canonicalOrigin: true,
  });
  assert.equal(tokenized, `${CANONICAL_APP_ORIGIN}/track/NX-2026-AB12?token=tok_secret_123`);

  const withSharePath = buildPublicTrackingUrl('nx-2026-ab12', {
    sharePath: '/track/NX-2026-AB12?token=live99',
    canonicalOrigin: true,
  });
  assert.equal(withSharePath, `${CANONICAL_APP_ORIGIN}/track/NX-2026-AB12?token=live99`);

  const waMsg = buildCustomerTrackingWhatsAppMessage({
    trackingCode: 'nx-2026-ab12',
    trackingUrl: tokenized,
    routeLabel: 'Dar -> Mwanza',
    language: 'sw',
  });
  assert.ok(waMsg.includes('NX-2026-AB12'));
  assert.ok(waMsg.includes('Dar -> Mwanza'));
  assert.ok(waMsg.includes(tokenized));

  const waHref = buildCustomerTrackingWhatsAppHref({
    trackingCode: 'nx-2026-ab12',
    trackingUrl: tokenized,
    language: 'en',
  });
  assert.ok(waHref.startsWith('https://wa.me/?text='));
  assert.ok(waHref.includes(encodeURIComponent(tokenized)));
}
console.log('PASS: 2. Public tracking URL (canonical & tokenized) and WhatsApp share helpers verified');

// 3. Referral wiring across App, Auth, Firestore, Settings & Security Rules
{
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.ok(appSrc.includes('ReferralCaptureEffect'), 'App.tsx must mount ReferralCaptureEffect');
  assert.ok(appSrc.includes('/track/:trackingNumber'), 'PublicTrackPage route /track/:trackingNumber must exist');

  const authCtxSrc = fs.readFileSync('src/contexts/AuthContext.tsx', 'utf8');
  assert.ok(authCtxSrc.includes('recordReferralSignup'), 'AuthContext must record referral attribution on signup');

  const fsServiceSrc = fs.readFileSync('src/services/firestoreService.ts', 'utf8');
  assert.ok(fsServiceSrc.includes('markReferralBusinessCreated'), 'createBusinessWorkspace must update referral businessCreated status');

  const settingsSrc = fs.readFileSync('src/pages/ProfileSettingsPage.tsx', 'utf8');
  assert.ok(settingsSrc.includes('ReferralInviteCard'), 'Settings page must render ReferralInviteCard');
  assert.ok(settingsSrc.includes("'referrals'"), 'Settings page must support referrals section tab');

  const cardSrc = fs.readFileSync('src/components/settings/ReferralInviteCard.tsx', 'utf8');
  assert.ok(!cardSrc.includes('window.open'), 'ReferralInviteCard must not call window.open');
  assert.ok(cardSrc.includes('https://wa.me/') || cardSrc.includes('buildWhatsAppShareHref'), 'ReferralInviteCard must include WhatsApp share');

  const rulesSrc = fs.readFileSync('firestore.rules', 'utf8');
  assert.ok(rulesSrc.includes('match /referrals/{referralId}'), 'firestore.rules must secure /referrals collection');
  assert.ok(rulesSrc.includes('isValidReferral'), 'firestore.rules must validate /referrals writes');
}
console.log('PASS: 3. Referral capture, Firestore attribution, Settings card, and security rules verified');

// 4. WhatsApp Live Tracking Share buttons & Public Customer Tracking Footer Banner
{
  const publicTrackSrc = fs.readFileSync('src/pages/PublicTrackPage.tsx', 'utf8');
  assert.ok(publicTrackSrc.includes('shareWhatsAppCustomerBtn'), 'PublicTrackPage must expose customer WhatsApp share button');
  assert.ok(publicTrackSrc.includes('activeShipmentsTitle'), 'PublicTrackPage must list active shipments with quick share');
  assert.ok(publicTrackSrc.includes('NEXORA MAX') && publicTrackSrc.includes('poweredByPrefix'), 'PublicTrackPage must render Powered by NEXORA MAX banner');
  assert.ok(!publicTrackSrc.includes('window.open'), 'PublicTrackPage must not call window.open');

  const drawerSrc = fs.readFileSync('src/components/logistics/ShipmentDetailDrawer.tsx', 'utf8');
  assert.ok(drawerSrc.includes('shareWhatsAppCustomerBtn'), 'ShipmentDetailDrawer must include WhatsApp live share button');
  assert.ok(!drawerSrc.includes('window.open'), 'ShipmentDetailDrawer must not call window.open');

  const wizardSrc = fs.readFileSync('src/components/logistics/SajiliMzigoWizard.tsx', 'utf8');
  assert.ok(wizardSrc.includes('shareWhatsAppCustomerBtn'), 'SajiliMzigoWizard must include WhatsApp live share button');
  assert.ok(!wizardSrc.includes('window.open'), 'SajiliMzigoWizard must not call window.open');

  const logisticsSrc = fs.readFileSync('src/pages/LogisticsPage.tsx', 'utf8');
  assert.ok(logisticsSrc.includes('shareWhatsAppCustomerBtn'), 'LogisticsPage must include WhatsApp live share buttons');
  assert.ok(!logisticsSrc.includes('window.open'), 'LogisticsPage must not call window.open');
}
console.log('PASS: 4. Live tracking WhatsApp share buttons & PublicTrackPage footer banner verified');

console.log('ALL REFERRAL & TRACKING SHARE TESTS PASSED (4/4).');
