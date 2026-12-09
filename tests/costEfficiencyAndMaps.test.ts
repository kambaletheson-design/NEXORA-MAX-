import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  DEFAULT_OSM_ATTRIBUTION,
  DEFAULT_OSM_TILE_URL,
  resolveMapTileConfig,
} from '../src/lib/mapConfig.js';
import {
  buildPrivacyExportBundle,
  computeOnboardingChecklist,
  sanitizePublicShipmentData,
  suggestCurrencyForCountry,
  validatePasswordStrength,
} from '../shared/securityHardening.js';
import { createApiApp } from '../api/_app.js';

async function runCostEfficiencyAndMapsTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('resolveMapTileConfig defaults to HTTPS OSM tiles with required attribution and mobile low-bandwidth flags', () => {
    const cfg = resolveMapTileConfig({});
    assert.equal(cfg.urlTemplate, DEFAULT_OSM_TILE_URL);
    assert.equal(cfg.attribution, DEFAULT_OSM_ATTRIBUTION);
    assert.equal(cfg.isDefaultPublicOsm, true);
    assert.equal(cfg.detectRetina, false);
    assert.equal(cfg.updateWhenIdle, true);
    assert.equal(cfg.updateWhenZooming, false);
    assert.equal(cfg.keepBuffer, 2);
  });

  await test('resolveMapTileConfig accepts configurable commercial HTTPS tile provider and blocks unsafe URLs', () => {
    const custom = resolveMapTileConfig({
      VITE_MAP_TILE_URL: 'https://tiles.example.org/osm/{z}/{x}/{y}.png',
      VITE_MAP_TILE_ATTRIBUTION: '© Example Maps & OpenStreetMap',
      VITE_MAP_TILE_SUBDOMAINS: 'a,b,c',
      VITE_MAP_MAX_ZOOM: '18',
    });
    assert.equal(custom.urlTemplate, 'https://tiles.example.org/osm/{z}/{x}/{y}.png');
    assert.equal(custom.isDefaultPublicOsm, false);
    assert.deepEqual(custom.subdomains, ['a', 'b', 'c']);
    assert.equal(custom.maxZoom, 18);
    assert.equal(custom.attribution, '© Example Maps & OpenStreetMap');

    const unsafeJs = resolveMapTileConfig({ VITE_MAP_TILE_URL: 'javascript:alert(1)' });
    assert.equal(unsafeJs.urlTemplate, DEFAULT_OSM_TILE_URL);

    const unsafeHttp = resolveMapTileConfig({ VITE_MAP_TILE_URL: 'http://tile.example.com/{z}/{x}/{y}.png' });
    assert.equal(unsafeHttp.urlTemplate, DEFAULT_OSM_TILE_URL);

    const localHttp = resolveMapTileConfig({ VITE_MAP_TILE_URL: 'http://127.0.0.1:8080/tiles/{z}/{x}/{y}.png' });
    assert.equal(localHttp.urlTemplate, 'http://127.0.0.1:8080/tiles/{z}/{x}/{y}.png');
  });

  await test('package.json and Google Maps components configure @vis.gl/react-google-maps cleanly without hardcoded keys', () => {
    const root = process.cwd();
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    assert.ok(pkg.dependencies?.['@vis.gl/react-google-maps'], 'Expected @vis.gl/react-google-maps dependency');
    assert.ok(
      pkg.dependencies?.['@types/google.maps'] || pkg.devDependencies?.['@types/google.maps'],
      'Expected @types/google.maps type definitions',
    );

    const googleMapSrc = readFileSync(path.join(root, 'src/components/logistics/GoogleLiveTrackMap.tsx'), 'utf8');
    const pickerSrc = readFileSync(path.join(root, 'src/components/logistics/PlaceCoordPicker.tsx'), 'utf8');
    assert.ok(googleMapSrc.includes('mapId="DEMO_MAP_ID"'), 'Expected DEMO_MAP_ID for AdvancedMarker support');
    assert.ok(
      googleMapSrc.includes("internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}"),
      'Expected required attribution ID on GoogleMap',
    );
    assert.ok(googleMapSrc.includes('import.meta.env.VITE_GOOGLE_MAPS_API_KEY'));
    assert.ok(pickerSrc.includes('import.meta.env.VITE_GOOGLE_MAPS_API_KEY'));
    assert.equal(/AIza[A-Za-z0-9_-]{10,}/.test(googleMapSrc), false);
    assert.equal(/AIza[A-Za-z0-9_-]{10,}/.test(pickerSrc), false);
  });

  await test('API server no longer exposes /api/maps/config (returns 404)', async () => {
    const app = createApiApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/api/maps/config`);
      assert.equal(res.status, 404);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  await test('Security & Simplicity utilities validate passwords, suggest regional currency, track 6-step onboarding, escape CSV formulas, and strip PII', () => {
    assert.equal(validatePasswordStrength('password123').valid, false);
    assert.equal(validatePasswordStrength('Nxr!Max2026#Safe').valid, true);
    assert.equal(suggestCurrencyForCountry('Tanzania'), 'TZS');
    assert.equal(suggestCurrencyForCountry('Kenya'), 'KES');

    const checklist = computeOnboardingChecklist({
      uid: 'u1',
      emailVerified: true,
      businessId: 'b1',
      businessName: 'Kariakoo Traders',
      currency: 'TZS',
      productsCount: 2,
      salesCount: 0,
      exploredAnalytics: false,
    });
    assert.equal(checklist.totalCount, 6);
    assert.equal(checklist.completedCount, 4);
    assert.equal(checklist.allDone, false);

    const sanitized = sanitizePublicShipmentData({
      trackingCode: 'NXR-2026-000010',
      shipmentId: 'shp_10',
      status: 'in_transit',
      origin: 'Dar es Salaam',
      destination: 'Arusha',
      latestLocation: 'Chalinze',
      senderPhone: '+255700000111',
      recipientEmail: 'secret@example.com',
      events: [],
    });
    assert.equal((sanitized as unknown as Record<string, unknown>).senderPhone, undefined);
    assert.equal((sanitized as unknown as Record<string, unknown>).recipientEmail, undefined);

    const bundle = buildPrivacyExportBundle({
      exportedAtIso: '2026-11-22T00:00:00.000Z',
      user: {
        uid: 'u1',
        displayName: '=CMD()',
        email: 'owner@example.com',
        role: 'owner',
        language: 'en',
      },
      businesses: [],
      activeBusinessId: null,
      products: [
        {
          id: 'p1',
          businessId: 'b1',
          ownerId: 'u1',
          createdBy: 'u1',
          name: '=HYPERLINK("http://evil")',
          sku: 'SKU-1',
          category: 'General',
          unit: 'pcs',
          costPrice: 100,
          sellingPrice: 150,
          quantity: 5,
          minStockLevel: 2,
          status: 'active',
        },
      ],
      sales: [],
      expenses: [],
      customers: [],
      shipments: [],
      loginActivity: [],
    });
    assert.ok(bundle.csvString.includes(`"'=HYPERLINK(`), 'Expected CSV formula neutralization');
    assert.ok(bundle.jsonString.includes('"schemaVersion": "1.0"'));
  });

  await test('API server exposes /api/logistics/route cleanly, blocks SSRF URLs, and keeps routing keys off frontend', async () => {
    const { sanitizeServerRoutingUrl } = await import('../api/_securityMiddleware.js');
    assert.equal(sanitizeServerRoutingUrl('https://router.project-osrm.org', false), null);
    assert.equal(sanitizeServerRoutingUrl('http://169.254.169.254/latest/meta-data', false), null);
    assert.equal(sanitizeServerRoutingUrl('https://127.0.0.1:8080', false), null);
    assert.equal(sanitizeServerRoutingUrl('https://10.0.0.5/route', false), null);
    assert.equal(
      sanitizeServerRoutingUrl('https://routing.nexora-fleet.example.com/', false),
      'https://routing.nexora-fleet.example.com',
    );

    const app = createApiApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as { routingConfigured?: boolean };
      assert.equal(typeof healthJson.routingConfigured, 'boolean');

      const badRes = await fetch(`http://127.0.0.1:${port}/api/logistics/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ waypoints: [{ lat: 200, lng: 0 }] }),
      });
      assert.equal(badRes.status, 400);

      const okRes = await fetch(`http://127.0.0.1:${port}/api/logistics/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          waypoints: [
            { lat: -6.7924, lng: 39.2083 },
            { lat: -6.163, lng: 35.7516 },
          ],
        }),
      });
      assert.equal(okRes.status, 200);
      const okJson = (await okRes.json()) as { configured: boolean; route: unknown };
      assert.equal(okJson.configured, false);
      assert.equal(okJson.route, null);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }

    const root = process.cwd();
    const filesToCheck = [
      'src/locales/en.ts',
      'src/locales/sw.ts',
      'src/components/logistics/TransitRouteMap.tsx',
      'src/pages/PublicTrackPage.tsx',
      'src/pages/DriverPortalPage.tsx',
      'src/lib/routeProvider.ts',
      'src/services/dailyNotificationService.ts',
    ];
    for (const rel of filesToCheck) {
      const contents = readFileSync(path.join(root, rel), 'utf8');
      assert.equal(contents.includes('VITE_MAP_TILE_URL'), false, `Unexpected VITE_MAP_TILE_URL in ${rel}`);
      assert.equal(contents.includes('VITE_ROUTING_API_KEY'), false, `Unexpected VITE_ROUTING_API_KEY in ${rel}`);
      assert.equal(contents.includes('VITE_FIREBASE_VAPID_KEY'), false, `Unexpected VITE_FIREBASE_VAPID_KEY in ${rel}`);
    }
  });

  console.log(`\nAll ${passed} cost-efficiency & maps checks passed.`);
}

runCostEfficiencyAndMapsTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
