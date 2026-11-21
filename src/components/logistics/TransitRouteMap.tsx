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
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Compass, MapPin, Navigation, Route as RouteIcon, Truck } from 'lucide-react';
import {
  formatCoordPair,
  hasAnyCoordinate,
  hasRouteEndpoints,
  isQuotaExceededMapsError,
  resolveShipmentCoordinates,
  type LatLngPoint,
  type ResolvedShipmentCoordinates,
} from '../../lib/shipmentGeo';
import {
  DEFAULT_GPS_STALE_THRESHOLD_SEC,
  evaluateGpsSignal,
  getStatusMeta,
  normalizeShipmentStatus,
} from '../../../shared/nexoraTrackEngine';
import type { DeliveryTrackingLog, Shipment } from '../../types/domain';

interface MappedShipmentEntry {
  shipment: Shipment;
  coords: ResolvedShipmentCoordinates;
  color: string;
}

interface ComputedRouteMeta {
  distanceMeters?: number;
  durationMillis?: number;
  mode: 'road' | 'geodesic';
}

interface CachedRouteResult {
  coordKey: string;
  path?: google.maps.LatLngAltitude[];
  meta: ComputedRouteMeta;
}

interface TransitRouteMapProps {
  apiKey: string;
  apiKeyLoading: boolean;
  shipments: Shipment[];
  trackingLogs: DeliveryTrackingLog[];
  selectedShipmentId: string | null;
  onSelectShipment: (shipmentId: string | null) => void;
  onEditCoordinates: (shipment: Shipment) => void;
}

const ROUTE_COLORS = [
  '#0f766e', // teal-700
  '#0369a1', // sky-700
  '#b45309', // amber-700
  '#4338ca', // indigo-700
  '#047857', // emerald-700
  '#be123c', // rose-700
];

function buildEntryCoordKey(entry: MappedShipmentEntry): string {
  const o = entry.coords.origin ? `${entry.coords.origin.lat},${entry.coords.origin.lng}` : '';
  const d = entry.coords.destination
    ? `${entry.coords.destination.lat},${entry.coords.destination.lng}`
    : '';
  const c = entry.coords.current ? `${entry.coords.current.lat},${entry.coords.current.lng}` : '';
  return `${o}|${d}|${c}`;
}

function statusPinColor(status: Shipment['status'], isSelected: boolean): string {
  if (isSelected) return '#4338ca';
  const meta = getStatusMeta(status);
  switch (meta.group) {
    case 'transit':
      return '#0f766e';
    case 'pending':
      return '#d97706';
    case 'delivered':
      return '#059669';
    case 'exception':
      return '#e11d48';
    default:
      return '#64748b';
  }
}

function formatDistanceLabel(meters?: number): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters <= 0) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDurationLabel(millis?: number): string {
  if (typeof millis !== 'number' || !Number.isFinite(millis) || millis <= 0) return '—';
  const totalMinutes = Math.round(millis / 60000);
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function ShipmentMarkersGroup({
  entry,
  isSelected,
  onSelect,
  onCloseInfo,
}: {
  entry: MappedShipmentEntry;
  isSelected: boolean;
  onSelect: () => void;
  onCloseInfo: () => void;
}) {
  const { shipment, coords } = entry;
  const [originMarkerRef, originMarker] = useAdvancedMarkerRef();
  const [destMarkerRef, destMarker] = useAdvancedMarkerRef();
  const [currentMarkerRef, currentMarker] = useAdvancedMarkerRef();
  const baseColor = statusPinColor(shipment.status, isSelected);
  const activeAnchor = currentMarker || originMarker || destMarker;

  return (
    <>
      {coords.origin && (
        <AdvancedMarker
          ref={originMarkerRef}
          position={coords.origin}
          title={`${shipment.trackingCode} — ${shipment.origin}`}
          onClick={onSelect}
          zIndex={isSelected ? 30 : 10}
        >
          <Pin
            background={baseColor}
            borderColor="#ffffff"
            glyphColor="#ffffff"
            glyph="A"
            scale={isSelected ? 1.15 : 0.95}
          />
        </AdvancedMarker>
      )}

      {coords.destination && (
        <AdvancedMarker
          ref={destMarkerRef}
          position={coords.destination}
          title={`${shipment.trackingCode} — ${shipment.destination}`}
          onClick={onSelect}
          zIndex={isSelected ? 30 : 10}
        >
          <Pin
            background="#0f172a"
            borderColor="#ffffff"
            glyphColor="#ffffff"
            glyph="B"
            scale={isSelected ? 1.15 : 0.95}
          />
        </AdvancedMarker>
      )}

      {coords.current && (
        <AdvancedMarker
          ref={currentMarkerRef}
          position={coords.current}
          title={`${shipment.trackingCode} — Live Checkpoint`}
          onClick={onSelect}
          zIndex={isSelected ? 40 : 20}
        >
          <div
            className={`flex items-center justify-center w-8 h-8 rounded-full border-2 border-white shadow-md text-white transition-transform ${
              isSelected ? 'scale-110 bg-indigo-600' : 'bg-amber-600'
            }`}
          >
            <Truck className="w-4 h-4" />
          </div>
        </AdvancedMarker>
      )}

      {isSelected && activeAnchor && (
        <InfoWindow anchor={activeAnchor} maxWidth={280} onCloseClick={onCloseInfo}>
          <InfoWindowContent entry={entry} />
        </InfoWindow>
      )}
    </>
  );
}

function InfoWindowContent({ entry }: { entry: MappedShipmentEntry }) {
  const { t, i18n } = useTranslation();
  const { shipment, coords } = entry;
  const meta = getStatusMeta(shipment.status);
  const statusLabel = i18n.language === 'sw' ? meta.swLabel : meta.enLabel;
  const gpsSignal = evaluateGpsSignal({
    liveGpsEnabled: shipment.liveGpsEnabled,
    gpsConsentGranted: shipment.gpsConsentGranted,
    lastGpsUpdateAt: shipment.lastGpsUpdateAt,
    hasCurrentCoords: Boolean(coords.current),
    staleThresholdSec: DEFAULT_GPS_STALE_THRESHOLD_SEC,
  });

  return (
    <div className="p-1 text-slate-900 space-y-1.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono font-bold text-slate-900">{shipment.trackingCode}</span>
        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-semibold uppercase tracking-wide text-slate-700">
          {statusLabel}
        </span>
      </div>
      <p className="font-semibold text-slate-800">{shipment.cargoDescription}</p>
      <p className="text-[11px] text-slate-600">
        {shipment.origin} → {shipment.destination}
      </p>
      {(shipment.vehicleReg || shipment.driverName || shipment.carrierName) && (
        <p className="text-[11px] text-slate-500">
          {[shipment.carrierName, shipment.vehicleReg, shipment.driverName].filter(Boolean).join(' • ')}
        </p>
      )}
      {shipment.estimatedDeliveryDate && (
        <p className="text-[11px] text-slate-500">
          {t('logistics.nx.etaLabel')}: {shipment.estimatedDeliveryDate}
        </p>
      )}
      <div className="pt-1 border-t border-slate-100 space-y-0.5 font-mono text-[10px] text-slate-500">
        {coords.origin && <div>A: {formatCoordPair(coords.origin)}</div>}
        {coords.current && (
          <div>
            {gpsSignal.isLive ? 'LIVE GPS' : 'GPS'}: {formatCoordPair(coords.current)}
            {gpsSignal.reason === 'stale' ? ' (Stale)' : ''}
          </div>
        )}
        {coords.destination && <div>B: {formatCoordPair(coords.destination)}</div>}
      </div>
    </div>
  );
}

function RoutesAndViewportManager({
  mappedEntries,
  selectedShipmentId,
  onRouteMetaUpdate,
}: {
  mappedEntries: MappedShipmentEntry[];
  selectedShipmentId: string | null;
  onRouteMetaUpdate: (metaById: Record<string, ComputedRouteMeta>) => void;
}) {
  const map = useMap('nexora-logistics-map');
  const routesLib = useMapsLibrary('routes');
  const routeCacheRef = useRef<Record<string, CachedRouteResult>>({});
  const onRouteMetaRef = useRef(onRouteMetaUpdate);
  onRouteMetaRef.current = onRouteMetaUpdate;

  const entriesRef = useRef(mappedEntries);
  entriesRef.current = mappedEntries;

  const coordSignature = useMemo(
    () => mappedEntries.map((e) => `${e.shipment.id}:${buildEntryCoordKey(e)}`).join(';'),
    [mappedEntries],
  );

  // Step 1: Compute and cache route geometries only when coordinates change
  const [cacheVersion, setCacheVersion] = useState(0);

  useEffect(() => {
    if (!routesLib) return;
    let cancelled = false;

    const computeMissing = async () => {
      const entries = entriesRef.current;
      const metaSnapshot: Record<string, ComputedRouteMeta> = {};

      for (const entry of entries) {
        if (cancelled) return;
        const id = entry.shipment.id;
        const coordKey = buildEntryCoordKey(entry);
        const existing = routeCacheRef.current[id];

        if (existing && existing.coordKey === coordKey) {
          metaSnapshot[id] = existing.meta;
          continue;
        }

        if (!hasRouteEndpoints(entry.coords) || !entry.coords.origin || !entry.coords.destination) {
          const geodesicMeta: ComputedRouteMeta = { mode: 'geodesic' };
          routeCacheRef.current[id] = { coordKey, meta: geodesicMeta };
          metaSnapshot[id] = geodesicMeta;
          continue;
        }

        try {
          const intermediates =
            entry.coords.current &&
            (Math.abs(entry.coords.current.lat - entry.coords.origin.lat) > 0.0005 ||
              Math.abs(entry.coords.current.lng - entry.coords.origin.lng) > 0.0005) &&
            (Math.abs(entry.coords.current.lat - entry.coords.destination.lat) > 0.0005 ||
              Math.abs(entry.coords.current.lng - entry.coords.destination.lng) > 0.0005)
              ? [{ location: entry.coords.current }]
              : undefined;

          const result = await routesLib.Route.computeRoutes({
            origin: entry.coords.origin,
            destination: entry.coords.destination,
            ...(intermediates ? { intermediates } : {}),
            travelMode: 'DRIVING',
            fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
            internalUsageAttributionIds: ['gmp_mcp_codeassist_v1_aistudio'],
          });

          if (cancelled) return;
          const primaryRoute = result?.routes?.[0];
          if (primaryRoute && Array.isArray(primaryRoute.path) && primaryRoute.path.length >= 2) {
            const roadMeta: ComputedRouteMeta = {
              distanceMeters: primaryRoute.distanceMeters,
              durationMillis: primaryRoute.durationMillis ?? undefined,
              mode: 'road',
            };
            routeCacheRef.current[id] = {
              coordKey,
              path: primaryRoute.path,
              meta: roadMeta,
            };
            metaSnapshot[id] = roadMeta;
          } else {
            const fallbackMeta: ComputedRouteMeta = { mode: 'geodesic' };
            routeCacheRef.current[id] = { coordKey, meta: fallbackMeta };
            metaSnapshot[id] = fallbackMeta;
          }
        } catch (err) {
          if (isQuotaExceededMapsError(err)) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
          const fallbackMeta: ComputedRouteMeta = { mode: 'geodesic' };
          routeCacheRef.current[id] = { coordKey, meta: fallbackMeta };
          metaSnapshot[id] = fallbackMeta;
        }
      }

      if (!cancelled) {
        onRouteMetaRef.current(metaSnapshot);
        setCacheVersion((v) => v + 1);
      }
    };

    void computeMissing();
    return () => {
      cancelled = true;
    };
  }, [routesLib, coordSignature]);

  // Step 2: Render cached polylines onto the Google Map cleanly (no redundant network calls)
  useEffect(() => {
    if (!map) return;
    const polylines: google.maps.Polyline[] = [];

    for (const entry of entriesRef.current) {
      const isHighlighted = entry.shipment.id === selectedShipmentId;
      const cached = routeCacheRef.current[entry.shipment.id];
      const strokeColor = isHighlighted ? '#4338ca' : entry.color;

      if (cached?.meta.mode === 'road' && cached.path && cached.path.length >= 2) {
        const line = new google.maps.Polyline({
          path: cached.path,
          strokeColor,
          strokeWeight: isHighlighted ? 6 : 4,
          strokeOpacity: isHighlighted ? 0.95 : selectedShipmentId ? 0.45 : 0.85,
          zIndex: isHighlighted ? 20 : 5,
        });
        line.setMap(map);
        polylines.push(line);
      } else {
        const points: LatLngPoint[] = [];
        if (entry.coords.origin) points.push(entry.coords.origin);
        if (entry.coords.current) points.push(entry.coords.current);
        if (entry.coords.destination) points.push(entry.coords.destination);
        if (points.length >= 2) {
          const dashed = new google.maps.Polyline({
            path: points,
            geodesic: true,
            strokeColor,
            strokeOpacity: 0,
            strokeWeight: isHighlighted ? 4 : 3,
            icons: [
              {
                icon: {
                  path: 'M 0,-1 0,1',
                  strokeOpacity: isHighlighted ? 0.95 : selectedShipmentId ? 0.4 : 0.75,
                  scale: 3,
                },
                offset: '0',
                repeat: '14px',
              },
            ],
            zIndex: isHighlighted ? 18 : 4,
          });
          dashed.setMap(map);
          polylines.push(dashed);
        }
      }
    }

    return () => {
      for (const poly of polylines) {
        poly.setMap(null);
      }
    };
  }, [map, coordSignature, selectedShipmentId, cacheVersion]);

  // Step 3: Fit map viewport to selected shipment or all displayed routes
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.LatLngBounds) return;
    const entries = entriesRef.current;
    if (entries.length === 0) return;

    const targetEntries = selectedShipmentId
      ? entries.filter((e) => e.shipment.id === selectedShipmentId)
      : entries;
    const entriesToFit = targetEntries.length > 0 ? targetEntries : entries;

    const points: LatLngPoint[] = [];
    for (const entry of entriesToFit) {
      if (entry.coords.origin) points.push(entry.coords.origin);
      if (entry.coords.destination) points.push(entry.coords.destination);
      if (entry.coords.current) points.push(entry.coords.current);
    }

    if (points.length === 0) return;
    if (points.length === 1) {
      map.panTo(points[0]);
      map.setZoom(11);
      return;
    }

    const bounds = new google.maps.LatLngBounds();
    for (const pt of points) {
      bounds.extend(pt);
    }
    map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
  }, [map, coordSignature, selectedShipmentId]);

  return null;
}

export function TransitRouteMap({
  apiKey,
  apiKeyLoading,
  shipments,
  trackingLogs,
  selectedShipmentId,
  onSelectShipment,
  onEditCoordinates,
}: TransitRouteMapProps) {
  const { t, i18n } = useTranslation();
  const [filterMode, setFilterMode] = useState<'active' | 'all'>('active');
  const [routeMetaById, setRouteMetaById] = useState<Record<string, ComputedRouteMeta>>({});

  const analyzed = useMemo(() => {
    const withCoords: MappedShipmentEntry[] = [];
    const withoutCoords: Shipment[] = [];

    shipments.forEach((shipment, idx) => {
      const coords = resolveShipmentCoordinates(shipment, trackingLogs);
      if (hasAnyCoordinate(coords)) {
        withCoords.push({
          shipment,
          coords,
          color: ROUTE_COLORS[idx % ROUTE_COLORS.length],
        });
      } else if (shipment.status !== 'cancelled' && shipment.status !== 'returned') {
        withoutCoords.push(shipment);
      }
    });

    return { withCoords, withoutCoords };
  }, [shipments, trackingLogs]);

  const displayedEntries = useMemo(() => {
    if (filterMode === 'all') return analyzed.withCoords;
    const activeOnly = analyzed.withCoords.filter((e) => {
      const norm = normalizeShipmentStatus(e.shipment.status);
      return norm !== 'delivered' && norm !== 'returned';
    });
    return activeOnly.length > 0 ? activeOnly : analyzed.withCoords;
  }, [analyzed.withCoords, filterMode]);

  const defaultCenter = useMemo<LatLngPoint>(() => {
    const first = displayedEntries[0]?.coords;
    return first?.current || first?.origin || first?.destination || { lat: -6.7924, lng: 39.2083 };
  }, [displayedEntries]);

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      {/* Header Controls */}
      <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0 mt-0.5">
            <RouteIcon className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-display font-bold text-slate-900 dark:text-slate-100">
                {t('logistics.mapTitle')}
              </h2>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                {displayedEntries.length} {t('logistics.mappedRoutesCount')}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('logistics.mapSubtitle')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5">
            <button
              type="button"
              onClick={() => setFilterMode('active')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                filterMode === 'active'
                  ? 'bg-slate-900 dark:bg-teal-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t('logistics.activeFilter')}
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                filterMode === 'all'
                  ? 'bg-slate-900 dark:bg-teal-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t('logistics.allFilter')}
            </button>
          </div>

          {selectedShipmentId && (
            <button
              type="button"
              onClick={() => onSelectShipment(null)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Compass className="w-3.5 h-3.5" />
              {t('logistics.allFilter')}
            </button>
          )}
        </div>
      </div>

      {/* Main Split: Interactive Map Canvas + Route Directory Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12">
        <div className="lg:col-span-8 relative h-[420px] md:h-[460px] w-full bg-slate-100 dark:bg-slate-950">
          {apiKeyLoading ? (
            <div className="w-full h-full flex items-center justify-center text-xs text-slate-500">
              Loading map configuration...
            </div>
          ) : !apiKey ? (
            <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center max-w-md mx-auto space-y-2">
              <AlertTriangle className="w-7 h-7 text-amber-500" />
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 leading-relaxed">
                {t('logistics.mapKeyMissing')}
              </p>
            </div>
          ) : (
            <APIProvider apiKey={apiKey} libraries={['routes', 'marker']}>
              <GoogleMap
                id="nexora-logistics-map"
                defaultCenter={defaultCenter}
                defaultZoom={displayedEntries.length > 0 ? 6 : 5}
                mapId="DEMO_MAP_ID"
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                gestureHandling="greedy"
                className="w-full h-full"
              >
                <RoutesAndViewportManager
                  mappedEntries={displayedEntries}
                  selectedShipmentId={selectedShipmentId}
                  onRouteMetaUpdate={setRouteMetaById}
                />

                {displayedEntries.map((entry) => (
                  <ShipmentMarkersGroup
                    key={entry.shipment.id}
                    entry={entry}
                    isSelected={selectedShipmentId === entry.shipment.id}
                    onSelect={() =>
                      onSelectShipment(
                        selectedShipmentId === entry.shipment.id ? null : entry.shipment.id,
                      )
                    }
                    onCloseInfo={() => onSelectShipment(null)}
                  />
                ))}
              </GoogleMap>
            </APIProvider>
          )}

          {apiKey && !apiKeyLoading && displayedEntries.length === 0 && (
            <div className="pointer-events-none absolute inset-x-4 bottom-4 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border border-slate-200 dark:border-slate-700 rounded-lg p-3.5 shadow-sm flex items-start gap-2.5">
              <MapPin className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                {t('logistics.noMappedRoutes')}
              </p>
            </div>
          )}
        </div>

        {/* Route List & Unmapped Shipments Panel */}
        <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-s border-slate-200 dark:border-slate-800 max-h-[460px] overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
          {displayedEntries.map((entry) => {
            const { shipment, coords } = entry;
            const meta = routeMetaById[shipment.id];
            const isSelected = selectedShipmentId === shipment.id;
            const statusMeta = getStatusMeta(shipment.status);
            const statusLabel = i18n.language === 'sw' ? statusMeta.swLabel : statusMeta.enLabel;
            const gpsEval = evaluateGpsSignal({
              liveGpsEnabled: shipment.liveGpsEnabled,
              gpsConsentGranted: shipment.gpsConsentGranted,
              lastGpsUpdateAt: shipment.lastGpsUpdateAt,
              hasCurrentCoords: Boolean(coords.current),
              staleThresholdSec: DEFAULT_GPS_STALE_THRESHOLD_SEC,
            });
            return (
              <div
                key={shipment.id}
                onClick={() => onSelectShipment(isSelected ? null : shipment.id)}
                className={`p-3.5 cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-indigo-50/70 dark:bg-indigo-950/30 border-s-2 border-indigo-600'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: isSelected ? '#4338ca' : entry.color }}
                    />
                    <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                      {shipment.trackingCode}
                    </span>
                  </div>
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 text-end">
                    {statusLabel}
                  </span>
                </div>

                <p className="text-xs font-medium text-slate-800 dark:text-slate-200 mt-1 truncate">
                  {shipment.origin} → {shipment.destination}
                </p>

                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="truncate">{shipment.cargoDescription}</span>
                  {meta?.mode === 'road' && (
                    <span className="font-mono shrink-0 text-teal-700 dark:text-teal-400">
                      {formatDistanceLabel(meta.distanceMeters)} •{' '}
                      {formatDurationLabel(meta.durationMillis)}
                    </span>
                  )}
                </div>

                {coords.current && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] font-mono">
                    <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                      <Navigation className="w-3 h-3" />
                      <span>
                        {gpsEval.isLive
                          ? t('logistics.nx.liveGpsBadge')
                          : gpsEval.reason === 'stale'
                            ? t('logistics.nx.staleGpsBadge')
                            : t('logistics.checkpointLabel')}
                        : {formatCoordPair(coords.current)}
                      </span>
                    </span>
                    {shipment.estimatedDeliveryDate && (
                      <span className="text-slate-400">ETA {shipment.estimatedDeliveryDate}</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {analyzed.withoutCoords.length > 0 && (
            <div className="p-3.5 bg-slate-50/70 dark:bg-slate-950/60 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t('logistics.unmappedNotice')} ({analyzed.withoutCoords.length})
              </p>
              <div className="space-y-1.5">
                {analyzed.withoutCoords.slice(0, 5).map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {s.trackingCode}
                      </span>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {s.origin} → {s.destination}
                      </p>
                    </div>
                    {s.status !== 'delivered' && (
                      <button
                        type="button"
                        onClick={() => onEditCoordinates(s)}
                        className="shrink-0 px-2 py-1 rounded-md bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold"
                      >
                        {t('logistics.setCoordinates')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
