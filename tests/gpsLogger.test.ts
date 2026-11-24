import assert from 'node:assert/strict';
import {
  GPSLogger,
  GpsLoggerError,
  isDriverAssignedToActiveShipment,
  type CapturedGpsCoordinates,
  type GpsLoggerUser,
} from '../src/services/gpsLogger.js';
import type { Shipment } from '../src/types/domain.js';

function makeActiveShipment(overrides: Partial<Shipment> = {}): Shipment {
  return {
    id: 'shp_active_1',
    businessId: 'biz_1',
    ownerId: 'uid_owner_1',
    createdBy: 'uid_owner_1',
    trackingCode: 'NXR-2026-ABCDEF1234',
    cargoDescription: 'Medical Supplies',
    weightKg: 120,
    origin: 'Dar es Salaam',
    destination: 'Dodoma',
    deliveryFee: 250000,
    status: 'in_transit',
    scheduledDate: '2026-11-24',
    assignedDriverUid: 'uid_driver_1',
    assignedDriverEmail: 'driver.juma@nexora.example',
    driverName: 'Juma Bakari',
    ...overrides,
  };
}

function makeFakePosition(
  latitude: number,
  longitude: number,
  accuracy: number,
  speed: number | null = 16,
): GeolocationPosition {
  return {
    coords: {
      latitude,
      longitude,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed,
    },
    timestamp: Date.now(),
  } as GeolocationPosition;
}

async function runGpsLoggerTests() {
  let passed = 0;
  const test = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  const verifiedDriver: GpsLoggerUser = {
    uid: 'uid_driver_1',
    email: 'Driver.Juma@nexora.example',
    emailVerified: true,
    isAnonymous: false,
    displayName: 'Juma Bakari',
  };

  await test('1. Rejects unauthenticated, anonymous, or unverified users before accessing Geolocation', async () => {
    let geoCalled = false;
    const makeLogger = (user: GpsLoggerUser | null) =>
      new GPSLogger({
        getCurrentUser: () => user,
        getShipmentById: async () => makeActiveShipment(),
        getGeolocation: () =>
          ({
            getCurrentPosition: () => {
              geoCalled = true;
            },
            watchPosition: () => {
              geoCalled = true;
              return 1;
            },
            clearWatch: () => undefined,
          }) as unknown as Geolocation,
      });

    await assert.rejects(
      () => makeLogger(null).captureAndLogOnce({ shipmentId: 'shp_active_1', consentGranted: true }),
      (err: unknown) => err instanceof GpsLoggerError && err.code === 'unauthenticated',
    );
    await assert.rejects(
      () =>
        makeLogger({ uid: 'anon_1', isAnonymous: true, emailVerified: false }).captureAndLogOnce({
          shipmentId: 'shp_active_1',
          consentGranted: true,
        }),
      (err: unknown) => err instanceof GpsLoggerError && err.code === 'unauthenticated',
    );
    await assert.rejects(
      () =>
        makeLogger({ uid: 'uid_driver_1', email: 'driver.juma@nexora.example', emailVerified: false }).captureAndLogOnce({
          shipmentId: 'shp_active_1',
          consentGranted: true,
        }),
      (err: unknown) => err instanceof GpsLoggerError && err.code === 'email_unverified',
    );
    assert.equal(geoCalled, false);
  });

  await test('2. Rejects unassigned drivers, missing shipments, and terminal/inactive shipments before Geolocation', async () => {
    let geoCalled = false;
    let persistedCount = 0;

    const makeLogger = (user: GpsLoggerUser, shipment: Shipment | null) =>
      new GPSLogger({
        getCurrentUser: () => user,
        getShipmentById: async () => shipment,
        getGeolocation: () =>
          ({
            getCurrentPosition: () => {
              geoCalled = true;
            },
            watchPosition: () => 1,
            clearWatch: () => undefined,
          }) as unknown as Geolocation,
        persistFix: async () => {
          persistedCount += 1;
        },
      });

    // Wrong driver
    await assert.rejects(
      () =>
        makeLogger(
          { uid: 'uid_other_driver', email: 'other@nexora.example', emailVerified: true },
          makeActiveShipment(),
        ).captureAndLogOnce({ shipmentId: 'shp_active_1', consentGranted: true }),
      (err: unknown) => err instanceof GpsLoggerError && err.code === 'driver_not_assigned',
    );

    // Owner who is NOT assigned as driver
    await assert.rejects(
      () =>
        makeLogger(
          { uid: 'uid_owner_1', email: 'owner@nexora.example', emailVerified: true },
          makeActiveShipment(),
        ).captureAndLogOnce({ shipmentId: 'shp_active_1', consentGranted: true }),
      (err: unknown) => err instanceof GpsLoggerError && err.code === 'driver_not_assigned',
    );

    // Terminal shipments (delivered, cancelled, returned)
    for (const status of ['delivered', 'cancelled', 'returned'] as const) {
      await assert.rejects(
        () =>
          makeLogger(verifiedDriver, makeActiveShipment({ status })).captureAndLogOnce({
            shipmentId: 'shp_active_1',
            consentGranted: true,
          }),
        (err: unknown) => err instanceof GpsLoggerError && err.code === 'shipment_inactive',
      );
    }

    // Missing shipment
    await assert.rejects(
      () =>
        makeLogger(verifiedDriver, null).captureAndLogOnce({
          shipmentId: 'shp_missing',
          consentGranted: true,
        }),
      (err: unknown) => err instanceof GpsLoggerError && err.code === 'shipment_not_found',
    );

    assert.equal(geoCalled, false);
    assert.equal(persistedCount, 0);
  });

  await test('3. Captures latitude, longitude, and accuracy from Geolocation API and persists for assigned active driver', async () => {
    const logged: Array<{ shipmentId: string; coords: CapturedGpsCoordinates; uid: string }> = [];

    const emailMatchedDriver: GpsLoggerUser = {
      uid: 'uid_email_matched',
      email: 'DRIVER.JUMA@nexora.example',
      emailVerified: true,
    };

    const logger = new GPSLogger({
      getCurrentUser: () => emailMatchedDriver,
      getShipmentById: async () =>
        makeActiveShipment({ assignedDriverUid: undefined, assignedDriverEmail: 'driver.juma@nexora.example' }),
      getGeolocation: () =>
        ({
          getCurrentPosition: (ok: PositionCallback) => {
            ok(makeFakePosition(-6.792412, 39.208345, 14.6, 15));
          },
          watchPosition: () => 1,
          clearWatch: () => undefined,
        }) as unknown as Geolocation,
      persistFix: async ({ shipment, coordinates, user }) => {
        logged.push({ shipmentId: shipment.id, coords: coordinates, uid: user.uid });
      },
      isOnline: () => true,
    });

    const res = await logger.captureAndLogOnce({
      shipmentId: 'shp_active_1',
      consentGranted: true,
      locationNote: 'Morogoro Check-In',
    });

    assert.equal(res.ok, true);
    assert.equal(res.persistedMode, 'firestore');
    assert.equal(res.coordinates.latitude, -6.792412);
    assert.equal(res.coordinates.longitude, 39.208345);
    assert.equal(res.coordinates.accuracy, 15);
    assert.equal(res.coordinates.speedKmh, 54);
    assert.equal(logged.length, 1);
    assert.equal(logged[0].shipmentId, 'shp_active_1');
    assert.equal(logged[0].uid, 'uid_email_matched');
  });

  await test('4. Rejects out-of-range coordinates & explicit permission denials cleanly', async () => {
    const loggerBadCoords = new GPSLogger({
      getCurrentUser: () => verifiedDriver,
      getShipmentById: async () => makeActiveShipment(),
      getGeolocation: () =>
        ({
          getCurrentPosition: (ok: PositionCallback) => {
            ok(makeFakePosition(195, 39.2, 10));
          },
          watchPosition: () => 1,
          clearWatch: () => undefined,
        }) as unknown as Geolocation,
    });

    await assert.rejects(
      () => loggerBadCoords.captureAndLogOnce({ shipmentId: 'shp_active_1', consentGranted: true }),
      (err: unknown) => err instanceof GpsLoggerError && err.code === 'invalid_coordinates',
    );

    const loggerDenied = new GPSLogger({
      getCurrentUser: () => verifiedDriver,
      getShipmentById: async () => makeActiveShipment(),
      getGeolocation: () =>
        ({
          getCurrentPosition: (_ok: PositionCallback, errCb?: PositionErrorCallback | null) => {
            errCb?.({ code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
          },
          watchPosition: () => 1,
          clearWatch: () => undefined,
        }) as unknown as Geolocation,
    });

    await assert.rejects(
      () => loggerDenied.captureAndLogOnce({ shipmentId: 'shp_active_1', consentGranted: true }),
      (err: unknown) => err instanceof GpsLoggerError && err.code === 'permission_denied',
    );
  });

  await test('5. Continuous watch logs verified fixes and auto-stops when shipment becomes terminal/inactive', async () => {
    let watchCb: PositionCallback | null = null;
    let clearedWatchId: number | null = null;
    let currentShipment = makeActiveShipment({ status: 'in_transit' });
    const persistedCoords: CapturedGpsCoordinates[] = [];
    const errors: GpsLoggerError[] = [];

    const logger = new GPSLogger({
      getCurrentUser: () => verifiedDriver,
      getShipmentById: async () => currentShipment,
      getGeolocation: () =>
        ({
          getCurrentPosition: () => undefined,
          watchPosition: (ok: PositionCallback) => {
            watchCb = ok;
            return 42;
          },
          clearWatch: (id: number) => {
            clearedWatchId = id;
          },
        }) as unknown as Geolocation,
      persistFix: async ({ coordinates }) => {
        persistedCoords.push(coordinates);
      },
      isOnline: () => true,
    });

    logger.startWatchingShipment({
      shipmentId: 'shp_active_1',
      consentGranted: true,
      minIntervalMs: 30_000,
      queueOfflineOnFailure: false,
      onError: (err) => errors.push(err),
    });

    // Let async pre-flight verification register watchPosition
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(watchCb, 'Expected watchPosition callback to be registered');
    assert.equal(logger.isWatching(), true);

    // First fix -> persisted
    (watchCb as PositionCallback)(makeFakePosition(-6.8, 39.1, 12));
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(persistedCoords.length, 1);

    // Second fix 1ms later -> throttled (< 30s), NOT persisted
    (watchCb as PositionCallback)(makeFakePosition(-6.801, 39.101, 12));
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(persistedCoords.length, 1);

    logger.stopWatching();
    assert.equal(clearedWatchId, 42);
    assert.equal(logger.isWatching(), false);
    assert.equal(errors.length, 0);

    // Verify automatic watcher termination when shipment becomes terminal mid-watch
    clearedWatchId = null;
    logger.startWatchingShipment({
      shipmentId: 'shp_active_1',
      consentGranted: true,
      minIntervalMs: 0,
      queueOfflineOnFailure: false,
      onError: (err) => errors.push(err),
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(logger.isWatching(), true);

    currentShipment = makeActiveShipment({ status: 'delivered' });
    (watchCb as PositionCallback)(makeFakePosition(-6.802, 39.102, 10));
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(logger.isWatching(), false);
    assert.equal(clearedWatchId, 42);
    assert.equal(persistedCoords.length, 1);
    assert.equal(errors.some((e) => e.code === 'shipment_inactive'), true);
  });

  await test('6. Queues offline fixes cleanly only after driver & active shipment authorization passes', async () => {
    const queued: Array<{ uid: string; trackingCode: string; coords: CapturedGpsCoordinates }> = [];
    const logger = new GPSLogger({
      getCurrentUser: () => verifiedDriver,
      getShipmentById: async () => makeActiveShipment(),
      getGeolocation: () =>
        ({
          getCurrentPosition: (ok: PositionCallback) => {
            ok(makeFakePosition(-6.8235, 37.6606, 22));
          },
          watchPosition: () => 1,
          clearWatch: () => undefined,
        }) as unknown as Geolocation,
      queueOfflineFix: (uid, shipment, coords) => {
        queued.push({ uid, trackingCode: shipment.trackingCode, coords });
      },
      isOnline: () => false,
    });

    const res = await logger.captureAndLogOnce({
      shipmentId: 'shp_active_1',
      consentGranted: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.persistedMode, 'offline_queued');
    assert.equal(queued.length, 1);
    assert.equal(queued[0].coords.accuracy, 22);
  });

  console.log(`\nALL ${passed} GPSLogger TESTS PASSED.`);
}

void runGpsLoggerTests();
