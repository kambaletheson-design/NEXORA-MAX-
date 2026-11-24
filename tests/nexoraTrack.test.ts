import assert from 'node:assert/strict';
import {
  NX_SHIPMENT_STATUS_LIST,
  canTransitionShipmentStatus,
  computeLogisticsDashboardKpis,
  evaluateGpsSignal,
  extractTrackingCodeFromInput,
  generateNxTrackingNumber,
  normalizeShipmentStatus,
  sanitizePublicShipmentRecord,
} from '../shared/nexoraTrackEngine.js';
import type { Shipment, ShipmentEvent, Vehicle } from '../src/types/domain.js';

// 1. Cryptographic non-guessable NXR tracking number generator & collision avoidance
const generatedBatch = new Set<string>();
for (let i = 0; i < 50; i += 1) {
  const code = generateNxTrackingNumber(Array.from(generatedBatch), 2026);
  assert.match(code, /^NXR-2026-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{10}$/);
  assert.equal(generatedBatch.has(code), false, `Duplicate generated tracking code: ${code}`);
  generatedBatch.add(code);
}
assert.equal(generatedBatch.size, 50);

// 2. All 16 canonical/legacy statuses + backward compatibility mapping
assert.equal(NX_SHIPMENT_STATUS_LIST.length, 16);
assert.equal(normalizeShipmentStatus('pending'), 'shipment_created');
assert.equal(normalizeShipmentStatus('cancelled'), 'cancelled');
assert.equal(normalizeShipmentStatus('arrived_at_facility'), 'arrived_at_facility');

// 3. State transition guards (lock delivered/cancelled & reject duplicate checkpoint)
const lockedDelivered = canTransitionShipmentStatus({
  currentStatus: 'delivered',
  nextStatus: 'in_transit',
  nextLocation: 'Nairobi Hub',
});
assert.equal(lockedDelivered.allowed, false);

const lockedDeliveredCancel = canTransitionShipmentStatus({
  currentStatus: 'delivered',
  nextStatus: 'cancelled',
  nextLocation: 'Nairobi Hub',
});
assert.equal(lockedDeliveredCancel.allowed, false);

const lockedCancelled = canTransitionShipmentStatus({
  currentStatus: 'cancelled',
  nextStatus: 'in_transit',
  nextLocation: 'Dodoma Hub',
});
assert.equal(lockedCancelled.allowed, false);

const allowedCancel = canTransitionShipmentStatus({
  currentStatus: 'in_transit',
  nextStatus: 'cancelled',
  lastEventStatus: 'in_transit',
  lastEventLocation: 'Morogoro',
  nextLocation: 'Dar es Salaam Dispatch',
});
assert.equal(allowedCancel.allowed, true);

const duplicateCheckpoint = canTransitionShipmentStatus({
  currentStatus: 'in_transit',
  nextStatus: 'in_transit',
  lastEventStatus: 'in_transit',
  lastEventLocation: 'Morogoro Weighbridge',
  nextLocation: 'morogoro weighbridge',
});
assert.equal(duplicateCheckpoint.allowed, false);

const validCheckpoint = canTransitionShipmentStatus({
  currentStatus: 'picked_up',
  nextStatus: 'in_transit',
  lastEventStatus: 'picked_up',
  lastEventLocation: 'Dar es Salaam Hub',
  nextLocation: 'Dodoma Hub',
});
assert.equal(validCheckpoint.allowed, true);

// 4. QR / URL / JSON tracking extraction
assert.equal(extractTrackingCodeFromInput('nxr-2026-000007'), 'NXR-2026-000007');
assert.equal(
  extractTrackingCodeFromInput('https://nexora.app/track/NXR-2026-000012?src=qr'),
  'NXR-2026-000012',
);
assert.equal(
  extractTrackingCodeFromInput(JSON.stringify({ trackingCode: 'NXR-2026-000019' })),
  'NXR-2026-000019',
);

// 5. GPS consent & staleness guardrails
const nowMs = Date.parse('2026-11-21T12:00:00.000Z');
assert.equal(
  evaluateGpsSignal({
    liveGpsEnabled: true,
    gpsConsentGranted: false,
    lastGpsUpdateAt: '2026-11-21T11:59:30.000Z',
    hasCurrentCoords: true,
    nowMs,
  }).reason,
  'no_consent',
);
assert.equal(
  evaluateGpsSignal({
    liveGpsEnabled: true,
    gpsConsentGranted: true,
    lastGpsUpdateAt: '2026-11-21T11:50:00.000Z', // 10 min old > 300s default
    hasCurrentCoords: true,
    nowMs,
  }).reason,
  'stale',
);
const activeGps = evaluateGpsSignal({
  liveGpsEnabled: true,
  gpsConsentGranted: true,
  lastGpsUpdateAt: '2026-11-21T11:59:10.000Z',
  hasCurrentCoords: true,
  nowMs,
});
assert.equal(activeGps.isLive, true);
assert.equal(activeGps.ageSeconds, 50);

// 6. Zero-PII Public Shipment Projection
const privateShipment: Shipment = {
  id: 'shp_nx_1',
  businessId: 'biz_1',
  ownerId: 'uid_secret_owner',
  createdBy: 'uid_secret_owner',
  trackingCode: 'NXR-2026-000001',
  senderName: 'Secret Sender Ltd',
  senderPhone: '+255700111222',
  senderAddress: 'Plot 14 Industrial Area',
  recipientName: 'Private Customer John',
  recipientPhone: '+254711222333',
  recipientAddress: 'Secret House 22',
  cargoDescription: 'Solar Panels',
  weightKg: 350,
  origin: 'Dar es Salaam',
  destination: 'Nairobi',
  deliveryFee: 1850,
  currency: 'USD',
  driverName: 'Driver Secret',
  vehicleReg: 'T-999-XYZ',
  status: 'in_transit',
  scheduledDate: '2026-11-21',
  originLat: -6.7924,
  originLng: 39.2083,
  destinationLat: -1.2921,
  destinationLng: 36.8219,
  currentLat: -3.3869,
  currentLng: 36.683,
  liveGpsEnabled: true,
  gpsConsentGranted: false, // consent NOT granted -> coords MUST be omitted publicly!
  lastGpsUpdateAt: '2026-11-21T11:59:30.000Z',
  proofOfDelivery: {
    recipientConfirmed: true,
    confirmedByName: 'Private Customer John',
    deliveredAt: '2026-11-21T12:05:00.000Z',
    authorizedUserUid: 'uid_secret_owner',
    authorizedUserName: 'Dispatcher Secret',
    signatureDataUrl: 'data:image/png;base64,secret',
  },
};

const sampleEvents: ShipmentEvent[] = [
  {
    id: 'ev_1',
    businessId: 'biz_1',
    ownerId: 'uid_secret_owner',
    shipmentId: 'shp_nx_1',
    trackingCode: 'NXR-2026-000001',
    status: 'shipment_created',
    location: 'Dar es Salaam',
    description: 'Shipment created at warehouse',
    source: 'manual',
    actorUid: 'uid_secret_owner',
    actorName: 'Internal Dispatcher',
    timestampIso: '2026-11-21T08:00:00.000Z',
  },
];

const publicRec = sanitizePublicShipmentRecord({
  shipment: privateShipment,
  events: sampleEvents,
  nowMs,
});

const rawJson = JSON.stringify(publicRec);
for (const forbidden of [
  'Secret Sender Ltd',
  '+255700111222',
  'Private Customer John',
  '+254711222333',
  'uid_secret_owner',
  'Driver Secret',
  'T-999-XYZ',
  'signatureDataUrl',
  '1850',
]) {
  assert.equal(rawJson.includes(forbidden), false, `PII leaked: ${forbidden}`);
}
assert.equal(publicRec.currentLat, undefined);
assert.equal(publicRec.liveGpsActive, false);
assert.equal(publicRec.events.length, 1);

// 7. Dashboard KPI aggregator
const vehicles: Vehicle[] = [
  {
    id: 'v1',
    businessId: 'biz_1',
    ownerId: 'o1',
    createdBy: 'o1',
    registration: 'T101',
    vehicleType: 'Truck',
    capacityKg: 5000,
    status: 'available',
  },
  {
    id: 'v2',
    businessId: 'biz_1',
    ownerId: 'o1',
    createdBy: 'o1',
    registration: 'T102',
    vehicleType: 'Van',
    capacityKg: 1500,
    status: 'maintenance',
  },
];

const kpis = computeLogisticsDashboardKpis(
  [
    { ...privateShipment, status: 'delayed', scheduledDate: '2026-11-05' },
    { ...privateShipment, id: 's2', status: 'delivered', scheduledDate: '2026-11-12' },
    { ...privateShipment, id: 's3', status: 'in_transit', scheduledDate: '2026-10-20' },
  ],
  vehicles,
  '2026-11',
);
assert.equal(kpis.totalShipments, 3);
assert.equal(kpis.delayedCount, 1);
assert.equal(kpis.deliveredCount, 1);
assert.equal(kpis.inTransitCount, 1);
assert.equal(kpis.activeVehiclesCount, 1);
assert.equal(kpis.monthlyShipmentsCount, 2);

console.log('nexoraTrackEngine tests passed cleanly');
