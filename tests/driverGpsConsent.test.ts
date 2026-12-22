import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../api/_app.js';
import { readFileSync } from 'node:fs';
import {
  canCollectDriverGps,
  computeGpsRetentionExpiryIso,
  deriveTrackingDisplayStatus,
  deriveTrackingSessionStatus,
  getDriverConsentLocaleCopy,
  getTrackingDisplayStatusLabel,
  GPS_HISTORY_RETENTION_DAYS,
  interpolateLatLng,
  isDriverConsentRequestExpired,
  isGpsRecordExpired,
  MANUAL_PROGRESS_MILESTONES,
  resolveEffectiveDriverConsentStatus,
  shouldStopTrackingForShipment,
} from '../shared/driverGpsConsent.js';
import { sanitizePublicShipmentRecord } from '../shared/nexoraTrackEngine.js';
import { canExposeLiveGpsToViewer } from '../shared/personalTrackingEngine.js';
import type { Shipment } from '../src/types/domain.js';

function encodeFsValue(value: unknown): Record<string, unknown> {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encodeFsValue) } };
  if (typeof value === 'object') {
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = encodeFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function encodeFsDoc(obj: Record<string, unknown>) {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = encodeFsValue(v);
  }
  return { fields };
}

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

function makeShipment(overrides: Partial<Shipment> = {}): Shipment {
  return {
    id: 'shp_consent_1',
    businessId: 'biz_1',
    ownerId: 'owner_1',
    createdBy: 'owner_1',
    trackingCode: 'NXR-2026-GPS01',
    cargoDescription: 'Medical supplies',
    weightKg: 120,
    origin: 'Dar es Salaam',
    destination: 'Arusha',
    originLat: -6.7924,
    originLng: 39.2083,
    destinationLat: -3.3869,
    destinationLng: 36.683,
    currentLat: -5.1,
    currentLng: 37.9,
    gpsSpeedKmh: 58,
    lastGpsUpdateAt: '2026-12-20T10:00:00.000Z',
    deliveryFee: 300000,
    currency: 'TZS',
    scheduledDate: '2026-12-20',
    status: 'in_transit',
    assignedDriverUid: 'drv_1',
    driverId: 'drv_1',
    assignedDriverEmail: 'driver@nexora.test',
    driverConsentStatus: 'pending',
    gpsConsentGranted: false,
    liveGpsEnabled: false,
    trackingSessionStatus: 'pending_consent',
    createdAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-20T08:00:00.000Z',
    ...overrides,
  };
}

async function runDriverGpsConsentTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  // Scenario 1: Driver accepts GPS consent
  await test('Scenario 1: accepted driver consent enables GPS collection and server heartbeat', async () => {
    const shipment = makeShipment({
      driverConsentStatus: 'accepted',
      gpsConsentGranted: true,
      liveGpsEnabled: true,
      trackingSessionStatus: 'active',
    });
    assert.equal(resolveEffectiveDriverConsentStatus(shipment), 'accepted');
    assert.deepEqual(canCollectDriverGps(shipment), { allowed: true, reason: 'ok' });
    assert.equal(shouldStopTrackingForShipment(shipment), false);
    assert.equal(deriveTrackingSessionStatus(shipment), 'active');

    let savedLocation: Record<string, unknown> | null = null;
    const mockFetch: typeof fetch = (async (url, init) => {
      const u = String(url);
      if (u.includes('/shipments/shp_consent_1') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(encodeFsDoc(shipment as unknown as Record<string, unknown>)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes('/live_locations/shp_consent_1') && init?.method === 'PATCH') {
        savedLocation = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as typeof fetch;

    const app = createApiApp({
      trackingGatewayDeps: {
        verifyToken: async () => ({
          uid: 'drv_1',
          email: 'driver@nexora.test',
          emailVerified: true,
          disabled: false,
        }),
        fetchFn: mockFetch,
        nowMs: () => Date.parse('2026-12-20T10:05:00.000Z'),
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/track/driver-heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-driver-token',
        },
        body: JSON.stringify({
          businessId: 'biz_1',
          shipmentId: 'shp_consent_1',
          lat: -5.2,
          lng: 37.85,
          speedKmh: 55,
          gpsConsentGranted: true,
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { ok: boolean; persistedLiveLocation: boolean };
      assert.equal(body.ok, true);
      assert.equal(body.persistedLiveLocation, true);
    });

    assert.ok(savedLocation);
    const fields = (savedLocation as { fields: Record<string, { stringValue?: string }> }).fields;
    assert.equal(fields.ownerId?.stringValue, 'owner_1');
    assert.ok(fields.retentionExpiresAtIso?.stringValue);
    const expiryDeltaDays =
      (Date.parse(String(fields.retentionExpiresAtIso?.stringValue)) -
        Date.parse('2026-12-20T10:05:00.000Z')) /
      (24 * 60 * 60 * 1000);
    assert.ok(Math.abs(expiryDeltaDays - GPS_HISTORY_RETENTION_DAYS) < 0.01);
  });

  // Scenario 2: Driver declines GPS consent -> manual milestones work, GPS blocked
  await test('Scenario 2: declined consent blocks GPS and keeps all 6 exact manual milestones', async () => {
    const shipment = makeShipment({
      driverConsentStatus: 'declined',
      gpsConsentGranted: false,
      liveGpsEnabled: false,
      trackingSessionStatus: 'stopped',
    });
    assert.deepEqual(canCollectDriverGps(shipment), { allowed: false, reason: 'consent_declined' });
    assert.equal(shouldStopTrackingForShipment(shipment), true);
    assert.equal(deriveTrackingSessionStatus(shipment), 'stopped');

    // Exact 6 required Kiswahili manual progress updates
    assert.deepEqual(
      MANUAL_PROGRESS_MILESTONES.map((m) => m.labels.sw),
      [
        'Mzigo umepokelewa.',
        'Safari imeanza.',
        'Umefika kituo cha ukaguzi.',
        'Unaendelea na safari.',
        'Umefika unakopelekwa.',
        'Mzigo umekabidhiwa.',
      ],
    );
    assert.equal(MANUAL_PROGRESS_MILESTONES[5].requiresPod, true);

    const publicRec = sanitizePublicShipmentRecord({ shipment, events: [] });
    assert.equal('currentLat' in publicRec, false);
    assert.equal('currentLng' in publicRec, false);
    assert.equal(publicRec.liveGpsActive, false);
  });

  // Scenario 3: Driver revokes consent during active trip
  await test('Scenario 3: revoking consent stops tracking, deletes live_locations, and rejects next heartbeat', async () => {
    const state: Shipment = makeShipment({
      driverConsentStatus: 'accepted',
      gpsConsentGranted: true,
      liveGpsEnabled: true,
      trackingSessionStatus: 'active',
    });
    let liveLocationDeleted = false;
    let shipmentPatchedRevoked = false;

    const mockFetch: typeof fetch = (async (url, init) => {
      const u = String(url);
      if (u.includes('/shipments/shp_consent_1') && init?.method === 'PATCH') {
        const parsed = JSON.parse(String(init.body)) as {
          fields?: Record<string, { stringValue?: string; booleanValue?: boolean }>;
        };
        if (parsed.fields?.driverConsentStatus?.stringValue === 'revoked') {
          shipmentPatchedRevoked = true;
          state.driverConsentStatus = 'revoked';
          state.gpsConsentGranted = false;
          state.liveGpsEnabled = false;
          state.trackingSessionStatus = 'stopped';
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (u.includes('/live_locations/shp_consent_1') && init?.method === 'DELETE') {
        liveLocationDeleted = true;
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (u.includes('/shipments/shp_consent_1') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(encodeFsDoc(state as unknown as Record<string, unknown>)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as typeof fetch;

    const app = createApiApp({
      trackingGatewayDeps: {
        verifyToken: async () => ({
          uid: 'drv_1',
          email: 'driver@nexora.test',
          emailVerified: true,
          disabled: false,
        }),
        fetchFn: mockFetch,
        nowMs: () => Date.parse('2026-12-20T11:00:00.000Z'),
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const revRes = await fetch(`${baseUrl}/api/track/permissions/revoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-driver-token',
        },
        body: JSON.stringify({
          businessId: 'biz_1',
          shipmentId: 'shp_consent_1',
          trackingCode: 'NXR-2026-GPS01',
          revokeDriverConsent: true,
          reason: 'driver_revoked_consent',
        }),
      });
      assert.equal(revRes.status, 200);
      assert.equal(shipmentPatchedRevoked, true);
      assert.equal(liveLocationDeleted, true);
      assert.equal(shouldStopTrackingForShipment(state), true);

      const hbRes = await fetch(`${baseUrl}/api/track/driver-heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-driver-token',
        },
        body: JSON.stringify({
          businessId: 'biz_1',
          shipmentId: 'shp_consent_1',
          lat: -5.3,
          lng: 37.8,
          gpsConsentGranted: true,
        }),
      });
      assert.equal(hbRes.status, 403);
      const hbBody = (await hbRes.json()) as { errorCode: string };
      assert.equal(hbBody.errorCode, 'GPS_CONSENT_REQUIRED');
    });
  });

  // Scenario 4: Shipment delivered
  await test('Scenario 4: delivered shipment halts GPS tracking and rejects heartbeat', async () => {
    const delivered = makeShipment({
      status: 'delivered',
      driverConsentStatus: 'accepted',
      gpsConsentGranted: true,
      liveGpsEnabled: false,
      trackingSessionStatus: 'completed',
      gpsPrivacyMode: 'public_with_consent',
    });
    assert.deepEqual(canCollectDriverGps(delivered), { allowed: false, reason: 'shipment_terminal' });
    assert.equal(deriveTrackingSessionStatus(delivered), 'completed');
    assert.equal(canExposeLiveGpsToViewer({ shipment: delivered, isOwner: true }).allowed, false);

    const publicRec = sanitizePublicShipmentRecord({ shipment: delivered, events: [] });
    assert.equal('currentLat' in publicRec, false);
    assert.equal(publicRec.liveGpsActive, false);

    const mockFetch: typeof fetch = (async (url) => {
      if (String(url).includes('/shipments/shp_consent_1')) {
        return new Response(JSON.stringify(encodeFsDoc(delivered as unknown as Record<string, unknown>)), {
          status: 200,
        });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as typeof fetch;

    const app = createApiApp({
      trackingGatewayDeps: {
        verifyToken: async () => ({
          uid: 'drv_1',
          email: 'driver@nexora.test',
          emailVerified: true,
          disabled: false,
        }),
        fetchFn: mockFetch,
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/track/driver-heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({
          businessId: 'biz_1',
          shipmentId: 'shp_consent_1',
          lat: -3.3869,
          lng: 36.683,
          gpsConsentGranted: true,
        }),
      });
      assert.equal(res.status, 403);
      assert.equal(((await res.json()) as { errorCode: string }).errorCode, 'SHIPMENT_INACTIVE');
    });
  });

  // Scenario 5: Shipment cancelled
  await test('Scenario 5: cancelled shipment stops GPS tracking immediately', async () => {
    const cancelled = makeShipment({
      status: 'cancelled',
      driverConsentStatus: 'accepted',
      gpsConsentGranted: true,
      liveGpsEnabled: false,
    });
    assert.deepEqual(canCollectDriverGps(cancelled), { allowed: false, reason: 'shipment_terminal' });
    assert.equal(shouldStopTrackingForShipment(cancelled), true);
    assert.equal(deriveTrackingSessionStatus(cancelled), 'cancelled');
    assert.equal(canExposeLiveGpsToViewer({ shipment: cancelled, isOwner: true }).allowed, false);
  });

  // Scenario 6: Device location permission denied -> exact SW/EN/FR copy + honest background note
  await test('Scenario 6: consent screen copy matches exact Kiswahili text plus EN/FR and honest background note', async () => {
    const sw = getDriverConsentLocaleCopy('sw');
    assert.equal(
      sw.message,
      'Karibu NEXORA TRACK. Mmiliki wa mzigo anaomba ruhusa ya kutumia eneo lako la GPS kufuatilia safari hii. Eneo lako litaonekana kwa watu walioidhinishwa pekee wakati safari hii inaendelea. Unaweza kusitisha kushiriki eneo wakati wowote. Ukikataa, safari itaendelea kufuatiliwa kupitia taarifa za hatua za mzigo bila GPS.',
    );
    assert.equal(sw.acceptBtn, 'KUBALI UFUATILIAJI');
    assert.equal(sw.declineBtn, 'KATAA');
    assert.match(sw.backgroundLimitNotice, /background GPS|nyuma ya pazia/i);
    assert.match(sw.retentionNotice, /30/);

    const en = getDriverConsentLocaleCopy('en');
    assert.equal(en.acceptBtn, 'ACCEPT TRACKING');
    assert.equal(en.declineBtn, 'DECLINE');
    assert.match(en.backgroundLimitNotice, /background GPS/i);
    assert.match(en.retentionNotice, /30 days/i);

    const fr = getDriverConsentLocaleCopy('fr');
    assert.equal(fr.acceptBtn, 'ACCEPTER LE SUIVI');
    assert.equal(fr.declineBtn, 'REFUSER');
    assert.match(fr.backgroundLimitNotice, /arrière-plan/i);
    assert.match(fr.retentionNotice, /30 jours/i);
  });

  // Scenario 7: Offline queue & retention expiry
  await test('Scenario 7: offline points obey active consent gate and 30-day retention policy', async () => {
    const active = makeShipment({
      driverConsentStatus: 'accepted',
      gpsConsentGranted: true,
    });
    const revokedLater = { ...active, driverConsentStatus: 'revoked' as const, gpsConsentGranted: false };
    assert.equal(canCollectDriverGps(active).allowed, true);
    assert.equal(canCollectDriverGps(revokedLater).allowed, false);

    const nowMs = Date.parse('2026-12-20T00:00:00.000Z');
    const expiryIso = computeGpsRetentionExpiryIso(nowMs);
    assert.equal(expiryIso, '2027-01-19T00:00:00.000Z');
    assert.equal(isGpsRecordExpired('2026-11-19T23:59:59.000Z', nowMs), true);
    assert.equal(isGpsRecordExpired('2026-11-21T00:00:00.000Z', nowMs), false);
  });

  // Scenario 8: Unauthorized user tries to access or submit GPS coordinates
  await test('Scenario 8: unauthorized user cannot view live GPS or submit driver heartbeat', async () => {
    const shipment = makeShipment({
      driverConsentStatus: 'accepted',
      gpsConsentGranted: true,
      liveGpsEnabled: true,
    });
    assert.equal(
      canExposeLiveGpsToViewer({
        shipment,
        isOwner: false,
        isLogisticsMember: false,
        isAssignedDriver: false,
        verifiedTokenMatches: false,
      }).allowed,
      false,
    );

    const mockFetch: typeof fetch = (async (url) => {
      if (String(url).includes('/shipments/shp_consent_1')) {
        return new Response(JSON.stringify(encodeFsDoc(shipment as unknown as Record<string, unknown>)), {
          status: 200,
        });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as typeof fetch;

    const app = createApiApp({
      trackingGatewayDeps: {
        verifyToken: async () => ({
          uid: 'intruder_99',
          email: 'stranger@example.com',
          emailVerified: true,
          disabled: false,
        }),
        fetchFn: mockFetch,
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/track/driver-heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({
          businessId: 'biz_1',
          shipmentId: 'shp_consent_1',
          lat: -5.2,
          lng: 37.8,
          gpsConsentGranted: true,
        }),
      });
      assert.equal(res.status, 403);
      assert.equal(((await res.json()) as { errorCode: string }).errorCode, 'UNAUTHORIZED_DRIVER');
    });
  });

  // Scenario 9: Public tracking link attempts to retrieve precise coordinates
  await test('Scenario 9: public tracking link does not expose precise GPS coordinates by default', async () => {
    const activeConsented = makeShipment({
      driverConsentStatus: 'accepted',
      gpsConsentGranted: true,
      liveGpsEnabled: true,
      currentLat: -5.1,
      currentLng: 37.9,
      gpsSpeedKmh: 64,
    });
    // Default (no public_with_consent opt-in) -> stripped
    const defaultPublic = sanitizePublicShipmentRecord({ shipment: activeConsented, events: [] });
    assert.equal('currentLat' in defaultPublic, false);
    assert.equal('currentLng' in defaultPublic, false);
    assert.equal('gpsSpeedKmh' in defaultPublic, false);
    assert.equal(defaultPublic.liveGpsActive, false);
    assert.equal(defaultPublic.gpsAccessRequiresAuthorization, true);
    assert.equal(defaultPublic.origin, 'Dar es Salaam');
    assert.equal(defaultPublic.destination, 'Arusha');

    // Share link token without explicit public_with_consent opt-in -> blocked
    assert.equal(
      canExposeLiveGpsToViewer({
        shipment: activeConsented,
        verifiedTokenMatches: true,
        permission: { active: true, consentGranted: true },
      }).allowed,
      false,
    );

    // Explicit opt-in + pending/revoked driver consent -> STILL blocked
    assert.equal(
      canExposeLiveGpsToViewer({
        shipment: { ...activeConsented, gpsPrivacyMode: 'public_with_consent', driverConsentStatus: 'pending' },
        verifiedTokenMatches: true,
        permission: { active: true, consentGranted: true },
      }).allowed,
      false,
    );
  });

  // Scenario 10: All 12 explicit tracking display statuses & never LIVE without fresh coords
  await test('Scenario 10: deriveTrackingDisplayStatus covers all 12 states and blocks fake LIVE', () => {
    const cases: Array<[Parameters<typeof deriveTrackingDisplayStatus>[0], ReturnType<typeof deriveTrackingDisplayStatus>]> = [
      [{ shipmentStatus: 'in_transit', driverConsentStatus: 'pending' }, 'waiting_consent'],
      [{ shipmentStatus: 'in_transit', driverConsentStatus: 'pending', consentRequestSent: true }, 'request_sent'],
      [{ shipmentStatus: 'in_transit', driverConsentStatus: 'accepted', gpsConsentGranted: true }, 'accepted'],
      [{ shipmentStatus: 'in_transit', driverConsentStatus: 'declined' }, 'declined'],
      [{ shipmentStatus: 'in_transit', driverConsentStatus: 'accepted', gpsConsentGranted: true, localTrackerState: 'requesting' }, 'waiting_gps_permission'],
      [{ shipmentStatus: 'in_transit', driverConsentStatus: 'accepted', gpsConsentGranted: true, liveGpsEnabled: true, isGpsSignalFresh: true, hasCurrentCoords: true }, 'live_active'],
      [{ shipmentStatus: 'in_transit', driverConsentStatus: 'accepted', gpsConsentGranted: true, browserPermissionState: 'denied' }, 'gps_unavailable'],
      [{ shipmentStatus: 'in_transit', driverConsentStatus: 'accepted', gpsConsentGranted: true, liveGpsEnabled: true, isGpsSignalFresh: false, hasCurrentCoords: true, lastGpsUpdateAt: '2026-12-20T08:00:00Z' }, 'update_delayed'],
      [{ shipmentStatus: 'in_transit', driverConsentStatus: 'accepted', gpsConsentGranted: true, localTrackerState: 'paused' }, 'paused'],
      [{ shipmentStatus: 'in_transit', driverConsentStatus: 'revoked' }, 'revoked'],
      [{ shipmentStatus: 'delivered', driverConsentStatus: 'accepted', gpsConsentGranted: true }, 'delivered'],
      [{ shipmentStatus: 'cancelled', driverConsentStatus: 'accepted', gpsConsentGranted: true }, 'stopped'],
    ];
    for (const [input, expected] of cases) {
      assert.equal(deriveTrackingDisplayStatus(input), expected);
      const swLbl = getTrackingDisplayStatusLabel(expected, 'sw');
      const enLbl = getTrackingDisplayStatusLabel(expected, 'en');
      const frLbl = getTrackingDisplayStatusLabel(expected, 'fr');
      assert.ok(swLbl.label.length > 3 && enLbl.label.length > 3 && frLbl.label.length > 3);
    }
    // Stale or missing coords must NEVER resolve to live_active
    assert.notEqual(
      deriveTrackingDisplayStatus({
        shipmentStatus: 'in_transit',
        driverConsentStatus: 'accepted',
        gpsConsentGranted: true,
        liveGpsEnabled: true,
        isGpsSignalFresh: true,
        hasCurrentCoords: false,
      }),
      'live_active',
    );
  });

  // Scenario 11: Consent request expiry, visual interpolation, and firestore.rules invariants
  await test('Scenario 11: consent expiry, marker interpolation, and driver_notifications rules invariants', () => {
    const now = Date.parse('2026-12-20T12:00:00.000Z');
    assert.equal(isDriverConsentRequestExpired('2026-12-18T11:00:00.000Z', now, 48), true);
    assert.equal(isDriverConsentRequestExpired('2026-12-19T12:00:00.000Z', now, 48), false);

    const mid = interpolateLatLng({ lat: -6.0, lng: 39.0 }, { lat: -5.0, lng: 38.0 }, 0.5);
    assert.equal(mid.lat, -5.5);
    assert.equal(mid.lng, 38.5);
    const clamped = interpolateLatLng({ lat: -6.0, lng: 39.0 }, { lat: -5.0, lng: 38.0 }, 2.0);
    assert.equal(clamped.lat, -5.0);
    assert.equal(clamped.lng, 38.0);

    const rulesText = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
    assert.match(rulesText, /match \/driver_notifications\/\{notificationId\}/);
    assert.doesNotMatch(rulesText, /allow\s+read\s*,\s*write\s*:\s*if\s+true/);
    assert.match(rulesText, /matchesDriverIdentity\(resource\.data\)/);
  });

  console.log(`\nDriver GPS Consent & Privacy tests passed: ${passed}/11`);
}

runDriverGpsConsentTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
