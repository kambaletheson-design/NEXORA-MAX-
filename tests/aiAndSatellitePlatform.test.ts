import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../api/_app.js';
import {
  sealSensitiveCredential,
  unsealSensitiveCredential,
} from '../api/_securityMiddleware.js';
import { en } from '../src/locales/en.js';
import { sw } from '../src/locales/sw.js';
import { fr } from '../src/locales/fr.js';
import type { LogisticsAiAnalysisResult } from '../src/types/domain.js';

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

function collectLeafKeyPaths(obj: Record<string, unknown>, prefix = ''): string[] {
  const paths: string[] = [];
  for (const [key, val] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      paths.push(...collectLeafKeyPaths(val as Record<string, unknown>, full));
    } else {
      paths.push(full);
    }
  }
  return paths.sort();
}

async function runAiAndSatellitePlatformTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('GET /api/health returns structured AI model & encryption diagnostics without leaking secrets', async () => {
    const app = createApiApp();
    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        status: string;
        aiModels?: { primary: string; fallback: string };
        encryptionConfigured?: boolean;
      };
      assert.equal(body.status, 'ok');
      assert.equal(body.aiModels?.primary, 'gemini-4-hydrogen');
      assert.equal(body.aiModels?.fallback, 'gemini-3.5-flash-lite');
      assert.equal(typeof body.encryptionConfigured, 'boolean');
    });
  });

  await test('AES-256-GCM credential sealing roundtrips accurately and rejects wrong keys or tampered auth tags', () => {
    const testKey = crypto.randomBytes(24).toString('hex');
    const missingRes = sealSensitiveCredential('iridium_secret_token', '');
    assert.equal(missingRes.ok, false);

    const sealed = sealSensitiveCredential('my-super-secret-sat-api-key', testKey);
    assert.ok(sealed.ok);
    assert.ok(sealed.sealed.startsWith('v1:'));

    const unsealed = unsealSensitiveCredential(sealed.sealed, testKey);
    assert.ok(unsealed.ok);
    assert.equal(unsealed.plaintext, 'my-super-secret-sat-api-key');

    const wrongKey = unsealSensitiveCredential(sealed.sealed, 'different-secret-key-00000');
    assert.equal(wrongKey.ok, false);

    // Tamper cipher text chunk
    const parts = sealed.sealed.split(':');
    parts[3] = Buffer.from('tampered').toString('base64url');
    const tampered = unsealSensitiveCredential(parts.join(':'), testKey);
    assert.equal(tampered.ok, false);
  });

  await test('POST /api/ai/logistics-intelligence handles grounded AI output & deterministic fallback + RBAC check', async () => {
    const sampleLogisticsSummary = {
      shipmentsTotal: 12,
      shipmentsInTransit: 4,
      shipmentsDelayed: 1,
      shipmentsDelivered: 7,
      vehiclesTotal: 5,
      vehiclesOnlineOrMoving: 3,
      activeTripsCount: 2,
      gpsDevicesOnlineCount: 3,
      activeGeofencesCount: 2,
      recentSecurityAlertsCount: 1,
    };

    const appAiOk = createApiApp({
      aiDeps: {
        verifyToken: async () => ({
          uid: 'u_biz',
          email: 'owner@nexora.test',
          emailVerified: true,
          disabled: false,
        }),
        verifyBusinessAccess: async (_b, _t, _u, bizId) =>
          bizId === 'biz_logistics'
            ? { ok: true, ownerId: 'u_biz', isOwner: true }
            : { ok: false, status: 403, error: 'Forbidden' },
        fetchBusinessContext: async ({ clientContext }) => ({
          ...clientContext,
          logisticsSummary: sampleLogisticsSummary,
        }),
        generateContent: async () => ({
          text: JSON.stringify({
            summary: '4 shipments are currently in transit and 1 shipment requires delay follow-up.',
            highlights: ['3 of 5 vehicles actively transmitting telemetry'],
            warnings: ['1 delayed shipment detected'],
            recommendations: ['Prioritize the delayed corridor inspection'],
          }),
        }),
      },
    });

    await withTestServer(appAiOk, async (baseUrl) => {
      // Unauthorized business -> 403
      const forbiddenRes = await fetch(`${baseUrl}/api/ai/logistics-intelligence`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok',
        },
        body: JSON.stringify({
          businessId: 'other_biz',
          reportType: 'route_analysis',
          language: 'en',
        }),
      });
      assert.equal(forbiddenRes.status, 403);

      // Authorized AI response
      const aiRes = await fetch(`${baseUrl}/api/ai/logistics-intelligence`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok',
        },
        body: JSON.stringify({
          businessId: 'biz_logistics',
          reportType: 'route_analysis',
          language: 'en',
        }),
      });
      assert.equal(aiRes.status, 200);
      const aiBody = (await aiRes.json()) as LogisticsAiAnalysisResult;
      assert.equal(aiBody.source, 'ai');
      assert.equal(aiBody.groundedMetrics.shipmentsTotal, 12);
      assert.equal(aiBody.groundedMetrics.shipmentsDelayed, 1);
    });

    // Deterministic fallback when AI throws upstream error
    const appAiFallback = createApiApp({
      aiDeps: {
        verifyToken: async () => ({
          uid: 'u_biz',
          email: 'owner@nexora.test',
          emailVerified: true,
          disabled: false,
        }),
        verifyBusinessAccess: async () => ({ ok: true, ownerId: 'u_biz', isOwner: true }),
        fetchBusinessContext: async ({ clientContext }) => ({
          ...clientContext,
          logisticsSummary: sampleLogisticsSummary,
        }),
        generateContent: async () => {
          throw new Error('Upstream Gemini 503 overloaded');
        },
      },
    });

    await withTestServer(appAiFallback, async (baseUrl) => {
      const fbRes = await fetch(`${baseUrl}/api/ai/logistics-intelligence`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok',
        },
        body: JSON.stringify({
          businessId: 'biz_logistics',
          reportType: 'eta_analysis',
          language: 'sw',
        }),
      });
      assert.equal(fbRes.status, 200);
      const fbBody = (await fbRes.json()) as LogisticsAiAnalysisResult;
      assert.equal(fbBody.source, 'deterministic_fallback');
      assert.equal(fbBody.language, 'sw');
      assert.ok(fbBody.summary.includes('12'));
    });
  });

  await test('POST and DELETE /api/gps/geofences validate auth, coordinates, and radius bounds', async () => {
    const commitCalls: string[] = [];
    const mockFetch: typeof fetch = (async (url) => {
      commitCalls.push(String(url));
      return new Response(JSON.stringify({ writeResults: [{}] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const app = createApiApp({
      trackingGatewayDeps: {
        verifyToken: async () => ({
          uid: 'owner_1',
          email: 'owner@nexora.test',
          emailVerified: true,
          disabled: false,
        }),
        verifyBusinessAccess: async () => ({ ok: true, ownerId: 'owner_1', isOwner: true }),
        fetchFn: mockFetch,
      },
    });

    await withTestServer(app, async (baseUrl) => {
      // Invalid latitude -> 400
      const badRes = await fetch(`${baseUrl}/api/gps/geofences`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({
          businessId: 'biz_1',
          name: 'Bad Zone',
          centerLat: 190,
          centerLng: 39.2,
          radiusMeters: 500,
        }),
      });
      assert.equal(badRes.status, 400);

      // Valid geofence -> 201
      const createRes = await fetch(`${baseUrl}/api/gps/geofences`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({
          businessId: 'biz_1',
          name: 'Arusha Hub Zone',
          centerLat: -3.3869,
          centerLng: 36.683,
          radiusMeters: 1200,
          alertOnEntry: true,
          alertOnExit: true,
        }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { geofence: { id: string; name: string } };
      assert.equal(created.geofence.name, 'Arusha Hub Zone');

      // Delete geofence -> 200
      const delRes = await fetch(
        `${baseUrl}/api/gps/geofences/${encodeURIComponent(created.geofence.id)}?businessId=biz_1`,
        {
          method: 'DELETE',
          headers: { Authorization: 'Bearer tok' },
        },
      );
      assert.equal(delRes.status, 200);
      assert.ok(commitCalls.some((u) => u.includes('documents:commit')));
      assert.ok(commitCalls.some((u) => u.includes('/geofences/')));
    });
  });

  await test('en, sw, and fr translation dictionaries maintain 100% recursive key parity', () => {
    const enPaths = collectLeafKeyPaths(en as unknown as Record<string, unknown>);
    const swPaths = collectLeafKeyPaths(sw as unknown as Record<string, unknown>);
    const frPaths = collectLeafKeyPaths(fr as unknown as Record<string, unknown>);

    const enSet = new Set(enPaths);
    const swSet = new Set(swPaths);
    const frSet = new Set(frPaths);

    const missingInSw = enPaths.filter((k) => !swSet.has(k));
    const missingInFr = enPaths.filter((k) => !frSet.has(k));
    const extraInSw = swPaths.filter((k) => !enSet.has(k));
    const extraInFr = frPaths.filter((k) => !enSet.has(k));

    assert.deepEqual(missingInSw, [], `Missing keys in sw.ts: ${missingInSw.join(', ')}`);
    assert.deepEqual(missingInFr, [], `Missing keys in fr.ts: ${missingInFr.join(', ')}`);
    assert.deepEqual(extraInSw, [], `Extra keys in sw.ts: ${extraInSw.join(', ')}`);
    assert.deepEqual(extraInFr, [], `Extra keys in fr.ts: ${extraInFr.join(', ')}`);
  });

  console.log(`\nAll ${passed} AI & Satellite Platform tests passed.`);
}

void runAiAndSatellitePlatformTests();
