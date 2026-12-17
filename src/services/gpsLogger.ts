import { doc, getDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  computeDerivedSpeedKmh,
  shouldDispatchGpsUpdate,
} from '../../shared/gpsThrottle';
import { isTerminalShipmentStatus } from '../../shared/nexoraTrackEngine';
import {
  queueOfflineGpsPing,
  recordConsentedGpsPingAtomic,
} from './nexoraTrackService';
import type { Shipment, ShipmentEvent } from '../types/domain';

export interface GpsLoggerUser {
  uid: string;
  email?: string | null;
  emailVerified?: boolean;
  isAnonymous?: boolean;
  displayName?: string | null;
}

export interface CapturedGpsCoordinates {
  latitude: number;
  longitude: number;
  accuracy: number;
  speedKmh?: number;
  capturedAtIso: string;
}

export interface GpsLoggerResult {
  ok: true;
  shipmentId: string;
  trackingCode: string;
  coordinates: CapturedGpsCoordinates;
  persistedMode: 'firestore' | 'offline_queued';
}

export type GpsLoggerErrorCode =
  | 'unauthenticated'
  | 'email_unverified'
  | 'no_consent'
  | 'shipment_not_found'
  | 'shipment_inactive'
  | 'driver_not_assigned'
  | 'geolocation_unsupported'
  | 'permission_denied'
  | 'position_unavailable'
  | 'timeout'
  | 'invalid_coordinates'
  | 'firestore_write_failed';

export class GpsLoggerError extends Error {
  readonly code: GpsLoggerErrorCode;

  constructor(code: GpsLoggerErrorCode, message: string) {
    super(message);
    this.name = 'GpsLoggerError';
    this.code = code;
  }
}

export interface GPSLoggerDependencies {
  getCurrentUser?: () => GpsLoggerUser | null;
  getShipmentById?: (shipmentId: string) => Promise<Shipment | null>;
  getGeolocation?: () => Geolocation | null;
  persistFix?: (params: {
    shipment: Shipment;
    existingEvents: ShipmentEvent[];
    coordinates: CapturedGpsCoordinates;
    user: GpsLoggerUser;
    locationNote?: string;
  }) => Promise<void>;
  queueOfflineFix?: (
    uid: string,
    shipment: Shipment,
    coordinates: CapturedGpsCoordinates,
    locationNote?: string,
  ) => void;
  isOnline?: () => boolean;
}

export interface WatchShipmentOptions {
  shipmentId: string;
  consentGranted: boolean;
  existingEvents?: ShipmentEvent[];
  minIntervalMs?: number;
  locationNote?: string;
  queueOfflineOnFailure?: boolean;
  onFixLogged?: (result: GpsLoggerResult) => void;
  onFixCaptured?: (coordinates: CapturedGpsCoordinates) => void;
  onError?: (error: GpsLoggerError) => void;
}

function defaultGetCurrentUser(): GpsLoggerUser | null {
  const u = auth.currentUser;
  if (!u) return null;
  return {
    uid: u.uid,
    email: u.email,
    emailVerified: u.emailVerified,
    isAnonymous: u.isAnonymous,
    displayName: u.displayName,
  };
}

async function defaultGetShipmentById(shipmentId: string): Promise<Shipment | null> {
  const path = `shipments/${shipmentId}`;
  try {
    const snap = await getDoc(doc(db, 'shipments', shipmentId));
    if (!snap.exists()) return null;
    return snap.data() as Shipment;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

function defaultGetGeolocation(): Geolocation | null {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return null;
  }
  return navigator.geolocation;
}

function defaultIsOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

export function isValidCapturedCoordinateValues(
  latitude: number,
  longitude: number,
  accuracy: number,
): boolean {
  return (
    Number.isFinite(latitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    Number.isFinite(longitude) &&
    longitude >= -180 &&
    longitude <= 180 &&
    Number.isFinite(accuracy) &&
    accuracy >= 0 &&
    accuracy <= 100_000
  );
}

/**
 * Pure authorization & shipment-activity predicate matching firestore.rules:
 * - User must be authenticated (non-anonymous) with verified email
 * - Shipment must exist and be active (non-terminal: not delivered, cancelled, returned)
 * - User UID or verified email must match the shipment's assigned driver
 */
export function isDriverAssignedToActiveShipment(
  shipment: Shipment | null | undefined,
  user: GpsLoggerUser | null | undefined,
): { authorized: boolean; code?: GpsLoggerErrorCode; reason?: string } {
  if (!user || !user.uid || user.isAnonymous) {
    return {
      authorized: false,
      code: 'unauthenticated',
      reason: 'Driver authentication is required before capturing or storing GPS coordinates.',
    };
  }
  if (user.emailVerified === false) {
    return {
      authorized: false,
      code: 'email_unverified',
      reason: 'Driver email verification is required before logging GPS coordinates.',
    };
  }
  if (!shipment) {
    return {
      authorized: false,
      code: 'shipment_not_found',
      reason: 'Shipment record was not found.',
    };
  }
  if (isTerminalShipmentStatus(shipment.status)) {
    return {
      authorized: false,
      code: 'shipment_inactive',
      reason: `Shipment ${shipment.trackingCode} is no longer active (status: ${shipment.status}).`,
    };
  }

  const cleanUserUid = user.uid.trim();
  const cleanAssignedUid = (shipment.assignedDriverUid || '').trim();
  const uidMatches = Boolean(cleanAssignedUid && cleanAssignedUid === cleanUserUid);

  const cleanUserEmail = (user.email || '').trim().toLowerCase();
  const cleanAssignedEmail = (shipment.assignedDriverEmail || '').trim().toLowerCase();
  const emailMatches = Boolean(
    user.emailVerified === true &&
      cleanUserEmail &&
      cleanAssignedEmail &&
      cleanUserEmail === cleanAssignedEmail,
  );

  if (!uidMatches && !emailMatches) {
    return {
      authorized: false,
      code: 'driver_not_assigned',
      reason: `Signed-in user is not assigned as the active driver for shipment ${shipment.trackingCode}.`,
    };
  }

  return { authorized: true };
}

function mapPositionToCoordinates(
  pos: GeolocationPosition,
  prev?: { lat: number | null; lng: number | null; atMs: number | null },
  nowMs: number = Date.now(),
): CapturedGpsCoordinates {
  const latitude = Number(pos.coords.latitude.toFixed(6));
  const longitude = Number(pos.coords.longitude.toFixed(6));
  const rawAcc = Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 0;
  const accuracy = Math.max(0, Math.min(100_000, Math.round(rawAcc)));

  if (!isValidCapturedCoordinateValues(latitude, longitude, accuracy)) {
    throw new GpsLoggerError(
      'invalid_coordinates',
      'Device returned out-of-range GPS coordinates or accuracy.',
    );
  }

  const speedKmh = computeDerivedSpeedKmh({
    rawSpeedMps: pos.coords.speed,
    prevLat: prev?.lat ?? null,
    prevLng: prev?.lng ?? null,
    prevAtMs: prev?.atMs ?? null,
    nextLat: latitude,
    nextLng: longitude,
    nowMs,
  });

  return {
    latitude,
    longitude,
    accuracy,
    ...(speedKmh !== undefined ? { speedKmh } : {}),
    capturedAtIso: new Date(nowMs).toISOString(),
  };
}

function mapGeolocationError(err: GeolocationPositionError): GpsLoggerError {
  if (err.code === 1) {
    return new GpsLoggerError(
      'permission_denied',
      'GPS location permission was denied. Enable browser location permissions to share live shipment progress.',
    );
  }
  if (err.code === 3) {
    return new GpsLoggerError(
      'timeout',
      'Timed out waiting for a GPS fix. Move to clear sky and try again.',
    );
  }
  return new GpsLoggerError(
    'position_unavailable',
    'Device GPS signal is currently unavailable.',
  );
}

/**
 * GPSLogger captures real latitude, longitude, and accuracy from the browser
 * Geolocation API and persists coordinates to Firestore ONLY when an
 * authenticated driver with explicit consent is assigned to an active shipment.
 */
export class GPSLogger {
  private readonly getCurrentUserFn: () => GpsLoggerUser | null;
  private readonly getShipmentByIdFn: (shipmentId: string) => Promise<Shipment | null>;
  private readonly getGeolocationFn: () => Geolocation | null;
  private readonly persistFixFn: NonNullable<GPSLoggerDependencies['persistFix']>;
  private readonly queueOfflineFixFn: NonNullable<GPSLoggerDependencies['queueOfflineFix']>;
  private readonly isOnlineFn: () => boolean;

  private activeWatchId: number | null = null;
  private activeShipmentId: string | null = null;

  constructor(deps: GPSLoggerDependencies = {}) {
    this.getCurrentUserFn = deps.getCurrentUser ?? defaultGetCurrentUser;
    this.getShipmentByIdFn = deps.getShipmentById ?? defaultGetShipmentById;
    this.getGeolocationFn = deps.getGeolocation ?? defaultGetGeolocation;
    this.persistFixFn =
      deps.persistFix ??
      (async ({ shipment, existingEvents, coordinates, user, locationNote }) => {
        await recordConsentedGpsPingAtomic({
          shipment,
          existingEvents,
          latitude: coordinates.latitude,
          longitude: coordinates.longitude,
          accuracyMeters: coordinates.accuracy,
          speedKmh: coordinates.speedKmh,
          capturedAtIso: coordinates.capturedAtIso,
          locationNote,
          actorUid: user.uid,
          actorName: user.displayName || user.email || 'Assigned Driver',
          gpsConsentGranted: true,
        });
      });
    this.queueOfflineFixFn =
      deps.queueOfflineFix ??
      ((uid, shipment, coordinates, locationNote) => {
        const randSuffix =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID().slice(0, 8)
            : Math.random().toString(36).slice(2, 10);
        queueOfflineGpsPing(uid, {
          id: `gps_q_${Date.now()}_${randSuffix}`,
          shipmentId: shipment.id,
          trackingCode: shipment.trackingCode,
          latitude: coordinates.latitude,
          longitude: coordinates.longitude,
          accuracyMeters: coordinates.accuracy,
          speedKmh: coordinates.speedKmh,
          capturedAtIso: coordinates.capturedAtIso,
          locationNote,
          gpsConsentGranted: true,
        });
      });
    this.isOnlineFn = deps.isOnline ?? defaultIsOnline;
  }

  getActiveWatchShipmentId(): string | null {
    return this.activeShipmentId;
  }

  isWatching(): boolean {
    return this.activeWatchId !== null;
  }

  stopWatching(): void {
    const geo = this.getGeolocationFn();
    if (this.activeWatchId !== null && geo) {
      geo.clearWatch(this.activeWatchId);
    }
    this.activeWatchId = null;
    this.activeShipmentId = null;
  }

  /**
   * Authorizes the signed-in driver against the live Firestore shipment record.
   * Rejects unauthenticated users, unassigned drivers, and terminal shipments.
   */
  async verifyAuthorizedDriverForShipment(
    shipmentId: string,
    consentGranted: boolean,
  ): Promise<{ user: GpsLoggerUser; shipment: Shipment }> {
    if (!consentGranted) {
      throw new GpsLoggerError(
        'no_consent',
        'Explicit driver GPS consent is required before capturing or logging coordinates.',
      );
    }

    const user = this.getCurrentUserFn();
    if (!user || !user.uid || user.isAnonymous) {
      throw new GpsLoggerError(
        'unauthenticated',
        'Driver authentication is required before capturing or storing GPS coordinates.',
      );
    }
    if (user.emailVerified === false) {
      throw new GpsLoggerError(
        'email_unverified',
        'Driver email verification is required before logging GPS coordinates.',
      );
    }

    const cleanId = (shipmentId || '').trim();
    if (!cleanId) {
      throw new GpsLoggerError('shipment_not_found', 'A valid shipmentId is required.');
    }

    const shipment = await this.getShipmentByIdFn(cleanId);
    const verdict = isDriverAssignedToActiveShipment(shipment, user);
    if (!verdict.authorized || !shipment) {
      throw new GpsLoggerError(
        verdict.code || 'driver_not_assigned',
        verdict.reason || 'Driver is not authorized for this active shipment.',
      );
    }

    return { user, shipment };
  }

  /**
   * Requests a single real GPS fix from the browser Geolocation API ONLY after
   * verifying driver auth, consent, active status, and shipment assignment.
   */
  async captureAndLogOnce(options: {
    shipmentId: string;
    consentGranted: boolean;
    existingEvents?: ShipmentEvent[];
    locationNote?: string;
    queueOfflineOnFailure?: boolean;
    geolocationOptions?: PositionOptions;
  }): Promise<GpsLoggerResult> {
    const { user, shipment } = await this.verifyAuthorizedDriverForShipment(
      options.shipmentId,
      options.consentGranted,
    );

    const geo = this.getGeolocationFn();
    if (!geo) {
      throw new GpsLoggerError(
        'geolocation_unsupported',
        'Browser Geolocation API is not supported on this device.',
      );
    }

    const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
      geo.getCurrentPosition(
        resolve,
        (err) => reject(mapGeolocationError(err)),
        options.geolocationOptions ?? {
          enableHighAccuracy: true,
          maximumAge: 10_000,
          timeout: 20_000,
        },
      );
    });

    const coordinates = mapPositionToCoordinates(pos);
    return this.persistAuthorizedCoordinates({
      shipmentId: shipment.id,
      consentGranted: options.consentGranted,
      existingEvents: options.existingEvents || [],
      coordinates,
      locationNote: options.locationNote,
      queueOfflineOnFailure: options.queueOfflineOnFailure !== false,
      prefetchedAuth: { user, shipment },
    });
  }

  /**
   * Starts a continuous browser `watchPosition` loop that throttles and logs real
   * coordinates to Firestore, stopping automatically if auth or active assignment ends.
   */
  startWatchingShipment(options: WatchShipmentOptions): () => void {
    this.stopWatching();

    const geo = this.getGeolocationFn();
    if (!geo) {
      const err = new GpsLoggerError(
        'geolocation_unsupported',
        'Browser Geolocation API is not supported on this device.',
      );
      options.onError?.(err);
      return () => undefined;
    }

    const minIntervalMs = options.minIntervalMs ?? 30_000;
    const lastSent: { atMs: number | null; lat: number | null; lng: number | null } = {
      atMs: null,
      lat: null,
      lng: null,
    };

    this.activeShipmentId = options.shipmentId;

    const handleWatchFix = async (pos: GeolocationPosition) => {
      const nowMs = Date.now();
      let coords: CapturedGpsCoordinates;
      try {
        coords = mapPositionToCoordinates(pos, lastSent, nowMs);
      } catch (err) {
        options.onError?.(
          err instanceof GpsLoggerError
            ? err
            : new GpsLoggerError('invalid_coordinates', 'Invalid GPS fix received.'),
        );
        return;
      }

      options.onFixCaptured?.(coords);

      if (
        !shouldDispatchGpsUpdate({
          lastSentAtMs: lastSent.atMs,
          lastSentLat: lastSent.lat,
          lastSentLng: lastSent.lng,
          nextLat: coords.latitude,
          nextLng: coords.longitude,
          nowMs,
          minIntervalMs,
        })
      ) {
        return;
      }

      try {
        const result = await this.persistAuthorizedCoordinates({
          shipmentId: options.shipmentId,
          consentGranted: options.consentGranted,
          existingEvents: options.existingEvents || [],
          coordinates: coords,
          locationNote: options.locationNote,
          queueOfflineOnFailure: options.queueOfflineOnFailure !== false,
        });
        lastSent.atMs = nowMs;
        lastSent.lat = coords.latitude;
        lastSent.lng = coords.longitude;
        options.onFixLogged?.(result);
      } catch (err) {
        const gpsErr =
          err instanceof GpsLoggerError
            ? err
            : new GpsLoggerError(
                'firestore_write_failed',
                err instanceof Error ? err.message : 'Failed to store GPS coordinates.',
              );
        if (
          gpsErr.code === 'unauthenticated' ||
          gpsErr.code === 'email_unverified' ||
          gpsErr.code === 'shipment_not_found' ||
          gpsErr.code === 'shipment_inactive' ||
          gpsErr.code === 'driver_not_assigned' ||
          gpsErr.code === 'no_consent'
        ) {
          this.stopWatching();
        }
        options.onError?.(gpsErr);
      }
    };

    void this.verifyAuthorizedDriverForShipment(options.shipmentId, options.consentGranted)
      .then(() => {
        if (this.activeShipmentId !== options.shipmentId) return;
        this.activeWatchId = geo.watchPosition(
          (pos) => {
            void handleWatchFix(pos);
          },
          (posErr) => {
            const mapped = mapGeolocationError(posErr);
            if (mapped.code === 'permission_denied') {
              this.stopWatching();
            }
            options.onError?.(mapped);
          },
          {
            enableHighAccuracy: true,
            maximumAge: 10_000,
            timeout: 20_000,
          },
        );
      })
      .catch((err) => {
        this.stopWatching();
        options.onError?.(
          err instanceof GpsLoggerError
            ? err
            : new GpsLoggerError(
                'driver_not_assigned',
                err instanceof Error ? err.message : 'Driver authorization failed.',
              ),
        );
      });

    return () => {
      this.stopWatching();
    };
  }

  /**
   * Re-verifies authorization & writes verified coordinates atomically to Firestore,
   * queuing offline only when explicitly authorized and offline/network-unreachable.
   */
  async persistAuthorizedCoordinates(params: {
    shipmentId: string;
    consentGranted: boolean;
    existingEvents: ShipmentEvent[];
    coordinates: CapturedGpsCoordinates;
    locationNote?: string;
    queueOfflineOnFailure: boolean;
    prefetchedAuth?: { user: GpsLoggerUser; shipment: Shipment };
  }): Promise<GpsLoggerResult> {
    const { user, shipment } =
      params.prefetchedAuth ??
      (await this.verifyAuthorizedDriverForShipment(params.shipmentId, params.consentGranted));

    if (
      !isValidCapturedCoordinateValues(
        params.coordinates.latitude,
        params.coordinates.longitude,
        params.coordinates.accuracy,
      )
    ) {
      throw new GpsLoggerError(
        'invalid_coordinates',
        'Coordinates failed latitude, longitude, or accuracy validation.',
      );
    }

    if (!this.isOnlineFn()) {
      if (!params.queueOfflineOnFailure) {
        throw new GpsLoggerError(
          'firestore_write_failed',
          'Device is offline and offline GPS queuing is disabled.',
        );
      }
      this.queueOfflineFixFn(user.uid, shipment, params.coordinates, params.locationNote);
      return {
        ok: true,
        shipmentId: shipment.id,
        trackingCode: shipment.trackingCode,
        coordinates: params.coordinates,
        persistedMode: 'offline_queued',
      };
    }

    try {
      await this.persistFixFn({
        shipment,
        existingEvents: params.existingEvents,
        coordinates: params.coordinates,
        user,
        locationNote: params.locationNote,
      });
      return {
        ok: true,
        shipmentId: shipment.id,
        trackingCode: shipment.trackingCode,
        coordinates: params.coordinates,
        persistedMode: 'firestore',
      };
    } catch (err) {
      if (params.queueOfflineOnFailure) {
        this.queueOfflineFixFn(user.uid, shipment, params.coordinates, params.locationNote);
        return {
          ok: true,
          shipmentId: shipment.id,
          trackingCode: shipment.trackingCode,
          coordinates: params.coordinates,
          persistedMode: 'offline_queued',
        };
      }
      throw new GpsLoggerError(
        'firestore_write_failed',
        err instanceof Error ? err.message : 'Failed to store GPS coordinates in Firestore.',
      );
    }
  }
}

export const gpsLogger = new GPSLogger();
export default GPSLogger;
