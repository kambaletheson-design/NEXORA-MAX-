import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Globe,
  LogOut,
  MapPin,
  Navigation,
  Package,
  PackageCheck,
  PauseCircle,
  Play,
  QrCode,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Truck,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useOffline } from '../contexts/OfflineContext';
import { ConnectionStatusBadge } from '../components/offline/ConnectionStatusBadge';
import { OfflineSyncDrawer } from '../components/offline/OfflineSyncDrawer';
import { PWAInstallButton } from '../components/offline/PWAInstallButton';
import {
  acceptAssignedShipmentAtomic,
  completeProofOfDeliveryAtomic,
  startAssignedDeliveryAtomic,
  subscribeDriverAssignedShipments,
  subscribeDriverAssignments,
  subscribeDriverShipmentEvents,
  transitionShipmentStatusAtomic,
} from '../services/nexoraTrackService';
import { useDriverLiveGps } from '../lib/driverGpsTracker';
import { useRoadRoute } from '../lib/useRoadRoute';
import { computeDirectCorridorKm, type LatLngPoint } from '../lib/shipmentGeo';
import {
  computeReliableEtaEstimate,
  DEFAULT_GPS_STALE_THRESHOLD_SEC,
  evaluateGpsSignal,
  getStatusMeta,
  isTerminalShipmentStatus,
} from '../../shared/nexoraTrackEngine';
import { ProofOfDeliveryModal } from '../components/logistics/ProofOfDeliveryModal';
import { QrCodeLookupModal } from '../components/logistics/ShipmentQrTools';
import type { CorridorMapRouteItem } from '../components/logistics/LeafletRouteCanvas';
import type {
  DeliveryAssignment,
  NxShipmentStatus,
  Shipment,
  ShipmentEvent,
} from '../types/domain';

const LeafletRouteCanvas = lazy(() =>
  import('../components/logistics/LeafletRouteCanvas').then((m) => ({
    default: m.LeafletRouteCanvas,
  })),
);

interface DriverPortalPageProps {
  standalone?: boolean;
}

export function DriverPortalPage({ standalone = false }: DriverPortalPageProps) {
  const { t, i18n } = useTranslation();
  const { user, profile, logout, changeLanguage, language, isOnline } = useAuth();
  const { setDrawerOpen } = useOffline();

  const [assignedShipments, setAssignedShipments] = useState<Shipment[]>([]);
  const [assignments, setAssignments] = useState<DeliveryAssignment[]>([]);
  const [events, setEvents] = useState<ShipmentEvent[]>([]);
  const [loading, setLoading] = useState(true);

  const [viewFilter, setViewFilter] = useState<'active' | 'completed'>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedShipmentId, setSelectedShipmentId] = useState<string | null>(null);

  const [gpsConsentChecked, setGpsConsentChecked] = useState(false);
  const [gpsIntervalSec, setGpsIntervalSec] = useState<30 | 60 | 180>(30);
  const [milestoneNote, setMilestoneNote] = useState('');
  const [milestoneLocation, setMilestoneLocation] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [qrScanOpen, setQrScanOpen] = useState(false);
  const [podShipment, setPodShipment] = useState<Shipment | null>(null);

  const actorUid = user?.uid || '';
  const actorEmail = user?.email || '';
  const actorName = profile?.displayName || user?.displayName || actorEmail || 'Driver';

  useEffect(() => {
    if (!actorUid) {
      setAssignedShipments([]);
      setAssignments([]);
      setEvents([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    let initialResolved = false;
    const u1 = subscribeDriverAssignedShipments(actorUid, actorEmail, (list) => {
      setAssignedShipments(list);
      if (!initialResolved) {
        initialResolved = true;
        setLoading(false);
      }
    });
    const u2 = subscribeDriverAssignments(actorUid, actorEmail, setAssignments);
    const u3 = subscribeDriverShipmentEvents(actorUid, actorEmail, setEvents);

    const timeout = window.setTimeout(() => setLoading(false), 1200);
    return () => {
      window.clearTimeout(timeout);
      u1();
      u2();
      u3();
    };
  }, [actorUid, actorEmail]);

  const gpsTracker = useDriverLiveGps({
    actorUid,
    actorName,
    shipments: assignedShipments,
    existingEvents: events,
    minIntervalMs: gpsIntervalSec * 1000,
  });

  const filteredShipments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return assignedShipments.filter((s) => {
      const terminal = isTerminalShipmentStatus(s.status);
      if (viewFilter === 'active' && terminal) return false;
      if (viewFilter === 'completed' && !terminal) return false;
      if (!q) return true;
      return [s.trackingCode, s.cargoDescription, s.origin, s.destination, s.latestLocation || '']
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [assignedShipments, viewFilter, searchQuery]);

  const selectedShipment = useMemo(() => {
    if (selectedShipmentId) {
      const exact = assignedShipments.find((s) => s.id === selectedShipmentId);
      if (exact) return exact;
    }
    return filteredShipments[0] || assignedShipments[0] || null;
  }, [assignedShipments, filteredShipments, selectedShipmentId]);

  useEffect(() => {
    if (!selectedShipment) return;
    setGpsConsentChecked(Boolean(selectedShipment.gpsConsentGranted));
    setMilestoneLocation(selectedShipment.latestLocation || selectedShipment.origin);
    setActionError(null);
    setActionSuccess(null);
  }, [selectedShipment?.id]);

  const selectedEvents = useMemo(() => {
    if (!selectedShipment) return [];
    return events
      .filter((e) => e.shipmentId === selectedShipment.id)
      .sort((a, b) => b.timestampIso.localeCompare(a.timestampIso));
  }, [events, selectedShipment]);

  const gpsSignal = useMemo(() => {
    if (!selectedShipment) {
      return { isLive: false, ageSeconds: null, reason: 'disabled' as const };
    }
    return evaluateGpsSignal({
      liveGpsEnabled:
        selectedShipment.liveGpsEnabled || gpsTracker.activeShipmentId === selectedShipment.id,
      gpsConsentGranted:
        selectedShipment.gpsConsentGranted || gpsTracker.activeShipmentId === selectedShipment.id,
      lastGpsUpdateAt: gpsTracker.lastSentAtIso || selectedShipment.lastGpsUpdateAt,
      hasCurrentCoords:
        (typeof selectedShipment.currentLat === 'number' &&
          typeof selectedShipment.currentLng === 'number') ||
        gpsTracker.lastCoords !== null,
      staleThresholdSec: DEFAULT_GPS_STALE_THRESHOLD_SEC,
    });
  }, [gpsTracker.activeShipmentId, gpsTracker.lastCoords, gpsTracker.lastSentAtIso, selectedShipment]);

  const liveEta = useMemo(() => {
    if (!selectedShipment) return null;
    const activeCoords =
      gpsTracker.activeShipmentId === selectedShipment.id && gpsTracker.lastCoords
        ? gpsTracker.lastCoords
        : typeof selectedShipment.currentLat === 'number' &&
            typeof selectedShipment.currentLng === 'number'
          ? { lat: selectedShipment.currentLat, lng: selectedShipment.currentLng }
          : null;

    return computeReliableEtaEstimate({
      status: selectedShipment.status,
      liveGpsActive: gpsSignal.isLive,
      lastGpsUpdateAt: gpsTracker.lastSentAtIso || selectedShipment.lastGpsUpdateAt,
      currentLat: activeCoords?.lat,
      currentLng: activeCoords?.lng,
      destinationLat: selectedShipment.destinationLat,
      destinationLng: selectedShipment.destinationLng,
      speedKmh: gpsTracker.lastSpeedKmh ?? selectedShipment.gpsSpeedKmh,
      staleThresholdSec: DEFAULT_GPS_STALE_THRESHOLD_SEC,
    });
  }, [
    gpsSignal.isLive,
    gpsTracker.activeShipmentId,
    gpsTracker.lastCoords,
    gpsTracker.lastSentAtIso,
    gpsTracker.lastSpeedKmh,
    selectedShipment,
  ]);

  const hasMapPoints = Boolean(
    selectedShipment &&
      ((typeof selectedShipment.originLat === 'number' &&
        typeof selectedShipment.originLng === 'number') ||
        (typeof selectedShipment.destinationLat === 'number' &&
          typeof selectedShipment.destinationLng === 'number') ||
        (typeof selectedShipment.currentLat === 'number' &&
          typeof selectedShipment.currentLng === 'number') ||
        (gpsTracker.activeShipmentId === selectedShipment.id && gpsTracker.lastCoords)),
  );

  const selectedWaypoints = useMemo<LatLngPoint[]>(() => {
    if (!selectedShipment) return [];
    const pts: LatLngPoint[] = [];
    if (
      typeof selectedShipment.originLat === 'number' &&
      typeof selectedShipment.originLng === 'number'
    ) {
      pts.push({ lat: selectedShipment.originLat, lng: selectedShipment.originLng });
    }
    const cur =
      gpsTracker.activeShipmentId === selectedShipment.id && gpsTracker.lastCoords
        ? gpsTracker.lastCoords
        : typeof selectedShipment.currentLat === 'number' &&
            typeof selectedShipment.currentLng === 'number'
          ? { lat: selectedShipment.currentLat, lng: selectedShipment.currentLng }
          : null;
    if (cur) pts.push(cur);
    if (
      typeof selectedShipment.destinationLat === 'number' &&
      typeof selectedShipment.destinationLng === 'number'
    ) {
      pts.push({ lat: selectedShipment.destinationLat, lng: selectedShipment.destinationLng });
    }
    return pts;
  }, [selectedShipment, gpsTracker.activeShipmentId, gpsTracker.lastCoords]);

  const { roadResult, routingConfigured } = useRoadRoute(
    selectedWaypoints,
    Boolean(selectedShipment && hasMapPoints && selectedWaypoints.length >= 2),
  );

  const mapRoutes = useMemo<CorridorMapRouteItem[]>(() => {
    if (!selectedShipment || !hasMapPoints) return [];
    const origin =
      typeof selectedShipment.originLat === 'number' &&
      typeof selectedShipment.originLng === 'number'
        ? { lat: selectedShipment.originLat, lng: selectedShipment.originLng }
        : undefined;
    const destination =
      typeof selectedShipment.destinationLat === 'number' &&
      typeof selectedShipment.destinationLng === 'number'
        ? { lat: selectedShipment.destinationLat, lng: selectedShipment.destinationLng }
        : undefined;
    const current =
      gpsTracker.activeShipmentId === selectedShipment.id && gpsTracker.lastCoords
        ? gpsTracker.lastCoords
        : typeof selectedShipment.currentLat === 'number' &&
            typeof selectedShipment.currentLng === 'number'
          ? { lat: selectedShipment.currentLat, lng: selectedShipment.currentLng }
          : undefined;
    const statusMeta = getStatusMeta(selectedShipment.status);
    const directKm = computeDirectCorridorKm({
      origin,
      destination,
      current,
      currentSource: current ? 'shipment' : 'none',
    });

    return [
      {
        id: selectedShipment.id,
        trackingCode: selectedShipment.trackingCode,
        statusLabel: i18n.language === 'sw' ? statusMeta.swLabel : statusMeta.enLabel,
        routeLabel: `${selectedShipment.origin} → ${selectedShipment.destination}`,
        subtitle: selectedShipment.latestLocation,
        metaLine: roadResult
          ? `${roadResult.distanceKm} km (~${roadResult.durationMinutes} min)`
          : directKm !== null
            ? `${directKm} km`
            : undefined,
        color: '#0f766e',
        isSelected: true,
        origin,
        destination,
        current,
        roadGeometry: roadResult?.coordinates,
        gpsBadgeText: gpsSignal.isLive
          ? t('logistics.nx.liveGpsBadge')
          : t('logistics.checkpointLabel'),
      },
    ];
  }, [
    gpsSignal.isLive,
    gpsTracker.activeShipmentId,
    gpsTracker.lastCoords,
    hasMapPoints,
    i18n.language,
    roadResult,
    selectedShipment,
    t,
  ]);

  const handleStartDelivery = async () => {
    if (!selectedShipment || !actorUid) return;
    setActionError(null);
    setActionSuccess(null);

    if (!gpsConsentChecked) {
      setActionError(t('logistics.nx.gpsConsentRequired'));
      return;
    }

    setBusy(true);
    try {
      const gpsStart = await gpsTracker.startTracking(selectedShipment, true);
      if (!gpsStart.ok) {
        setActionError(gpsStart.errorMessage || t('logistics.gpsDenied'));
        return;
      }

      await startAssignedDeliveryAtomic({
        shipment: selectedShipment,
        existingEvents: events,
        linkedAssignments: assignments.filter((a) => a.shipmentId === selectedShipment.id),
        actorUid,
        actorEmail,
        actorName,
        gpsConsentGranted: true,
        latitude: gpsStart.lat,
        longitude: gpsStart.lng,
        accuracyMeters: gpsStart.accuracyMeters,
        speedKmh: gpsStart.speedKmh,
      });

      setActionSuccess(
        `${selectedShipment.trackingCode}: ${t('driverPortal.statusActive')}`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const handleStopGps = async () => {
    if (!selectedShipment) return;
    setActionError(null);
    setBusy(true);
    try {
      await gpsTracker.stopTracking({ shipment: selectedShipment, pauseRemote: true });
      setActionSuccess(t('driverPortal.statusPaused'));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const handleMilestoneTransition = async (nextStatus: NxShipmentStatus) => {
    if (!selectedShipment || !actorUid) return;
    setActionError(null);
    setActionSuccess(null);
    setBusy(true);
    try {
      const meta = getStatusMeta(nextStatus);
      const loc =
        milestoneLocation.trim() || selectedShipment.latestLocation || selectedShipment.origin;
      const desc =
        milestoneNote.trim() ||
        `${i18n.language === 'sw' ? meta.swLabel : meta.enLabel} — ${loc}`;
      await transitionShipmentStatusAtomic({
        shipment: selectedShipment,
        existingEvents: events,
        nextStatus,
        location: loc,
        description: desc,
        source: 'manual',
        actorUid,
        actorName,
      });
      setMilestoneNote('');
      setActionSuccess(`${selectedShipment.trackingCode} → ${meta.enLabel}`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptShipment = async () => {
    if (!selectedShipment || !actorUid) return;
    setActionError(null);
    setActionSuccess(null);
    setBusy(true);
    try {
      await acceptAssignedShipmentAtomic({
        shipment: selectedShipment,
        existingEvents: events,
        linkedAssignments: assignments.filter((a) => a.shipmentId === selectedShipment.id),
        actorUid,
        actorEmail,
        actorName,
      });
      setActionSuccess(`${selectedShipment.trackingCode}: ${t('driverPortal.shipmentAcceptedMsg')}`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const gpsStateBadge = () => {
    const activeForThis =
      selectedShipment && gpsTracker.activeShipmentId === selectedShipment.id;
    const state = activeForThis ? gpsTracker.state : 'idle';

    if (gpsTracker.queuedCount > 0 && !isOnline) {
      return {
        label: t('driverPortal.statusOffline', { count: gpsTracker.queuedCount }),
        cls: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
      };
    }
    if (state === 'active') {
      return {
        label: t('driverPortal.statusActive'),
        cls: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
      };
    }
    if (!activeForThis && selectedShipment?.liveGpsEnabled && !isTerminalShipmentStatus(selectedShipment.status)) {
      return {
        label: t('driverPortal.statusRemoteResume'),
        cls: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
      };
    }
    if (state === 'requesting') {
      return {
        label: t('driverPortal.statusRequesting'),
        cls: 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 border-teal-200 dark:border-teal-800',
      };
    }
    if (state === 'denied') {
      return {
        label: t('driverPortal.statusDenied'),
        cls: 'bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800',
      };
    }
    if (state === 'unavailable') {
      return {
        label: t('driverPortal.statusUnavailable'),
        cls: 'bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800',
      };
    }
    if (state === 'paused') {
      return {
        label: t('driverPortal.statusPaused'),
        cls: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
      };
    }
    return {
      label: t('driverPortal.statusIdle'),
      cls: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
    };
  };

  const badge = gpsStateBadge();
  const isLocalWatchActive = Boolean(
    selectedShipment &&
      gpsTracker.activeShipmentId === selectedShipment.id &&
      !isTerminalShipmentStatus(selectedShipment.status),
  );
  const isRemoteTrackingMarked = Boolean(
    selectedShipment &&
      selectedShipment.liveGpsEnabled &&
      !isTerminalShipmentStatus(selectedShipment.status),
  );
  const canAcceptSelected = Boolean(
    selectedShipment &&
      ['shipment_created', 'awaiting_pickup', 'pending', 'package_received', 'processing', 'at_origin_warehouse'].includes(
        selectedShipment.status,
      ),
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {standalone && (
        <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 sticky top-0 z-30">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-teal-600 text-white flex items-center justify-center font-display font-bold text-sm shrink-0">
                N
              </div>
              <div className="min-w-0">
                <span className="font-display font-bold text-sm tracking-tight block truncate">
                  NEXORA DRIVER
                </span>
                <span className="text-[11px] text-slate-500 truncate block">{actorEmail}</span>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="hidden sm:flex items-center">
                <PWAInstallButton compact />
              </div>
              <ConnectionStatusBadge compact />
              <button
                type="button"
                onClick={() => void changeLanguage(language === 'sw' ? 'en' : 'sw')}
                className="inline-flex items-center gap-1 px-2.5 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>{language === 'sw' ? 'EN' : 'SW'}</span>
              </button>
              <Link
                to="/onboarding"
                className="hidden sm:inline-flex items-center px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {t('driverPortal.switchToBusinessSetup')}
              </Link>
              <button
                type="button"
                onClick={() => void logout()}
                className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-rose-200 dark:border-rose-900 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('common.signOut')}</span>
              </button>
            </div>
          </div>
        </header>
      )}

      <div
        className={`flex-1 w-full mx-auto space-y-5 ${
          standalone ? 'max-w-5xl px-4 sm:px-6 py-5' : ''
        }`}
      >
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight flex items-center gap-2">
              <Truck className="w-5 h-5 text-teal-600" />
              <span>{t('driverPortal.title')}</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {t('driverPortal.subtitle')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {gpsTracker.queuedCount > 0 && (
              <button
                type="button"
                onClick={() => void gpsTracker.flushQueue()}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t('driverPortal.retrySyncBtn', { count: gpsTracker.queuedCount })}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setQrScanOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <QrCode className="w-4 h-4 text-teal-600" />
              <span>{t('driverPortal.scanLookupBtn')}</span>
            </button>
          </div>
        </div>

        {!isOnline && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>{t('offline.lastVerifiedGpsNotice')}</span>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="px-2.5 min-h-[32px] rounded-lg bg-amber-900/10 dark:bg-amber-900/40 font-semibold whitespace-nowrap shrink-0"
            >
              {t('offline.viewQueueBtn')}
            </button>
          </div>
        )}

        {/* Filter & Search Bar */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-1 gap-1 bg-slate-50 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => setViewFilter('active')}
              className={`px-3.5 min-h-[38px] rounded-md text-xs font-semibold transition-colors ${
                viewFilter === 'active'
                  ? 'bg-slate-900 dark:bg-teal-600 text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('driverPortal.tabActive')} (
              {assignedShipments.filter((s) => !isTerminalShipmentStatus(s.status)).length})
            </button>
            <button
              type="button"
              onClick={() => setViewFilter('completed')}
              className={`px-3.5 min-h-[38px] rounded-md text-xs font-semibold transition-colors ${
                viewFilter === 'completed'
                  ? 'bg-slate-900 dark:bg-teal-600 text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('driverPortal.tabCompleted')} (
              {assignedShipments.filter((s) => isTerminalShipmentStatus(s.status)).length})
            </button>
          </div>

          <div className="relative flex-1 sm:max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('driverPortal.searchPlaceholder')}
              className="w-full ps-9 pe-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          </div>
        </div>

        {loading ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500">
            {t('common.loading')}
          </div>
        ) : filteredShipments.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-2">
            <Package className="w-10 h-10 text-slate-400 mx-auto" />
            <h2 className="text-base font-display font-bold">{t('driverPortal.noShipmentsTitle')}</h2>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {t('driverPortal.noShipmentsBody', { email: actorEmail || actorName })}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Assigned Shipments List */}
            <div className="lg:col-span-5 space-y-2.5">
              {filteredShipments.map((s) => {
                const stMeta = getStatusMeta(s.status);
                const stLabel = i18n.language === 'sw' ? stMeta.swLabel : stMeta.enLabel;
                const isSelected = selectedShipment?.id === s.id;
                const isLive = gpsTracker.activeShipmentId === s.id || s.liveGpsEnabled;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedShipmentId(s.id)}
                    className={`w-full text-start p-4 rounded-xl border transition-colors ${
                      isSelected
                        ? 'bg-teal-50/70 dark:bg-teal-950/40 border-teal-600 dark:border-teal-500'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                        {s.trackingCode}
                      </span>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                        {stLabel}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-1 truncate">
                      {s.origin} → {s.destination}
                    </p>
                    <div className="flex items-center justify-between gap-2 mt-1.5 text-[11px] text-slate-500">
                      <span className="truncate">{s.cargoDescription}</span>
                      {isLive && !isTerminalShipmentStatus(s.status) && (
                        <span className="inline-flex items-center gap-1 font-mono text-emerald-600 shrink-0">
                          <Radio className="w-3 h-3 animate-pulse" />
                          LIVE
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Delivery Action & GPS Telemetry Panel */}
            {selectedShipment && (
              <div className="lg:col-span-7 space-y-4">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3.5">
                    <div>
                      <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                        {t('driverPortal.routeCorridor')}
                      </span>
                      <h2 className="font-mono text-lg font-bold mt-0.5">
                        {selectedShipment.trackingCode}
                      </h2>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        {selectedShipment.origin} → {selectedShipment.destination} ·{' '}
                        {selectedShipment.cargoDescription} ({selectedShipment.weightKg} kg)
                      </p>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${badge.cls}`}
                    >
                      <Radio className="w-3 h-3" />
                      <span>{badge.label}</span>
                    </span>
                  </div>

                  {(actionError || gpsTracker.errorMessage) && (
                    <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{actionError || gpsTracker.errorMessage}</span>
                    </div>
                  )}

                  {actionSuccess && (
                    <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{actionSuccess}</span>
                    </div>
                  )}

                  {/* Telemetry Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <span className="text-[11px] text-slate-500 block">
                        {t('trackPublic.lastGpsUpdateLabel')}
                      </span>
                      <span className="font-mono-tabular font-semibold mt-0.5 block">
                        {(gpsTracker.lastSentAtIso || selectedShipment.lastGpsUpdateAt)
                          ? (gpsTracker.lastSentAtIso || selectedShipment.lastGpsUpdateAt || '')
                              .slice(0, 19)
                              .replace('T', ' ')
                          : '—'}
                      </span>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <span className="text-[11px] text-slate-500 block">
                        {t('logistics.nx.gpsAccuracyLabel')} / {t('logistics.nx.gpsSpeedLabel')}
                      </span>
                      <span className="font-mono-tabular font-semibold mt-0.5 block">
                        {gpsTracker.lastAccuracyMeters ?? selectedShipment.gpsAccuracyMeters ?? '—'}m ·{' '}
                        {gpsTracker.lastSpeedKmh ?? selectedShipment.gpsSpeedKmh ?? '—'} km/h
                      </span>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 col-span-2 sm:col-span-1">
                      <span className="text-[11px] text-slate-500 block">
                        {t('logistics.nx.etaPreviewLabel')}
                      </span>
                      <span className="font-mono-tabular font-semibold mt-0.5 block">
                        {liveEta?.available
                          ? `~${liveEta.durationMinutes} min (${liveEta.remainingKm} km)`
                          : '—'}
                      </span>
                    </div>
                  </div>

                  {!isTerminalShipmentStatus(selectedShipment.status) && (
                    <>
                      {/* Explicit Smartphone GPS Consent & Interval */}
                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                        <label className="flex items-start gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={gpsConsentChecked}
                            onChange={(e) => setGpsConsentChecked(e.target.checked)}
                            className="mt-0.5 w-4 h-4 rounded border-slate-300 text-teal-600"
                          />
                          <span className="text-slate-700 dark:text-slate-300 leading-relaxed">
                            <ShieldCheck className="w-3.5 h-3.5 inline text-teal-600 me-1" />
                            {t('driverPortal.gpsConsentCheckbox')}
                          </span>
                        </label>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/80 dark:border-slate-800">
                          <span className="text-[11px] font-medium text-slate-500">
                            {t('logistics.nx.gpsIntervalLabel')}:
                          </span>
                          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                            {([30, 60, 180] as const).map((sec) => (
                              <button
                                key={sec}
                                type="button"
                                onClick={() => setGpsIntervalSec(sec)}
                                className={`px-2.5 py-1 rounded text-[11px] font-mono font-semibold ${
                                  gpsIntervalSec === sec
                                    ? 'bg-slate-900 dark:bg-teal-600 text-white'
                                    : 'text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {sec}s
                              </button>
                            ))}
                          </div>
                        </div>

                        <p className="text-[11px] text-slate-500 leading-snug">
                          {t('driverPortal.browserGpsNotice')}
                        </p>
                      </div>

                      {/* Primary Driver Controls (44px+ touch targets) */}
                      <div className="flex flex-col gap-2.5">
                        {canAcceptSelected && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAcceptShipment()}
                            className="inline-flex items-center justify-center gap-2 px-4 min-h-[46px] rounded-xl border border-teal-600 text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/30 text-sm font-semibold disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>{busy ? '...' : t('driverPortal.acceptShipmentBtn')}</span>
                          </button>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {!isLocalWatchActive ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleStartDelivery()}
                              className="inline-flex items-center justify-center gap-2 px-4 min-h-[48px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-50"
                            >
                              <Play className="w-4 h-4" />
                              <span>
                                {busy
                                  ? '...'
                                  : isRemoteTrackingMarked
                                    ? t('driverPortal.resumeGpsWatchBtn')
                                    : t('driverPortal.startDeliveryBtn')}
                              </span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleStopGps()}
                              className="inline-flex items-center justify-center gap-2 px-4 min-h-[48px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold disabled:opacity-50"
                            >
                              <PauseCircle className="w-4 h-4" />
                              <span>{t('driverPortal.stopGpsBtn')}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setPodShipment(selectedShipment)}
                            className="inline-flex items-center justify-center gap-2 px-4 min-h-[48px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold disabled:opacity-50"
                          >
                            <PackageCheck className="w-4 h-4" />
                            <span>{t('driverPortal.completePodBtn')}</span>
                          </button>
                        </div>

                        {!isLocalWatchActive && isRemoteTrackingMarked && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleStopGps()}
                            className="inline-flex items-center justify-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 text-xs font-medium hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50"
                          >
                            <PauseCircle className="w-3.5 h-3.5" />
                            <span>{t('driverPortal.pauseRemoteGpsBtn')}</span>
                          </button>
                        )}
                      </div>

                      {/* Quick Checkpoint Milestone Controls */}
                      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          {t('driverPortal.milestonesHeading')}
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={milestoneLocation}
                            onChange={(e) => setMilestoneLocation(e.target.value)}
                            placeholder={t('logistics.nx.checkpointLocation')}
                            className="px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                          />
                          <input
                            type="text"
                            value={milestoneNote}
                            onChange={(e) => setMilestoneNote(e.target.value)}
                            placeholder={t('logistics.nx.eventNotes')}
                            className="px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                          />
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {(
                            [
                              { status: 'in_transit', label: t('driverPortal.markInTransit') },
                              { status: 'arrived_at_facility', label: t('driverPortal.markArrivedHub') },
                              { status: 'out_for_delivery', label: t('driverPortal.markOutForDelivery') },
                              { status: 'delayed', label: t('driverPortal.markDelayed') },
                              { status: 'delivery_attempt_failed', label: t('driverPortal.markAttemptFailed') },
                            ] as const
                          ).map((btn) => (
                            <button
                              key={btn.status}
                              type="button"
                              disabled={busy}
                              onClick={() => void handleMilestoneTransition(btn.status)}
                              className="px-3.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium disabled:opacity-50"
                            >
                              {btn.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* Live Route Map if coordinates exist */}
                {hasMapPoints && (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                      <span className="font-display font-bold flex items-center gap-1.5">
                        <Navigation className="w-3.5 h-3.5 text-teal-600" />
                        <span>{t('trackPublic.routeMapLabel')}</span>
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        © OpenStreetMap contributors
                      </span>
                    </div>
                    <div className="h-[260px] w-full bg-slate-100 dark:bg-slate-950">
                      <Suspense
                        fallback={
                          <div className="w-full h-full flex items-center justify-center text-xs text-slate-500">
                            {t('common.loading')}
                          </div>
                        }
                      >
                        <LeafletRouteCanvas
                          routes={mapRoutes}
                          defaultCenter={
                            gpsTracker.lastCoords ||
                            (typeof selectedShipment.currentLat === 'number' &&
                            typeof selectedShipment.currentLng === 'number'
                              ? {
                                  lat: selectedShipment.currentLat,
                                  lng: selectedShipment.currentLng,
                                }
                              : { lat: -6.7924, lng: 39.2083 })
                          }
                          defaultZoom={7}
                          selectedId={selectedShipment.id}
                          interactive
                          className="w-full h-full z-0"
                        />
                      </Suspense>
                    </div>
                    <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
                      <span>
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
                      <span>© OpenStreetMap contributors</span>
                    </div>
                  </div>
                )}

                {/* Shipment Event History */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" />
                    <span>
                      {t('logistics.nx.historyTimelineHeading')} ({selectedEvents.length})
                    </span>
                  </h3>
                  {selectedEvents.length === 0 ? (
                    <p className="text-xs text-slate-500">{t('logistics.nx.noEventsYet')}</p>
                  ) : (
                    <div className="space-y-2.5 border-s-2 border-slate-200 dark:border-slate-800 ms-2 ps-4">
                      {selectedEvents.slice(0, 12).map((ev) => {
                        const evMeta = getStatusMeta(ev.status);
                        const evLabel = i18n.language === 'sw' ? evMeta.swLabel : evMeta.enLabel;
                        return (
                          <div key={ev.id} className="relative text-xs space-y-0.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-teal-600 absolute -start-[21px] top-1 ring-2 ring-white dark:ring-slate-900" />
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {evLabel}
                              </span>
                              <span className="font-mono text-[11px] text-slate-400">
                                {ev.timestampIso.slice(0, 16).replace('T', ' ')}
                              </span>
                            </div>
                            <p className="text-slate-600 dark:text-slate-300">{ev.description}</p>
                            <p className="text-[11px] text-slate-400 flex items-center gap-1">
                              <MapPin className="w-3 h-3" />
                              <span>{ev.location}</span>
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Proof of Delivery Completion Modal (automatically halts GPS watcher) */}
      {podShipment && (
        <ProofOfDeliveryModal
          shipment={podShipment}
          busy={busy}
          onClose={() => setPodShipment(null)}
          onSubmit={async (payload) => {
            if (!actorUid) return;
            setBusy(true);
            setActionError(null);
            try {
              await gpsTracker.stopTracking();
              await completeProofOfDeliveryAtomic({
                shipment: podShipment,
                existingEvents: events,
                linkedAssignments: assignments.filter((a) => a.shipmentId === podShipment.id),
                confirmedByName: payload.confirmedByName,
                location: payload.location,
                notes: payload.notes,
                signatureDataUrl: payload.signatureDataUrl,
                photoDataUrl: payload.photoDataUrl,
                photoConsentGranted: payload.photoConsentGranted,
                actorUid,
                actorName,
              });
              setPodShipment(null);
              setActionSuccess(`${podShipment.trackingCode}: Delivered`);
            } catch (err) {
              setActionError(err instanceof Error ? err.message : t('common.errorOccurred'));
            } finally {
              setBusy(false);
            }
          }}
        />
      )}

      {/* QR Code Scanner Lookup for Assigned Shipments */}
      <QrCodeLookupModal
        isOpen={qrScanOpen}
        onClose={() => setQrScanOpen(false)}
        onCodeDetected={(code) => {
          const matched = assignedShipments.find(
            (s) => s.trackingCode.trim().toUpperCase() === code.trim().toUpperCase(),
          );
          if (matched) {
            setSelectedShipmentId(matched.id);
            setViewFilter(isTerminalShipmentStatus(matched.status) ? 'completed' : 'active');
            setActionError(null);
          } else {
            setActionError(t('logistics.nx.scanNotOwned', { code }));
          }
        }}
      />
      {standalone && <OfflineSyncDrawer />}
    </div>
  );
}
