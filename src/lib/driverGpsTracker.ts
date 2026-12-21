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
  // OR if driver consent is declined/revoked/pending
  useEffect(() => {
    if (!activeShipmentId) return;
    const current = shipments.find((s) => s.id === activeShipmentId);
    if (shouldStopTrackingForShipment(current)) {
      clearGpsWatch();
      setActiveShipmentId(null);
      setState('idle');
    }
  }, [activeShipmentId, clearGpsWatch, shipments]);

  // Clean up watcher unconditionally on unmount
  useEffect(() => {
    return () => {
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
    ) => {
      const targetShipment = latestShipmentsRef.current.find((s) => s.id === targetShipmentId);
      const authCheck = isDriverAssignedToActiveShipment(targetShipment, {
        uid: actorUid,
        email: auth.currentUser?.email,
        emailVerified: auth.currentUser?.emailVerified ?? false,
        isAnonymous: auth.currentUser?.isAnonymous,
      });
      if (!targetShipment || !authCheck.authorized || !canCollectDriverGps(targetShipment).allowed) {
        clearGpsWatch();
        setActiveShipmentId(null);
        setState('idle');
        if (authCheck.reason) setErrorMessage(authCheck.reason);
        return;
      }

      const nowIso = new Date().toISOString();
      const pingId = createUniqueDriverPingId();
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const nextQueue = queueOfflineGpsPing(actorUid, {
          id: pingId,
          shipmentId: targetShipment.id,
          trackingCode: targetShipment.trackingCode,
          latitude: lat,
          longitude: lng,
          accuracyMeters: accuracy,
          speedKmh,
          capturedAtIso: nowIso,
          gpsConsentGranted: true,
        });
        setQueuedCount(nextQueue.length);
        setState('offline_queued');
        return;
      }

      const matchedTrip = latestTripsRef.current.find(
        (tr) =>
          tr.status === 'active' &&
          (tr.id === targetShipment.tripId || tr.shipmentIds.includes(targetShipment.id)),
      );

      try {
        await recordConsentedGpsPingAtomic({
          pingId,
          shipment: targetShipment,
          existingEvents: latestEventsRef.current,
          latitude: lat,
          longitude: lng,
          accuracyMeters: accuracy,
          speedKmh,
          capturedAtIso: nowIso,
          actorUid,
          actorName,
          gpsConsentGranted: true,
          tripId: matchedTrip?.id || targetShipment.tripId,
          vehicleId: matchedTrip?.vehicleId,
        });
        setLastSentAtIso(nowIso);
        setLastGpsSyncAtIso(actorUid, nowIso);
        setState('active');
        setErrorMessage(null);
      } catch {
        const nextQueue = queueOfflineGpsPing(actorUid, {
          id: pingId,
          shipmentId: targetShipment.id,
          trackingCode: targetShipment.trackingCode,
          latitude: lat,
          longitude: lng,
          accuracyMeters: accuracy,
          speedKmh,
          capturedAtIso: nowIso,
          gpsConsentGranted: true,
        });
        setQueuedCount(nextQueue.length);
        setState('offline_queued');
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
      setState('requesting');
      setErrorMessage(null);
      setActiveShipmentId(shipment.id);
      lastDispatchRef.current = { atMs: null, lat: null, lng: null };

      return new Promise<StartTrackingResult>((resolve) => {
        let settled = false;

        const watchId = navigator.geolocation.watchPosition(
          (pos) => {
            const nowMs = Date.now();
            const lat = Number(pos.coords.latitude.toFixed(6));
            const lng = Number(pos.coords.longitude.toFixed(6));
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

            setLastCoords({ lat, lng });
            if (accuracy !== undefined) setLastAccuracyMeters(accuracy);
            if (speedKmh !== undefined) setLastSpeedKmh(speedKmh);

            if (!settled) {
              settled = true;
              lastDispatchRef.current = { atMs: nowMs, lat, lng };
              setLastSentAtIso(new Date(nowMs).toISOString());
              setState(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline_queued' : 'active');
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
              void dispatchOrQueuePing(shipment.id, lat, lng, accuracy, speedKmh);
            }
          },
          (err) => {
            const isDenied = err.code === 1;
            const msg = isDenied
              ? 'GPS location permission was denied. Enable browser location permissions to share live route progress.'
              : 'Device GPS signal is currently unavailable. Check device location settings or move to clear sky.';

            if (!settled) {
              settled = true;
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

            setState(isDenied ? 'denied' : 'unavailable');
            setErrorMessage(msg);
          },
          {
            enableHighAccuracy: true,
            maximumAge: 10_000,
            timeout: 20_000,
          },
        );

        watchIdRef.current = watchId;
      });
    },
    [clearGpsWatch, dispatchOrQueuePing],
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
