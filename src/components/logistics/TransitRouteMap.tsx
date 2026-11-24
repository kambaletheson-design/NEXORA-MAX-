import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Compass, Info, MapPin, Navigation, Route as RouteIcon } from 'lucide-react';
import {
  computeDirectCorridorKm,
  formatCoordPair,
  hasAnyCoordinate,
  resolveShipmentCoordinates,
  type LatLngPoint,
  type ResolvedShipmentCoordinates,
} from '../../lib/shipmentGeo';
import { getMapTileConfig } from '../../lib/mapConfig';
import { useRoadRoute } from '../../lib/useRoadRoute';
import {
  DEFAULT_GPS_STALE_THRESHOLD_SEC,
  evaluateGpsSignal,
  getStatusMeta,
  normalizeShipmentStatus,
} from '../../../shared/nexoraTrackEngine';
import { LeafletRouteCanvas, type CorridorMapRouteItem } from './LeafletRouteCanvas';
import type { DeliveryTrackingLog, Shipment } from '../../types/domain';

interface MappedShipmentEntry {
  shipment: Shipment;
  coords: ResolvedShipmentCoordinates;
  color: string;
  directKm: number | null;
}

interface TransitRouteMapProps {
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

export function TransitRouteMap({
  shipments,
  trackingLogs,
  selectedShipmentId,
  onSelectShipment,
  onEditCoordinates,
}: TransitRouteMapProps) {
  const { t, i18n } = useTranslation();
  const [filterMode, setFilterMode] = useState<'active' | 'all'>('active');
  const tileConfig = useMemo(() => getMapTileConfig(), []);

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
          directKm: computeDirectCorridorKm(coords),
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

  const focusedEntry = useMemo(() => {
    if (selectedShipmentId) {
      return displayedEntries.find((e) => e.shipment.id === selectedShipmentId) || null;
    }
    return displayedEntries.length === 1 ? displayedEntries[0] : null;
  }, [displayedEntries, selectedShipmentId]);

  const focusedWaypoints = useMemo<LatLngPoint[]>(() => {
    if (!focusedEntry) return [];
    const pts: LatLngPoint[] = [];
    if (focusedEntry.coords.origin) pts.push(focusedEntry.coords.origin);
    if (focusedEntry.coords.current) pts.push(focusedEntry.coords.current);
    if (focusedEntry.coords.destination) pts.push(focusedEntry.coords.destination);
    return pts;
  }, [focusedEntry]);

  const { roadResult, routingConfigured } = useRoadRoute(
    focusedWaypoints,
    Boolean(focusedEntry && focusedWaypoints.length >= 2),
  );

  const mapRoutes = useMemo<CorridorMapRouteItem[]>(() => {
    return displayedEntries.map((entry) => {
      const { shipment, coords, directKm } = entry;
      const isFocused = focusedEntry?.shipment.id === shipment.id;
      const statusMeta = getStatusMeta(shipment.status);
      const statusLabel = i18n.language === 'sw' ? statusMeta.swLabel : statusMeta.enLabel;
      const gpsEval = evaluateGpsSignal({
        liveGpsEnabled: shipment.liveGpsEnabled,
        gpsConsentGranted: shipment.gpsConsentGranted,
        lastGpsUpdateAt: shipment.lastGpsUpdateAt,
        hasCurrentCoords: Boolean(coords.current),
        staleThresholdSec: DEFAULT_GPS_STALE_THRESHOLD_SEC,
      });

      const metaParts: string[] = [];
      if (directKm !== null) metaParts.push(`${directKm} km`);
      if (shipment.carrierName || shipment.vehicleReg || shipment.driverName) {
        metaParts.push(
          [shipment.carrierName, shipment.vehicleReg, shipment.driverName]
            .filter(Boolean)
            .join(' · '),
        );
      }

      return {
        id: shipment.id,
        trackingCode: shipment.trackingCode,
        statusLabel,
        routeLabel: `${shipment.origin} → ${shipment.destination}`,
        subtitle: shipment.cargoDescription,
        metaLine: metaParts.join(' · ') || undefined,
        color: entry.color,
        isSelected: selectedShipmentId === shipment.id,
        origin: coords.origin,
        destination: coords.destination,
        current: coords.current,
        roadGeometry: isFocused && roadResult ? roadResult.coordinates : undefined,
        gpsBadgeText: gpsEval.isLive
          ? t('logistics.nx.liveGpsBadge')
          : gpsEval.reason === 'stale'
            ? t('logistics.nx.staleGpsBadge')
            : t('logistics.checkpointLabel'),
      };
    });
  }, [displayedEntries, focusedEntry, roadResult, selectedShipmentId, i18n.language, t]);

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
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                · {displayedEntries.length} {t('logistics.mappedRoutesCount')}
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
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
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
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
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
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Compass className="w-3.5 h-3.5" />
              {t('logistics.allFilter')}
            </button>
          )}
        </div>
      </div>

      {/* Main Split: Leaflet OpenStreetMap Canvas + Route Directory Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12">
        <div className="lg:col-span-8 relative h-[340px] sm:h-[420px] md:h-[460px] w-full bg-slate-100 dark:bg-slate-950">
          <LeafletRouteCanvas
            routes={mapRoutes}
            defaultCenter={defaultCenter}
            defaultZoom={displayedEntries.length > 0 ? 6 : 5}
            selectedId={selectedShipmentId}
            onSelectRoute={(id) =>
              onSelectShipment(selectedShipmentId === id ? null : id)
            }
            className="w-full h-full z-0"
          />

          {displayedEntries.length === 0 && (
            <div className="pointer-events-none absolute inset-x-4 bottom-8 z-[400] bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border border-slate-200 dark:border-slate-700 rounded-lg p-3.5 shadow-sm flex items-start gap-2.5">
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
            const { shipment, coords, directKm } = entry;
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
                    ? 'bg-indigo-50/70 dark:bg-indigo-950/30'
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
                  {directKm !== null && (
                    <span className="font-mono-tabular shrink-0 text-teal-700 dark:text-teal-400">
                      {directKm} km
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
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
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
                        className="shrink-0 px-2.5 py-1 rounded-md bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold"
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

      {/* Policy & Attribution Bar */}
      <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <Info className="w-3.5 h-3.5 text-teal-600 shrink-0" />
          <span>
            {tileConfig.isDefaultPublicOsm
              ? t('logistics.osmTilePolicyNote')
              : t('logistics.customTileProviderActive')}
            {' · '}
            {roadResult
              ? t('logistics.nx.roadRouteSummary', {
                  km: roadResult.distanceKm,
                  min: roadResult.durationMinutes,
                  provider: roadResult.providerLabel,
                })
              : routingConfigured
                ? t('logistics.nx.noRoadRouteNotice')
                : t('logistics.nx.markersOnlyNotice')}
          </span>
        </span>
        <span>© OpenStreetMap contributors</span>
      </div>
    </div>
  );
}
