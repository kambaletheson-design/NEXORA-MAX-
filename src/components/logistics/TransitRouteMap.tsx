import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Compass, Globe, History, Info, Layers, MapPin, Navigation, Radio, Route as RouteIcon, ShieldCheck, Truck } from 'lucide-react';
import { getDefaultNasaGibsDateIso, SATELLITE_IMAGERY_DISCLAIMER } from '../../lib/mapConfig';
import {
  computeDirectCorridorKm,
  formatCoordPair,
  hasAnyCoordinate,
  resolveShipmentCoordinates,
  type LatLngPoint,
  type ResolvedShipmentCoordinates,
} from '../../lib/shipmentGeo';
import {
  deriveTrackingDisplayStatus,
  getTrackingDisplayStatusLabel,
} from '../../../shared/driverGpsConsent';
import {
  DEFAULT_GPS_STALE_THRESHOLD_SEC,
  deriveVehicleOperationalStatus,
  evaluateGpsSignal,
  getLocalizedStatusLabel,
  getStatusMeta,
  normalizeShipmentStatus,
} from '../../../shared/nexoraTrackEngine';
import {
  GoogleLiveTrackMap,
  type ComputedGoogleRouteInfo,
  type LiveMapItem,
} from './GoogleLiveTrackMap';
import {
  formatDistanceWithUnit,
  formatUtcToLocalTimestamp,
} from '../../../shared/personalTrackingEngine';
import {
  fetchRouteHistoryApi,
  type RouteHistoryPoint,
} from '../../services/gpsGatewayService';
import type {
  DeliveryTrackingLog,
  GeofenceZone,
  GpsDistanceUnit,
  LiveLocationRecord,
  Shipment,
  Vehicle,
  VehicleOperationalStatus,
  VehicleTrip,
} from '../../types/domain';

interface MappedShipmentEntry {
  shipment: Shipment;
  coords: ResolvedShipmentCoordinates;
  operationalStatus: VehicleOperationalStatus;
  directKm: number | null;
  effectiveLastGpsAt?: string;
  effectiveSpeedKmh?: number;
  effectiveAccuracyMeters?: number;
  liveLocationActive: boolean;
}

interface TransitRouteMapProps {
  shipments: Shipment[];
  trackingLogs: DeliveryTrackingLog[];
  liveLocations?: LiveLocationRecord[];
  vehicles?: Vehicle[];
  trips?: VehicleTrip[];
  geofences?: GeofenceZone[];
  businessId?: string;
  selectedShipmentId: string | null;
  onSelectShipment: (shipmentId: string | null) => void;
  onEditCoordinates: (shipment: Shipment) => void;
}

function opStatusBadgeClass(status: VehicleOperationalStatus): string {
  switch (status) {
    case 'moving':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800';
    case 'gps_signal_lost':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800';
    case 'stopped':
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800';
    case 'arrived':
      return 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800';
    case 'offline':
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

export function TransitRouteMap({
  shipments,
  trackingLogs,
  liveLocations = [],
  vehicles = [],
  trips = [],
  geofences = [],
  businessId,
  selectedShipmentId,
  onSelectShipment,
  onEditCoordinates,
}: TransitRouteMapProps) {
  const { t, i18n } = useTranslation();
  const [filterMode, setFilterMode] = useState<'active' | 'all'>('active');
  const [distanceUnit, setDistanceUnit] = useState<GpsDistanceUnit>('km');
  const [mapTypeId, setMapTypeId] = useState<'roadmap' | 'satellite' | 'hybrid'>('roadmap');
  const [showNasaOverlay, setShowNasaOverlay] = useState(false);
  const nasaDateIso = useMemo(() => getDefaultNasaGibsDateIso(), []);
  const [showGeofences, setShowGeofences] = useState(true);
  const [showHistory, setShowHistory] = useState(true);
  const [routeHistory, setRouteHistory] = useState<RouteHistoryPoint[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [googleRouteInfo, setGoogleRouteInfo] = useState<ComputedGoogleRouteInfo | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Tick every 15s so stale GPS / lost signal status updates automatically without waiting for a reload
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const liveLocationByShipmentId = useMemo(() => {
    const map = new Map<string, LiveLocationRecord>();
    for (const loc of liveLocations) {
      if (
        !loc.consentGranted ||
        typeof loc.lat !== 'number' ||
        typeof loc.lng !== 'number' ||
        !Number.isFinite(loc.lat) ||
        !Number.isFinite(loc.lng) ||
        (Math.abs(loc.lat) < 0.0001 && Math.abs(loc.lng) < 0.0001)
      ) {
        continue;
      }
      if (loc.shipmentId) {
        const existing = map.get(loc.shipmentId);
        const existingMs = existing ? Date.parse(existing.timestampUtc || '') || 0 : 0;
        const incomingMs = Date.parse(loc.timestampUtc || '') || 0;
        if (!existing || incomingMs >= existingMs) {
          map.set(loc.shipmentId, loc);
        }
      }
    }
    return map;
  }, [liveLocations]);

  const analyzed = useMemo(() => {
    const withCoords: MappedShipmentEntry[] = [];
    const withoutCoords: Shipment[] = [];

    shipments.forEach((shipment) => {
      const baseCoords = resolveShipmentCoordinates(shipment, trackingLogs);
      const consentRevokedOrDeclined =
        shipment.driverConsentStatus === 'declined' || shipment.driverConsentStatus === 'revoked';
      const normStatus = normalizeShipmentStatus(shipment.status);
      const isTerminal =
        normStatus === 'delivered' || normStatus === 'returned' || normStatus === 'cancelled';

      const liveLoc =
        !consentRevokedOrDeclined && !isTerminal
          ? liveLocationByShipmentId.get(shipment.id)
          : undefined;
      const shipmentGpsMs = Date.parse(shipment.lastGpsUpdateAt || '') || 0;
      const liveLocMs = liveLoc ? Date.parse(liveLoc.timestampUtc || '') || 0 : 0;
      const useLiveLoc = Boolean(liveLoc && liveLocMs >= shipmentGpsMs);

      const coords: ResolvedShipmentCoordinates = useLiveLoc && liveLoc
        ? {
            ...baseCoords,
            current: { lat: liveLoc.lat, lng: liveLoc.lng },
            currentSource: 'shipment',
          }
        : baseCoords;

      const effectiveLastGpsAt = useLiveLoc && liveLoc
        ? liveLoc.timestampUtc
        : shipment.lastGpsUpdateAt;
      const effectiveSpeedKmh = useLiveLoc && liveLoc && typeof liveLoc.speedKmh === 'number'
        ? liveLoc.speedKmh
        : shipment.gpsSpeedKmh;
      const effectiveAccuracyMeters =
        useLiveLoc && liveLoc && typeof liveLoc.accuracyMeters === 'number'
          ? liveLoc.accuracyMeters
          : shipment.gpsAccuracyMeters;
      const effectiveConsent = Boolean(
        !consentRevokedOrDeclined && (shipment.gpsConsentGranted || (useLiveLoc && liveLoc?.consentGranted)),
      );
      const effectiveLiveEnabled = Boolean(
        !consentRevokedOrDeclined &&
          !isTerminal &&
          (shipment.liveGpsEnabled || (useLiveLoc && liveLoc?.signalHealth === 'live')),
      );

      if (hasAnyCoordinate(coords)) {
        const opStatus = deriveVehicleOperationalStatus({
          shipmentStatus: shipment.status,
          liveGpsEnabled: effectiveLiveEnabled,
          gpsConsentGranted: effectiveConsent,
          lastGpsUpdateAt: effectiveLastGpsAt,
          hasCurrentCoords: Boolean(coords.current),
          speedKmh: effectiveSpeedKmh,
          accuracyMeters: effectiveAccuracyMeters,
          nowMs,
        });
        withCoords.push({
          shipment,
          coords,
          operationalStatus: opStatus,
          directKm: computeDirectCorridorKm(coords),
          effectiveLastGpsAt,
          effectiveSpeedKmh,
          effectiveAccuracyMeters,
          liveLocationActive: effectiveLiveEnabled,
        });
      } else if (shipment.status !== 'cancelled' && shipment.status !== 'returned') {
        withoutCoords.push(shipment);
      }
    });

    return { withCoords, withoutCoords };
  }, [shipments, trackingLogs, liveLocationByShipmentId, nowMs]);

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
    if (first?.current) return first.current;
    if (first?.origin) return first.origin;
    if (first?.destination) return first.destination;
    const gpsVehicle = vehicles.find(
      (v) => typeof v.currentLat === 'number' && typeof v.currentLng === 'number',
    );
    if (gpsVehicle && typeof gpsVehicle.currentLat === 'number' && typeof gpsVehicle.currentLng === 'number') {
      return { lat: gpsVehicle.currentLat, lng: gpsVehicle.currentLng };
    }
    return { lat: -6.7924, lng: 39.2083 };
  }, [displayedEntries, vehicles]);

  const focusedEntry = useMemo(() => {
    if (selectedShipmentId) {
      return displayedEntries.find((e) => e.shipment.id === selectedShipmentId) || null;
    }
    return displayedEntries.length === 1 ? displayedEntries[0] : null;
  }, [displayedEntries, selectedShipmentId]);

  const focusedHistoryEntityId = useMemo(() => {
    if (focusedEntry?.shipment.id) return focusedEntry.shipment.id;
    const firstVehWithGps = vehicles.find(
      (v) => typeof v.currentLat === 'number' && typeof v.currentLng === 'number',
    );
    return firstVehWithGps?.id || displayedEntries[0]?.shipment.id || null;
  }, [displayedEntries, focusedEntry, vehicles]);

  useEffect(() => {
    if (!showHistory || !focusedHistoryEntityId) {
      setRouteHistory([]);
      return;
    }
    const focusedTrackingCode = focusedEntry?.shipment.trackingCode?.trim().toUpperCase() || '';
    const localPts: RouteHistoryPoint[] = trackingLogs
      .filter(
        (log) =>
          log.consentGranted === true &&
          (log.shipmentId === focusedHistoryEntityId ||
            log.vehicleId === focusedHistoryEntityId ||
            Boolean(focusedTrackingCode && log.trackingCode?.trim().toUpperCase() === focusedTrackingCode)) &&
          typeof log.latitude === 'number' &&
          typeof log.longitude === 'number' &&
          Number.isFinite(log.latitude) &&
          Number.isFinite(log.longitude) &&
          !(Math.abs(log.latitude) < 0.0001 && Math.abs(log.longitude) < 0.0001) &&
          Boolean(log.consentTimestamp),
      )
      .map((log) => ({
        lat: log.latitude as number,
        lng: log.longitude as number,
        accuracyMeters: log.accuracyMeters,
        sourceType: 'smartphone',
        timestampUtc: log.consentTimestamp || '',
      }))
      .sort((a, b) => a.timestampUtc.localeCompare(b.timestampUtc));

    setRouteHistory(localPts);

    if (!businessId || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      return;
    }
    let active = true;
    setHistoryLoading(true);
    void fetchRouteHistoryApi({
      entityId: focusedHistoryEntityId,
      businessId,
      limit: 150,
    })
      .then((pts) => {
        if (!active) return;
        const merged = new Map<string, RouteHistoryPoint>();
        for (const p of [...localPts, ...pts]) {
          if (!p.timestampUtc) continue;
          const key = `${p.timestampUtc}|${p.lat.toFixed(5)}|${p.lng.toFixed(5)}`;
          if (!merged.has(key)) merged.set(key, p);
        }
        setRouteHistory(
          Array.from(merged.values()).sort((a, b) => a.timestampUtc.localeCompare(b.timestampUtc)),
        );
      })
      .catch(() => {
        // Keep real-time Firestore trackingLogs breadcrumbs if server history endpoint fails
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [showHistory, businessId, focusedHistoryEntityId, trackingLogs]);

  const mapItems = useMemo<LiveMapItem[]>(() => {
    const items: LiveMapItem[] = displayedEntries.map((entry) => {
      const {
        shipment,
        coords,
        operationalStatus,
        effectiveLastGpsAt,
        effectiveSpeedKmh,
        effectiveAccuracyMeters,
        liveLocationActive,
      } = entry;
      const isFocused = focusedEntry?.shipment.id === shipment.id;
      const statusMeta = getStatusMeta(shipment.status);
      const statusLabel = getLocalizedStatusLabel(statusMeta, i18n.language);
      const gpsEval = evaluateGpsSignal({
        liveGpsEnabled: liveLocationActive,
        gpsConsentGranted: Boolean(
          shipment.driverConsentStatus !== 'declined' &&
            shipment.driverConsentStatus !== 'revoked' &&
            (shipment.gpsConsentGranted || liveLocationActive),
        ),
        lastGpsUpdateAt: effectiveLastGpsAt,
        hasCurrentCoords: Boolean(coords.current),
        nowMs,
        staleThresholdSec: DEFAULT_GPS_STALE_THRESHOLD_SEC,
      });
      const poorAccuracy =
        typeof effectiveAccuracyMeters === 'number' && effectiveAccuracyMeters > 250;

      return {
        id: shipment.id,
        trackingCode: shipment.trackingCode,
        statusLabel,
        operationalStatus,
        routeLabel: `${shipment.origin} → ${shipment.destination}`,
        subtitle: shipment.latestLocation || shipment.origin,
        vehicleReg: shipment.vehicleReg,
        speedKmh: effectiveSpeedKmh,
        accuracyMeters: effectiveAccuracyMeters,
        lastUpdatedAt: effectiveLastGpsAt,
        gpsBadgeText:
          gpsEval.isLive && !poorAccuracy
            ? t('logistics.nx.liveGpsBadge')
            : poorAccuracy
              ? `Low GPS (±${Math.round(effectiveAccuracyMeters!)}m)`
              : gpsEval.reason === 'stale'
                ? t('logistics.nx.staleGpsBadge', { defaultValue: 'Stale GPS' })
                : t('logistics.checkpointLabel'),
        isSelected: isFocused,
        origin: coords.origin,
        destination: coords.destination,
        current: coords.current,
      };
    });

    // Include live vehicles that have genuine GPS coords not already represented by a shipment marker
    const representedVehicles = new Set(
      displayedEntries.map((e) => (e.shipment.vehicleReg || '').toUpperCase()).filter(Boolean),
    );
    for (const v of vehicles) {
      if (
        typeof v.currentLat === 'number' &&
        typeof v.currentLng === 'number' &&
        !representedVehicles.has(v.registration.toUpperCase())
      ) {
        const activeTrip = trips.find((tr) => tr.vehicleId === v.id && tr.status === 'active');
        const op =
          v.operationalStatus ||
          deriveVehicleOperationalStatus({
            tripStatus: activeTrip?.status,
            liveGpsEnabled: Boolean(activeTrip?.liveGpsActive || v.lastGpsUpdateAt),
            gpsConsentGranted: Boolean(activeTrip?.gpsConsentGranted || v.lastGpsUpdateAt),
            lastGpsUpdateAt: v.lastGpsUpdateAt || activeTrip?.lastGpsUpdateAt,
            hasCurrentCoords: true,
            speedKmh: v.lastSpeedKmh ?? activeTrip?.lastSpeedKmh,
          });
        items.push({
          id: `veh_${v.id}`,
          trackingCode: v.registration,
          statusLabel: op.toUpperCase(),
          operationalStatus: op,
          routeLabel: activeTrip
            ? `${activeTrip.origin} → ${activeTrip.destination}`
            : v.vehicleType,
          vehicleReg: v.registration,
          speedKmh: v.lastSpeedKmh ?? activeTrip?.lastSpeedKmh,
          lastUpdatedAt: v.lastGpsUpdateAt || activeTrip?.lastGpsUpdateAt,
          current: { lat: v.currentLat, lng: v.currentLng },
        });
      }
    }

    return items;
  }, [displayedEntries, focusedEntry, i18n.language, nowMs, t, trips, vehicles]);

  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display font-bold text-base flex items-center gap-2">
            <Compass className="w-4 h-4 text-teal-600" />
            <span>{t('logistics.nx.liveMapTitle')}</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t('logistics.nx.liveMapSubtitle')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950" aria-label={t('logistics.nx.mapLayerLabel')}>
            {(['roadmap', 'satellite', 'hybrid'] as const).map((layer) => (
              <button
                key={layer}
                type="button"
                onClick={() => setMapTypeId(layer)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold capitalize ${
                  mapTypeId === layer
                    ? 'bg-[#101B35] text-white dark:bg-teal-600'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {layer === 'satellite' && <Layers className="w-3 h-3" />}
                <span>{t(`logistics.nx.mapLayer_${layer}`)}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowNasaOverlay((v) => !v)}
            title={`NASA GIBS VIIRS Earth Observation (${nasaDateIso})`}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border font-semibold ${
              showNasaOverlay
                ? 'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-700 dark:bg-sky-950/40 dark:text-sky-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>NASA GIBS</span>
          </button>
          {geofences.length > 0 && (
            <button
              type="button"
              onClick={() => setShowGeofences((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border font-semibold ${
                showGeofences
                  ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{t('logistics.nx.geofencesToggle', { count: geofences.filter((g) => g.active).length })}</span>
            </button>
          )}
          {businessId && focusedHistoryEntityId && (
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border font-semibold ${
                showHistory
                  ? 'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-700 dark:bg-sky-950/40 dark:text-sky-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>
                {historyLoading
                  ? '...'
                  : t('logistics.nx.routeHistoryToggle', { count: routeHistory.length })}
              </span>
            </button>
          )}
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950" aria-label={t('logistics.nx.unitToggleLabel')}>
            <button
              type="button"
              onClick={() => setDistanceUnit('km')}
              className={`px-2 py-1 rounded-md font-semibold ${
                distanceUnit === 'km'
                  ? 'bg-[#079B87] text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('logistics.nx.kmUnit')}
            </button>
            <button
              type="button"
              onClick={() => setDistanceUnit('mi')}
              className={`px-2 py-1 rounded-md font-semibold ${
                distanceUnit === 'mi'
                  ? 'bg-[#079B87] text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('logistics.nx.miUnit')}
            </button>
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => setFilterMode('active')}
              className={`px-2.5 py-1 rounded-md font-medium ${
                filterMode === 'active'
                  ? 'bg-[#101B35] text-white dark:bg-teal-600'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('logistics.nx.activeFilter')}
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`px-2.5 py-1 rounded-md font-medium ${
                filterMode === 'all'
                  ? 'bg-[#101B35] text-white dark:bg-teal-600'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('logistics.nx.allFilter')}
            </button>
          </div>
          {selectedShipmentId && (
            <button
              type="button"
              onClick={() => onSelectShipment(null)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {t('logistics.nx.showAllRoutes')}
            </button>
          )}
        </div>
      </div>

      {mapItems.length === 0 ? (
        <div className="p-8 text-center space-y-3">
          <MapPin className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            {t('logistics.nx.noCoordsMapTitle')}
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {t('logistics.nx.noCoordsMapBody')}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-8 h-[340px] sm:h-[420px] relative border-b lg:border-b-0 lg:border-e border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950">
            <GoogleLiveTrackMap
              items={mapItems}
              selectedId={selectedShipmentId || displayedEntries[0]?.shipment.id}
              onSelectItem={(id) => {
                if (!id.startsWith('veh_')) onSelectShipment(id);
              }}
              defaultCenter={defaultCenter}
              defaultZoom={6}
              language={i18n.language}
              distanceUnit={distanceUnit}
              mapTypeId={mapTypeId}
              showNasaOverlay={showNasaOverlay}
              nasaDateIso={nasaDateIso}
              geofences={showGeofences ? geofences : []}
              routeHistory={showHistory ? routeHistory : []}
              onRouteComputed={setGoogleRouteInfo}
              className="w-full h-full"
            />
          </div>

          <div className="lg:col-span-4 p-4 space-y-3 max-h-[420px] overflow-y-auto bg-slate-50/50 dark:bg-slate-950/30">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span>{t('logistics.nx.corridorsCount', { count: displayedEntries.length })}</span>
              {googleRouteInfo && focusedEntry && (
                <span className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 font-mono">
                  <RouteIcon className="w-3 h-3" />
                  {formatDistanceWithUnit(googleRouteInfo.distanceKm, distanceUnit)} · ~{googleRouteInfo.durationMinutes}m
                </span>
              )}
            </div>

            {displayedEntries.map((entry) => {
              const {
                shipment,
                coords,
                directKm,
                operationalStatus,
                effectiveLastGpsAt,
                effectiveAccuracyMeters,
                liveLocationActive,
              } = entry;
              const isSelected = selectedShipmentId === shipment.id;
              const statusMeta = getStatusMeta(shipment.status);
              const statusLabel = getLocalizedStatusLabel(statusMeta, i18n.language);
              const gpsEval = evaluateGpsSignal({
                liveGpsEnabled: liveLocationActive,
                gpsConsentGranted: Boolean(
                  shipment.driverConsentStatus !== 'declined' &&
                    shipment.driverConsentStatus !== 'revoked' &&
                    (shipment.gpsConsentGranted || liveLocationActive),
                ),
                lastGpsUpdateAt: effectiveLastGpsAt,
                hasCurrentCoords: Boolean(coords.current),
                nowMs,
                staleThresholdSec: DEFAULT_GPS_STALE_THRESHOLD_SEC,
              });

              return (
                <div
                  key={shipment.id}
                  onClick={() => onSelectShipment(shipment.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectShipment(shipment.id);
                    }
                  }}
                  className={`p-3 rounded-lg border transition-colors cursor-pointer space-y-1.5 ${
                    isSelected
                      ? 'bg-teal-50/70 dark:bg-teal-950/30 border-teal-500 dark:border-teal-600'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-[#101B35] dark:text-teal-300">
                      {shipment.trackingCode}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase ${opStatusBadgeClass(
                          operationalStatus,
                        )}`}
                      >
                        {t(
                          `logistics.nx.opStatus${operationalStatus
                            .split('_')
                            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                            .join('')}`,
                          { defaultValue: operationalStatus },
                        )}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                        {statusLabel}
                      </span>
                    </div>
                  </div>
                  <p className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                    {shipment.origin} → {shipment.destination}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span className="flex items-center gap-1">
                      <Navigation className="w-3 h-3 text-teal-600" />
                      {coords.current ? formatCoordPair(coords.current) : t('logistics.nx.endpointsOnly')}
                    </span>
                    {directKm !== null && (
                      <span className="font-mono-tabular font-semibold text-slate-700 dark:text-slate-300">
                        {formatDistanceWithUnit(directKm, distanceUnit)}
                      </span>
                    )}
                  </div>
                  {(effectiveLastGpsAt || typeof effectiveAccuracyMeters === 'number') && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-500">
                      <span>
                        {effectiveLastGpsAt
                          ? `${t('trackPublic.lastUpdatedLabel')}: ${formatUtcToLocalTimestamp(effectiveLastGpsAt, i18n.language)}`
                          : ''}
                      </span>
                      {typeof effectiveAccuracyMeters === 'number' && (
                        <span className={effectiveAccuracyMeters > 250 ? 'text-amber-600 font-semibold' : ''}>
                          ±{Math.round(effectiveAccuracyMeters)}m
                        </span>
                      )}
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                    {(() => {
                      const dStatus = deriveTrackingDisplayStatus({
                        shipmentStatus: shipment.status,
                        driverConsentStatus: shipment.driverConsentStatus,
                        gpsConsentGranted: shipment.gpsConsentGranted || liveLocationActive,
                        liveGpsEnabled: liveLocationActive,
                        trackingSessionStatus: shipment.trackingSessionStatus,
                        hasAssignedDriver: Boolean(shipment.assignedDriverUid || shipment.assignedDriverEmail),
                        isGpsSignalFresh: gpsEval.isLive,
                        hasCurrentCoords: Boolean(coords.current),
                        lastGpsUpdateAt: effectiveLastGpsAt,
                      });
                      const info = getTrackingDisplayStatusLabel(dStatus, i18n.language);
                      return (
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            info.tone === 'success'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : info.tone === 'warning'
                                ? 'text-amber-600 dark:text-amber-400'
                                : info.tone === 'danger'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-500'
                          }`}
                        >
                          <Radio className="w-3 h-3" />
                          <span>{info.label}</span>
                        </span>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditCoordinates(shipment);
                      }}
                      className="text-teal-700 dark:text-teal-400 hover:underline font-medium"
                    >
                      {t('logistics.nx.editCoordsBtn')}
                    </button>
                  </div>
                </div>
              );
            })}

            {vehicles.filter((v) => typeof v.currentLat === 'number' && typeof v.currentLng === 'number').length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                  <Truck className="w-3 h-3" />
                  <span>{t('logistics.nx.liveFleetVehiclesLabel', { defaultValue: 'Live Fleet Telemetry' })}</span>
                </p>
                {vehicles
                  .filter((v) => typeof v.currentLat === 'number' && typeof v.currentLng === 'number')
                  .map((v) => {
                    const op = v.operationalStatus || 'offline';
                    return (
                      <div
                        key={v.id}
                        className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between text-xs"
                      >
                        <div>
                          <span className="font-mono font-bold text-[#101B35] dark:text-slate-100">
                            {v.registration}
                          </span>
                          <span className="text-[11px] text-slate-500 ms-2">{v.vehicleType}</span>
                          {v.lastGpsUpdateAt && (
                            <div className="text-[10px] font-mono text-slate-400">
                              {formatUtcToLocalTimestamp(v.lastGpsUpdateAt, i18n.language)}
                            </div>
                          )}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-semibold uppercase ${opStatusBadgeClass(
                            op,
                          )}`}
                        >
                          {op === 'gps_signal_lost'
                            ? t('logistics.nx.gpsSignalLostBadge')
                            : t(
                                `logistics.nx.opStatus${op
                                  .split('_')
                                  .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                                  .join('')}`,
                                { defaultValue: op },
                              )}
                        </span>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      )}

      {analyzed.withoutCoords.length > 0 && (
        <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-amber-50/60 dark:bg-amber-950/20 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300">
          <span className="flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 shrink-0" />
            <span>
              {t('logistics.nx.missingCoordsSummary', { count: analyzed.withoutCoords.length })}
            </span>
          </span>
          <button
            type="button"
            onClick={() => onEditCoordinates(analyzed.withoutCoords[0])}
            className="font-semibold underline hover:no-underline"
          >
            {t('logistics.nx.addCoordsNowBtn')} ({analyzed.withoutCoords[0].trackingCode})
          </button>
        </div>
      )}
      {(mapTypeId !== 'roadmap' || showNasaOverlay) && (
        <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-sky-50/50 dark:bg-sky-950/20 text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            <Globe className="w-3.5 h-3.5 text-sky-600 shrink-0" />
            <span>{SATELLITE_IMAGERY_DISCLAIMER}</span>
          </span>
          {showNasaOverlay && (
            <span className="font-mono text-[10px] text-sky-700 dark:text-sky-300 shrink-0">
              NASA VIIRS: {nasaDateIso}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
