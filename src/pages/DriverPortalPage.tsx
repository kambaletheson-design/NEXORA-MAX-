import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  LogOut,
  MapPin,
  Navigation,
  Package,
  PackageCheck,
  PauseCircle,
  Play,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldOff,
  Truck,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import { useOffline } from '../contexts/OfflineContext';
import { ConnectionStatusBadge } from '../components/offline/ConnectionStatusBadge';
import { OfflineSyncDrawer } from '../components/offline/OfflineSyncDrawer';
import { PWAInstallButton } from '../components/offline/PWAInstallButton';
import { HeaderLanguageToggle } from '../components/layout/HeaderLanguageToggle';
import { NexoraLogoMark } from '../components/layout/NexoraLogo';
import {
  acceptAssignedShipmentAtomic,
  completeProofOfDeliveryAtomic,
  createTrackedShipmentAtomic,
  type DriverConsentNotification,
  markDriverNotificationResponded,
  respondToDriverGpsConsentAtomic,
  startAssignedDeliveryAtomic,
  subscribeDriverAssignedShipments,
  subscribeDriverAssignments,
  subscribeDriverConsentNotifications,
  subscribeDriverShipmentEvents,
  transitionShipmentStatusAtomic,
} from '../services/nexoraTrackService';
import {
  deriveTrackingDisplayStatus,
  getDriverConsentLocaleCopy,
  getTrackingDisplayStatusLabel,
  isDriverConsentRequestExpired,
  MANUAL_PROGRESS_MILESTONES,
  resolveEffectiveDriverConsentStatus,
} from '../../shared/driverGpsConsent';
import { useDriverLiveGps } from '../lib/driverGpsTracker';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import {
  computeReliableEtaEstimate,
  DEFAULT_GPS_STALE_THRESHOLD_SEC,
  deriveVehicleOperationalStatus,
  evaluateGpsSignal,
  getLocalizedStatusLabel,
  getStatusMeta,
  isTerminalShipmentStatus,
} from '../../shared/nexoraTrackEngine';
import { resolveStandaloneBusinessId } from '../../shared/entryHub';
import {
  buildNexoraConnectUrl,
  resolveShipmentChatPeer,
} from '../../shared/messagingEngine';
import { NexoraConnectButton, NexoraConnectIcon } from '../components/messaging/NexoraConnectButton';
import { ProofOfDeliveryModal } from '../components/logistics/ProofOfDeliveryModal';
import { QrCodeLookupModal } from '../components/logistics/ShipmentQrTools';
import { ModuleHeader, StatusBadge } from '../components/ui/ModuleChrome';
import { getModuleTheme } from '../lib/moduleTheme';
import {
  GoogleLiveTrackMap,
  type ComputedGoogleRouteInfo,
  type LiveMapItem,
} from '../components/logistics/GoogleLiveTrackMap';
import {
  endVehicleTripAtomic,
  startVehicleTripAtomic,
  subscribeDriverTrips,
} from '../services/fleetManagementService';
import {
  revokeTrackingAccessApi,
  sendDriverHeartbeatApi,
} from '../services/gpsGatewayService';
import { formatUtcToLocalTimestamp } from '../../shared/personalTrackingEngine';
import type {
  DeliveryAssignment,
  NxShipmentStatus,
  Shipment,
  ShipmentEvent,
  VehicleTrip,
} from '../types/domain';

interface DriverPortalPageProps {
  standalone?: boolean;
}

export function DriverPortalPage({ standalone = false }: DriverPortalPageProps) {
  const { t, i18n } = useTranslation();
  const trackingTheme = getModuleTheme('tracking');
  const {
    user,
    profile,
    activeBusiness,
    fcmTokens,
    notificationPreferences,
    messagingUnreadCount,
    logout,
    changeLanguage,
    language,
    isOnline,
  } = useAuth();
  const { setDrawerOpen } = useOffline();

  const [searchParams, setSearchParams] = useSearchParams();
  const consentCardRef = useRef<HTMLDivElement | null>(null);
  const [assignedShipments, setAssignedShipments] = useState<Shipment[]>([]);
  const [assignments, setAssignments] = useState<DeliveryAssignment[]>([]);
  const [driverNotifications, setDriverNotifications] = useState<DriverConsentNotification[]>([]);
  const [driverTrips, setDriverTrips] = useState<VehicleTrip[]>([]);
  const [events, setEvents] = useState<ShipmentEvent[]>([]);
  const [driverRouteHistory, setDriverRouteHistory] = useState<
    Array<{ lat: number; lng: number; timestampUtc?: string }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [highlightConsentCard, setHighlightConsentCard] = useState(false);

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
  const [googleRouteInfo, setGoogleRouteInfo] = useState<ComputedGoogleRouteInfo | null>(null);

  const [qrScanOpen, setQrScanOpen] = useState(false);
  const [podShipment, setPodShipment] = useState<Shipment | null>(null);
  const [createCargoOpen, setCreateCargoOpen] = useState(false);
  const [cargoFormError, setCargoFormError] = useState<string | null>(null);
  const [cargoForm, setCargoForm] = useState(() => ({
    cargoDescription: '',
    origin: '',
    destination: '',
    weightKg: '10',
    deliveryFee: '0',
    scheduledDate: new Date().toISOString().slice(0, 10),
    estimatedDeliveryDate: '',
    recipientName: '',
    recipientPhone: '',
    gpsConsentGranted: false,
  }));
  const [copiedCode, setCopiedCode] = useState(false);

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
    const u4 = subscribeDriverTrips(actorUid, actorEmail, setDriverTrips);
    const u5 = subscribeDriverConsentNotifications(actorUid, actorEmail, setDriverNotifications);

    const timeout = window.setTimeout(() => setLoading(false), 1200);
    return () => {
      window.clearTimeout(timeout);
      u1();
      u2();
      u3();
      u4();
      u5();
    };
  }, [actorUid, actorEmail]);

  // Deep-link handler: tapping a driver push/in-app notification opens the exact shipment consent screen
  const deepLinkShipmentParam = searchParams.get('shipment') || '';
  const deepLinkTrackParam = searchParams.get('track') || '';
  const deepLinkConsentParam = searchParams.get('consent') === '1';

  useEffect(() => {
    if ((!deepLinkShipmentParam && !deepLinkTrackParam) || assignedShipments.length === 0) return;
    const target = assignedShipments.find(
      (s) =>
        (deepLinkShipmentParam && s.id === deepLinkShipmentParam) ||
        (deepLinkTrackParam &&
          s.trackingCode.trim().toUpperCase() === deepLinkTrackParam.trim().toUpperCase()),
    );
    if (!target) return;
    setSelectedShipmentId(target.id);
    setViewFilter(isTerminalShipmentStatus(target.status) ? 'completed' : 'active');
    if (deepLinkConsentParam) {
      setHighlightConsentCard(true);
      window.setTimeout(() => {
        consentCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 180);
      window.setTimeout(() => setHighlightConsentCard(false), 4500);
    }
  }, [deepLinkShipmentParam, deepLinkTrackParam, deepLinkConsentParam, assignedShipments]);

  const gpsTracker = useDriverLiveGps({
    actorUid,
    actorName,
    shipments: assignedShipments,
    existingEvents: events,
    trips: driverTrips,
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

  // Real-time travelled route trail for the driver's selected shipment (only when consented)
  useEffect(() => {
    const sh = selectedShipment;
    if (!actorUid || !sh?.id || !sh.businessId || !sh.gpsConsentGranted) {
      setDriverRouteHistory([]);
      return;
    }
    const emailLower = actorEmail.toLowerCase();
    const isOwner = sh.ownerId === actorUid;
    const isDriverByUid = sh.assignedDriverUid === actorUid;
    const isDriverByEmail = Boolean(emailLower && sh.assignedDriverEmail?.toLowerCase() === emailLower);
    if (!isOwner && !isDriverByUid && !isDriverByEmail) {
      setDriverRouteHistory([]);
      return;
    }

    const constraints = [
      where('businessId', '==', sh.businessId),
      where('shipmentId', '==', sh.id),
    ];
    if (isOwner) {
      constraints.push(where('ownerId', '==', actorUid));
    } else if (isDriverByUid) {
      constraints.push(where('assignedDriverUid', '==', actorUid));
    } else {
      constraints.push(where('assignedDriverEmail', '==', emailLower));
    }

    const q = query(collection(db, 'delivery_tracking_logs'), ...constraints, limit(150));
    return onSnapshot(
      q,
      (snap) => {
        const pts: Array<{ lat: number; lng: number; timestampUtc?: string }> = [];
        snap.docs.forEach((d) => {
          const log = d.data() as {
            consentGranted?: boolean;
            latitude?: number;
            longitude?: number;
            consentTimestamp?: string;
          };
          if (
            log.consentGranted === true &&
            typeof log.latitude === 'number' &&
            typeof log.longitude === 'number' &&
            Number.isFinite(log.latitude) &&
            Number.isFinite(log.longitude) &&
            !(Math.abs(log.latitude) < 0.0001 && Math.abs(log.longitude) < 0.0001)
          ) {
            pts.push({
              lat: log.latitude,
              lng: log.longitude,
              timestampUtc: log.consentTimestamp || '',
            });
          }
        });
        pts.sort((a, b) => (a.timestampUtc || '').localeCompare(b.timestampUtc || ''));
        setDriverRouteHistory(pts);
      },
      () => {
        setDriverRouteHistory([]);
      },
    );
  }, [
    actorUid,
    actorEmail,
    selectedShipment?.id,
    selectedShipment?.businessId,
    selectedShipment?.ownerId,
    selectedShipment?.assignedDriverUid,
    selectedShipment?.assignedDriverEmail,
    selectedShipment?.gpsConsentGranted,
  ]);

  // Forward verified heartbeat ping to backend gateway during active consented driver watch
  useEffect(() => {
    if (
      !selectedShipment ||
      gpsTracker.activeShipmentId !== selectedShipment.id ||
      !gpsTracker.lastCoords ||
      !gpsTracker.lastSentAtIso ||
      !selectedShipment.gpsConsentGranted ||
      !isOnline
    ) {
      return;
    }
    const matchedTrip = driverTrips.find(
      (tr) =>
        tr.status === 'active' &&
        (tr.id === selectedShipment.tripId || tr.shipmentIds.includes(selectedShipment.id)),
    );
    void sendDriverHeartbeatApi({
      businessId: selectedShipment.businessId,
      shipmentId: selectedShipment.id,
      vehicleId: matchedTrip?.vehicleId,
      tripId: matchedTrip?.id || selectedShipment.tripId,
      lat: gpsTracker.lastCoords.lat,
      lng: gpsTracker.lastCoords.lng,
      speedKmh: gpsTracker.lastSpeedKmh ?? undefined,
      accuracyMeters: gpsTracker.lastAccuracyMeters ?? undefined,
      gpsConsentGranted: true,
    }).catch((err) => {
      console.warn('Driver heartbeat telemetry warning:', err);
    });
  }, [
    selectedShipment,
    gpsTracker.activeShipmentId,
    gpsTracker.lastCoords,
    gpsTracker.lastSentAtIso,
    gpsTracker.lastSpeedKmh,
    gpsTracker.lastAccuracyMeters,
    driverTrips,
    isOnline,
  ]);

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

  const mapItems = useMemo<LiveMapItem[]>(() => {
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
    const opStatus = deriveVehicleOperationalStatus({
      shipmentStatus: selectedShipment.status,
      liveGpsEnabled:
        selectedShipment.liveGpsEnabled || gpsTracker.activeShipmentId === selectedShipment.id,
      gpsConsentGranted:
        selectedShipment.gpsConsentGranted || gpsTracker.activeShipmentId === selectedShipment.id,
      lastGpsUpdateAt: gpsTracker.lastSentAtIso || selectedShipment.lastGpsUpdateAt,
      hasCurrentCoords: Boolean(current),
      speedKmh: gpsTracker.lastSpeedKmh ?? selectedShipment.gpsSpeedKmh,
    });

    return [
      {
        id: selectedShipment.id,
        trackingCode: selectedShipment.trackingCode,
        statusLabel: getLocalizedStatusLabel(statusMeta, i18n.language),
        operationalStatus: opStatus,
        routeLabel: `${selectedShipment.origin} → ${selectedShipment.destination}`,
        subtitle: selectedShipment.latestLocation,
        vehicleReg: selectedShipment.vehicleReg,
        speedKmh: gpsTracker.lastSpeedKmh ?? selectedShipment.gpsSpeedKmh,
        accuracyMeters: gpsTracker.lastAccuracyMeters ?? selectedShipment.gpsAccuracyMeters,
        lastUpdatedAt: gpsTracker.lastSentAtIso || selectedShipment.lastGpsUpdateAt,
        gpsBadgeText: gpsSignal.isLive
          ? t('logistics.nx.liveGpsBadge')
          : t('logistics.checkpointLabel'),
        isSelected: true,
        origin,
        destination,
        current,
      },
    ];
  }, [
    gpsSignal.isLive,
    gpsTracker.activeShipmentId,
    gpsTracker.lastAccuracyMeters,
    gpsTracker.lastCoords,
    gpsTracker.lastSentAtIso,
    gpsTracker.lastSpeedKmh,
    hasMapPoints,
    i18n.language,
    selectedShipment,
    t,
  ]);

  const handleStartDelivery = async () => {
    if (!selectedShipment || !actorUid) return;
    setActionError(null);
    setActionSuccess(null);

    if (resolveEffectiveDriverConsentStatus(selectedShipment) !== 'accepted') {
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

      const matchedTrip = driverTrips.find(
        (tr) =>
          (tr.status === 'active' || tr.status === 'scheduled') &&
          (tr.id === selectedShipment.tripId || tr.shipmentIds.includes(selectedShipment.id)),
      );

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
        tripId: matchedTrip?.id || selectedShipment.tripId,
        vehicleId: matchedTrip?.vehicleId,
      });

      setActionSuccess(
        `${selectedShipment.trackingCode}: ${t('driverPortal.statusActive')}`,
      );
    } catch (err) {
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStartTrip = async (trip: VehicleTrip) => {
    if (!actorUid) return;
    setActionError(null);
    setActionSuccess(null);
    setBusy(true);
    try {
      const linkedShipment = assignedShipments.find(
        (s) =>
          !isTerminalShipmentStatus(s.status) &&
          (s.tripId === trip.id || trip.shipmentIds.includes(s.id)),
      );
      const hasExplicitConsent = Boolean(
        linkedShipment && resolveEffectiveDriverConsentStatus(linkedShipment) === 'accepted',
      );

      let lat: number | undefined;
      let lng: number | undefined;
      let speedKmh: number | undefined;
      let accuracyMeters: number | undefined;
      // NEVER collect GPS coordinates before explicit driver consent
      if (hasExplicitConsent && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        try {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: true,
              timeout: 8000,
              maximumAge: 10000,
            });
          });
          lat = Number(pos.coords.latitude.toFixed(6));
          lng = Number(pos.coords.longitude.toFixed(6));
          accuracyMeters = Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : undefined;
          if (typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed) && pos.coords.speed >= 0) {
            speedKmh = Math.round(pos.coords.speed * 3.6 * 10) / 10;
          }
        } catch {
          // Proceed without GPS if browser location is unavailable or denied
        }
      }

      await startVehicleTripAtomic({
        trip,
        actorUid,
        gpsConsentGranted: hasExplicitConsent,
        latitude: lat,
        longitude: lng,
        speedKmh,
        accuracyMeters,
      });

      if (linkedShipment) {
        setSelectedShipmentId(linkedShipment.id);
        if (hasExplicitConsent) {
          setGpsConsentChecked(true);
          await gpsTracker.startTracking(linkedShipment, true);
        } else {
          setGpsConsentChecked(false);
        }
      }

      setActionSuccess(t('driverPortal.tripStartedToast', { code: trip.tripCode }));
    } catch (err) {
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleEndTrip = async (trip: VehicleTrip) => {
    if (!actorUid) return;
    setActionError(null);
    setActionSuccess(null);
    setBusy(true);
    try {
      const linkedShipment = assignedShipments.find(
        (s) => s.tripId === trip.id || trip.shipmentIds.includes(s.id),
      );
      if (linkedShipment && gpsTracker.activeShipmentId === linkedShipment.id) {
        await gpsTracker.stopTracking({ shipment: linkedShipment, pauseRemote: true });
      }
      await endVehicleTripAtomic({
        trip,
        actorUid,
      });
      setActionSuccess(t('driverPortal.tripEndedToast', { code: trip.tripCode }));
    } catch (err) {
      setActionError(getFriendlyErrorMessage(err));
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
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleConsentDecision = async (decision: 'accepted' | 'declined' | 'revoked') => {
    if (!selectedShipment || !actorUid) return;
    setActionError(null);
    setActionSuccess(null);
    setBusy(true);
    try {
      if (decision !== 'accepted') {
        await gpsTracker.stopTracking({
          shipment: selectedShipment,
          pauseRemote: false,
          revokeConsent: true,
        });
      }
      await respondToDriverGpsConsentAtomic({
        shipment: selectedShipment,
        existingEvents: events,
        decision,
        actorUid,
        actorEmail,
        actorName,
      });
      const matchingNotifs = driverNotifications.filter(
        (n) => n.shipmentId === selectedShipment.id && (!n.respondedStatus || decision === 'revoked'),
      );
      await Promise.all(
        matchingNotifs.map((n) => markDriverNotificationResponded(n.id, decision)),
      );
      if (decision === 'revoked') {
        await revokeTrackingAccessApi({
          businessId: selectedShipment.businessId,
          shipmentId: selectedShipment.id,
          trackingCode: selectedShipment.trackingCode,
          revokeDriverConsent: true,
          reason: 'driver_revoked_consent',
        }).catch(() => null);
      }
      setGpsConsentChecked(decision === 'accepted');
      if (decision === 'accepted') {
        const gpsStart = await gpsTracker.startTracking(
          {
            ...selectedShipment,
            driverConsentStatus: 'accepted',
            gpsConsentGranted: true,
          },
          true,
        );
        if (!gpsStart.ok && gpsStart.errorMessage) {
          setActionError(gpsStart.errorMessage);
        } else {
          setActionSuccess(
            `${selectedShipment.trackingCode}: ${t('driverPortal.statusActive')}`,
          );
        }
      } else if (decision === 'declined') {
        setActionSuccess(getDriverConsentLocaleCopy(i18n.language).manualModeNotice);
      } else {
        setActionSuccess(t('driverPortal.gpsConsentRevokedToast'));
      }
    } catch (err) {
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeGpsConsent = async () => {
    await handleConsentDecision('revoked');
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
      const localizedMetaLabel = getLocalizedStatusLabel(meta, i18n.language);
      const desc =
        milestoneNote.trim() || `${localizedMetaLabel} — ${loc}`;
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
      setActionSuccess(`${selectedShipment.trackingCode} → ${localizedMetaLabel}`);
    } catch (err) {
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateStandaloneCargo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorUid) return;
    const desc = cargoForm.cargoDescription.trim();
    const origin = cargoForm.origin.trim();
    const destination = cargoForm.destination.trim();
    const weightKg = Number(cargoForm.weightKg);
    const deliveryFee = Number(cargoForm.deliveryFee || 0);

    if (desc.length < 2 || origin.length < 2 || destination.length < 2 || !(weightKg > 0)) {
      setCargoFormError(t('driverPortal.createCargoValidation'));
      return;
    }

    setCargoFormError(null);
    setActionError(null);
    setActionSuccess(null);
    setBusy(true);
    try {
      const workspaceId = resolveStandaloneBusinessId(activeBusiness?.id, actorUid);
      const ownerId = activeBusiness?.ownerId || actorUid;
      const res = await createTrackedShipmentAtomic({
        businessId: workspaceId,
        ownerId,
        actorUid,
        actorName,
        existingShipments: assignedShipments,
        cargoDescription: desc,
        weightKg,
        origin,
        destination,
        deliveryFee: Number.isFinite(deliveryFee) && deliveryFee >= 0 ? deliveryFee : 0,
        scheduledDate: cargoForm.scheduledDate || new Date().toISOString().slice(0, 10),
        estimatedDeliveryDate: cargoForm.estimatedDeliveryDate.trim() || undefined,
        recipientName: cargoForm.recipientName.trim() || undefined,
        recipientPhone: cargoForm.recipientPhone.trim() || undefined,
        driverName: actorName,
        assignedDriverUid: actorUid,
        assignedDriverEmail: actorEmail || undefined,
        gpsConsentGranted: cargoForm.gpsConsentGranted,
        liveGpsEnabled: false,
        publishPublicTracking: true,
        notifyCtx: {
          language,
          notificationPreferences,
          fcmTokens,
        },
      });
      setSelectedShipmentId(res.shipmentId);
      setViewFilter('active');
      setCreateCargoOpen(false);
      setCargoForm({
        cargoDescription: '',
        origin: '',
        destination: '',
        weightKg: '10',
        deliveryFee: '0',
        scheduledDate: new Date().toISOString().slice(0, 10),
        estimatedDeliveryDate: '',
        recipientName: '',
        recipientPhone: '',
        gpsConsentGranted: false,
      });
      setActionSuccess(t('driverPortal.createCargoSuccess', { code: res.trackingCode }));
    } catch (err) {
      setCargoFormError(getFriendlyErrorMessage(err));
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
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const selectedConsentNotification = useMemo(() => {
    if (!selectedShipment) return null;
    return (
      driverNotifications.find(
        (n) => n.shipmentId === selectedShipment.id && n.category === 'driver_gps_consent_request',
      ) || null
    );
  }, [driverNotifications, selectedShipment]);

  const pendingDriverNotifications = useMemo(() => {
    return driverNotifications.filter((n) => {
      if (n.respondedStatus) return false;
      const sh = assignedShipments.find((s) => s.id === n.shipmentId);
      if (!sh || isTerminalShipmentStatus(sh.status)) return false;
      return resolveEffectiveDriverConsentStatus(sh) === 'pending';
    });
  }, [driverNotifications, assignedShipments]);

  const selectedConsentExpired = useMemo(() => {
    if (!selectedShipment) return false;
    if (resolveEffectiveDriverConsentStatus(selectedShipment) !== 'pending') return false;
    if (selectedConsentNotification?.expiresAtIso) {
      const expMs = Date.parse(selectedConsentNotification.expiresAtIso);
      if (!Number.isNaN(expMs) && Date.now() > expMs) return true;
    }
    const rawRequestedAt =
      typeof selectedShipment.updatedAt === 'string'
        ? selectedShipment.updatedAt
        : typeof selectedShipment.createdAtIso === 'string'
          ? selectedShipment.createdAtIso
          : typeof selectedShipment.createdAt === 'string'
            ? selectedShipment.createdAt
            : null;
    return isDriverConsentRequestExpired(rawRequestedAt);
  }, [selectedShipment, selectedConsentNotification]);

  const gpsStateBadge = () => {
    if (!selectedShipment) {
      return {
        label: t('driverPortal.statusIdle'),
        cls: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
      };
    }
    const activeForThis = gpsTracker.activeShipmentId === selectedShipment.id;
    if (gpsTracker.queuedCount > 0 && !isOnline && activeForThis) {
      return {
        label: t('driverPortal.statusOffline', { count: gpsTracker.queuedCount }),
        cls: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
      };
    }
    const hasCoords =
      (typeof selectedShipment.currentLat === 'number' &&
        typeof selectedShipment.currentLng === 'number') ||
      (activeForThis && gpsTracker.lastCoords !== null);
    const derived = deriveTrackingDisplayStatus({
      shipmentStatus: selectedShipment.status,
      driverConsentStatus: selectedShipment.driverConsentStatus,
      gpsConsentGranted: selectedShipment.gpsConsentGranted,
      liveGpsEnabled: selectedShipment.liveGpsEnabled || activeForThis,
      trackingSessionStatus: selectedShipment.trackingSessionStatus,
      hasAssignedDriver: Boolean(selectedShipment.assignedDriverUid || selectedShipment.assignedDriverEmail),
      consentRequestSent: Boolean(selectedConsentNotification),
      consentRequestExpired: selectedConsentExpired,
      browserPermissionState: gpsTracker.browserPermissionState,
      localTrackerState: activeForThis ? gpsTracker.state : 'idle',
      isGpsSignalFresh: gpsSignal.isLive,
      hasCurrentCoords: hasCoords,
      lastGpsUpdateAt: gpsTracker.lastSentAtIso || selectedShipment.lastGpsUpdateAt,
    });
    const info = getTrackingDisplayStatusLabel(derived, i18n.language);
    const toneCls =
      info.tone === 'success'
        ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
        : info.tone === 'warning'
          ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
          : info.tone === 'danger'
            ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800'
            : info.tone === 'info'
              ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 border-teal-200 dark:border-teal-800'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700';
    return { label: info.label, cls: toneCls };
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
    <div className="min-h-screen overflow-x-clip bg-[#F1F5F9] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {standalone && (
        <header className="border-b border-slate-200/90 dark:border-slate-800/90 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md sticky top-0 z-30 shadow-[0_1px_2px_rgba(16,27,53,0.04)]">
          <div aria-hidden="true" className={`h-1 w-full ${trackingTheme.topBarClass}`} />
          <div className="max-w-5xl mx-auto px-2.5 min-[360px]:px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <NexoraLogoMark className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />
              <div className="min-w-0">
                <span className="font-display font-bold text-xs sm:text-sm tracking-tight block truncate text-[#101B35] dark:text-white">
                  NEXORA <span className="text-[#079B87] dark:text-teal-400">TRACK</span>
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate block">{actorEmail}</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <div className="hidden xl:flex items-center">
                <PWAInstallButton compact />
              </div>
              <div className="hidden sm:flex items-center">
                <ConnectionStatusBadge compact />
              </div>
              <div className="flex items-center">
                <HeaderLanguageToggle
                  language={language}
                  onSelect={(code) => void changeLanguage(code)}
                  ariaLabel={t('common.language')}
                />
              </div>
              <NexoraConnectButton
                to={buildNexoraConnectUrl({
                  from: 'driver',
                  shipment: selectedShipment?.trackingCode,
                  shipmentId: selectedShipment?.id,
                  route: selectedShipment
                    ? `${selectedShipment.origin} -> ${selectedShipment.destination}`
                    : undefined,
                  cargo: selectedShipment?.cargoDescription,
                  businessId: selectedShipment?.businessId,
                  status: selectedShipment?.status,
                })}
                unreadCount={messagingUnreadCount}
                compactOnMobile
                ariaLabel={t('nexoraConnect.openAria')}
              />
              <Link
                to="/hub"
                className="inline-flex items-center px-2.5 sm:px-3 h-9 sm:h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {t('serviceHub.backToHubBtn')}
              </Link>
              <Link
                to="/onboarding"
                className="hidden lg:inline-flex items-center px-3 h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {t('driverPortal.switchToBusinessSetup')}
              </Link>
              <button
                type="button"
                onClick={() => void logout()}
                aria-label={t('common.signOut')}
                className="inline-flex items-center justify-center gap-1.5 w-9 sm:w-auto sm:px-3 h-9 sm:h-10 rounded-xl border border-rose-200 dark:border-rose-900 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0"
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
        <ModuleHeader
          module="tracking"
          icon={Truck}
          title={t('driverPortal.title')}
          subtitle={t('driverPortal.subtitle')}
          badge={
            <StatusBadge tone="warning">
              {assignedShipments.filter((s) => !isTerminalShipmentStatus(s.status)).length} {t('driverPortal.tabActive')}
            </StatusBadge>
          }
          actions={
            <>
              {!standalone && (
                <NexoraConnectButton
                  to={buildNexoraConnectUrl({
                    from: 'driver',
                    shipment: selectedShipment?.trackingCode,
                    shipmentId: selectedShipment?.id,
                    route: selectedShipment
                      ? `${selectedShipment.origin} -> ${selectedShipment.destination}`
                      : undefined,
                    cargo: selectedShipment?.cargoDescription,
                    businessId: selectedShipment?.businessId,
                    status: selectedShipment?.status,
                  })}
                  unreadCount={messagingUnreadCount}
                  ariaLabel={t('nexoraConnect.openAria')}
                />
              )}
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
                onClick={() => setCreateCargoOpen(true)}
                className={`inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl text-xs font-semibold ${trackingTheme.primaryBtn}`}
              >
                <Plus className="w-4 h-4" />
                <span>{t('driverPortal.createCargoBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => setQrScanOpen(true)}
                className={`inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl border text-xs font-semibold ${trackingTheme.softBtn}`}
              >
                <QrCode className="w-4 h-4" />
                <span>{t('driverPortal.scanLookupBtn')}</span>
              </button>
            </>
          }
        />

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

        {/* Pending Driver GPS Consent Requests Banner */}
        {pendingDriverNotifications.length > 0 && (
          <div className="bg-teal-50 dark:bg-teal-950/40 border border-teal-300 dark:border-teal-800 rounded-xl p-3.5 space-y-2 text-xs">
            <div className="flex items-center gap-2 font-bold text-teal-900 dark:text-teal-200">
              <Bell className="w-4 h-4 text-teal-600 shrink-0" />
              <span>
                {getDriverConsentLocaleCopy(i18n.language).requestSentLabel} ({pendingDriverNotifications.length})
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {pendingDriverNotifications.slice(0, 4).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    setSelectedShipmentId(n.shipmentId);
                    setViewFilter('active');
                    setSearchParams({ shipment: n.shipmentId, consent: '1' }, { replace: true });
                    setHighlightConsentCard(true);
                    window.setTimeout(() => {
                      consentCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }, 120);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-white dark:bg-slate-900 border border-teal-300 dark:border-teal-700 font-medium text-teal-900 dark:text-teal-100 hover:bg-teal-100/60 dark:hover:bg-teal-900/40"
                >
                  <span className="font-mono font-bold">{n.trackingCode}</span>
                  <span className="text-slate-500">· {n.ownerBusinessName || n.route}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Assigned Vehicle Trips Strip */}
        {driverTrips.length > 0 && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-[#079B87]" />
                <span>{t('driverPortal.assignedTripsTitle')} ({driverTrips.filter((tr) => tr.status !== 'completed' && tr.status !== 'cancelled').length})</span>
              </h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {driverTrips.slice(0, 6).map((trip) => (
                <div
                  key={trip.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                        {trip.tripCode}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono text-[10px]">
                        {trip.vehicleReg}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                          trip.status === 'active'
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                            : trip.status === 'completed'
                              ? 'bg-teal-100 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300'
                              : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {trip.status}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 truncate mt-0.5">
                      {trip.origin} → {trip.destination}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {trip.status === 'scheduled' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleStartTrip(trip)}
                        className="inline-flex items-center gap-1 px-3 min-h-[38px] rounded-lg bg-[#079B87] hover:opacity-90 text-white font-semibold disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{t('driverPortal.startTripAction')}</span>
                      </button>
                    )}
                    {trip.status === 'active' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleEndTrip(trip)}
                        className="inline-flex items-center gap-1 px-3 min-h-[38px] rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-50"
                      >
                        <PauseCircle className="w-3.5 h-3.5" />
                        <span>{t('driverPortal.endTripAction')}</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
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
                  ? trackingTheme.activeTab
                  : 'text-slate-600 dark:text-slate-300 hover:bg-amber-50/70 dark:hover:bg-slate-800'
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
                  ? trackingTheme.activeTab
                  : 'text-slate-600 dark:text-slate-300 hover:bg-amber-50/70 dark:hover:bg-slate-800'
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
                const stLabel = getLocalizedStatusLabel(stMeta, i18n.language);
                const isSelected = selectedShipment?.id === s.id;
                const rowGps = evaluateGpsSignal({
                  liveGpsEnabled: s.liveGpsEnabled || gpsTracker.activeShipmentId === s.id,
                  gpsConsentGranted: s.gpsConsentGranted || gpsTracker.activeShipmentId === s.id,
                  lastGpsUpdateAt:
                    gpsTracker.activeShipmentId === s.id && gpsTracker.lastSentAtIso
                      ? gpsTracker.lastSentAtIso
                      : s.lastGpsUpdateAt,
                  hasCurrentCoords:
                    (typeof s.currentLat === 'number' && typeof s.currentLng === 'number') ||
                    (gpsTracker.activeShipmentId === s.id && gpsTracker.lastCoords !== null),
                  staleThresholdSec: DEFAULT_GPS_STALE_THRESHOLD_SEC,
                });
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedShipmentId(s.id)}
                    className={`w-full text-start p-4 rounded-xl border transition-colors ${
                      isSelected
                        ? 'bg-amber-50/75 dark:bg-amber-950/35 border-[#F59E0B] dark:border-amber-500'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-amber-300 dark:hover:border-amber-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-bold text-[#101B35] dark:text-slate-100">
                        {s.trackingCode}
                      </span>
                      <StatusBadge tone="warning">
                        {stLabel}
                      </StatusBadge>
                    </div>
                    <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-1 truncate">
                      {s.origin} → {s.destination}
                    </p>
                    <div className="flex items-center justify-between gap-2 mt-1.5 text-[11px] text-slate-500">
                      <span className="truncate">{s.cargoDescription}</span>
                      {rowGps.isLive && !isTerminalShipmentStatus(s.status) && (
                        <span className="inline-flex items-center gap-1 font-mono text-emerald-700 dark:text-emerald-400 font-semibold shrink-0">
                          <Radio className="w-3 h-3" />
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
                      <div className="flex flex-wrap items-center gap-2 mt-0.5">
                        <h2 className="font-mono text-lg font-bold">
                          {selectedShipment.trackingCode}
                        </h2>
                        <button
                          type="button"
                          onClick={() => {
                            const url = `${window.location.origin}/track/${encodeURIComponent(selectedShipment.trackingCode)}`;
                            void navigator.clipboard?.writeText(url);
                            setCopiedCode(true);
                            window.setTimeout(() => setCopiedCode(false), 1800);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{copiedCode ? t('common.copied') : t('driverPortal.copyTrackLinkBtn')}</span>
                        </button>
                        <Link
                          to={`/track/${encodeURIComponent(selectedShipment.trackingCode)}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-amber-200 dark:border-amber-800 text-[11px] font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>{t('driverPortal.publicViewBtn')}</span>
                        </Link>
                        <Link
                          to={buildNexoraConnectUrl({
                            from: 'driver',
                            chat:
                              resolveShipmentChatPeer({
                                currentUid: actorUid,
                                ownerId: selectedShipment.ownerId,
                                createdBy: selectedShipment.createdBy,
                                assignedDriverUid: selectedShipment.assignedDriverUid,
                              }) || undefined,
                            shipment: selectedShipment.trackingCode,
                            shipmentId: selectedShipment.id,
                            route: `${selectedShipment.origin} -> ${selectedShipment.destination}`,
                            cargo: selectedShipment.cargoDescription,
                            businessId: selectedShipment.businessId,
                            status: selectedShipment.status,
                          })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-[11px] font-semibold text-[#066B5D] dark:text-teal-300 hover:bg-teal-100/80 dark:hover:bg-teal-950/70"
                        >
                          <NexoraConnectIcon className="w-3.5 h-3.5" />
                          <span>{t('nexoraConnect.messageCargoOwnerBtn')}</span>
                        </Link>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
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
                        {t('trackPublic.lastUpdatedLabel')}
                      </span>
                      <span className="font-mono-tabular font-semibold mt-0.5 block">
                        {(gpsTracker.lastSentAtIso || selectedShipment.lastGpsUpdateAt)
                          ? formatUtcToLocalTimestamp(
                              gpsTracker.lastSentAtIso || selectedShipment.lastGpsUpdateAt,
                              i18n.language,
                            )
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

                  {!isTerminalShipmentStatus(selectedShipment.status) && (() => {
                    const consentCopy = getDriverConsentLocaleCopy(i18n.language);
                    const effectiveConsent = resolveEffectiveDriverConsentStatus(selectedShipment);
                    const langKey = (String(i18n.language || 'sw').toLowerCase().slice(0, 2) === 'en'
                      ? 'en'
                      : String(i18n.language || 'sw').toLowerCase().slice(0, 2) === 'fr'
                        ? 'fr'
                        : 'sw') as 'sw' | 'en' | 'fr';

                    return (
                    <>
                      {/* Driver GPS Consent & Privacy Card */}
                      <div
                        ref={consentCardRef}
                        className={`p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border space-y-3 text-xs transition-all ${
                          highlightConsentCard
                            ? 'border-teal-500 ring-2 ring-teal-500/40'
                            : 'border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-display font-bold text-sm text-[#101B35] dark:text-white">
                            <ShieldCheck className="w-4 h-4 text-teal-600 shrink-0" />
                            <span>{consentCopy.title}</span>
                          </span>
                          <StatusBadge
                            tone={
                              effectiveConsent === 'accepted'
                                ? 'success'
                                : effectiveConsent === 'pending'
                                  ? 'warning'
                                  : 'danger'
                            }
                          >
                            {effectiveConsent.toUpperCase()}
                          </StatusBadge>
                        </div>

                        <p className="text-slate-700 dark:text-slate-200 leading-relaxed text-[13px]">
                          {consentCopy.message}
                        </p>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 space-y-0.5">
                            <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                              {consentCopy.ownerLabel}
                            </p>
                            <p className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {selectedConsentNotification?.ownerBusinessName ||
                                selectedShipment.senderName ||
                                activeBusiness?.name ||
                                selectedShipment.trackingCode}
                            </p>
                          </div>
                          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 space-y-0.5">
                            <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                              {consentCopy.reasonLabel}
                            </p>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                              {selectedConsentNotification?.reason || consentCopy.reasonBody}
                            </p>
                          </div>
                          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 space-y-0.5">
                            <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                              {consentCopy.durationLabel}
                            </p>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                              {selectedConsentNotification?.expectedDuration || consentCopy.durationUntilDelivery}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 space-y-1">
                            <p className="font-semibold text-[11px] text-slate-700 dark:text-slate-200">
                              {consentCopy.whoCanViewTitle}
                            </p>
                            <p className="text-[11px] text-slate-500 leading-snug">
                              {consentCopy.whoCanViewBody}
                            </p>
                          </div>
                          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 space-y-1">
                            <p className="font-semibold text-[11px] text-slate-700 dark:text-slate-200">
                              GPS Permission: <span className="font-mono uppercase">{gpsTracker.browserPermissionState}</span>
                            </p>
                            <p className="text-[11px] text-slate-500 leading-snug">
                              {consentCopy.backgroundLimitNotice}
                            </p>
                            <p className="text-[11px] text-slate-500 leading-snug">
                              {consentCopy.retentionNotice}
                            </p>
                          </div>
                        </div>

                        {selectedConsentExpired && (
                          <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-amber-800 dark:text-amber-300 text-[11px] flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>{consentCopy.requestExpiredNotice}</span>
                          </div>
                        )}

                        {(gpsTracker.browserPermissionState === 'denied' || gpsTracker.state === 'denied') && (
                          <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-amber-800 dark:text-amber-300 text-[11px] flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>
                              {t('logistics.gpsDenied')} {consentCopy.permissionRecoveryNotice} {consentCopy.manualModeNotice}
                            </span>
                          </div>
                        )}

                        {effectiveConsent !== 'accepted' ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConsentDecision('accepted')}
                              className="inline-flex items-center justify-center gap-2 px-4 min-h-[48px] rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs sm:text-sm font-bold tracking-wide disabled:opacity-50"
                            >
                              <ShieldCheck className="w-4 h-4 shrink-0" />
                              <span>{consentCopy.acceptBtn}</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConsentDecision('declined')}
                              className="inline-flex items-center justify-center gap-2 px-4 min-h-[48px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-bold tracking-wide disabled:opacity-50"
                            >
                              <ShieldOff className="w-4 h-4 shrink-0" />
                              <span>{consentCopy.declineBtn}</span>
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/80 dark:border-slate-800">
                            <div className="inline-flex items-center gap-2">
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
                                        ? trackingTheme.activeTab
                                        : 'text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    {sec}s
                                  </button>
                                ))}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConsentDecision('revoked')}
                              className="inline-flex items-center justify-center gap-1.5 px-3 min-h-[38px] rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
                            >
                              <ShieldOff className="w-3.5 h-3.5" />
                              <span>{consentCopy.stopBtn}</span>
                            </button>
                          </div>
                        )}

                        {effectiveConsent !== 'accepted' && (
                          <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
                            <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                              {consentCopy.manualModeNotice}
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {MANUAL_PROGRESS_MILESTONES.map((ms) => (
                                <button
                                  key={ms.id}
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    if (ms.requiresPod) {
                                      setPodShipment(selectedShipment);
                                    } else {
                                      setMilestoneNote(ms.descriptions[langKey]);
                                      void handleMilestoneTransition(ms.status);
                                    }
                                  }}
                                  className="px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-start text-xs font-medium text-slate-800 dark:text-slate-100 disabled:opacity-50"
                                >
                                  {ms.labels[langKey]}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Primary Driver Controls (44px+ touch targets) */}
                      <div className="flex flex-col gap-2.5">
                        {canAcceptSelected && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAcceptShipment()}
                            className={`inline-flex items-center justify-center gap-2 px-4 min-h-[46px] rounded-xl border text-sm font-semibold disabled:opacity-50 ${trackingTheme.softBtn}`}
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
                              className={`inline-flex items-center justify-center gap-2 px-4 min-h-[48px] rounded-xl text-sm disabled:opacity-50 ${trackingTheme.primaryBtn}`}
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
                        {selectedShipment.gpsConsentGranted && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRevokeGpsConsent()}
                            className="inline-flex items-center justify-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 text-xs font-medium hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50"
                          >
                            <ShieldOff className="w-3.5 h-3.5" />
                            <span>{t('driverPortal.revokeGpsConsentBtn')}</span>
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
                    );
                  })()}
                </div>

                {/* Live Google Route Map if coordinates exist */}
                {hasMapPoints && (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                      <span className="font-display font-bold flex items-center gap-1.5">
                        <Navigation className="w-3.5 h-3.5 text-teal-600" />
                        <span>{t('trackPublic.routeMapLabel')}</span>
                      </span>
                      <span className="font-mono text-[11px] uppercase text-slate-500">
                        {mapItems[0]?.operationalStatus || 'offline'}
                      </span>
                    </div>
                    <div className="h-[280px] w-full bg-slate-100 dark:bg-slate-950">
                      <GoogleLiveTrackMap
                        items={mapItems}
                        selectedId={selectedShipment.id}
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
                        language={i18n.language}
                        routeHistory={driverRouteHistory}
                        onRouteComputed={setGoogleRouteInfo}
                        className="w-full h-full"
                      />
                    </div>
                    <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {googleRouteInfo
                          ? t('logistics.nx.roadRouteSummary', {
                              km: googleRouteInfo.distanceKm,
                              min: googleRouteInfo.durationMinutes,
                              provider: 'Google Maps',
                            })
                          : t('logistics.nx.markersOnlyNotice')}
                      </span>
                      <span>{selectedShipment.origin} → {selectedShipment.destination}</span>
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
                        const evLabel = getLocalizedStatusLabel(evMeta, i18n.language);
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
              setActionError(getFriendlyErrorMessage(err));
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
      {/* Standalone / Transporter Cargo Registration Modal */}
      {createCargoOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-cargo-title"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <h2 id="create-cargo-title" className="text-base font-display font-bold">
                {t('driverPortal.createCargoModalTitle')}
              </h2>
              <button
                type="button"
                onClick={() => setCreateCargoOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateStandaloneCargo} className="p-5 space-y-3.5 text-xs">
              {cargoFormError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300">
                  {cargoFormError}
                </div>
              )}
              <div>
                <label className="block font-semibold mb-1">{t('logistics.cargo')}</label>
                <input
                  type="text"
                  required
                  value={cargoForm.cargoDescription}
                  onChange={(e) => setCargoForm((f) => ({ ...f, cargoDescription: e.target.value }))}
                  placeholder={t('driverPortal.cargoDescPlaceholder')}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{t('logistics.origin')}</label>
                  <input
                    type="text"
                    required
                    value={cargoForm.origin}
                    onChange={(e) => setCargoForm((f) => ({ ...f, origin: e.target.value }))}
                    placeholder="Dar es Salaam"
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{t('logistics.destination')}</label>
                  <input
                    type="text"
                    required
                    value={cargoForm.destination}
                    onChange={(e) => setCargoForm((f) => ({ ...f, destination: e.target.value }))}
                    placeholder="Arusha"
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{t('logistics.weightKg')}</label>
                  <input
                    type="number"
                    min="0.1"
                    step="0.1"
                    required
                    value={cargoForm.weightKg}
                    onChange={(e) => setCargoForm((f) => ({ ...f, weightKg: e.target.value }))}
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{t('logistics.deliveryFee')}</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={cargoForm.deliveryFee}
                    onChange={(e) => setCargoForm((f) => ({ ...f, deliveryFee: e.target.value }))}
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{t('driverPortal.scheduledDateLabel')}</label>
                  <input
                    type="date"
                    required
                    value={cargoForm.scheduledDate}
                    onChange={(e) => setCargoForm((f) => ({ ...f, scheduledDate: e.target.value }))}
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{t('driverPortal.estimatedDeliveryLabel')}</label>
                  <input
                    type="date"
                    value={cargoForm.estimatedDeliveryDate}
                    onChange={(e) =>
                      setCargoForm((f) => ({ ...f, estimatedDeliveryDate: e.target.value }))
                    }
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{t('driverPortal.recipientNameLabel')}</label>
                  <input
                    type="text"
                    value={cargoForm.recipientName}
                    onChange={(e) => setCargoForm((f) => ({ ...f, recipientName: e.target.value }))}
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{t('driverPortal.recipientPhoneLabel')}</label>
                  <input
                    type="tel"
                    value={cargoForm.recipientPhone}
                    onChange={(e) => setCargoForm((f) => ({ ...f, recipientPhone: e.target.value }))}
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
              <label className="flex items-start gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cargoForm.gpsConsentGranted}
                  onChange={(e) =>
                    setCargoForm((f) => ({ ...f, gpsConsentGranted: e.target.checked }))
                  }
                  className="mt-0.5 w-4 h-4 rounded border-slate-300 text-teal-600"
                />
                <span className="text-slate-600 dark:text-slate-300">
                  {t('driverPortal.gpsConsentCheckbox')}
                </span>
              </label>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setCreateCargoOpen(false)}
                  className="px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className={`px-5 min-h-[42px] rounded-xl font-semibold disabled:opacity-50 ${trackingTheme.primaryBtn}`}
                >
                  {busy ? '...' : t('driverPortal.saveCargoBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {standalone && <OfflineSyncDrawer />}
    </div>
  );
}
