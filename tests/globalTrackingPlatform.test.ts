import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../api/_app.js';
import {
  evaluateGeofenceAndDeviation,
  normalizeHardwareTelemetryPayload,
  SATELLITE_DATA_PROVIDERS,
} from '../shared/gpsGatewayEngine.js';
import {
  canExposeLiveGpsToViewer,
  formatDistanceWithUnit,
  formatSpeedWithUnit,
  getFleetRoleCapabilities,
} from '../shared/personalTrackingEngine.js';
import type { GeofenceZone, Shipment } from '../src/types/domain.js';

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

async function runGlobalTrackingPlatformTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('bare tracking codes never expose live GPS coordinates without verified token or accepted participant', async () => {
    const sampleShipment: Shipment = {
      id: 'shp_priv_1',
      businessId: 'biz_1',
      ownerId: 'owner_1',
      createdBy: 'owner_1',
      trackingCode: 'NXR-2026-PRIV01',
      cargoDescription: 'Coffee sacks',
      weightKg: 400,
      origin: 'Mbeya',
      destination: 'Dar es Salaam',
      currentLat: -6.7924,
      currentLng: 39.2083,
      gpsSpeedKmh: 62,
      deliveryFee: 250000,
      currency: 'TZS',
      scheduledDate: '2026-12-10',
      status: 'in_transit',
      gpsConsentGranted: true,
      liveGpsEnabled: true,
      createdAt: '2026-12-10T00:00:00Z',
      updatedAt: '2026-12-10T00:00:00Z',
    };

    assert.equal(canExposeLiveGpsToViewer({ shipment: sampleShipment }).allowed, false);
    assert.equal(
      canExposeLiveGpsToViewer({ shipment: sampleShipment }).reason,
      'unauthorized_bare_code',
    );
    assert.equal(
      canExposeLiveGpsToViewer({
        shipment: sampleShipment,
        verifiedTokenMatches: true,
        permission: {
          active: false,
          consentGranted: true,
          revokedAtIso: '2026-12-09T10:00:00Z',
        },
      }).allowed,
      false,
    );

    const app = createApiApp({
      trackingGatewayDeps: {
        verifyToken: async () => null,
        resolveTrackingAccessContext: async ({ tokenHash }) => ({
          shipment: sampleShipment,
          tokenMatched: Boolean(tokenHash && tokenHash.length === 64),
          permission: tokenHash
            ? {
                id: 'perm_1',
                shipmentId: sampleShipment.id,
                trackingCode: sampleShipment.trackingCode,
                businessId: 'biz_1',
                ownerId: 'owner_1',
                subjectType: 'share_link',
                subjectId: 'share',
                active: tokenHash !== 'expired',
                consentGranted: true,
                expiresAtIso: '2099-01-01T00:00:00Z',
                createdByUid: 'owner_1',
                updatedByUid: 'owner_1',
                createdAt: '2026-12-10T00:00:00Z',
              }
            : null,
        }),
      },
    });

    await withTestServer(app, async (baseUrl) => {
      // Bare tracking code -> locked
      const bareRes = await fetch(`${baseUrl}/api/track/access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackingCode: 'NXR-2026-PRIV01' }),
      });
      assert.equal(bareRes.status, 200);
      const bareBody = (await bareRes.json()) as {
        liveGpsAuthorized: boolean;
        privacyProtected: boolean;
        liveLocation?: unknown;
      };
      assert.equal(bareBody.liveGpsAuthorized, false);
      assert.equal(bareBody.privacyProtected, true);
      assert.equal(bareBody.liveLocation, undefined);

      // Valid share link token without explicit public_with_consent -> still privacy-locked by default
      const tokRes = await fetch(`${baseUrl}/api/track/access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackingCode: 'NXR-2026-PRIV01', token: 'valid_share_token_abc123' }),
      });
      assert.equal(tokRes.status, 403);
      const tokBody = (await tokRes.json()) as {
        liveGpsAuthorized: boolean;
        privacyProtected: boolean;
        liveLocation?: { lat: number; lng: number };
      };
      assert.equal(tokBody.liveGpsAuthorized, false);
      assert.equal(tokBody.privacyProtected, true);
      assert.equal(tokBody.liveLocation, undefined);
    });
  });

  await test('POST /api/track/access returns 403 for expired or revoked permissions', async () => {
    const app = createApiApp({
      trackingGatewayDeps: {
        verifyToken: async () => null,
        resolveTrackingAccessContext: async () => ({
          shipment: {
            id: 'shp_exp',
            businessId: 'biz_1',
            ownerId: 'owner_1',
            createdBy: 'owner_1',
            trackingCode: 'NXR-2026-EXP01',
            cargoDescription: 'Cargo',
            weightKg: 100,
            origin: 'Arusha',
            destination: 'Tanga',
            deliveryFee: 50000,
            currency: 'TZS',
            scheduledDate: '2026-12-10',
            status: 'in_transit',
            gpsConsentGranted: true,
            createdAt: '2026-12-10T00:00:00Z',
            updatedAt: '2026-12-10T00:00:00Z',
          },
          tokenMatched: true,
          permission: {
            id: 'perm_exp',
            shipmentId: 'shp_exp',
            trackingCode: 'NXR-2026-EXP01',
            businessId: 'biz_1',
            ownerId: 'owner_1',
            subjectType: 'share_link',
            subjectId: 'share',
            active: false,
            consentGranted: true,
            expiresAtIso: '2020-01-01T00:00:00Z',
            revokedAtIso: '2026-12-01T00:00:00Z',
            createdByUid: 'owner_1',
            updatedByUid: 'owner_1',
            createdAt: '2026-12-01T00:00:00Z',
          },
        }),
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/track/access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackingCode: 'NXR-2026-EXP01', token: 'expired_token_value' }),
      });
      assert.equal(res.status, 403);
      const body = (await res.json()) as { liveGpsAuthorized: boolean };
      assert.equal(body.liveGpsAuthorized, false);
    });
  });

  await test('driver heartbeat enforces explicit consent, anti-spoofing >220km/h block, and revocable consent', async () => {
    const capturedCalls: Array<{ url: string; method: string }> = [];
    const mockFetch: typeof fetch = (async (url, init) => {
      capturedCalls.push({ url: String(url), method: String(init?.method || 'GET') });
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    let clockMs = Date.parse('2026-12-10T10:00:00Z');
    const app = createApiApp({
      trackingGatewayDeps: {
        verifyToken: async () => ({
          uid: 'drv_1',
          email: 'driver@nexora.test',
          emailVerified: true,
          disabled: false,
        }),
        fetchFn: mockFetch,
        nowMs: () => clockMs,
      },
    });

    await withTestServer(app, async (baseUrl) => {
      // Missing consent -> 403
      const noConsentRes = await fetch(`${baseUrl}/api/track/driver-heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-driver-token',
        },
        body: JSON.stringify({
          businessId: 'biz_1',
          shipmentId: 'shp_1',
          lat: -6.7924,
          lng: 39.2083,
          gpsConsentGranted: false,
        }),
      });
      assert.equal(noConsentRes.status, 403);

      // Valid ping -> 200 live
      const okRes = await fetch(`${baseUrl}/api/track/driver-heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-driver-token',
        },
        body: JSON.stringify({
          businessId: 'biz_1',
          shipmentId: 'shp_1',
          lat: -6.7924,
          lng: 39.2083,
          speedKmh: 45,
          accuracyMeters: 12,
          gpsConsentGranted: true,
        }),
      });
      assert.equal(okRes.status, 200);
      const okBody = (await okRes.json()) as { signalHealth: string; operationalStatus: string };
      assert.equal(okBody.signalHealth, 'live');
      assert.equal(okBody.operationalStatus, 'moving');

      // Impossible teleport 10 seconds later (~360 km jump to Dodoma) -> 422 spoofing block
      clockMs += 10_000;
      const spoofRes = await fetch(`${baseUrl}/api/track/driver-heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-driver-token',
        },
        body: JSON.stringify({
          businessId: 'biz_1',
          shipmentId: 'shp_1',
          lat: -6.163,
          lng: 35.7516,
          speedKmh: 90,
          gpsConsentGranted: true,
        }),
      });
      assert.equal(spoofRes.status, 422);

      // Revoke driver consent
      const revokeRes = await fetch(`${baseUrl}/api/track/permissions/revoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-driver-token',
        },
        body: JSON.stringify({
          businessId: 'biz_1',
          shipmentId: 'shp_1',
          trackingCode: 'NXR-2026-DRV1',
          revokeDriverConsent: true,
        }),
      });
      assert.equal(revokeRes.status, 200);
      assert.ok(capturedCalls.some((c) => c.method === 'PATCH' && c.url.includes('/shipments/shp_1')));
    });
  });

  await test('normalizes satellite IoT payloads & evaluates circular geofences and corridor route deviation', () => {
    const iridium = normalizeHardwareTelemetryPayload('satellite_iot_iridium', {
      imei: '300234063904190',
      lat: -3.3869,
      lng: 36.683,
      speed: 74,
      constellation: 'multi_gnss',
      satellites: 14,
      hdop: 0.8,
      altitudeMeters: 1380,
      signalDbm: -95,
      timestamp: '2026-12-10T10:15:00Z',
    });
    assert.ok(iridium.ok);
    assert.equal(iridium.packet.adapter, 'satellite_iot_iridium');
    assert.equal(iridium.packet.gnssConstellation, 'Multi-GNSS');
    assert.equal(iridium.packet.satellitesCount, 14);
    assert.equal(iridium.packet.hdop, 0.8);
    assert.equal(iridium.packet.hasValidFix, true);

    const swarm = normalizeHardwareTelemetryPayload('satellite_iot_swarm', {
      deviceId: 'SWARM-9921',
      latitude: 0.3476,
      longitude: 32.5825,
    });
    assert.ok(swarm.ok);
    assert.equal(swarm.packet.adapter, 'satellite_iot_swarm');
    assert.equal(swarm.packet.hasValidFix, true);

    assert.ok(SATELLITE_DATA_PROVIDERS.some((p) => p.status === 'active_builtin'));
    assert.ok(SATELLITE_DATA_PROVIDERS.some((p) => p.status === 'webhook_ready'));
    assert.ok(SATELLITE_DATA_PROVIDERS.some((p) => p.status === 'requires_credentials'));

    const geofences: GeofenceZone[] = [
      {
        id: 'gf_dar_hub',
        businessId: 'biz_1',
        ownerId: 'owner_1',
        name: 'Dar Port Depot',
        centerLat: -6.8235,
        centerLng: 39.2695,
        radiusMeters: 500,
        alertOnEntry: true,
        alertOnExit: true,
        active: true,
        corridorOriginLat: -6.8235,
        corridorOriginLng: 39.2695,
        corridorDestLat: -6.163,
        corridorDestLng: 35.7516,
        maxRouteDeviationMeters: 5000,
        createdAt: '2026-12-10T00:00:00Z',
        updatedAt: '2026-12-10T00:00:00Z',
      },
    ];

    // Inside Dar Port Depot -> triggers geofence_entry
    const entryEval = evaluateGeofenceAndDeviation({
      entityId: 'veh_1',
      lat: -6.8236,
      lng: 39.2696,
      geofences,
      timestampUtc: '2026-12-10T10:00:00Z',
    });
    assert.deepEqual(entryEval.insideGeofenceIds, ['gf_dar_hub']);
    assert.ok(entryEval.alerts.some((a) => a.eventType === 'geofence_entry'));

    // Move far south off Dar-Dodoma corridor -> triggers geofence_exit + route_deviation
    const exitEval = evaluateGeofenceAndDeviation({
      entityId: 'veh_1',
      lat: -8.9,
      lng: 37.5,
      geofences,
      previouslyInsideIds: new Set(entryEval.insideGeofenceIds),
      timestampUtc: '2026-12-10T11:00:00Z',
    });
    assert.deepEqual(exitEval.insideGeofenceIds, []);
    assert.ok(exitEval.alerts.some((a) => a.eventType === 'geofence_exit'));
    assert.ok(exitEval.alerts.some((a) => a.eventType === 'route_deviation'));
  });

  await test('GET /api/gps/history/:entityId enforces businessId RBAC scope & formatting helpers convert km/mi', async () => {
    const app = createApiApp({
      trackingGatewayDeps: {
        verifyToken: async () => ({
          uid: 'mgr_1',
          email: 'mgr@nexora.test',
          emailVerified: true,
          disabled: false,
        }),
        verifyBusinessAccess: async (_base, _tok, _uid, businessId) =>
          businessId === 'biz_ok'
            ? { ok: true, ownerId: 'owner_1', isOwner: false }
            : { ok: false, status: 403, error: 'Access denied' },
        fetchRouteHistory: async () => [
          { lat: -6.7924, lng: 39.2083, speedKmh: 52, timestampUtc: '2026-12-10T09:00:00Z' },
          { lat: -6.75, lng: 39.12, speedKmh: 58, timestampUtc: '2026-12-10T09:10:00Z' },
        ],
      },
    });

    await withTestServer(app, async (baseUrl) => {
      // Missing businessId -> 403
      const noBiz = await fetch(`${baseUrl}/api/gps/history/veh_1`, {
        headers: { Authorization: 'Bearer tok' },
      });
      assert.equal(noBiz.status, 403);

      // Authorized businessId -> 200 points
      const okRes = await fetch(`${baseUrl}/api/gps/history/veh_1?businessId=biz_ok`, {
        headers: { Authorization: 'Bearer tok' },
      });
      assert.equal(okRes.status, 200);
      const body = (await okRes.json()) as { points: Array<{ lat: number }> };
      assert.equal(body.points.length, 2);
    });

    assert.equal(getFleetRoleCapabilities('read_only').canManageDevices, false);
    assert.equal(getFleetRoleCapabilities('fleet_manager').canManageDevices, true);
    assert.equal(formatDistanceWithUnit(100, 'km'), '100 km');
    assert.equal(formatDistanceWithUnit(100, 'mi'), '62 mi');
    assert.equal(formatSpeedWithUnit(100, 'mi'), '62 mph');
  });

  console.log(`\nAll ${passed} Global Tracking Platform tests passed.`);
}

void runGlobalTrackingPlatformTests();
