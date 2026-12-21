import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  computeReliableEtaEstimate,
  computeRouteEtaCountdown,
  formatCountdownParts,
  isValidTrackingCodeFormat,
  sanitizePublicShipmentRecord,
  TYPICAL_FREIGHT_SPEED_KMH,
} from '../shared/nexoraTrackEngine.js';
import {
  computeDerivedSpeedKmh,
  shouldDispatchGpsUpdate,
} from '../shared/gpsThrottle.js';
import { resolveRoutingProviderConfig } from '../src/lib/mapConfig.js';
import { clearRouteCache, fetchRoadRoute } from '../src/lib/routeProvider.js';
import type { Shipment } from '../src/types/domain.js';

// 1. Tracking code format validator
assert.equal(isValidTrackingCodeFormat('NXR-2026-00125'), true);
assert.equal(isValidTrackingCodeFormat('NXR-2026-000001'), true);
assert.equal(isValidTrackingCodeFormat('nxr-2026-000099'), true);
assert.equal(isValidTrackingCodeFormat('NXR-26-001'), false);
assert.equal(isValidTrackingCodeFormat('ab'), false);
assert.equal(isValidTrackingCodeFormat('bad code with spaces!'), false);

// 2. Reliable ETA estimator — never invents ETAs without verified live GPS + realistic speed
const nowMs = Date.parse('2026-11-22T10:00:00.000Z');
const recentPingIso = new Date(nowMs - 45_000).toISOString();
const stalePingIso = new Date(nowMs - 1_500_000).toISOString();

assert.deepEqual(
  computeReliableEtaEstimate({
    status: 'delivered',
    liveGpsActive: true,
    lastGpsUpdateAt: recentPingIso,
    currentLat: -6.7924,
    currentLng: 39.2083,
    destinationLat: -6.163,
    destinationLng: 35.7516,
    speedKmh: 60,
    nowMs,
  }),
  { available: false, reason: 'terminal' },
);

assert.deepEqual(
  computeReliableEtaEstimate({
    status: 'in_transit',
    liveGpsActive: true,
    lastGpsUpdateAt: recentPingIso,
    currentLat: -6.7924,
    currentLng: 39.2083,
    speedKmh: 60,
    nowMs,
  }),
  { available: false, reason: 'no_destination_coords' },
);

assert.deepEqual(
  computeReliableEtaEstimate({
    status: 'in_transit',
    liveGpsActive: false,
    lastGpsUpdateAt: recentPingIso,
    currentLat: -6.7924,
    currentLng: 39.2083,
    destinationLat: -6.163,
    destinationLng: 35.7516,
    speedKmh: 60,
    nowMs,
  }),
  { available: false, reason: 'no_live_gps' },
);

assert.deepEqual(
  computeReliableEtaEstimate({
    status: 'in_transit',
    liveGpsActive: true,
    lastGpsUpdateAt: stalePingIso,
    currentLat: -6.7924,
    currentLng: 39.2083,
    destinationLat: -6.163,
    destinationLng: 35.7516,
    speedKmh: 60,
    nowMs,
  }),
  { available: false, reason: 'stale_gps' },
);

const slowReject = computeReliableEtaEstimate({
  status: 'in_transit',
  liveGpsActive: true,
  lastGpsUpdateAt: recentPingIso,
  currentLat: -6.7924,
  currentLng: 39.2083,
  destinationLat: -6.163,
  destinationLng: 35.7516,
  speedKmh: 3,
  nowMs,
});
assert.equal(slowReject.available, false);
assert.equal(slowReject.reason, 'insufficient_speed');

const fastReject = computeReliableEtaEstimate({
  status: 'in_transit',
  liveGpsActive: true,
  lastGpsUpdateAt: recentPingIso,
  currentLat: -6.7924,
  currentLng: 39.2083,
  destinationLat: -6.163,
  destinationLng: 35.7516,
  speedKmh: 165,
  nowMs,
});
assert.equal(fastReject.available, false);
assert.equal(fastReject.reason, 'insufficient_speed');

const validEta = computeReliableEtaEstimate({
  status: 'in_transit',
  liveGpsActive: true,
  lastGpsUpdateAt: recentPingIso,
  currentLat: -6.7924,
  currentLng: 39.2083,
  destinationLat: -6.163,
  destinationLng: 35.7516,
  speedKmh: 65,
  nowMs,
});
assert.equal(validEta.available, true);
assert.equal(validEta.speedKmh, 65);
assert.ok((validEta.remainingKm ?? 0) > 350);
assert.ok((validEta.durationMinutes ?? 0) > 300);
assert.ok(typeof validEta.etaIso === 'string');

// 2b. Dynamic route ETA countdown — corridor fallback when routing coordinates exist without live speed
const corridorCountdown = computeRouteEtaCountdown({
  status: 'dispatched',
  originLat: -6.7924,
  originLng: 39.2083,
  destinationLat: -6.163,
  destinationLng: 35.7516,
  anchorMs: nowMs,
  nowMs,
});
assert.equal(corridorCountdown.available, true);
assert.equal(corridorCountdown.mode, 'typical_corridor');
assert.equal(corridorCountdown.basisPoint, 'origin');
assert.equal(corridorCountdown.speedKmh, TYPICAL_FREIGHT_SPEED_KMH);
assert.ok((corridorCountdown.remainingKm ?? 0) > 350);
assert.ok(typeof corridorCountdown.etaIso === 'string');

const liveCountdown = computeRouteEtaCountdown({
  status: 'in_transit',
  liveGpsActive: true,
  lastGpsUpdateAt: recentPingIso,
  currentLat: -6.5,
  currentLng: 37.5,
  destinationLat: -6.163,
  destinationLng: 35.7516,
  observedSpeedKmh: 72,
  nowMs,
});
assert.equal(liveCountdown.available, true);
assert.equal(liveCountdown.mode, 'live_observed');
assert.equal(liveCountdown.basisPoint, 'current');
assert.equal(liveCountdown.speedKmh, 72);

assert.deepEqual(
  computeRouteEtaCountdown({
    status: 'in_transit',
    originLat: -6.7924,
    originLng: 39.2083,
    nowMs,
  }),
  { available: false, reason: 'no_routing_data' },
);

const countdownParts = formatCountdownParts(
  new Date(nowMs + ((1 * 86_400) + (3 * 3600) + (25 * 60) + 14) * 1000).toISOString(),
  nowMs,
);
assert.deepEqual(countdownParts, {
  totalSeconds: 98_714,
  days: 1,
  hours: 3,
  minutes: 25,
  seconds: 14,
  overdue: false,
});

assert.equal(formatCountdownParts(new Date(nowMs - 5_000).toISOString(), nowMs).overdue, true);

// 3. Public sanitizer strictly strips private & driver account fields while sharing non-PII live GPS speed
const fullShipment: Shipment = {
  id: 'shp_test_1',
  trackingCode: 'NXR-2026-000125',
  businessId: 'biz_1',
  ownerId: 'owner_1',
  createdBy: 'owner_1',
  cargoDescription: 'Cold-chain Pharmaceuticals',
  weightKg: 420,
  senderName: 'Alpha Labs',
  senderPhone: '+255712000111',
  recipientName: 'Dr. Grace',
  recipientPhone: '+255755999888',
  origin: 'Dar es Salaam',
  destination: 'Dodoma',
  originLat: -6.7924,
  originLng: 39.2083,
  destinationLat: -6.163,
  destinationLng: 35.7516,
  currentLat: -6.68,
  currentLng: 38.45,
  liveGpsEnabled: true,
  gpsConsentGranted: true,
  gpsSpeedKmh: 62,
  lastGpsUpdateAt: new Date().toISOString(),
  driverName: 'Juma Bakari',
  assignedDriverUid: 'drv_uid_9',
  assignedDriverEmail: 'driver.juma@nexora.co.tz',
  deliveryFee: 850000,
  currency: 'TZS',
  status: 'in_transit',
  scheduledDate: '2026-11-22',
};

const sanitizedDefault = sanitizePublicShipmentRecord({
  shipment: fullShipment,
  events: [],
});
assert.equal('senderName' in sanitizedDefault, false);
assert.equal('senderPhone' in sanitizedDefault, false);
assert.equal('recipientName' in sanitizedDefault, false);
assert.equal('recipientPhone' in sanitizedDefault, false);
assert.equal('driverName' in sanitizedDefault, false);
assert.equal('assignedDriverUid' in sanitizedDefault, false);
assert.equal('assignedDriverEmail' in sanitizedDefault, false);
assert.equal('deliveryFee' in sanitizedDefault, false);
// Privacy by default: public tracking links must NOT expose precise GPS coordinates or speed
assert.equal('currentLat' in sanitizedDefault, false);
assert.equal('currentLng' in sanitizedDefault, false);
assert.equal(sanitizedDefault.liveGpsActive, false);
assert.equal(sanitizedDefault.gpsAccessRequiresAuthorization, true);

// Explicit opt-in public_with_consent + active driver consent exposes consented coordinates
const sanitizedOptIn = sanitizePublicShipmentRecord({
  shipment: { ...fullShipment, gpsPrivacyMode: 'public_with_consent', driverConsentStatus: 'accepted' },
  events: [],
});
assert.equal(sanitizedOptIn.gpsSpeedKmh, 62);
assert.equal(sanitizedOptIn.liveGpsActive, true);

// 4. Driver GPS throttling & speed derivation
assert.equal(
  shouldDispatchGpsUpdate({
    lastSentAtMs: null,
    lastSentLat: null,
    lastSentLng: null,
    nextLat: -6.7924,
    nextLng: 39.2083,
    nowMs: 1_000_000,
  }),
  true,
);

// Too soon (< 30s) even with movement
assert.equal(
  shouldDispatchGpsUpdate({
    lastSentAtMs: 1_000_000,
    lastSentLat: -6.7924,
    lastSentLng: 39.2083,
    nextLat: -6.79,
    nextLng: 39.21,
    nowMs: 1_015_000,
  }),
  false,
);

// Stationary for 45s (< 180s heartbeat, < 25m moved) -> throttled
assert.equal(
  shouldDispatchGpsUpdate({
    lastSentAtMs: 1_000_000,
    lastSentLat: -6.7924,
    lastSentLng: 39.2083,
    nextLat: -6.79241,
    nextLng: 39.20831,
    nowMs: 1_045_000,
  }),
  false,
);

// Moved > 25m after 35s -> dispatch
assert.equal(
  shouldDispatchGpsUpdate({
    lastSentAtMs: 1_000_000,
    lastSentLat: -6.7924,
    lastSentLng: 39.2083,
    nextLat: -6.7918,
    nextLng: 39.2089,
    nowMs: 1_035_000,
  }),
  true,
);

// Stationary >= 180s heartbeat -> dispatch heartbeat
assert.equal(
  shouldDispatchGpsUpdate({
    lastSentAtMs: 1_000_000,
    lastSentLat: -6.7924,
    lastSentLng: 39.2083,
    nextLat: -6.7924,
    nextLng: 39.2083,
    nowMs: 1_185_000,
  }),
  true,
);

// Raw device speed m/s -> km/h
assert.equal(
  computeDerivedSpeedKmh({
    rawSpeedMps: 15,
    nextLat: -6.79,
    nextLng: 39.2,
    nowMs: 2_000_000,
  }),
  54,
);

// Fallback derived speed from two fixes
const derivedKmh = computeDerivedSpeedKmh({
  rawSpeedMps: null,
  prevLat: -6.7924,
  prevLng: 39.2083,
  prevAtMs: 1_000_000,
  nextLat: -6.7824,
  nextLng: 39.2083,
  nowMs: 1_060_000,
});
assert.ok(typeof derivedKmh === 'number' && derivedKmh > 50 && derivedKmh < 80);

// 5. Static security & GPS rules assertions
const rulesText = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
assert.ok(rulesText.includes('function isAssignedDriverData(data)'));
assert.ok(rulesText.includes('function matchesDriverIdentity(data)'));
assert.ok(rulesText.includes('allow get: if isValidCompositeId(trackingCode);'));
assert.ok(rulesText.includes('allow list: if false;'));
assert.ok(rulesText.includes('function isAcceptedGps(d)'));
assert.ok(rulesText.includes('d.gpsConsentGranted == true'));
assert.ok(rulesText.includes("d.driverConsentStatus == 'accepted'"));
assert.ok(rulesText.includes('data.consentGranted == true'));
assert.ok(rulesText.includes('function isTerminalStatus(s)'));
assert.ok(rulesText.includes('!isTerminalStatus(existing().status)'));
assert.ok(rulesText.includes("incoming().category == 'shipment_update'"));

// 6. Road route provider safeguards — never fabricates straight lines or uses public demo OSRM
async function runRoutingTests() {
  assert.deepEqual(resolveRoutingProviderConfig({}), {
    enabled: false,
    providerType: 'none',
    baseUrl: '',
  });
  assert.deepEqual(
    resolveRoutingProviderConfig({
      VITE_ROUTING_PROVIDER_TYPE: 'osrm',
      VITE_ROUTING_PROVIDER_URL: 'https://router.project-osrm.org',
    }),
    {
      enabled: false,
      providerType: 'none',
      baseUrl: '',
    },
  );
  const validOsrmCfg = resolveRoutingProviderConfig({
    VITE_ROUTING_PROVIDER_TYPE: 'osrm',
    VITE_ROUTING_PROVIDER_URL: 'https://routing.nexora-fleet.example.com/',
  });
  assert.equal(validOsrmCfg.enabled, true);
  assert.equal(validOsrmCfg.baseUrl, 'https://routing.nexora-fleet.example.com');

  const unconfiguredRoute = await fetchRoadRoute({
    waypoints: [
      { lat: -6.7924, lng: 39.2083 },
      { lat: -6.163, lng: 35.7516 },
    ],
    configOverride: { enabled: false, providerType: 'none', baseUrl: '' },
  });
  assert.equal(unconfiguredRoute, null);

  clearRouteCache();
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          routes: [
            {
              distance: 451200,
              duration: 25200,
              geometry: {
                coordinates: [
                  [39.2083, -6.7924],
                  [37.6606, -6.8235],
                  [35.7516, -6.163],
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    const road = await fetchRoadRoute({
      waypoints: [
        { lat: -6.7924, lng: 39.2083 },
        { lat: -6.163, lng: 35.7516 },
      ],
      configOverride: validOsrmCfg,
    });
    assert.ok(road);
    assert.equal(road.coordinates.length, 3);
    assert.deepEqual(road.coordinates[1], { lat: -6.8235, lng: 37.6606 });
    assert.equal(road.distanceKm, 451.2);
    assert.equal(road.durationMinutes, 420);
    assert.equal(road.providerLabel, 'OSRM Road Routing');
  } finally {
    globalThis.fetch = originalFetch;
    clearRouteCache();
  }

  console.log('driverTrackingAndRules.test.ts: ALL ASSERTIONS PASSED');
}

void runRoutingTests();
