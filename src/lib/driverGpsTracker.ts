import { useCallback, useEffect, useRef, useState } from 'react';
import {
  computeDerivedSpeedKmh,
  shouldDispatchGpsUpdate,
  type GpsThrottleDecisionParams,
} from '../../shared/gpsThrottle';
import {
  flushOfflineGpsQueue,
  getLastGpsSyncAtIso,
  getQueuedOfflineGpsPings,
  queueOfflineGpsPing,
  recordConsentedGpsPingAtomic,
  setLastGpsSyncAtIso,
  toggleLiveGpsTracking,
} from '../services/nexoraTrackService';
import { auth } from './firebase';
import { isDriverAssignedToActiveShipment } from '../services/gpsLogger';
import { isTerminalShipmentStatus } from '../../shared/nexoraTrackEngine';
import {
  canCollectDriverGps,
  shouldStopTrackingForShipment,
} from '../../shared/driverGpsConsent';
import type { Shipment, ShipmentEvent, VehicleTrip } from '../types/domain';

let gpsPingSeq = 0;
function createUniqueDriverPingId(): string {
  gpsPingSeq += 1;
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : `${gpsPingSeq.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  return `q_${Date.now()}_${suffix}`;
}

export { computeDerivedSpeedKmh, shouldDispatchGpsUpdate };
export type { GpsThrottleDecisionParams };

export type DriverGpsState =
  | 'idle'
  | 'requesting'
  | 'active'
  | 'paused'
  | 'unavailable'
  | 'denied'
  | 'offline_queued';

export interface LocationTelemetrySample {
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  speedKmh?: number;
  capturedAtIso: string;
  source: 'browser_foreground_watch' | 'native_background_service';
}

export interface GpsTelemetryProvider {
  readonly source: LocationTelemetrySample['source'];
  readonly supportsContinuousBackground: boolean;
}

export const BROWSER_FOREGROUND_GPS_PROVIDER: GpsTelemetryProvider = {
  source: 'browser_foreground_watch',
  supportsContinuousBackground: false,
};

export interface StartTrackingResult {
  ok: boolean;
  lat?: number;
  lng?: number;
  accuracyMeters?: number;
  speedKmh?: number;
  errorReason?: 'no_consent' | 'unsupported' | 'denied' | 'unavailable';
  errorMessage?: string;
}

export function useDriverLiveGps(params: {
  actorUid: string;
  actorName: string;
  shipments: Shipment[];
  existingEvents: ShipmentEvent[];
  trips?: VehicleTrip[];
  minIntervalMs?: number;
}) {
  const { actorUid, actorName, shipments, existingEvents, trips = [], minIntervalMs = 30_000 } = params;

  const [state, setState] = useState<DriverGpsState>('idle');
  const [activeShipmentId, setActiveShipmentId] = useState<string | null>(null);
  const [lastCoords, setLastCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [lastAccuracyMeters, setLastAccuracyMeters] = useState<number | null>(null);
  const [lastSpeedKmh, setLastSpeedKmh] = useState<number | null>(null);
  const [lastSentAtIso, setLastSentAtIso] = useState<string | null>(() =>
    getLastGpsSyncAtIso(actorUid),
  );
  const [queuedCount, setQueuedCount] = useState<number>(() =>
    getQueuedOfflineGpsPings(actorUid).length,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [browserPermissionState, setBrowserPermissionState] = useState<
    'granted' | 'prompt' | 'denied' | 'unavailable'
  >('prompt');

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setBrowserPermissionState('unavailable');
      return;
    }
    let mounted = true;
    let statusObj: PermissionStatus | null = null;
    if ('permissions' in navigator && typeof navigator.permissions.query === 'function') {
      void navigator.permissions
        .query({ name: 'geolocation' })
        .then((res) => {
          if (!mounted) return;
          statusObj = res;
          setBrowserPermissionState(res.state);
          res.onchange = () => {
            if (!mounted) return;
            setBrowserPermissionState(res.state);
            if (res.state === 'denied') {
              setState('denied');
            }
          };
        })
        .catch(() => {
          // Permissions API optional on older browsers
        });
    }
    return () => {
      mounted = false;
      if (statusObj) statusObj.onchange = null;
    };
  }, []);

  const watchIdRef = useRef<number | null>(null);
  const lastDispatchRef = useRef<{ atMs: number | null; lat: number | null; lng: number | null }>({
    atMs: null,
    lat: null,
    lng: null,
  });
  const acceptedConsentOverrideRef = useRef<Record<string, boolean>>({});
  const latestShipmentsRef = useRef<Shipment[]>(shipments);
  const latestEventsRef = useRef<ShipmentEvent[]>(existingEvents);
  const latestTripsRef = useRef<VehicleTrip[]>(trips);
  const minIntervalMsRef = useRef<number>(minIntervalMs);
  latestShipmentsRef.current = shipments;
  latestEventsRef.current = existingEvents;
  latestTripsRef.current = trips;
  minIntervalMsRef.current = minIntervalMs;

  const clearGpsWatch = useCallback(() => {
    if (
      watchIdRef.current !== null &&
      typeof navigator !== 'undefined' &&
      'geolocation' in navigator
    ) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const flushQueue = useCallback(async () => {
    if (!actorUid || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
    const res = await flushOfflineGpsQueue({
      uid: actorUid,
      shipments: latestShipmentsRef.current,
      existingEvents: latestEventsRef.current,
      actorName,
    });
    setQueuedCount(res.remainingCount);
    if (res.syncedAtIso) {
      setLastSentAtIso(res.syncedAtIso);
    }
    if (res.remainingCount === 0 && watchIdRef.current !== null) {
      setState('active');
    }
  }, [actorName, actorUid]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => {
      void flushQueue();
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [flushQueue]);

  useEffect(() => {
    const q = getQueuedOfflineGpsPings(actorUid);
    setQueuedCount(q.length);
    if (q.length > 0 && shipments.length > 0 && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      void flushQueue();
    }
  }, [actorUid, flushQueue, shipments.length]);

  const stopTracking = useCallback(
    async (opts?: { shipment?: Shipment; pauseRemote?: boolean; revokeConsent?: boolean }) => {
      if (opts?.shipment?.id) {
        delete acceptedConsentOverrideRef.current[opts.shipment.id];
      } else {
        acceptedConsentOverrideRef.current = {};
      }
      clearGpsWatch();
      setActiveShipmentId(null);
      setState(opts?.revokeConsent ? 'idle' : 'paused');

      if (opts?.pauseRemote && opts.shipment && !isTerminalShipmentStatus(opts.shipment.status)) {
        try {
          await toggleLiveGpsTracking({
            shipment: opts.shipment,
            existingEvents: latestEventsRef.current,
            liveGpsEnabled: false,
            gpsConsentGranted: opts.revokeConsent ? false : Boolean(opts.shipment.gpsConsentGranted),
            driverConsentStatus: opts.revokeConsent ? 'revoked' : opts.shipment.driverConsentStatus,
            actorUid,
          });
        } catch {
          // ignore if offline or already terminal
        }
      }
    },
    [actorUid, clearGpsWatch],
  );

  // Automatically halt GPS sharing if the tracked shipment transitions to Delivered/Cancelled/Returned
  // OR if driver consent is declined/revoked (respecting brief in-flight accept override only while status is pending)
  useEffect(() => {
    if (!activeShipmentId) return;
    const current = shipments.find((s) => s.id === activeShipmentId);
    if (!current) {
      delete acceptedConsentOverrideRef.current[activeShipmentId];
      clearGpsWatch();
      setActiveShipmentId(null);
      setState('idle');
      return;
    }
    if (
      isTerminalShipmentStatus(current.status) ||
      current.driverConsentStatus === 'declined' ||
      current.driverConsentStatus === 'revoked'
    ) {
      delete acceptedConsentOverrideRef.current[activeShipmentId];
      clearGpsWatch();
      setActiveShipmentId(null);
      setState('idle');
      return;
    }
    if (current.driverConsentStatus === 'accepted' && current.gpsConsentGranted) {
      delete acceptedConsentOverrideRef.current[activeShipmentId];
      return;
    }
    if (!acceptedConsentOverrideRef.current[activeShipmentId] && shouldStopTrackingForShipment(current)) {
      clearGpsWatch();
      setActiveShipmentId(null);
      setState('idle');
    }
  }, [activeShipmentId, clearGpsWatch, shipments]);

  // Clean up watcher unconditionally on unmount
  useEffect(() => {
    return () => {
      acceptedConsentOverrideRef.current = {};
      clearGpsWatch();
    };
  }, [clearGpsWatch]);

  const dispatchOrQueuePing = useCallback(
    async (
      targetShipmentId: string,
      lat: number,
      lng: number,
      accuracy: number | undefined,
      speedKmh: number | undefined,
      capturedAtIso?: string,
      optimisticShipment?: Shipment,
    ) => {
      // Validate finite geographic bounds and reject Null Island (0, 0) coordinates
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180 ||
        (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)
      ) {
        return false;
      }

      const liveShipment = latestShipmentsRef.current.find((s) => s.id === targetShipmentId);
      const rawShipment = liveShipment || optimisticShipment;
      if (!rawShipment) {
        clearGpsWatch();
        setActiveShipmentId(null);
        setState('idle');
        return false;
      }

      // If Firestore snapshot explicitly revoked, declined, or terminated, ALWAYS stop immediately
      if (
        isTerminalShipmentStatus(rawShipment.status) ||
        rawShipment.driverConsentStatus === 'declined' ||
        rawShipment.driverConsentStatus === 'revoked'
      ) {
        delete acceptedConsentOverrideRef.current[targetShipmentId];
        clearGpsWatch();
        setActiveShipmentId(null);
        setState('idle');
        return false;
      }

      // Handle brief pre-snapshot window immediately after driver taps ACCEPT TRACKING
      const effectiveShipment: Shipment =
        acceptedConsentOverrideRef.current[targetShipmentId] &&
        rawShipment.driverConsentStatus !== 'accepted'
          ? {
              ...rawShipment,
              driverConsentStatus: 'accepted',
              gpsConsentGranted: true,
            }
          : rawShipment;

      const authCheck = isDriverAssignedToActiveShipment(effectiveShipment, {
        uid: actorUid,
        email: auth.currentUser?.email,
        emailVerified: auth.currentUser?.emailVerified ?? false,
        isAnonymous: auth.currentUser?.isAnonymous,
      });
      if (!authCheck.authorized || !canCollectDriverGps(effectiveShipment).allowed) {
        clearGpsWatch();
        setActiveShipmentId(null);
        setState('idle');
        if (authCheck.reason) setErrorMessage(authCheck.reason);
        return false;
      }

      const nowIso =
        capturedAtIso && !Number.isNaN(Date.parse(capturedAtIso))
          ? capturedAtIso
          : new Date().toISOString();
      const pingId = createUniqueDriverPingId();
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const nextQueue = queueOfflineGpsPing(actorUid, {
          id: pingId,
          shipmentId: effectiveShipment.id,
          trackingCode: effectiveShipment.trackingCode,
          latitude: lat,
          longitude: lng,
          accuracyMeters: accuracy,
          speedKmh,
          capturedAtIso: nowIso,
          gpsConsentGranted: true,
        });
        setQueuedCount(nextQueue.length);
        setState('offline_queued');
        return true;
      }

      const matchedTrip = latestTripsRef.current.find(
        (tr) =>
          tr.status === 'active' &&
          (tr.id === effectiveShipment.tripId || tr.shipmentIds.includes(effectiveShipment.id)),
      );

      try {
        const result = await recordConsentedGpsPingAtomic({
          pingId,
          shipment: effectiveShipment,
          existingEvents: latestEventsRef.current,
          latitude: lat,
          longitude: lng,
          accuracyMeters: accuracy,
          speedKmh,
          capturedAtIso: nowIso,
          actorUid,
          actorName,
          gpsConsentGranted: true,
          tripId: matchedTrip?.id || effectiveShipment.tripId,
          vehicleId: matchedTrip?.vehicleId,
        });
        if (!result.saved) {
          return false;
        }
        setLastSentAtIso(nowIso);
        setLastGpsSyncAtIso(actorUid, nowIso);
        setState('active');
        setErrorMessage(
          typeof accuracy === 'number' && accuracy > 250
            ? `GPS signal accuracy is low (±${accuracy}m). Move to clear sky for a sharper fix.`
            : null,
        );
        return true;
      } catch (err) {
        const rawErr = err instanceof Error ? err.message : String(err ?? '');
        const lowerErr = rawErr.toLowerCase();
        const isPermanentFailure =
          lowerErr.includes('permission-denied') ||
          lowerErr.includes('permission_denied') ||
          lowerErr.includes('missing or insufficient permissions') ||
          lowerErr.includes('unauthenticated') ||
          lowerErr.includes('invalid-argument') ||
          lowerErr.includes('failed-precondition') ||
          lowerErr.includes('resource-exhausted') ||
          lowerErr.includes('quota exceeded') ||
          lowerErr.includes('consent is required') ||
          lowerErr.includes('cannot accept live gps');

        if (isPermanentFailure) {
          setState('unavailable');
          setErrorMessage(
            lowerErr.includes('permission')
              ? 'Location update blocked by server permissions. Confirm you are signed in as the assigned driver with active GPS consent.'
              : lowerErr.includes('quota')
                ? 'Database write quota reached. Location updates are temporarily paused.'
                : 'Location update could not be saved to the server. Please check shipment status and GPS consent.',
          );
          return false;
        }

        const nextQueue = queueOfflineGpsPing(actorUid, {
          id: pingId,
          shipmentId: effectiveShipment.id,
          trackingCode: effectiveShipment.trackingCode,
          latitude: lat,
          longitude: lng,
          accuracyMeters: accuracy,
          speedKmh,
          capturedAtIso: nowIso,
          gpsConsentGranted: true,
        });
        setQueuedCount(nextQueue.length);
        setState('offline_queued');
        setErrorMessage('Network unavailable — latest GPS fix queued and will sync when back online.');
        return false;
      }
    },
    [actorName, actorUid, clearGpsWatch],
  );

  const startTracking = useCallback(
    (shipment: Shipment, consentGranted: boolean): Promise<StartTrackingResult> => {
      const consentGate = canCollectDriverGps({
        status: shipment.status,
        driverConsentStatus: consentGranted ? 'accepted' : shipment.driverConsentStatus,
        gpsConsentGranted: consentGranted && shipment.gpsConsentGranted !== false,
      });
      if (!consentGranted || !consentGate.allowed) {
        setState('paused');
        const msg =
          consentGate.reason === 'shipment_terminal'
            ? 'GPS tracking is disabled for completed or cancelled shipments.'
            : 'Driver GPS consent is required before starting live location sharing.';
        setErrorMessage(msg);
        return Promise.resolve({
          ok: false,
          errorReason: 'no_consent',
          errorMessage: msg,
        });
      }

      const authCheck = isDriverAssignedToActiveShipment(shipment, {
        uid: actorUid,
        email: auth.currentUser?.email,
        emailVerified: auth.currentUser?.emailVerified ?? false,
        isAnonymous: auth.currentUser?.isAnonymous,
      });
      if (!authCheck.authorized) {
        const msg = authCheck.reason || 'Only the driver assigned to an active shipment can share live GPS.';
        setState('idle');
        setErrorMessage(msg);
        return Promise.resolve({
          ok: false,
          errorReason: 'no_consent',
          errorMessage: msg,
        });
      }

      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        setState('unavailable');
        setErrorMessage('Device GPS is not supported by this browser.');
        return Promise.resolve({
          ok: false,
          errorReason: 'unsupported',
          errorMessage: 'Device GPS is not supported by this browser.',
        });
      }

      clearGpsWatch();
      acceptedConsentOverrideRef.current[shipment.id] = true;
      setState('requesting');
      setErrorMessage(null);
      setActiveShipmentId(shipment.id);
      lastDispatchRef.current = { atMs: null, lat: null, lng: null };

      const acceptedShipmentSnapshot: Shipment = {
        ...shipment,
        driverConsentStatus: 'accepted',
        gpsConsentGranted: true,
      };

      return new Promise<StartTrackingResult>((resolve) => {
        let settled = false;

        const watchId = navigator.geolocation.watchPosition(
          (pos) => {
            const rawTs = typeof pos.timestamp === 'number' && Number.isFinite(pos.timestamp) ? pos.timestamp : Date.now();
            const wallNow = Date.now();
            const clampedTs = Math.abs(wallNow - rawTs) <= 60_000 ? rawTs : wallNow;
            const prevSentMs = lastDispatchRef.current.atMs ?? 0;
            const nowMs = clampedTs <= prevSentMs ? Math.max(wallNow, prevSentMs + 1) : clampedTs;
            const rawLat = pos.coords.latitude;
            const rawLng = pos.coords.longitude;
            if (
              !Number.isFinite(rawLat) ||
              !Number.isFinite(rawLng) ||
              rawLat < -90 ||
              rawLat > 90 ||
              rawLng < -180 ||
              rawLng > 180
            ) {
              return;
            }
            const lat = Number(rawLat.toFixed(6));
            const lng = Number(rawLng.toFixed(6));
            if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) {
              return;
            }
            const accuracy = Number.isFinite(pos.coords.accuracy)
              ? Math.round(pos.coords.accuracy)
              : undefined;
            const speedKmh = computeDerivedSpeedKmh({
              rawSpeedMps: pos.coords.speed,
              prevLat: lastDispatchRef.current.lat,
              prevLng: lastDispatchRef.current.lng,
              prevAtMs: lastDispatchRef.current.atMs,
              nextLat: lat,
              nextLng: lng,
              nowMs,
            });
            const capturedAtIso = new Date(nowMs).toISOString();

            setLastCoords({ lat, lng });
            if (accuracy !== undefined) setLastAccuracyMeters(accuracy);
            if (speedKmh !== undefined) setLastSpeedKmh(speedKmh);

            if (!settled) {
              settled = true;
              lastDispatchRef.current = { atMs: nowMs, lat, lng };
              // Immediately persist or queue the very first real GPS fix so markers move immediately
              void dispatchOrQueuePing(
                shipment.id,
                lat,
                lng,
                accuracy,
                speedKmh,
                capturedAtIso,
                acceptedShipmentSnapshot,
              );
              resolve({ ok: true, lat, lng, accuracyMeters: accuracy, speedKmh });
              return;
            }

            if (
              shouldDispatchGpsUpdate({
                lastSentAtMs: lastDispatchRef.current.atMs,
                lastSentLat: lastDispatchRef.current.lat,
                lastSentLng: lastDispatchRef.current.lng,
                nextLat: lat,
                nextLng: lng,
                nowMs,
                minIntervalMs: minIntervalMsRef.current,
              })
            ) {
              lastDispatchRef.current = { atMs: nowMs, lat, lng };
              void dispatchOrQueuePing(
                shipment.id,
                lat,
                lng,
                accuracy,
                speedKmh,
                capturedAtIso,
                acceptedShipmentSnapshot,
              );
            }
          },
          (err) => {
            const isDenied = err.code === 1;
            const isTimeout = err.code === 3;
            const msg = isDenied
              ? 'GPS location permission was denied. Enable browser location permissions to share live route progress.'
              : isTimeout
                ? 'GPS fix timed out while waiting for satellites. Move outdoors or check Android Location settings.'
                : 'Device GPS signal is currently unavailable. Check device location settings or move to clear sky.';

            if (!settled) {
              settled = true;
              delete acceptedConsentOverrideRef.current[shipment.id];
              clearGpsWatch();
              setActiveShipmentId(null);
              setState(isDenied ? 'denied' : 'unavailable');
              setErrorMessage(msg);
              resolve({
                ok: false,
                errorReason: isDenied ? 'denied' : 'unavailable',
                errorMessage: msg,
              });
              return;
            }

            if (isDenied) {
              delete acceptedConsentOverrideRef.current[shipment.id];
              clearGpsWatch();
              setActiveShipmentId(null);
              setState('denied');
            } else {
              setState('unavailable');
            }
            setErrorMessage(msg);
          },
          {
            enableHighAccuracy: true,
            maximumAge: 0,
            timeout: 20_000,
          },
        );

        watchIdRef.current = watchId;
      });
    },
    [actorUid, clearGpsWatch, dispatchOrQueuePing],
  );

  return {
    state,
    activeShipmentId,
    lastCoords,
    lastAccuracyMeters,
    lastSpeedKmh,
    lastSentAtIso,
    queuedCount,
    errorMessage,
    browserPermissionState,
    supportsContinuousBackground: BROWSER_FOREGROUND_GPS_PROVIDER.supportsContinuousBackground,
    startTracking,
    stopTracking,
    flushQueue,
  };
}
