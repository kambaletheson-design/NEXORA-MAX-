import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  NEARBY_SEARCH_RADII,
  buildExternalNavigationUrl,
  buildLocationRequestId,
  canExposeExactNearbyLocation,
  canShowInNearbyDirectory,
  coarsenLocationPoint,
  computeCompassBearing,
  computeNearbyDistanceKm,
  estimateTravelTimeMinutes,
  filterNearbyDirectoryByRadius,
  formatApproximateDistanceBand,
  formatDistanceBand,
  formatEtaLabel,
  isNearbySignalFresh,
  isWithinNearbyRadius,
  sanitizeAreaLabel,
  validateNearbyGpsFix,
  type NearbyLiveLocationRecord,
  type NearbyPresenceRecord,
} from '../shared/nearbyEngine';
import { en } from '../src/locales/en';
import { sw } from '../src/locales/sw';
import { fr } from '../src/locales/fr';

function test(name: string, fn: () => void) {
  fn();
  console.log(`PASS: ${name}`);
}

test('deterministic request id combines requester and target cleanly', () => {
  assert.equal(buildLocationRequestId('userA', 'userB'), 'userA_userB');
  assert.equal(buildLocationRequestId('  u1 ', ' u2 '), 'u1_u2');
});

test('directory only displays users with explicit visibility AND consent', () => {
  const base: NearbyPresenceRecord = {
    ownerUid: 'owner1',
    displayName: 'Amina',
    visibilityEnabled: true,
    consentGranted: true,
    approvedViewerUids: [],
    gpsSource: 'pwa',
    status: 'active',
    updatedAtIso: new Date().toISOString(),
  };

  assert.equal(canShowInNearbyDirectory(base, 'viewer1'), true);
  assert.equal(canShowInNearbyDirectory(base, 'owner1'), false, 'must hide self');
  assert.equal(canShowInNearbyDirectory({ ...base, visibilityEnabled: false }, 'viewer1'), false);
  assert.equal(canShowInNearbyDirectory({ ...base, consentGranted: false }, 'viewer1'), false);
  assert.equal(canShowInNearbyDirectory(base, ''), false);
});

test('exact live location is strictly blocked unless owner or explicitly approved & active & unflagged', () => {
  const live: NearbyLiveLocationRecord = {
    ownerUid: 'owner1',
    displayName: 'Amina',
    lat: -6.7924,
    lng: 39.2083,
    accuracyMeters: 15,
    timestampIso: new Date().toISOString(),
    gpsSource: 'browser',
    isActive: true,
    spoofCheck: 'ok',
    approvedViewerUids: ['approved1'],
  };

  assert.equal(canExposeExactNearbyLocation(live, 'owner1'), true);
  assert.equal(canExposeExactNearbyLocation(live, 'approved1'), true);
  assert.equal(canExposeExactNearbyLocation(live, 'stranger'), false);
  assert.equal(canExposeExactNearbyLocation({ ...live, isActive: false }, 'approved1'), false);
  assert.equal(canExposeExactNearbyLocation({ ...live, spoofCheck: 'flagged' }, 'approved1'), false);
  assert.equal(canExposeExactNearbyLocation(live, ''), false);
});

test('anti-spoofing rejects invalid coords, null island, stale, future skew, low accuracy, zero-accuracy moving spoof, and teleports', () => {
  const now = Date.parse('2026-12-25T12:00:00.000Z');

  // Valid normal fix
  const ok = validateNearbyGpsFix(
    { lat: -6.7924, lng: 39.2083, accuracyMeters: 12, timestampMs: now - 2000, speedMps: 8 },
    null,
    now,
  );
  assert.equal(ok.valid, true);
  assert.equal(ok.spoofFlagged, false);

  // Invalid coords
  assert.equal(
    validateNearbyGpsFix({ lat: 95, lng: 39, accuracyMeters: 10, timestampMs: now }, null, now).reason,
    'invalid_coords',
  );

  // Null island (0,0)
  assert.equal(
    validateNearbyGpsFix({ lat: 0, lng: 0, accuracyMeters: 10, timestampMs: now }, null, now).reason,
    'null_island',
  );

  // Poor accuracy (> 2km)
  assert.equal(
    validateNearbyGpsFix({ lat: -6.8, lng: 39.2, accuracyMeters: 3500, timestampMs: now }, null, now).reason,
    'low_accuracy',
  );

  // Stale timestamp (> 10 min)
  assert.equal(
    validateNearbyGpsFix(
      { lat: -6.8, lng: 39.2, accuracyMeters: 15, timestampMs: now - 12 * 60 * 1000 },
      null,
      now,
    ).reason,
    'stale_timestamp',
  );

  // Future timestamp skew (> 1 min)
  assert.equal(
    validateNearbyGpsFix(
      { lat: -6.8, lng: 39.2, accuracyMeters: 15, timestampMs: now + 5 * 60 * 1000 },
      null,
      now,
    ).reason,
    'future_timestamp',
  );

  // Implausible speed (> 220 km/h)
  assert.equal(
    validateNearbyGpsFix(
      { lat: -6.8, lng: 39.2, accuracyMeters: 15, timestampMs: now, speedMps: 90 },
      null,
      now,
    ).reason,
    'implausible_speed',
  );

  // Exact 0m accuracy while moving (mock GPS app signature)
  assert.equal(
    validateNearbyGpsFix(
      { lat: -6.8, lng: 39.2, accuracyMeters: 0, timestampMs: now, speedMps: 10 },
      null,
      now,
    ).reason,
    'suspicious_zero_accuracy',
  );

  // Teleport jump (~100 km in 10 seconds)
  assert.equal(
    validateNearbyGpsFix(
      { lat: -5.9, lng: 39.2, accuracyMeters: 15, timestampMs: now },
      { lat: -6.8, lng: 39.2, timestampMs: now - 10_000 },
      now,
    ).reason,
    'teleport_jump',
  );
});

test('distance, bearing, ETA, and external navigation URL calculations work accurately', () => {
  const dar = { lat: -6.7924, lng: 39.2083 };
  const arusha = { lat: -3.3869, lng: 36.683 };
  const km = computeNearbyDistanceKm(dar, arusha);
  assert.ok(km > 460 && km < 490, `Expected ~470km, got ${km}`);

  const bearing = computeCompassBearing(dar, arusha);
  assert.equal(bearing.cardinal, 'NW');

  assert.ok(estimateTravelTimeMinutes(10, 'walking') > estimateTravelTimeMinutes(10, 'motorcycle'));
  assert.ok(estimateTravelTimeMinutes(10, 'motorcycle') > estimateTravelTimeMinutes(10, 'driving'));
  assert.equal(formatDistanceBand(0.42), '400 m');
  assert.equal(formatDistanceBand(3.45), '3.5 km');
  assert.equal(formatEtaLabel(95), '1h 35m');

  const url = buildExternalNavigationUrl(arusha, dar, 'two-wheeler');
  assert.ok(url.startsWith('https://www.google.com/maps/dir/?'));
  assert.ok(url.includes('destination=-3.386900%2C36.683000'));
  assert.ok(url.includes('origin=-6.792400%2C39.208300'));
  assert.ok(url.includes('travelmode=two-wheeler'));
});

test('signal freshness and PII phone stripping in area labels', () => {
  const now = Date.parse('2026-12-25T12:00:00.000Z');
  assert.equal(isNearbySignalFresh('2026-12-25T11:58:30.000Z', now), true);
  assert.equal(isNearbySignalFresh('2026-12-25T11:50:00.000Z', now), false);
  assert.equal(isNearbySignalFresh(undefined, now), false);

  const sanitized = sanitizeAreaLabel('Kariakoo +255 712 345 678 Dar');
  assert.ok(!sanitized.includes('712'));
  assert.ok(sanitized.includes('Kariakoo'));
  assert.ok(sanitized.includes('Dar'));
});

test('EN/SW/FR nearby localization keys have 100% parity and no empty strings', () => {
  const flatten = (obj: Record<string, unknown>, prefix = ''): string[] => {
    const keys: string[] = [];
    for (const [k, v] of Object.entries(obj)) {
      const full = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object') {
        keys.push(...flatten(v as Record<string, unknown>, full));
      } else {
        assert.ok(typeof v === 'string' && v.trim().length > 0, `Empty key: nearby.${full}`);
        keys.push(full);
      }
    }
    return keys.sort();
  };

  const enKeys = flatten(en.nearby as unknown as Record<string, unknown>);
  const swKeys = flatten(sw.nearby as unknown as Record<string, unknown>);
  const frKeys = flatten(fr.nearby as unknown as Record<string, unknown>);

  assert.deepEqual(swKeys, enKeys, 'SW nearby keys must match EN');
  assert.deepEqual(frKeys, enKeys, 'FR nearby keys must match EN');
  assert.ok(enKeys.length >= 70, `Expected >= 70 nearby keys, got ${enKeys.length}`);
});

test('supports all 6 selectable search distances and coarse privacy rounding', () => {
  assert.deepEqual([...NEARBY_SEARCH_RADII], [1, 5, 10, 25, 50, 'all']);

  // Coarse grid rounding hides exact coordinates (~2.2 km grid)
  const rounded = coarsenLocationPoint({ lat: -6.792483, lng: 39.208341 });
  assert.ok(rounded);
  assert.equal(rounded.coarseLat, -6.8);
  assert.equal(rounded.coarseLng, 39.2);
  assert.notEqual(rounded.coarseLat, -6.792483);

  // Rejects null island and invalid coords
  assert.equal(coarsenLocationPoint({ lat: 0, lng: 0 }), null);
  assert.equal(coarsenLocationPoint({ lat: 99, lng: 39 }), null);
  assert.equal(coarsenLocationPoint(null), null);

  // Approximate distance bands never expose exact meters or decimals
  assert.equal(formatApproximateDistanceBand(0.3), '< 2 km');
  assert.equal(formatApproximateDistanceBand(3.4), '~2–5 km');
  assert.equal(formatApproximateDistanceBand(8.1), '~5–10 km');
  assert.equal(formatApproximateDistanceBand(18.7), '~10–25 km');
  assert.equal(formatApproximateDistanceBand(41.2), '~25–50 km');
  assert.equal(formatApproximateDistanceBand(120), '> 50 km');

  // Radius boundary logic
  assert.equal(isWithinNearbyRadius(null, 'all', false), true);
  assert.equal(isWithinNearbyRadius(null, 10, true), false);
  assert.equal(isWithinNearbyRadius(1.9, 1, true), true);
  assert.equal(isWithinNearbyRadius(4.8, 5, true), true);
  assert.equal(isWithinNearbyRadius(6.1, 5, true), false);
  assert.equal(isWithinNearbyRadius(49.5, 50, false), true);
  assert.equal(isWithinNearbyRadius(52, 50, false), false);
});

test('filterNearbyDirectoryByRadius enforces opt-in consent, approximate pre-acceptance bands, and sorting', () => {
  const origin = { lat: -6.8, lng: 39.2 };
  const nowIso = new Date().toISOString();
  const base = {
    visibilityEnabled: true,
    consentGranted: true,
    approvedViewerUids: [],
    gpsSource: 'pwa' as const,
    status: 'active' as const,
    updatedAtIso: nowIso,
  };

  const users: NearbyPresenceRecord[] = [
    { ...base, ownerUid: 'u_unconsented', displayName: 'Hidden', consentGranted: false, coarseLat: -6.8, coarseLng: 39.2 },
    { ...base, ownerUid: 'u_1km', displayName: 'VeryClose', coarseLat: -6.8, coarseLng: 39.2, areaLabel: 'Posta' },
    { ...base, ownerUid: 'u_6km', displayName: 'MidRange', coarseLat: -6.86, coarseLng: 39.2, areaLabel: 'Temeke' },
    { ...base, ownerUid: 'u_35km', displayName: 'Farther', coarseLat: -7.12, coarseLng: 39.2, areaLabel: 'Mkuranga' },
    { ...base, ownerUid: 'u_unknown', displayName: 'NoCell', areaLabel: 'Arusha' },
  ];

  // Only u_6km is authorized for exact coordinates
  const authorized: NearbyLiveLocationRecord[] = [
    {
      ownerUid: 'u_6km',
      displayName: 'MidRange',
      lat: -6.854,
      lng: 39.2,
      accuracyMeters: 15,
      timestampIso: nowIso,
      gpsSource: 'pwa',
      isActive: true,
      spoofCheck: 'ok',
      approvedViewerUids: ['viewer1'],
    },
  ];

  const r1 = filterNearbyDirectoryByRadius({
    users,
    authorizedLocations: authorized,
    viewerUid: 'viewer1',
    viewerOrigin: origin,
    radius: 1,
  });
  assert.deepEqual(r1.map((e) => e.presence.ownerUid), ['u_1km']);
  assert.equal(r1[0].distanceKind, 'approximate');
  assert.equal(r1[0].distanceLabel, '< 2 km');
  assert.equal(r1[0].isAuthorized, false);

  const r10 = filterNearbyDirectoryByRadius({
    users,
    authorizedLocations: authorized,
    viewerUid: 'viewer1',
    viewerOrigin: origin,
    radius: 10,
  });
  assert.deepEqual(r10.map((e) => e.presence.ownerUid), ['u_1km', 'u_6km']);
  assert.equal(r10[1].isAuthorized, true);
  assert.equal(r10[1].distanceKind, 'exact');

  const rAll = filterNearbyDirectoryByRadius({
    users,
    authorizedLocations: authorized,
    viewerUid: 'viewer1',
    viewerOrigin: origin,
    radius: 'all',
  });
  assert.deepEqual(rAll.map((e) => e.presence.ownerUid), ['u_1km', 'u_6km', 'u_35km', 'u_unknown']);
  assert.equal(rAll[3].distanceKind, 'unknown');
  assert.equal(rAll[3].distanceLabel, null);

  // Without viewer GPS, numeric radius hides unknown-distance entries while 'all' still shows opted-in users
  const r10NoOrigin = filterNearbyDirectoryByRadius({
    users,
    authorizedLocations: authorized,
    viewerUid: 'viewer1',
    viewerOrigin: null,
    radius: 10,
  });
  assert.equal(r10NoOrigin.length, 0);

  const rAllNoOrigin = filterNearbyDirectoryByRadius({
    users,
    authorizedLocations: authorized,
    viewerUid: 'viewer1',
    viewerOrigin: null,
    radius: 'all',
  });
  assert.equal(rAllNoOrigin.length, 4);
});

test('firestore.rules locks coarseLat and coarseLng behind explicit visibilityEnabled and consentGranted', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.ok(
    rules.includes("incoming().visibilityEnabled == true && incoming().consentGranted == true && isLat(incoming().coarseLat)"),
    'coarseLat must require explicit visibility & consent in firestore.rules',
  );
  assert.ok(
    rules.includes("incoming().visibilityEnabled == true && incoming().consentGranted == true && isLng(incoming().coarseLng)"),
    'coarseLng must require explicit visibility & consent in firestore.rules',
  );
});

console.log('ALL NEARBY NAVIGATION TESTS PASSED');
