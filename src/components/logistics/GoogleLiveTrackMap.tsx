/// <reference types="google.maps" />
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { MapPin, Navigation, Radio, Truck, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  formatSpeedWithUnit,
  formatUtcToLocalTimestamp,
} from '../../../shared/personalTrackingEngine';
import { interpolateLatLng } from '../../../shared/driverGpsConsent';
import { computeHaversineKm } from '../../lib/shipmentGeo';
import type { GeofenceZone, GpsDistanceUnit, VehicleOperationalStatus } from '../../types/domain';
import { LeafletRouteCanvas, type CorridorMapRouteItem } from './LeafletRouteCanvas';

export interface LiveMapRoutePoint {
  lat: number;
  lng: number;
}

export interface LiveMapItem {
  id: string;
  trackingCode: string;
  statusLabel: string;
  operationalStatus?: VehicleOperationalStatus;
  routeLabel: string;
  subtitle?: string;
  vehicleReg?: string;
  speedKmh?: number;
  accuracyMeters?: number;
  lastUpdatedAt?: string;
  gpsBadgeText?: string;
  isSelected?: boolean;
  origin?: LiveMapRoutePoint;
  destination?: LiveMapRoutePoint;
  current?: LiveMapRoutePoint;
}

export interface ComputedGoogleRouteInfo {
  distanceKm: number;
  durationMinutes: number;
}

interface GoogleLiveTrackMapProps {
  items: LiveMapItem[];
  selectedId?: string | null;
  onSelectItem?: (id: string) => void;
  defaultCenter?: LiveMapRoutePoint;
  defaultZoom?: number;
  language?: string;
  region?: string;
  distanceUnit?: GpsDistanceUnit;
  mapTypeId?: 'roadmap' | 'satellite' | 'hybrid';
  showNasaOverlay?: boolean;
  nasaDateIso?: string;
  geofences?: GeofenceZone[];
  routeHistory?: Array<{ lat: number; lng: number; timestampUtc?: string }>;
  publicMode?: boolean;
  className?: string;
  onRouteComputed?: (info: ComputedGoogleRouteInfo | null) => void;
}

type ComputeRoutesPromise = ReturnType<typeof google.maps.routes.Route.computeRoutes>;

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /RESOURCE_EXHAUSTED|OVER_QUERY_LIMIT|429|quota/i.test(msg);
}

function getOperationalPinColors(status: VehicleOperationalStatus | undefined) {
  switch (status) {
    case 'moving':
      return { background: '#059669', borderColor: '#065f46', glyphColor: '#ffffff' };
    case 'stopped':
      return { background: '#d97706', borderColor: '#92400e', glyphColor: '#ffffff' };
    case 'gps_signal_lost':
      return { background: '#b45309', borderColor: '#78350f', glyphColor: '#ffffff' };
    case 'arrived':
      return { background: '#079B87', borderColor: '#065f52', glyphColor: '#ffffff' };
    case 'offline':
    default:
      return { background: '#475569', borderColor: '#1e293b', glyphColor: '#ffffff' };
  }
}

function GoogleRouteOverlay({
  origin,
  destination,
  onRouteComputed,
}: {
  origin?: LiveMapRoutePoint;
  destination?: LiveMapRoutePoint;
  onRouteComputed?: (info: ComputedGoogleRouteInfo | null) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const lastFittedRouteKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{ key: string; promise: ComputeRoutesPromise } | null>(null);
  const callbackRef = useRef(onRouteComputed);

  useEffect(() => {
    callbackRef.current = onRouteComputed;
  });

  const originLat = origin?.lat;
  const originLng = origin?.lng;
  const destLat = destination?.lat;
  const destLng = destination?.lng;

  useEffect(() => {
    const hasCoords =
      typeof originLat === 'number' &&
      typeof originLng === 'number' &&
      typeof destLat === 'number' &&
      typeof destLng === 'number';

    if (!routesLib || !map || !hasCoords) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      callbackRef.current?.(null);
      return;
    }

    const requestKey = `${originLat.toFixed(5)},${originLng.toFixed(5)}->${destLat.toFixed(5)},${destLng.toFixed(5)}:DRIVING`;
    if (lastFetchedKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    const reusesInFlight = inFlightRef.current?.key === requestKey;
    let activePromise: ComputeRoutesPromise;

    if (reusesInFlight && inFlightRef.current) {
      activePromise = inFlightRef.current.promise;
    } else {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;

      const request: google.maps.routes.ComputeRoutesRequest = {
        origin: { lat: originLat, lng: originLng },
        destination: { lat: destLat, lng: destLng },
        travelMode: 'DRIVING' as google.maps.TravelMode,
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
      };
      activePromise = routesLib.Route.computeRoutes(request);
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        if (!routes || routes.length === 0) {
          callbackRef.current?.(null);
          return;
        }
        const route = routes[0];
        const newPolylines = route.createPolylines();
        newPolylines.forEach((polyline: google.maps.Polyline) => {
          polyline.setOptions({
            strokeColor: '#079B87',
            strokeOpacity: 0.92,
            strokeWeight: 5,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = newPolylines;

        if (route.viewport && lastFittedRouteKeyRef.current !== requestKey) {
          lastFittedRouteKeyRef.current = requestKey;
          map.fitBounds(route.viewport, 48);
        }

        const meters = Number(route.distanceMeters || 0);
        const millis = Number(route.durationMillis || 0);
        if (meters > 0) {
          callbackRef.current?.({
            distanceKm: Math.round((meters / 1000) * 10) / 10,
            durationMinutes: Math.max(1, Math.round(millis / 60000)),
          });
        } else {
          callbackRef.current?.(null);
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        if (isQuotaError(error)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        console.warn('Google Routes calculation unavailable:', error);
        callbackRef.current?.(null);
      });

    return () => {
      cancelled = true;
    };
  }, [routesLib, map, originLat, originLng, destLat, destLng]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
}

function MapBoundsFitter({
  items,
  selectedId,
}: {
  items: LiveMapItem[];
  selectedId?: string | null;
}) {
  const map = useMap();
  const hasFittedRef = useRef<string>('');
  const endpointsKey = [
    selectedId || 'all',
    ...items.map((item) =>
      [
        item.id,
        item.origin ? `${item.origin.lat.toFixed(3)},${item.origin.lng.toFixed(3)}` : '',
        item.destination
          ? `${item.destination.lat.toFixed(3)},${item.destination.lng.toFixed(3)}`
          : '',
        !item.origin && !item.destination && item.current ? 'cur_only' : '',
      ]
        .filter(Boolean)
        .join('|'),
    ),
  ].join(';');

  useEffect(() => {
    if (!map || !endpointsKey || typeof google === 'undefined' || !google.maps?.LatLngBounds) {
      return;
    }
    // Only auto-fit when selection or route endpoints change — respect user pan/zoom during live GPS pings
    if (hasFittedRef.current === endpointsKey) {
      return;
    }
    const targetItems = selectedId ? items.filter((i) => i.id === selectedId) : items;
    const activeItems = targetItems.length > 0 ? targetItems : items;
    const pts: LiveMapRoutePoint[] = [];
    for (const item of activeItems) {
      if (item.origin) pts.push(item.origin);
      if (item.current) pts.push(item.current);
      if (item.destination) pts.push(item.destination);
    }
    if (pts.length === 0) return;
    hasFittedRef.current = endpointsKey;
    if (pts.length === 1) {
      map.setCenter(pts[0]);
      map.setZoom(13);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    for (const p of pts) {
      bounds.extend(p);
    }
    map.fitBounds(bounds, 48);
  }, [map, endpointsKey, selectedId, items]);

  return null;
}

function AccuracyCircleOverlay({ item }: { item?: LiveMapItem | null }) {
  const map = useMap();
  const circleRef = useRef<google.maps.Circle | null>(null);
  const lat = item?.current?.lat;
  const lng = item?.current?.lng;
  const acc = item?.accuracyMeters;
  const status = item?.operationalStatus;

  useEffect(() => {
    if (circleRef.current) {
      circleRef.current.setMap(null);
      circleRef.current = null;
    }
    if (
      !map ||
      typeof google === 'undefined' ||
      !google.maps?.Circle ||
      typeof lat !== 'number' ||
      typeof lng !== 'number' ||
      typeof acc !== 'number' ||
      !Number.isFinite(acc) ||
      acc <= 0
    ) {
      return;
    }
    const color = acc > 250 ? '#b45309' : getOperationalPinColors(status).background;
    circleRef.current = new google.maps.Circle({
      map,
      center: { lat, lng },
      radius: Math.max(5, Math.min(2500, acc)),
      strokeColor: color,
      strokeOpacity: 0.7,
      strokeWeight: 1.5,
      fillColor: color,
      fillOpacity: 0.14,
    });
    return () => {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
    };
  }, [map, lat, lng, acc, status]);

  return null;
}

function LiveDriverCenterControl({ item }: { item?: LiveMapItem | null }) {
  const map = useMap();
  const followRef = useRef<boolean>(true);
  const lastCoordKeyRef = useRef<string>('');
  const lat = item?.current?.lat;
  const lng = item?.current?.lng;
  const id = item?.id || '';

  useEffect(() => {
    if (!map || typeof google === 'undefined') return;
    const listener = map.addListener('dragstart', () => {
      followRef.current = false;
    });
    return () => {
      listener.remove();
    };
  }, [map]);

  useEffect(() => {
    if (!map || typeof lat !== 'number' || typeof lng !== 'number') return;
    const key = `${id}:${lat.toFixed(5)},${lng.toFixed(5)}`;
    if (!followRef.current || lastCoordKeyRef.current === key) return;
    lastCoordKeyRef.current = key;
    const bounds = map.getBounds();
    if (bounds && !bounds.contains({ lat, lng })) {
      map.panTo({ lat, lng });
    }
  }, [map, id, lat, lng]);

  if (typeof lat !== 'number' || typeof lng !== 'number') return null;

  return (
    <button
      type="button"
      onClick={() => {
        if (!map) return;
        followRef.current = true;
        map.panTo({ lat, lng });
        if ((map.getZoom() ?? 0) < 14) map.setZoom(14);
      }}
      title="Center on live driver location"
      aria-label="Center on live driver location"
      className="absolute bottom-3 right-3 z-10 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 shadow-sm text-[11px] font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
    >
      <span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />
      <span>Center Driver</span>
    </button>
  );
}

function GeofenceCircleOverlays({ geofences = [] }: { geofences?: GeofenceZone[] }) {
  const map = useMap();
  const circlesRef = useRef<google.maps.Circle[]>([]);
  const fencesKey = geofences
    .filter((g) => g.active)
    .map((g) => `${g.id}:${g.centerLat.toFixed(5)},${g.centerLng.toFixed(5)}:${g.radiusMeters}`)
    .join('|');

  useEffect(() => {
    circlesRef.current.forEach((c) => c.setMap(null));
    circlesRef.current = [];
    if (!map || typeof google === 'undefined' || !google.maps?.Circle || !fencesKey) {
      return;
    }

    const created: google.maps.Circle[] = [];
    for (const fence of geofences) {
      if (!fence.active) continue;
      if (!Number.isFinite(fence.centerLat) || !Number.isFinite(fence.centerLng)) continue;
      const circle = new google.maps.Circle({
        map,
        center: { lat: fence.centerLat, lng: fence.centerLng },
        radius: Math.max(50, fence.radiusMeters || 500),
        strokeColor: '#F59E0B',
        strokeOpacity: 0.85,
        strokeWeight: 2,
        fillColor: '#F59E0B',
        fillOpacity: 0.12,
      });
      created.push(circle);
    }
    circlesRef.current = created;

    return () => {
      circlesRef.current.forEach((c) => c.setMap(null));
      circlesRef.current = [];
    };
  }, [map, fencesKey]);

  return null;
}

function RouteHistoryPolylineOverlay({
  points = [],
}: {
  points?: Array<{ lat: number; lng: number; timestampUtc?: string }>;
}) {
  const map = useMap();
  const polylineRef = useRef<google.maps.Polyline | null>(null);
  const pathKey = points
    .map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`)
    .join(';');

  useEffect(() => {
    if (polylineRef.current) {
      polylineRef.current.setMap(null);
      polylineRef.current = null;
    }
    if (!map || points.length < 2 || typeof google === 'undefined' || !google.maps?.Polyline) {
      return;
    }
    const line = new google.maps.Polyline({
      map,
      path: points.map((p) => ({ lat: p.lat, lng: p.lng })),
      strokeColor: '#0EA5E9',
      strokeOpacity: 0.85,
      strokeWeight: 3,
      geodesic: true,
    });
    polylineRef.current = line;

    return () => {
      if (polylineRef.current) {
        polylineRef.current.setMap(null);
        polylineRef.current = null;
      }
    };
  }, [map, pathKey]);

  return null;
}

function VehicleMarkerWithInfo({
  item,
  isSelected,
  distanceUnit,
  language,
  publicMode,
  onSelect,
}: {
  item: LiveMapItem;
  isSelected: boolean;
  distanceUnit: GpsDistanceUnit;
  language: string;
  publicMode?: boolean;
  onSelect?: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const [infoOpen, setInfoOpen] = useState(false);
  const [displayPos, setDisplayPos] = useState<LiveMapRoutePoint | undefined>(item.current);
  const displayPosRef = useRef<LiveMapRoutePoint | undefined>(item.current);
  displayPosRef.current = displayPos;

  useEffect(() => {
    const next = item.current;
    if (!next) {
      setDisplayPos(undefined);
      return;
    }
    const prev = displayPosRef.current;
    if (
      !prev ||
      (Math.abs(prev.lat - next.lat) < 0.00001 && Math.abs(prev.lng - next.lng) < 0.00001)
    ) {
      setDisplayPos(next);
      return;
    }
    // Snap immediately on huge jumps (>20 km) or when user prefers reduced motion
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || computeHaversineKm(prev, next) > 20) {
      setDisplayPos(next);
      return;
    }
    const startMs = performance.now();
    const durationMs = 750;
    let rafId = 0;
    const step = (now: number) => {
      const rawT = (now - startMs) / durationMs;
      if (rawT >= 1) {
        setDisplayPos(next);
        return;
      }
      const eased = 1 - Math.pow(1 - Math.max(0, rawT), 3);
      setDisplayPos(interpolateLatLng(prev, next, eased));
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [item.current?.lat, item.current?.lng]);

  if (!displayPos) return null;
  const pinStyle = getOperationalPinColors(item.operationalStatus);

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={displayPos}
        title={`${item.trackingCode} — ${item.statusLabel}`}
        onClick={() => {
          setInfoOpen(true);
          onSelect?.();
        }}
      >
        <Pin
          background={pinStyle.background}
          borderColor={pinStyle.borderColor}
          glyphColor={pinStyle.glyphColor}
          scale={isSelected ? 1.25 : 1.05}
        >
          <span className="text-[11px] font-bold">🚚</span>
        </Pin>
      </AdvancedMarker>
      {infoOpen && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={270}
          onCloseClick={() => setInfoOpen(false)}
        >
          <VehicleInfoCard
            item={item}
            publicMode={Boolean(publicMode)}
            distanceUnit={distanceUnit}
            language={language}
          />
        </InfoWindow>
      )}
    </>
  );
}

function VehicleInfoCard({
  item,
  publicMode,
  distanceUnit,
  language,
}: {
  item: LiveMapItem;
  publicMode: boolean;
  distanceUnit: GpsDistanceUnit;
  language: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="p-1 text-slate-900 space-y-1 text-xs">
      <div className="font-mono font-bold text-[#101B35]">{item.trackingCode}</div>
      <div className="font-semibold text-[#079B87]">{item.statusLabel}</div>
      {item.routeLabel && <div className="text-slate-600">{item.routeLabel}</div>}
      {!publicMode && item.vehicleReg && (
        <div className="text-[11px] text-slate-500">
          {t('logistics.nx.vehicleLabel')}: {item.vehicleReg}
        </div>
      )}
      {typeof item.speedKmh === 'number' && (
        <div className="text-[11px] text-slate-500">
          {t('logistics.nx.gpsSpeedLabel')}: {formatSpeedWithUnit(item.speedKmh, distanceUnit)}
        </div>
      )}
      {typeof item.accuracyMeters === 'number' && (
        <div className="text-[11px] text-slate-500">
          {t('logistics.nx.gpsAccuracyLabel')}: ±{Math.round(item.accuracyMeters)}m
        </div>
      )}
      {item.lastUpdatedAt && (
        <div className="text-[11px] font-mono text-slate-500">
          {t('trackPublic.lastUpdatedLabel')}: {formatUtcToLocalTimestamp(item.lastUpdatedAt, language)}
        </div>
      )}
    </div>
  );
}

export function GoogleLiveTrackMap({
  items,
  selectedId,
  onSelectItem,
  defaultCenter = { lat: -6.7924, lng: 39.2083 },
  defaultZoom = 6,
  language = 'en',
  region = 'TZ',
  distanceUnit = 'km',
  mapTypeId = 'roadmap',
  showNasaOverlay = false,
  nasaDateIso,
  geofences = [],
  routeHistory = [],
  publicMode = false,
  className = 'w-full h-full min-h-[300px]',
  onRouteComputed,
}: GoogleLiveTrackMapProps) {
  const { t } = useTranslation();
  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const selectedItem = useMemo(() => {
    if (selectedId) {
      const exact = items.find((i) => i.id === selectedId || i.trackingCode === selectedId);
      if (exact) return exact;
    }
    return items[0] || null;
  }, [items, selectedId]);

  const initialCenter = useMemo(() => {
    if (selectedItem?.current) return selectedItem.current;
    if (selectedItem?.origin) return selectedItem.origin;
    if (selectedItem?.destination) return selectedItem.destination;
    return defaultCenter;
  }, [selectedItem, defaultCenter]);

  const leafletRoutes = useMemo<CorridorMapRouteItem[]>(() => {
    return items.map((item) => {
      const pinColor = getOperationalPinColors(item.operationalStatus).background;
      const metaParts: string[] = [];
      if (!publicMode && item.vehicleReg) metaParts.push(item.vehicleReg);
      if (typeof item.speedKmh === 'number') {
        metaParts.push(formatSpeedWithUnit(item.speedKmh, distanceUnit));
      }
      if (typeof item.accuracyMeters === 'number') {
        metaParts.push(`±${Math.round(item.accuracyMeters)}m`);
      }
      if (item.lastUpdatedAt) {
        metaParts.push(formatUtcToLocalTimestamp(item.lastUpdatedAt, language));
      }
      return {
        id: item.id,
        trackingCode: item.trackingCode,
        statusLabel: item.statusLabel,
        routeLabel: item.routeLabel,
        subtitle: item.subtitle,
        metaLine: metaParts.length > 0 ? metaParts.join(' · ') : undefined,
        color: pinColor,
        isSelected: Boolean(selectedItem && item.id === selectedItem.id),
        origin: item.origin,
        destination: item.destination,
        current: item.current,
        gpsBadgeText: item.gpsBadgeText,
        accuracyMeters: item.accuracyMeters,
      };
    });
  }, [items, publicMode, distanceUnit, language, selectedItem]);

  const mapLanguage = (language || 'en').split('-')[0].toLowerCase();

  if (!isOnline) {
    return (
      <div
        className={`${className} rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-5 flex flex-col justify-center items-center text-center gap-3`}
      >
        <div className="w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 flex items-center justify-center">
          <WifiOff className="w-5 h-5" />
        </div>
        <div className="space-y-1 max-w-md">
          <p className="text-xs font-bold text-[#101B35] dark:text-slate-100">
            {t('logistics.nx.offlineSnapshotTitle')}
          </p>
          {selectedItem ? (
            <div className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
              <p className="font-mono font-semibold">{selectedItem.trackingCode}</p>
              <p>{selectedItem.routeLabel}</p>
              {selectedItem.current && (
                <p className="font-mono text-amber-700 dark:text-amber-400 flex items-center justify-center gap-1">
                  <Radio className="w-3 h-3" />
                  <span>
                    Last known GPS: {selectedItem.current.lat.toFixed(5)}, {selectedItem.current.lng.toFixed(5)}
                  </span>
                  {typeof selectedItem.speedKmh === 'number' && (
                    <span>· {formatSpeedWithUnit(selectedItem.speedKmh, distanceUnit)}</span>
                  )}
                </p>
              )}
              {selectedItem.lastUpdatedAt && (
                <p className="text-slate-500">
                  {t('trackPublic.lastUpdatedLabel')}: {formatUtcToLocalTimestamp(selectedItem.lastUpdatedAt, language)}
                </p>
              )}
            </div>
          ) : (
            <p className="text-[11px] text-slate-500">
              {t('logistics.nx.noActiveCoords')}
            </p>
          )}
        </div>
      </div>
    );
  }

  // Fallback to interactive Leaflet map with real Esri World Imagery / Hybrid / NASA GIBS layers when Google Maps key is not configured
  if (!apiKey) {
    return (
      <div className={`${className} relative overflow-hidden`}>
        {leafletRoutes.length === 0 ? (
          <div className="w-full h-full min-h-[300px] flex flex-col justify-center items-center text-center gap-2 p-5 bg-slate-50 dark:bg-slate-950">
            <Truck className="w-6 h-6 text-slate-400" />
            <p className="text-xs text-slate-500">{t('logistics.nx.noActiveCoords')}</p>
          </div>
        ) : (
          <LeafletRouteCanvas
            routes={leafletRoutes}
            defaultCenter={initialCenter}
            defaultZoom={defaultZoom}
            selectedId={selectedItem?.id || null}
            onSelectRoute={onSelectItem}
            mapTypeId={mapTypeId}
            showNasaOverlay={showNasaOverlay}
            nasaDateIso={nasaDateIso}
            geofences={geofences}
            routeHistory={routeHistory}
            className="w-full h-full min-h-[300px]"
          />
        )}
      </div>
    );
  }

  return (
    <div className={`${className} relative overflow-hidden`}>
      <APIProvider
        apiKey={apiKey}
        libraries={['routes', 'places', 'marker']}
        language={mapLanguage}
        region={region}
      >
        <GoogleMap
          mapId="DEMO_MAP_ID"
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          defaultCenter={initialCenter}
          defaultZoom={defaultZoom}
          mapTypeId={mapTypeId}
          gestureHandling="greedy"
          className="w-full h-full min-h-[300px]"
        >
          <MapBoundsFitter items={items} selectedId={selectedId} />
          <AccuracyCircleOverlay item={selectedItem} />
          <LiveDriverCenterControl item={selectedItem} />
          <GeofenceCircleOverlays geofences={geofences} />
          <RouteHistoryPolylineOverlay points={routeHistory} />
          <GoogleRouteOverlay
            origin={selectedItem?.origin}
            destination={selectedItem?.destination}
            onRouteComputed={onRouteComputed}
          />

          {selectedItem?.origin && (
            <AdvancedMarker
              position={selectedItem.origin}
              title={`Origin: ${selectedItem.trackingCode}`}
            >
              <Pin background="#101B35" borderColor="#091124" glyphColor="#ffffff" scale={0.95}>
                <MapPin className="w-3.5 h-3.5" />
              </Pin>
            </AdvancedMarker>
          )}

          {selectedItem?.destination && (
            <AdvancedMarker
              position={selectedItem.destination}
              title={`Destination: ${selectedItem.trackingCode}`}
            >
              <Pin background="#079B87" borderColor="#056c5e" glyphColor="#ffffff" scale={0.95}>
                <Navigation className="w-3.5 h-3.5" />
              </Pin>
            </AdvancedMarker>
          )}

          {items.map((item) => (
            <VehicleMarkerWithInfo
              key={item.id}
              item={item}
              isSelected={Boolean(selectedItem && item.id === selectedItem.id)}
              publicMode={publicMode}
              distanceUnit={distanceUnit}
              language={language}
              onSelect={() => onSelectItem?.(item.id)}
            />
          ))}
        </GoogleMap>
      </APIProvider>
    </div>
  );
}
