import assert from 'node:assert/strict';
import {
  buildTrackRoute,
  isTransporterWorkspaceId,
  NEXORA_HUB_SERVICE_IDS,
  resolveBiasharaYanguRoute,
  resolveHubServiceRoute,
  resolveStandaloneBusinessId,
} from '../shared/entryHub.js';
import {
  getLocalizedStatusLabel,
  NX_SHIPMENT_STATUS_LIST,
} from '../shared/nexoraTrackEngine.js';
import { en } from '../src/locales/en.js';
import { sw } from '../src/locales/sw.js';
import { fr } from '../src/locales/fr.js';

function flattenKeys(obj: unknown, prefix = ''): string[] {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...flattenKeys(v, path));
    } else {
      keys.push(path);
    }
  }
  return keys;
}

async function runEntryServicesHubTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('1. resolveBiasharaYanguRoute routes existing businesses to /dashboard and new zero-business users to /onboarding', () => {
    assert.equal(resolveBiasharaYanguRoute(0), '/onboarding');
    assert.equal(resolveBiasharaYanguRoute(1), '/dashboard');
    assert.equal(resolveBiasharaYanguRoute(4), '/dashboard');
  });

  await test('2. Standalone transporter workspace isolates zero-business drivers cleanly under transporter_{uid}', () => {
    assert.equal(resolveStandaloneBusinessId(null, 'driver_abc'), 'transporter_driver_abc');
    assert.equal(resolveStandaloneBusinessId('', 'driver_abc'), 'transporter_driver_abc');
    assert.equal(resolveStandaloneBusinessId('biz_main_1', 'driver_abc'), 'biz_main_1');

    assert.equal(isTransporterWorkspaceId('transporter_driver_abc', 'driver_abc'), true);
    assert.equal(isTransporterWorkspaceId('transporter_other', 'driver_abc'), false);
    assert.equal(isTransporterWorkspaceId('biz_main_1', 'driver_abc'), false);

    assert.throws(() => resolveStandaloneBusinessId(null, '   '));
  });

  await test('3. buildTrackRoute normalizes tracking codes and URLs while rejecting invalid tracking numbers', () => {
    assert.equal(buildTrackRoute('nxr-2026-ab23cd'), '/track/NXR-2026-AB23CD');
    assert.equal(
      buildTrackRoute('https://nexoramax.app/track/NXR-2026-AB23CD'),
      '/track/NXR-2026-AB23CD',
    );
    assert.equal(buildTrackRoute('carrier-9988'), '/track/CARRIER-9988');
    assert.equal(buildTrackRoute('   '), null);
    assert.equal(buildTrackRoute('AB'), null);
    assert.equal(buildTrackRoute('NXR-BAD'), null);
  });

  await test('4. Recursive locale key parity matches 100% across EN, SW, and FR with zero missing keys', () => {
    const enKeys = new Set(flattenKeys(en));
    const swKeys = new Set(flattenKeys(sw));
    const frKeys = new Set(flattenKeys(fr));

    const missingInSw = [...enKeys].filter((k) => !swKeys.has(k));
    const missingInEn = [...swKeys].filter((k) => !enKeys.has(k));
    const missingInFr = [...enKeys].filter((k) => !frKeys.has(k));
    const extraInFr = [...frKeys].filter((k) => !enKeys.has(k));

    assert.deepEqual(missingInSw, []);
    assert.deepEqual(missingInEn, []);
    assert.deepEqual(missingInFr, []);
    assert.deepEqual(extraInFr, []);

    assert.equal(sw.serviceHub.biasharaTitle, 'BIASHARA YANGU');
    assert.equal(sw.serviceHub.mzigoTitle, 'FATILIA MZIGO');
    assert.equal(sw.settings.notificationPreferences.mipangilioTitle, 'MIPANGILIO YA TAARIFA');
    assert.equal(en.settings.notificationPreferences.mipangilioTitle, 'NOTIFICATION SETTINGS');
    assert.equal(fr.settings.notificationPreferences.mipangilioTitle, 'PARAMÈTRES DE NOTIFICATION');
  });

  await test('5. All 16 shipment statuses provide non-empty EN, SW, and FR labels via getLocalizedStatusLabel', () => {
    assert.equal(NX_SHIPMENT_STATUS_LIST.length, 16);
    for (const meta of NX_SHIPMENT_STATUS_LIST) {
      assert.ok(meta.enLabel.trim().length > 0, `${meta.code} missing enLabel`);
      assert.ok(meta.swLabel.trim().length > 0, `${meta.code} missing swLabel`);
      assert.ok(meta.frLabel.trim().length > 0, `${meta.code} missing frLabel`);

      assert.equal(getLocalizedStatusLabel(meta, 'en'), meta.enLabel);
      assert.equal(getLocalizedStatusLabel(meta, 'sw'), meta.swLabel);
      assert.equal(getLocalizedStatusLabel(meta, 'fr'), meta.frLabel);
      assert.equal(getLocalizedStatusLabel(meta, 'fr-FR'), meta.frLabel);
    }
  });

  await test('6. All 7 main services resolve routes cleanly and provide EN/SW/FR portal headers', () => {
    assert.deepEqual([...NEXORA_HUB_SERVICE_IDS], [
      'biashara',
      'track',
      'logistics',
      'delivery',
      'marketplace',
      'connect',
      'ai',
    ]);

    assert.equal(
      resolveHubServiceRoute({ serviceId: 'biashara', businessesCount: 0, canAccessLogistics: false }),
      '/onboarding',
    );
    assert.equal(
      resolveHubServiceRoute({ serviceId: 'biashara', businessesCount: 2, canAccessLogistics: true }),
      '/dashboard',
    );
    assert.equal(
      resolveHubServiceRoute({ serviceId: 'track', businessesCount: 0, canAccessLogistics: false }),
      '/track',
    );
    assert.equal(
      resolveHubServiceRoute({ serviceId: 'logistics', businessesCount: 1, canAccessLogistics: true }),
      '/logistics?tab=vehicles',
    );
    assert.equal(
      resolveHubServiceRoute({ serviceId: 'logistics', businessesCount: 0, canAccessLogistics: false }),
      '/driver',
    );
    assert.equal(
      resolveHubServiceRoute({ serviceId: 'delivery', businessesCount: 1, canAccessLogistics: true }),
      '/logistics?tab=deliveries',
    );
    assert.equal(
      resolveHubServiceRoute({ serviceId: 'marketplace', businessesCount: 0, canAccessLogistics: false }),
      '/marketplace',
    );
    assert.equal(
      resolveHubServiceRoute({ serviceId: 'connect', businessesCount: 0, canAccessLogistics: false }),
      '/messages?from=hub',
    );
    assert.equal(
      resolveHubServiceRoute({ serviceId: 'ai', businessesCount: 0, canAccessLogistics: false }),
      '/ai',
    );

    assert.equal(en.serviceHub.portalTitle, 'WELCOME TO NEXORA MAX');
    assert.equal(en.serviceHub.portalSubtitle, 'One Platform. Multiple Services. Unlimited Opportunities.');
    assert.ok(sw.serviceHub.portalTitle.length > 0 && sw.serviceHub.portalSubtitle.length > 0);
    assert.ok(fr.serviceHub.portalTitle.length > 0 && fr.serviceHub.portalSubtitle.length > 0);

    for (const loc of [en, sw, fr]) {
      assert.ok(loc.serviceHub.biasharaTitle.trim().length > 0);
      assert.ok(loc.serviceHub.mzigoTitle.trim().length > 0);
      assert.ok(loc.serviceHub.logisticsTitle.trim().length > 0);
      assert.ok(loc.serviceHub.deliveryTitle.trim().length > 0);
      assert.ok(loc.serviceHub.marketplaceTitle.trim().length > 0);
      assert.ok(loc.serviceHub.connectTitle.trim().length > 0);
      assert.ok(loc.serviceHub.aiTitle.trim().length > 0);
    }
  });

  console.log(`\nALL ENTRY SERVICES HUB TESTS PASSED (${passed}/${passed})`);
}

runEntryServicesHubTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
