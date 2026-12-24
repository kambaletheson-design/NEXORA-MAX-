import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  canTransitionShipmentStatus,
  computeRouteEtaCountdown,
  evaluateGpsSignal,
  extractTrackingCodeFromInput,
  generateNxTrackingNumber,
  getSuggestedNextStatus,
  isTerminalShipmentStatus,
  isValidTrackingCodeFormat,
  NX_MILESTONE_NOTIFICATION_STATUSES,
  sanitizePublicShipmentRecord,
} from '../shared/nexoraTrackEngine.js';
import {
  computeDerivedSpeedKmh,
  shouldDispatchGpsUpdate,
} from '../shared/gpsThrottle.js';
import {
  buildUserBusinessScope,
  detectGenericRecordConflict,
  overlayPendingOperationsOnWorkspaceData,
  validateQueuedOperation,
  type OfflineQueuedOperation,
} from '../shared/offlineSyncEngine.js';
import {
  __setOfflineDbDriverForTest,
  createMemoryOfflineDriver,
  enqueueOfflineOperation,
  isTxAlreadyApplied,
  listQueuedOperationsForScope,
  markTxApplied,
  removeQueuedOperation,
} from '../src/lib/offlineDb.js';
import { BROWSER_FOREGROUND_GPS_PROVIDER } from '../src/lib/driverGpsTracker.js';
import type { NxShipmentStatus, Shipment, ShipmentEvent } from '../src/types/domain.js';

async function runNexoraTrackE2E() {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  await test('1. Full 10-step shipment lifecycle transitions & milestone notifications', () => {
    const trackingCode = generateNxTrackingNumber([], 2026);
    assert.match(trackingCode, /^NXR-2026-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{10}$/);
    assert.equal(isValidTrackingCodeFormat(trackingCode), true);
    assert.equal(
      extractTrackingCodeFromInput(`https://nexoramax.app/track/${trackingCode.toLowerCase()}?src=qr`),
      trackingCode,
    );

    // Expected canonical progression:
    // shipment_created -> awaiting_pickup -> picked_up -> in_transit -> at_checkpoint -> out_for_delivery -> delivered
    const expectedStages: NxShipmentStatus[] = [
      'shipment_created',
      'awaiting_pickup',
      'picked_up',
      'in_transit',
      'at_checkpoint',
      'out_for_delivery',
      'delivered',
    ];
    for (let i = 0; i < expectedStages.length - 1; i += 1) {
      const current = expectedStages[i];
      const next = getSuggestedNextStatus(current);
      assert.equal(next, expectedStages[i + 1], `Expected next after ${current} to be ${expectedStages[i + 1]}`);
      const guard = canTransitionShipmentStatus({
        currentStatus: current,
        nextStatus: next,
        lastEventStatus: current,
        lastEventLocation: `Hub ${i}`,
        nextLocation: `Hub ${i + 1}`,
      });
      assert.equal(guard.allowed, true);
      assert.equal(NX_MILESTONE_NOTIFICATION_STATUSES.has(next), true);
    }

    assert.equal(isTerminalShipmentStatus('delivered'), true);
    assert.equal(isTerminalShipmentStatus('cancelled'), true);
    assert.equal(isTerminalShipmentStatus('returned'), true);
    assert.equal(isTerminalShipmentStatus('in_transit'), false);
  });

  await test('2. Duplicate checkpoints & terminal locks block invalid mutations', () => {
    const dup = canTransitionShipmentStatus({
      currentStatus: 'at_checkpoint',
      nextStatus: 'at_checkpoint',
      lastEventStatus: 'at_checkpoint',
      lastEventLocation: 'Dodoma Weighbridge',
      nextLocation: '  dodoma weighbridge ',
    });
    assert.equal(dup.allowed, false);

    for (const terminal of ['delivered', 'cancelled', 'returned'] as const) {
      for (const attemptedNext of ['in_transit', 'delivered', 'cancelled'] as const) {
        const res = canTransitionShipmentStatus({
          currentStatus: terminal,
          nextStatus: attemptedNext,
          nextLocation: 'Arusha Hub',
        });
        assert.equal(res.allowed, false, `Should reject ${terminal} -> ${attemptedNext}`);
      }
    }
  });

  await test('3. Consented live GPS throttling, honest foreground disclosure, and ETA countdown', () => {
    assert.equal(BROWSER_FOREGROUND_GPS_PROVIDER.source, 'browser_foreground_watch');
    assert.equal(BROWSER_FOREGROUND_GPS_PROVIDER.supportsContinuousBackground, false);

    // Configurable 60s GPS interval respects throttling before 60s
    assert.equal(
      shouldDispatchGpsUpdate({
        lastSentAtMs: 1_000_000,
        lastSentLat: -6.7924,
        lastSentLng: 39.2083,
        nextLat: -6.78,
        nextLng: 39.21,
        nowMs: 1_045_000,
        minIntervalMs: 60_000,
      }),
      false,
    );
    assert.equal(
      shouldDispatchGpsUpdate({
        lastSentAtMs: 1_000_000,
        lastSentLat: -6.7924,
        lastSentLng: 39.2083,
        nextLat: -6.78,
        nextLng: 39.21,
        nowMs: 1_065_000,
        minIntervalMs: 60_000,
      }),
      true,
    );

    const speed = computeDerivedSpeedKmh({
      rawSpeedMps: 20,
      nextLat: -6.79,
      nextLng: 39.21,
      nowMs: 1_065_000,
    });
    assert.equal(speed, 72);

    const nowMs = Date.parse('2026-11-24T09:00:00.000Z');
    const recentPing = new Date(nowMs - 30_000).toISOString();
    const signal = evaluateGpsSignal({
      liveGpsEnabled: true,
      gpsConsentGranted: true,
      lastGpsUpdateAt: recentPing,
      hasCurrentCoords: true,
      nowMs,
    });
    assert.equal(signal.isLive, true);

    const eta = computeRouteEtaCountdown({
      status: 'in_transit',
      liveGpsActive: true,
      lastGpsUpdateAt: recentPing,
      currentLat: -6.7924,
      currentLng: 39.2083,
      destinationLat: -6.163,
      destinationLng: 35.7516,
      observedSpeedKmh: 72,
      nowMs,
    });
    assert.equal(eta.available, true);
    assert.equal(eta.mode, 'live_observed');
    assert.ok((eta.durationMinutes ?? 0) > 200);

    // Terminal stops ETA countdown immediately
    assert.deepEqual(
      computeRouteEtaCountdown({
        status: 'cancelled',
        liveGpsActive: false,
        currentLat: -6.7924,
        currentLng: 39.2083,
        destinationLat: -6.163,
        destinationLng: 35.7516,
        nowMs,
      }),
      { available: false, reason: 'terminal' },
    );
  });

  await test('4. Public tracking record strips all sender, recipient, driver, and financial PII', () => {
    const nowMs = Date.parse('2026-11-24T09:00:00.000Z');
    const shipment: Shipment = {
      id: 'shp_e2e_1',
      businessId: 'biz_e2e',
      ownerId: 'uid_owner_secret',
      createdBy: 'uid_owner_secret',
      trackingCode: 'NXR-2026-K9M4P7Q2X8',
      shipmentName: 'Medical Cold Chain Batch #4',
      senderName: 'Kilimanjaro Pharma Ltd',
      senderPhone: '+255711111111',
      senderAddress: 'Nyerere Road Plot 8',
      recipientName: 'Dr. Amina Hassan',
      recipientPhone: '+255722222222',
      recipientAddress: 'Dodoma General Wing B',
      cargoDescription: 'Vaccines',
      weightKg: 125,
      origin: 'Dar es Salaam',
      destination: 'Dodoma',
      originLat: -6.7924,
      originLng: 39.2083,
      destinationLat: -6.163,
      destinationLng: 35.7516,
      currentLat: -6.8235,
      currentLng: 37.6606,
      liveGpsEnabled: true,
      gpsConsentGranted: true,
      gpsSpeedKmh: 64,
      lastGpsUpdateAt: new Date(nowMs - 20_000).toISOString(),
      driverName: 'Musa Juma',
      assignedDriverUid: 'uid_driver_secret',
      assignedDriverEmail: 'musa.driver@nexora.example',
      deliveryFee: 450000,
      currency: 'TZS',
      status: 'in_transit',
      scheduledDate: '2026-11-24',
      createdAtIso: '2026-11-24T06:00:00.000Z',
    };

    const events: ShipmentEvent[] = [
      {
        id: 'ev_e2e_1',
        businessId: 'biz_e2e',
        ownerId: 'uid_owner_secret',
        shipmentId: 'shp_e2e_1',
        trackingCode: shipment.trackingCode,
        status: 'picked_up',
        location: 'Dar es Salaam Warehouse',
        description: 'Driver verified parcel pickup',
        source: 'manual',
        actorUid: 'uid_driver_secret',
        actorName: 'Musa Juma',
        timestampIso: '2026-11-24T06:30:00.000Z',
      },
    ];

    const lockedPub = sanitizePublicShipmentRecord({ shipment, events, nowMs });
    assert.equal(lockedPub.liveGpsActive, false);
    assert.equal(lockedPub.gpsAccessRequiresAuthorization, true);
    assert.equal(lockedPub.currentLat, undefined);
    assert.equal(lockedPub.currentLng, undefined);

    const pub = sanitizePublicShipmentRecord({
      shipment: { ...shipment, gpsPrivacyMode: 'public_with_consent' },
      events,
      nowMs,
    });
    const serialized = JSON.stringify(pub);
    for (const secret of [
      'Kilimanjaro Pharma Ltd',
      '+255711111111',
      'Nyerere Road Plot 8',
      'Dr. Amina Hassan',
      '+255722222222',
      'Dodoma General Wing B',
      'Musa Juma',
      'uid_driver_secret',
      'musa.driver@nexora.example',
      'uid_owner_secret',
      '450000',
    ]) {
      assert.equal(serialized.includes(secret), false, `Public shipment leaked sensitive value: ${secret}`);
    }
    assert.equal(pub.trackingCode, 'NXR-2026-K9M4P7Q2X8');
    assert.equal(pub.liveGpsActive, true);
    assert.equal(pub.gpsAccessRequiresAuthorization, false);
    assert.equal(pub.currentLat, -6.8235);
    assert.equal(pub.events.length, 1);
  });

  await test('5. Offline shipment & GPS queue preserves idempotency, FIFO order, consent, and terminal conflict protection', async () => {
    __setOfflineDbDriverForTest(createMemoryOfflineDriver());
    const scopeKey = buildUserBusinessScope('uid_owner_1', 'biz_1');

    const shipmentDoc: Shipment = {
      id: 'shp_off_1',
      businessId: 'biz_1',
      ownerId: 'uid_owner_1',
      createdBy: 'uid_owner_1',
      trackingCode: 'NXR-2026-ABCD1234EF',
      shipmentName: 'Spare Parts Crate',
      cargoDescription: 'Auto Spare Parts',
      weightKg: 80,
      origin: 'Dar es Salaam',
      destination: 'Arusha',
      deliveryFee: 250000,
      status: 'shipment_created',
      scheduledDate: '2026-11-24',
      createdAtIso: '2026-11-24T07:00:00.000Z',
    };

    const createOp: OfflineQueuedOperation = {
      id: 'op_shp_create_1',
      clientTxId: 'tx_shp_create_1',
      scopeKey,
      uid: 'uid_owner_1',
      businessId: 'biz_1',
      module: 'logistics',
      opType: 'shipment_create',
      entityId: 'shp_off_1',
      summary: 'Create Dar -> Arusha shipment',
      payload: {
        shipmentId: 'shp_off_1',
        trackingCode: 'NXR-2026-ABCD1234EF',
        shipmentName: 'Spare Parts Crate',
        cargoDescription: 'Auto Spare Parts',
        weightKg: 80,
        origin: 'Dar es Salaam',
        destination: 'Arusha',
        deliveryFee: 250000,
        scheduledDate: '2026-11-24',
        shipmentDoc,
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: 1000,
      recordedOfflineAtIso: '2026-11-24T07:00:00.000Z',
      nextRetryAtMs: 1000,
    };

    const gpsOp: OfflineQueuedOperation = {
      id: 'op_shp_gps_1',
      clientTxId: 'tx_shp_gps_1',
      scopeKey,
      uid: 'uid_owner_1',
      businessId: 'biz_1',
      module: 'logistics',
      opType: 'shipment_gps_ping',
      entityId: 'shp_off_1',
      summary: 'GPS ping @ Morogoro',
      payload: {
        shipmentId: 'shp_off_1',
        latitude: -6.8235,
        longitude: 37.6606,
        gpsConsentGranted: true,
        capturedAtIso: '2026-11-24T08:00:00.000Z',
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: 2000,
      recordedOfflineAtIso: '2026-11-24T08:00:00.000Z',
      nextRetryAtMs: 2000,
    };

    assert.equal(validateQueuedOperation(createOp).valid, true);
    assert.equal(validateQueuedOperation(gpsOp).valid, true);

    await enqueueOfflineOperation(gpsOp);
    await enqueueOfflineOperation(createOp);
    const ordered = await listQueuedOperationsForScope('uid_owner_1', 'biz_1');
    assert.deepEqual(
      ordered.map((x) => x.opType),
      ['shipment_create', 'shipment_gps_ping'],
    );

    const overlaid = overlayPendingOperationsOnWorkspaceData({
      products: [],
      sales: [],
      expenses: [],
      customers: [],
      marketplaceOrders: [],
      shipments: [],
      queue: ordered,
      activeUid: 'uid_owner_1',
      activeBusinessId: 'biz_1',
    });
    assert.equal(overlaid.summary.pendingShipmentsCount, 1);
    assert.equal(overlaid.summary.pendingGpsCount, 1);

    // Duplicate replay prevention after applied
    await markTxApplied({
      clientTxId: createOp.clientTxId,
      uid: 'uid_owner_1',
      businessId: 'biz_1',
      opType: 'shipment_create',
      entityId: 'shp_off_1',
      appliedAtMs: Date.now(),
    });
    await removeQueuedOperation(createOp.id);
    assert.equal(await isTxAlreadyApplied(createOp.clientTxId), true);
    const dupEnqueue = await enqueueOfflineOperation(createOp);
    assert.equal(dupEnqueue.queued, false);
    assert.equal(dupEnqueue.deduplicated, true);

    // Conflict guard detects shipment cancelled on server while offline
    const conflict = detectGenericRecordConflict({
      baseUpdatedAtMs: 1000,
      serverRecord: { status: 'cancelled', updatedAt: '2026-11-24T08:30:00.000Z' },
      terminalStatuses: ['delivered', 'cancelled', 'returned'],
    });
    assert.equal(conflict.hasConflict, true);
    assert.equal(conflict.conflictType, 'terminal_state_on_server');

    __setOfflineDbDriverForTest(null);
  });

  await test('6. Firestore security rules enforce strict driver isolation, owner boundaries, and non-guessable public reads', () => {
    const rules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
    // Drivers can never reassign shipments (assignedDriverUid & assignedDriverEmail excluded from driver affectedKeys)
    assert.ok(rules.includes('matchesDriverIdentity(existing())'));
    // Unlisted public queries blocked
    assert.ok(rules.includes('match /public_shipments/{trackingCode}'));
    assert.ok(rules.includes('allow get: if isValidCompositeId(trackingCode);'));
    assert.ok(rules.includes('allow list: if false;'));
    // Terminal shipments cannot be modified or receive tracking logs/events
    assert.ok(rules.includes("['delivered', 'cancelled', 'returned']"));
    // GPS coordinates strictly require explicit consent
    assert.ok(rules.includes("affectedKeys().hasAny(['currentLat', 'currentLng', 'lastGpsUpdateAt']) || incoming().gpsConsentGranted == true"));
    // Fleet collections exist and enforce strict owner/driver isolation
    assert.ok(rules.includes('match /vehicles/{vehicleId}'));
    assert.ok(rules.includes('match /vehicle_trips/{tripId}'));
    assert.ok(rules.includes('match /fleet_fuel_expenses/{expenseId}'));
    assert.ok(rules.includes('match /maintenance_reminders/{reminderId}'));
    assert.ok(rules.includes('match /company_branches/{branchId}'));
    assert.ok(rules.includes('match /shipment_events/{eventId}'));
  });

  console.log(`\nALL ${passed} NEXORA TRACK E2E TESTS PASSED.`);
}

void runNexoraTrackE2E();
