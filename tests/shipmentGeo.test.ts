import assert from 'node:assert/strict';
import {
  buildRecordedRoutePoints,
  computeDirectCorridorKm,
  computeHaversineKm,
  hasAnyCoordinate,
  hasRouteEndpoints,
  isValidCoordPair,
  resolveShipmentCoordinates,
} from '../src/lib/shipmentGeo.js';
import type { DeliveryTrackingLog, Shipment } from '../src/types/domain.js';

const baseShipment: Shipment = {
  id: 'shp_1',
  businessId: 'biz_1',
  ownerId: 'owner_1',
  createdBy: 'owner_1',
  trackingCode: 'TRK-2026-001',
  cargoDescription: 'Coffee Beans',
  weightKg: 1200,
  origin: 'Dar es Salaam',
  destination: 'Arusha',
  deliveryFee: 450,
  status: 'in_transit',
  scheduledDate: '2026-11-21',
};

// 1. Validate coordinate bounds
assert.equal(isValidCoordPair(-6.7924, 39.2083), true);
assert.equal(isValidCoordPair(95, 39.2), false);
assert.equal(isValidCoordPair(-6.79, 185), false);

// 2. Shipment without coordinates yields empty resolution
const emptyRes = resolveShipmentCoordinates(baseShipment, []);
assert.equal(hasAnyCoordinate(emptyRes), false);
assert.equal(hasRouteEndpoints(emptyRes), false);
assert.equal(emptyRes.currentSource, 'none');

// 3. Resolves shipment endpoints + falls back to consented tracking log for current position
const withEndpoints: Shipment = {
  ...baseShipment,
  originLat: -6.7924,
  originLng: 39.2083,
  destinationLat: -3.3869,
  destinationLng: 36.683,
};

const logs: DeliveryTrackingLog[] = [
  {
    id: 'dt_unconsented',
    businessId: 'biz_1',
    ownerId: 'owner_1',
    shipmentId: 'shp_1',
    trackingCode: 'TRK-2026-001',
    driverName: 'Juma',
    eventType: 'checkpoint',
    consentGranted: false,
    consentTimestamp: '2026-11-21T08:00:00Z',
    latitude: 0,
    longitude: 0,
    locationNote: 'Ignored because consentGranted=false',
    actorUid: 'owner_1',
    actorName: 'Owner',
  },
  {
    id: 'dt_consented',
    businessId: 'biz_1',
    ownerId: 'owner_1',
    shipmentId: 'shp_1',
    trackingCode: 'TRK-2026-001',
    driverName: 'Juma',
    eventType: 'checkpoint',
    consentGranted: true,
    consentTimestamp: '2026-11-21T09:00:00Z',
    latitude: -6.8235,
    longitude: 37.6606,
    locationNote: 'Morogoro weighbridge checkpoint',
    actorUid: 'owner_1',
    actorName: 'Owner',
  },
];

const logResolved = resolveShipmentCoordinates(withEndpoints, logs);
assert.equal(hasRouteEndpoints(logResolved), true);
assert.equal(logResolved.currentSource, 'tracking_log');
assert.deepEqual(logResolved.current, { lat: -6.8235, lng: 37.6606 });

// 4. Recorded route corridor + Haversine distance computation (no invented waypoints)
const routePts = buildRecordedRoutePoints(logResolved);
assert.equal(routePts.length, 3);
assert.deepEqual(routePts[0], { lat: -6.7924, lng: 39.2083 });
assert.deepEqual(routePts[1], { lat: -6.8235, lng: 37.6606 });
assert.deepEqual(routePts[2], { lat: -3.3869, lng: 36.683 });

const corridorKm = computeDirectCorridorKm(logResolved);
assert.ok(corridorKm !== null && corridorKm > 500 && corridorKm < 650, `Expected Dar->Morogoro->Arusha ~560km, got ${corridorKm}`);
assert.equal(computeDirectCorridorKm(emptyRes), null);

const zeroDist = computeHaversineKm({ lat: -6.7924, lng: 39.2083 }, { lat: -6.7924, lng: 39.2083 });
assert.equal(zeroDist, 0);

console.log('shipmentGeo tests passed cleanly');
