import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../api/_app.js';
import {
  extractTrackingCodeFromInput,
  generateNxTrackingNumber,
  isValidTrackingCodeFormat,
  sanitizePublicShipmentRecord,
  SERVER_TRACKING_CODE_SUFFIX_LENGTH,
} from '../shared/nexoraTrackEngine.js';
import {
  __setOfflineDbDriverForTest,
  createMemoryOfflineDriver,
} from '../src/lib/offlineDb.js';
import { createShipmentOfflineFirst } from '../src/services/offlineSyncService.js';
import type { Shipment, ShipmentEvent } from '../src/types/domain.js';

async function withTestServer(
  app: ReturnType<typeof createApiApp>,
  fn: (baseUrl: string) => Promise<void>,
) {
  const server = http.createServer(app);
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  try {
    const { port } = server.address() as AddressInfo;
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolveClose, reject) =>
      server.close((err) => (err ? reject(err) : resolveClose())),
    );
  }
}

async function runTrackingCodeGenerationTests() {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  await test('1. Server-format NXR-YYYY-XXXXXX generation & format/URL extraction validation', () => {
    const generated = new Set<string>();
    for (let i = 0; i < 40; i += 1) {
      const code = generateNxTrackingNumber(
        Array.from(generated),
        2026,
        SERVER_TRACKING_CODE_SUFFIX_LENGTH,
      );
      assert.match(code, /^NXR-2026-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
      assert.equal(isValidTrackingCodeFormat(code), true);
      generated.add(code);
    }
    assert.equal(generated.size, 40);

    // Lookup normalization & validation
    assert.equal(extractTrackingCodeFromInput('  nxr-2026-8k92pl  '), 'NXR-2026-8K92PL');
    assert.equal(
      extractTrackingCodeFromInput('https://nexora-max.vercel.app/track/nxr-2026-8k92pl?ref=sms'),
      'NXR-2026-8K92PL',
    );
    assert.equal(
      extractTrackingCodeFromInput(JSON.stringify({ trackingCode: 'nxr-2026-8k92pl' })),
      'NXR-2026-8K92PL',
    );

    assert.equal(isValidTrackingCodeFormat('NXR-2026-8K92PL'), true);
    assert.equal(isValidTrackingCodeFormat('NXR-26-8K92PL'), false);
    assert.equal(isValidTrackingCodeFormat('NXR-2026-1'), false);
    assert.equal(isValidTrackingCodeFormat('bad!'), false);
    assert.equal(isValidTrackingCodeFormat(''), false);
  });

  await test('2. POST /api/logistics/tracking-code enforces authentication, verified email, and business ownership', async () => {
    const app = createApiApp({
      trackingCodeDeps: {
        verifyToken: async (token) => {
          if (token === 'owner-token') {
            return {
              uid: 'uid_owner',
              email: 'owner@example.com',
              emailVerified: true,
              disabled: false,
            };
          }
          if (token === 'unverified-token') {
            return {
              uid: 'uid_unverified',
              email: 'unverified@example.com',
              emailVerified: false,
              disabled: false,
            };
          }
          if (token === 'other-user-token') {
            return {
              uid: 'uid_attacker',
              email: 'attacker@example.com',
              emailVerified: true,
              disabled: false,
            };
          }
          return null;
        },
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes('/documents/businesses/biz_1')) {
            return new Response(
              JSON.stringify({ fields: { ownerId: { stringValue: 'uid_owner' } } }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          if (url.includes('/documents/public_shipments/')) {
            return new Response('{}', { status: 404 });
          }
          if (url.includes('/documents:runQuery')) {
            return new Response(JSON.stringify([{ readTime: '2026-11-25T00:00:00Z' }]), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response('{}', { status: 404 });
        },
        yearProvider: () => 2026,
      },
    });

    await withTestServer(app, async (baseUrl) => {
      // Unauthenticated
      const noAuth = await fetch(`${baseUrl}/api/logistics/tracking-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessId: 'biz_1' }),
      });
      assert.equal(noAuth.status, 401);

      // Invalid token
      const badToken = await fetch(`${baseUrl}/api/logistics/tracking-code`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer invalid-token',
        },
        body: JSON.stringify({ businessId: 'biz_1' }),
      });
      assert.equal(badToken.status, 401);

      // Unverified email
      const unverified = await fetch(`${baseUrl}/api/logistics/tracking-code`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer unverified-token',
        },
        body: JSON.stringify({ businessId: 'biz_1' }),
      });
      assert.equal(unverified.status, 403);

      // Non-owner attacker
      const nonOwner = await fetch(`${baseUrl}/api/logistics/tracking-code`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer other-user-token',
        },
        body: JSON.stringify({ businessId: 'biz_1' }),
      });
      assert.equal(nonOwner.status, 403);

      // Invalid payload
      const badBody = await fetch(`${baseUrl}/api/logistics/tracking-code`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner-token',
        },
        body: JSON.stringify({ businessId: '../bad' }),
      });
      assert.equal(badBody.status, 400);

      // Valid authorized owner
      const ok = await fetch(`${baseUrl}/api/logistics/tracking-code`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner-token',
        },
        body: JSON.stringify({ businessId: 'biz_1' }),
      });
      assert.equal(ok.status, 200);
      const okJson = (await ok.json()) as {
        trackingCode: string;
        generatedBy: string;
        verifiedUnique: boolean;
      };
      assert.match(okJson.trackingCode, /^NXR-2026-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
      assert.equal(okJson.generatedBy, 'server');
      assert.equal(okJson.verifiedUnique, true);
    });
  });

  await test('3. Server retries public & private Firestore collisions and issues unique concurrent codes', async () => {
    let pubCheckCount = 0;
    let privCheckCount = 0;

    const app = createApiApp({
      rateLimits: { generalMaxPerMin: 200, sensitiveMaxPerMin: 100 },
      trackingCodeDeps: {
        verifyToken: async () => ({
          uid: 'uid_owner',
          email: 'owner@example.com',
          emailVerified: true,
          disabled: false,
        }),
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes('/documents/businesses/biz_1')) {
            return new Response(
              JSON.stringify({ fields: { ownerId: { stringValue: 'uid_owner' } } }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          if (url.includes('/documents/public_shipments/')) {
            pubCheckCount += 1;
            // First check collides on public directory
            if (pubCheckCount === 1) {
              return new Response(JSON.stringify({ name: 'existing' }), { status: 200 });
            }
            return new Response('{}', { status: 404 });
          }
          if (url.includes('/documents:runQuery')) {
            privCheckCount += 1;
            // First private query collides on unpublished shipment
            if (privCheckCount === 1) {
              return new Response(
                JSON.stringify([{ document: { name: 'shipments/existing_private' } }]),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
              );
            }
            return new Response(JSON.stringify([{ readTime: '2026-11-25T00:00:00Z' }]), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response('{}', { status: 404 });
        },
        yearProvider: () => 2026,
      },
    });

    await withTestServer(app, async (baseUrl) => {
      // First request experiences 1 public collision + 1 private collision before succeeding on attempt 3
      const first = await fetch(`${baseUrl}/api/logistics/tracking-code`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid',
        },
        body: JSON.stringify({ businessId: 'biz_1' }),
      });
      assert.equal(first.status, 200);
      assert.ok(pubCheckCount >= 3, 'Expected public collision retry');
      assert.ok(privCheckCount >= 2, 'Expected private collision retry');

      // Rapid burst of 15 concurrent issuances produces 15 distinct codes
      const batch = await Promise.all(
        Array.from({ length: 15 }, () =>
          fetch(`${baseUrl}/api/logistics/tracking-code`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer valid',
            },
            body: JSON.stringify({ businessId: 'biz_1' }),
          }).then((r) => r.json() as Promise<{ trackingCode: string }>),
        ),
      );
      const codes = new Set(batch.map((b) => b.trackingCode));
      assert.equal(codes.size, 15);
    });
  });

  await test('4. createShipmentOfflineFirst respects server tracking code and refuses fallback on 403 authorization error', async () => {
    __setOfflineDbDriverForTest(createMemoryOfflineDriver());
    const committedCodes: string[] = [];

    const created = await createShipmentOfflineFirst({
      businessId: 'biz_1',
      ownerId: 'uid_owner',
      actorUid: 'uid_owner',
      actorName: 'Owner',
      existingShipments: [],
      cargoDescription: 'Coffee Beans',
      weightKg: 100,
      origin: 'Arusha',
      destination: 'Mombasa',
      deliveryFee: 50000,
      scheduledDate: '2026-11-25',
      resolveTrackingCodeFn: async () => 'NXR-2026-8K92PL',
      liveCommitFn: async ({ trackingCode }) => {
        committedCodes.push(trackingCode);
      },
    });
    assert.equal(created.mode, 'synced');
    assert.equal(created.trackingCode, 'NXR-2026-8K92PL');
    assert.deepEqual(committedCodes, ['NXR-2026-8K92PL']);

    // Forbidden 403 must propagate loudly instead of silently forging a local code
    await assert.rejects(
      () =>
        createShipmentOfflineFirst({
          businessId: 'biz_1',
          ownerId: 'uid_owner',
          actorUid: 'uid_attacker',
          actorName: 'Attacker',
          existingShipments: [],
          cargoDescription: 'Coffee Beans',
          weightKg: 100,
          origin: 'Arusha',
          destination: 'Mombasa',
          deliveryFee: 50000,
          scheduledDate: '2026-11-25',
          resolveTrackingCodeFn: async () => {
            const err = new Error('Forbidden: Business ownership mismatch.') as Error & {
              status?: number;
            };
            err.status = 403;
            throw err;
          },
          liveCommitFn: async () => {},
        }),
      /Forbidden/,
    );

    __setOfflineDbDriverForTest(null);
  });

  await test('5. Public records omit PII (including POD recipient names) & never emit fake GPS coordinates', () => {
    const shipmentNoGps: Shipment = {
      id: 'shp_sec_1',
      businessId: 'biz_1',
      ownerId: 'uid_owner_private',
      createdBy: 'uid_owner_private',
      trackingCode: 'NXR-2026-8K92PL',
      senderName: 'Secret Sender Ltd',
      senderPhone: '+255712345678',
      senderAddress: 'Private Street 12',
      recipientName: 'Fatuma Bakari',
      recipientPhone: '+255789000111',
      recipientAddress: 'House 9, Mikocheni',
      cargoDescription: 'Solar Inverters',
      weightKg: 42,
      origin: 'Dar es Salaam',
      destination: 'Dodoma',
      latestLocation: 'Morogoro Transit Hub',
      driverName: 'Ali Mwinyi',
      assignedDriverUid: 'uid_driver_private',
      assignedDriverEmail: 'ali.driver@example.com',
      deliveryFee: 185000,
      currency: 'TZS',
      status: 'delivered',
      scheduledDate: '2026-11-25',
      deliveredAt: '2026-11-25T14:10:00.000Z',
      // Simulate unconsented coordinates still on private shipment — MUST NOT appear publicly
      currentLat: -6.8235,
      currentLng: 37.6606,
      gpsConsentGranted: false,
      liveGpsEnabled: false,
    };

    const events: ShipmentEvent[] = [
      {
        id: 'ev_pod_1',
        businessId: 'biz_1',
        ownerId: 'uid_owner_private',
        shipmentId: 'shp_sec_1',
        trackingCode: 'NXR-2026-8K92PL',
        status: 'delivered',
        location: 'Dodoma Hub',
        description: 'Delivered — Proof of Delivery confirmed by Fatuma Bakari (Left at gate)',
        source: 'pod',
        actorUid: 'uid_driver_private',
        actorName: 'Ali Mwinyi',
        timestampIso: '2026-11-25T14:10:00.000Z',
      },
    ];

    const pub = sanitizePublicShipmentRecord({ shipment: shipmentNoGps, events });
    const serialized = JSON.stringify(pub);

    for (const privateValue of [
      'Secret Sender Ltd',
      '+255712345678',
      'Private Street 12',
      'Fatuma Bakari',
      '+255789000111',
      'House 9, Mikocheni',
      'Ali Mwinyi',
      'uid_driver_private',
      'ali.driver@example.com',
      'uid_owner_private',
      '185000',
    ]) {
      assert.equal(serialized.includes(privateValue), false, `Exposed private data: ${privateValue}`);
    }

    assert.equal(pub.currentLat, undefined, 'Unconsented GPS must never be exposed publicly');
    assert.equal(pub.currentLng, undefined, 'Unconsented GPS must never be exposed publicly');
    assert.equal(pub.lastGpsUpdateAt, undefined);
    assert.equal(pub.latestLocation, 'Morogoro Transit Hub');
    assert.equal(pub.events[0]?.timestampIso, '2026-11-25T14:10:00.000Z');
  });

  await test('6. Firestore security rules enforce non-guessable lookup and immutable tracking codes', () => {
    const rules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
    assert.ok(rules.includes('allow get: if isValidCompositeId(trackingCode);'));
    assert.ok(rules.includes('allow list: if false;'));
    assert.ok(rules.includes('incoming().shipmentId == existing().shipmentId'));
    assert.ok(rules.includes('incoming().trackingCode == existing().trackingCode'));
  });

  console.log(`\nALL ${passed} TRACKING CODE GENERATION TESTS PASSED.`);
}

void runTrackingCodeGenerationTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
