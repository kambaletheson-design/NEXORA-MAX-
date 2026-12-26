import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Compass,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Navigation,
  Radio,
  Search,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Square,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ModuleHeader } from '../components/ui/ModuleChrome';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import { GoogleLiveTrackMap, type LiveMapItem } from '../components/logistics/GoogleLiveTrackMap';
import {
  subscribeGeofences,
  subscribeGpsDevices,
  subscribeGpsProviders,
  subscribeSecurityAuditLogs,
} from '../services/gpsGatewayService';
import {
  cancelOutgoingLocationRequest,
  detectClientGpsSource,
  publishNearbyLiveLocation,
  respondToLocationShareRequest,
  revokeViewerFromNearbySharing,
  saveNearbyVisibilitySettings,
  sendLocationShareRequest,
  stopNearbySharingImmediately,
  subscribeAuthorizedNearbyLiveLocations,
  subscribeIncomingShareRequests,
  subscribeMyNearbyPresence,
  subscribeOptedInNearbyUsers,
  subscribeOutgoingShareRequests,
} from '../services/nearbyService';
import {
  NEARBY_SEARCH_RADII,
  buildExternalNavigationUrl,
  canExposeExactNearbyLocation,
  coarsenLocationPoint,
  computeCompassBearing,
  computeNearbyDistanceKm,
  estimateTravelTimeMinutes,
  filterNearbyDirectoryByRadius,
  formatDistanceBand,
  formatEtaLabel,
  isNearbySignalFresh,
  sanitizeAreaLabel,
  validateNearbyGpsFix,
  type GpsFixValidationResult,
  type LocationShareRequestRecord,
  type NearbyLiveLocationRecord,
  type NearbyPresenceRecord,
  type NearbySearchRadiusKm,
} from '../../shared/nearbyEngine';
import type {
  GeofenceZone,
  GpsDevice,
  GpsProvider,
  SecurityAuditLogRecord,
} from '../types/domain';

const GpsDeviceGatewayPanel = lazy(() =>
  import('../components/logistics/GpsDeviceGatewayPanel').then((m) => ({
    default: m.GpsDeviceGatewayPanel,
  })),
);

type NearbyTab = 'map' | 'discover' | 'sharing' | 'devices';
type TravelMode = 'driving' | 'motorcycle' | 'walking';

interface LocalGpsFix {
  lat: number;
  lng: number;
  accuracyMeters: number;
  speedKmh: number;
  headingDeg: number;
  timestampMs: number;
  timestampIso: string;
}

function formatTimeShort(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function NearbyNavigationPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    profile,
    activeBusiness,
    vehicles,
    isAdmin,
    isActiveBusinessOwner,
    activeBusinessPermissions,
  } = useAuth();

  const myUid = user?.uid || '';
  const myDisplayName =
    (profile?.displayName || user?.displayName || user?.email?.split('@')[0] || 'NEXORA User').trim().slice(0, 80);

  const [tab, setTab] = useState<NearbyTab>('map');
  const [travelMode, setTravelMode] = useState<TravelMode>('driving');
  const [selectedMapId, setSelectedMapId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [radiusKm, setRadiusKm] = useState<NearbySearchRadiusKm>(() => {
    try {
      const saved = window.localStorage.getItem('nx_nearby_radius_km');
      if (saved === '1') return 1;
      if (saved === '5') return 5;
      if (saved === '10') return 10;
      if (saved === '25') return 25;
      if (saved === '50') return 50;
    } catch {
      // ignore storage errors
    }
    return 'all';
  });

  const handleSelectRadius = useCallback((next: NearbySearchRadiusKm) => {
    setRadiusKm(next);
    try {
      window.localStorage.setItem('nx_nearby_radius_km', String(next));
    } catch {
      // ignore storage errors
    }
  }, []);

  // Firestore real-time state
  const [myPresence, setMyPresence] = useState<NearbyPresenceRecord | null>(null);
  const [optedInUsers, setOptedInUsers] = useState<NearbyPresenceRecord[]>([]);
  const [authorizedLocations, setAuthorizedLocations] = useState<NearbyLiveLocationRecord[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<LocationShareRequestRecord[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<LocationShareRequestRecord[]>([]);
  const [hasLiveDoc, setHasLiveDoc] = useState(false);

  // Real GPS hardware gateway state (reused from NEXORA TRACK)
  const [gpsProviders, setGpsProviders] = useState<GpsProvider[]>([]);
  const [gpsDevices, setGpsDevices] = useState<GpsDevice[]>([]);
  const [geofences, setGeofences] = useState<GeofenceZone[]>([]);
  const [securityAuditLogs, setSecurityAuditLogs] = useState<SecurityAuditLogRecord[]>([]);

  // Visibility form state
  const [visibilityEnabled, setVisibilityEnabled] = useState(false);
  const [consentGranted, setConsentGranted] = useState(false);
  const [areaInput, setAreaInput] = useState('');
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [confirmStopAllOpen, setConfirmStopAllOpen] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  // Request note inline dialog state
  const [requestTarget, setRequestTarget] = useState<NearbyPresenceRecord | null>(null);
  const [requestNote, setRequestNote] = useState('');

  // Genuine device Geolocation state
  const [myGpsActive, setMyGpsActive] = useState(false);
  const [broadcastingLive, setBroadcastingLive] = useState(false);
  const [myFix, setMyFix] = useState<LocalGpsFix | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [spoofAlert, setSpoofAlert] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const lastValidFixRef = useRef<{ lat: number; lng: number; timestampMs: number } | null>(null);
  const broadcastingRef = useRef(false);
  const lastPublishMsRef = useRef(0);
  const approvedViewersRef = useRef<string[]>([]);

  useEffect(() => {
    broadcastingRef.current = broadcastingLive;
  }, [broadcastingLive]);

  const lastCoarseCellRef = useRef<string | null>(null);

  useEffect(() => {
    if (!myUid || !myFix) return;
    if (!myPresence?.visibilityEnabled || !myPresence?.consentGranted) return;
    const coarse = coarsenLocationPoint(myFix);
    if (!coarse) return;
    const key = `${coarse.coarseLat},${coarse.coarseLng}`;
    const currentKey =
      typeof myPresence.coarseLat === 'number' && typeof myPresence.coarseLng === 'number'
        ? `${myPresence.coarseLat},${myPresence.coarseLng}`
        : null;
    if (key === currentKey || key === lastCoarseCellRef.current) return;
    lastCoarseCellRef.current = key;
    void saveNearbyVisibilitySettings({
      ownerUid: myUid,
      displayName: myDisplayName,
      visibilityEnabled: true,
      consentGranted: true,
      areaLabel: myPresence.areaLabel || areaInput,
      coarseLocation: coarse,
      existingApprovedUids: myPresence.approvedViewerUids || [],
      gpsSource: detectClientGpsSource(),
    }).catch(() => {
      lastCoarseCellRef.current = null;
    });
  }, [myUid, myFix, myPresence, myDisplayName, areaInput]);

  useEffect(() => {
    approvedViewersRef.current = myPresence?.approvedViewerUids || [];
  }, [myPresence?.approvedViewerUids]);

  // Sync form controls from Firestore presence record on first load / change
  useEffect(() => {
    if (!myPresence) return;
    setVisibilityEnabled(Boolean(myPresence.visibilityEnabled));
    setConsentGranted(Boolean(myPresence.consentGranted));
    setAreaInput(myPresence.areaLabel || '');
  }, [myPresence?.ownerUid, myPresence?.updatedAtIso]);

  // Subscribe to real Firestore nearby collections
  useEffect(() => {
    if (!myUid) return;
    setDataError(null);
    const onErr = () => setDataError(t('nearby.errors.loadFailed'));
    const u1 = subscribeMyNearbyPresence(myUid, setMyPresence, onErr);
    const u2 = subscribeOptedInNearbyUsers(myUid, setOptedInUsers, onErr);
    const u3 = subscribeAuthorizedNearbyLiveLocations(myUid, setAuthorizedLocations, onErr);
    const u4 = subscribeIncomingShareRequests(myUid, setIncomingRequests, onErr);
    const u5 = subscribeOutgoingShareRequests(myUid, setOutgoingRequests, onErr);
    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
    };
  }, [myUid, t]);

  // Subscribe to real external GPS device gateway records for the active workspace
  useEffect(() => {
    if (!activeBusiness?.id) {
      setGpsProviders([]);
      setGpsDevices([]);
      setGeofences([]);
      setSecurityAuditLogs([]);
      return;
    }
    const u1 = subscribeGpsProviders(activeBusiness.id, setGpsProviders);
    const u2 = subscribeGpsDevices(activeBusiness.id, setGpsDevices);
    const u3 = subscribeGeofences(activeBusiness.id, setGeofences);
    const u4 = subscribeSecurityAuditLogs(activeBusiness.id, setSecurityAuditLogs);
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, [activeBusiness?.id]);

  // Auto-clear transient toast message
  useEffect(() => {
    if (!statusMessage) return;
    const timer = window.setTimeout(() => setStatusMessage(null), 4000);
    return () => window.clearTimeout(timer);
  }, [statusMessage]);

  const stopGpsWatch = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    watchIdRef.current = null;
    setMyGpsActive(false);
  }, []);

  useEffect(() => () => stopGpsWatch(), [stopGpsWatch]);

  const formatValidationReason = useCallback(
    (reason: GpsFixValidationResult['reason']): string => {
      switch (reason) {
        case 'invalid_coords':
          return t('nearby.errors.invalid_coords');
        case 'null_island':
          return t('nearby.errors.null_island');
        case 'low_accuracy':
          return t('nearby.errors.low_accuracy');
        case 'stale_timestamp':
          return t('nearby.errors.stale_timestamp');
        case 'future_timestamp':
          return t('nearby.errors.future_timestamp');
        case 'implausible_speed':
          return t('nearby.errors.implausible_speed');
        case 'teleport_jump':
          return t('nearby.errors.teleport_jump');
        case 'suspicious_zero_accuracy':
          return t('nearby.errors.suspicious_zero_accuracy');
        default:
          return t('nearby.errors.invalid_coords');
      }
    },
    [t],
  );

  const startGpsWatch = useCallback(
    (alsoBroadcast: boolean) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setGpsError(t('nearby.errors.unsupported'));
        return;
      }
      setGpsError(null);
      setSpoofAlert(null);
      if (alsoBroadcast) {
        setBroadcastingLive(true);
        broadcastingRef.current = true;
      }

      if (watchIdRef.current !== null) {
        setMyGpsActive(true);
        return;
      }

      setMyGpsActive(true);
      const id = navigator.geolocation.watchPosition(
        async (pos) => {
          const check = validateNearbyGpsFix(
            {
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              accuracyMeters: pos.coords.accuracy,
              timestampMs: pos.timestamp,
              speedMps: pos.coords.speed,
              headingDeg: pos.coords.heading,
            },
            lastValidFixRef.current,
          );

          if (!check.valid) {
            setSpoofAlert(`${t('nearby.sharing.spoofRejectedPrefix')} ${formatValidationReason(check.reason)}`);
            return;
          }

          setSpoofAlert(null);
          setGpsError(null);
          const nowMs = Date.now();
          const fix: LocalGpsFix = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyMeters: Math.round(pos.coords.accuracy),
            speedKmh: check.computedSpeedKmh ?? 0,
            headingDeg:
              typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
                ? Math.round(pos.coords.heading)
                : 0,
            timestampMs: pos.timestamp,
            timestampIso: new Date(pos.timestamp).toISOString(),
          };

          lastValidFixRef.current = { lat: fix.lat, lng: fix.lng, timestampMs: fix.timestampMs };
          setMyFix(fix);

          // Throttle Firestore writes to once every 8 seconds while broadcasting
          if (broadcastingRef.current && myUid && nowMs - lastPublishMsRef.current >= 8000) {
            lastPublishMsRef.current = nowMs;
            try {
              await publishNearbyLiveLocation({
                ownerUid: myUid,
                displayName: myDisplayName,
                lat: fix.lat,
                lng: fix.lng,
                accuracyMeters: fix.accuracyMeters,
                speedKmh: fix.speedKmh,
                headingDeg: fix.headingDeg,
                gpsSource: detectClientGpsSource(),
                approvedViewerUids: approvedViewersRef.current,
                isActive: true,
                spoofCheck: 'ok',
              });
              setHasLiveDoc(true);
            } catch {
              setGpsError(t('nearby.errors.saveFailed'));
            }
          }
        },
        (err) => {
          if (err.code === err.PERMISSION_DENIED) {
            setGpsError(t('nearby.errors.permissionDenied'));
            stopGpsWatch();
            setBroadcastingLive(false);
            broadcastingRef.current = false;
          } else if (err.code === err.POSITION_UNAVAILABLE) {
            setGpsError(t('nearby.errors.positionUnavailable'));
          } else if (err.code === err.TIMEOUT) {
            setGpsError(t('nearby.errors.timeout'));
          }
        },
        {
          enableHighAccuracy: true,
          maximumAge: 5000,
          timeout: 15000,
        },
      );
      watchIdRef.current = id;
    },
    [formatValidationReason, myDisplayName, myUid, stopGpsWatch, t],
  );

  const handleStopLiveBroadcast = async () => {
    setBroadcastingLive(false);
    broadcastingRef.current = false;
    stopGpsWatch();
    if (!myUid || !hasLiveDoc || !myFix) return;
    try {
      await publishNearbyLiveLocation({
        ownerUid: myUid,
        displayName: myDisplayName,
        lat: myFix.lat,
        lng: myFix.lng,
        accuracyMeters: myFix.accuracyMeters,
        speedKmh: 0,
        headingDeg: 0,
        gpsSource: detectClientGpsSource(),
        approvedViewerUids: approvedViewersRef.current,
        isActive: false,
        spoofCheck: 'ok',
      });
      setStatusMessage(t('nearby.sharing.stoppedToast'));
    } catch {
      setGpsError(t('nearby.errors.saveFailed'));
    }
  };

  const handleSaveVisibility = async () => {
    if (!myUid) return;
    setSavingVisibility(true);
    setDataError(null);
    try {
      const safeConsent = visibilityEnabled ? consentGranted : false;
      const enabled = visibilityEnabled && safeConsent;
      const coarseLocation = enabled && myFix ? coarsenLocationPoint(myFix) : null;
      await saveNearbyVisibilitySettings({
        ownerUid: myUid,
        displayName: myDisplayName,
        visibilityEnabled: enabled,
        consentGranted: safeConsent,
        areaLabel: sanitizeAreaLabel(areaInput),
        coarseLocation,
        existingApprovedUids: myPresence?.approvedViewerUids || [],
        gpsSource: detectClientGpsSource(),
      });
      lastCoarseCellRef.current = coarseLocation
        ? `${coarseLocation.coarseLat},${coarseLocation.coarseLng}`
        : null;
      setStatusMessage(
        enabled ? t('nearby.sharing.savedToast') : t('nearby.radius.visibilityOffToast'),
      );
    } catch {
      setDataError(t('nearby.errors.saveFailed'));
    } finally {
      setSavingVisibility(false);
    }
  };

  const handleQuickDisableVisibility = async () => {
    if (!myUid) return;
    setBusyActionId('quick-hide');
    setDataError(null);
    try {
      await stopNearbySharingImmediately({
        ownerUid: myUid,
        displayName: myDisplayName,
        hasLiveDoc,
        revokeAllViewers: false,
        areaLabel: myPresence?.areaLabel || areaInput,
      });
      lastCoarseCellRef.current = null;
      setVisibilityEnabled(false);
      setConsentGranted(false);
      setBroadcastingLive(false);
      broadcastingRef.current = false;
      setStatusMessage(t('nearby.radius.visibilityOffToast'));
    } catch {
      setDataError(t('nearby.errors.saveFailed'));
    } finally {
      setBusyActionId(null);
    }
  };

  const handleStopAllSharing = async () => {
    if (!myUid) return;
    setBusyActionId('stop-all');
    setDataError(null);
    try {
      stopGpsWatch();
      setBroadcastingLive(false);
      broadcastingRef.current = false;
      await stopNearbySharingImmediately({
        ownerUid: myUid,
        displayName: myDisplayName,
        hasLiveDoc,
        revokeAllViewers: true,
        areaLabel: areaInput,
      });
      setVisibilityEnabled(false);
      setConsentGranted(false);
      setConfirmStopAllOpen(false);
      setStatusMessage(t('nearby.sharing.stoppedToast'));
    } catch {
      setDataError(t('nearby.errors.saveFailed'));
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSendRequest = async () => {
    if (!myUid || !requestTarget) return;
    const existing = outgoingRequests.find((r) => r.targetUid === requestTarget.ownerUid);
    setBusyActionId(requestTarget.ownerUid);
    setDataError(null);
    try {
      await sendLocationShareRequest({
        requesterUid: myUid,
        requesterName: myDisplayName,
        targetUid: requestTarget.ownerUid,
        targetName: requestTarget.displayName,
        note: sanitizeAreaLabel(requestNote),
        existingStatus: existing?.status,
      });
      setRequestTarget(null);
      setRequestNote('');
      setStatusMessage(t('nearby.discover.requestSentToast'));
    } catch {
      setDataError(t('nearby.errors.saveFailed'));
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRespondRequest = async (
    req: LocationShareRequestRecord,
    decision: 'accepted' | 'declined' | 'revoked',
  ) => {
    setBusyActionId(req.id);
    setDataError(null);
    try {
      await respondToLocationShareRequest({
        request: req,
        decision,
        myDisplayName,
        hasLiveDoc,
        visibilityEnabled: Boolean(myPresence?.visibilityEnabled),
        consentGranted: Boolean(myPresence?.consentGranted),
        areaLabel: myPresence?.areaLabel || areaInput,
      });
    } catch {
      setDataError(t('nearby.errors.saveFailed'));
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRevokeViewer = async (viewerUid: string) => {
    if (!myUid) return;
    const matchingReq = incomingRequests.find((r) => r.requesterUid === viewerUid);
    setBusyActionId(`revoke-${viewerUid}`);
    setDataError(null);
    try {
      await revokeViewerFromNearbySharing({
        ownerUid: myUid,
        viewerUid,
        hasLiveDoc,
        requestId: matchingReq?.id,
      });
    } catch {
      setDataError(t('nearby.errors.saveFailed'));
    } finally {
      setBusyActionId(null);
    }
  };

  const handleCancelOutgoingRequest = async (reqId: string) => {
    setBusyActionId(reqId);
    setDataError(null);
    try {
      await cancelOutgoingLocationRequest(reqId);
    } catch {
      setDataError(t('nearby.errors.saveFailed'));
    } finally {
      setBusyActionId(null);
    }
  };

  // Double-gated exact live locations — NEVER expose unapproved or spoof-flagged docs
  const safeAuthorizedLocations = useMemo(
    () => authorizedLocations.filter((loc) => canExposeExactNearbyLocation(loc, myUid)),
    [authorizedLocations, myUid],
  );

  // Filtered directory — strictly opt-in users only, filtered by selected radius using approximate grid before acceptance
  const filteredDirectory = useMemo(
    () =>
      filterNearbyDirectoryByRadius({
        users: optedInUsers,
        authorizedLocations: safeAuthorizedLocations,
        viewerUid: myUid,
        viewerOrigin: myFix ? { lat: myFix.lat, lng: myFix.lng } : null,
        radius: radiusKm,
        searchQuery,
      }),
    [optedInUsers, safeAuthorizedLocations, myUid, myFix, radiusKm, searchQuery],
  );

  // Build LiveMapItem[] for GoogleLiveTrackMap (with Leaflet fallback when Maps API key isn't set)
  const mapItems: LiveMapItem[] = useMemo(() => {
    const items: LiveMapItem[] = [];
    if (myFix) {
      items.push({
        id: '__me__',
        trackingCode: t('nearby.map.myPosition'),
        statusLabel: t('nearby.map.freshSignal'),
        operationalStatus: 'moving',
        routeLabel: `±${myFix.accuracyMeters} m`,
        subtitle: `${t('nearby.map.updatedLabel')}: ${formatTimeShort(myFix.timestampIso)}`,
        speedKmh: myFix.speedKmh,
        accuracyMeters: myFix.accuracyMeters,
        lastUpdatedAt: myFix.timestampIso,
        gpsBadgeText: detectClientGpsSource() === 'pwa' ? t('nearby.map.gpsSourcePwa') : t('nearby.map.gpsSourceBrowser'),
        current: { lat: myFix.lat, lng: myFix.lng },
        isSelected: selectedMapId === '__me__' || (!selectedMapId && safeAuthorizedLocations.length === 0),
      });
    }
    for (const loc of safeAuthorizedLocations) {
      const fresh = isNearbySignalFresh(loc.timestampIso);
      const sourceLabel =
        loc.gpsSource === 'device_api'
          ? t('nearby.map.gpsSourceDevice')
          : loc.gpsSource === 'pwa'
            ? t('nearby.map.gpsSourcePwa')
            : t('nearby.map.gpsSourceBrowser');
      items.push({
        id: loc.ownerUid,
        trackingCode: loc.displayName,
        statusLabel: fresh ? t('nearby.map.freshSignal') : t('nearby.map.staleSignal'),
        operationalStatus: fresh ? 'moving' : 'gps_signal_lost',
        routeLabel: myFix ? `${formatDistanceBand(computeNearbyDistanceKm(myFix, loc))}` : sourceLabel,
        subtitle: `${t('nearby.map.accuracyLabel')}: ±${Math.round(loc.accuracyMeters)} m`,
        speedKmh: loc.speedKmh ?? 0,
        accuracyMeters: loc.accuracyMeters,
        lastUpdatedAt: loc.timestampIso,
        gpsBadgeText: sourceLabel,
        origin: myFix ? { lat: myFix.lat, lng: myFix.lng } : undefined,
        destination: { lat: loc.lat, lng: loc.lng },
        current: { lat: loc.lat, lng: loc.lng },
        isSelected: selectedMapId === loc.ownerUid,
      });
    }
    return items;
  }, [myFix, safeAuthorizedLocations, selectedMapId, t]);

  const selectedPeer = useMemo(
    () => safeAuthorizedLocations.find((l) => l.ownerUid === selectedMapId) || safeAuthorizedLocations[0] || null,
    [safeAuthorizedLocations, selectedMapId],
  );

  const selectedPeerMetrics = useMemo(() => {
    if (!selectedPeer || !myFix) return null;
    const distanceKm = computeNearbyDistanceKm(myFix, selectedPeer);
    const bearing = computeCompassBearing(myFix, selectedPeer);
    const etaMinutes = estimateTravelTimeMinutes(distanceKm, travelMode);
    const externalMode = travelMode === 'motorcycle' ? 'two-wheeler' : travelMode;
    return {
      distanceKm,
      distanceLabel: formatDistanceBand(distanceKm),
      bearingLabel: `${bearing.degrees}° ${bearing.cardinal}`,
      etaLabel: formatEtaLabel(etaMinutes),
      navUrl: buildExternalNavigationUrl(selectedPeer, myFix, externalMode),
    };
  }, [selectedPeer, myFix, travelMode]);

  const outgoingByTarget = useMemo(() => {
    const map = new Map<string, LocationShareRequestRecord>();
    for (const r of outgoingRequests) map.set(r.targetUid, r);
    return map;
  }, [outgoingRequests]);

  const incomingPendingCount = useMemo(
    () => incomingRequests.filter((r) => r.status === 'pending').length,
    [incomingRequests],
  );

  const canManageDevices =
    Boolean(activeBusiness?.id) &&
    (isAdmin || isActiveBusinessOwner || Boolean(activeBusinessPermissions?.logistics));

  const renderStatusLabel = (status: LocationShareRequestRecord['status']) => {
    switch (status) {
      case 'accepted':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
            <CheckCircle2 className="w-3 h-3" />
            {t('nearby.discover.statusAccepted')}
          </span>
        );
      case 'pending':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800">
            <Radio className="w-3 h-3" />
            {t('nearby.discover.statusPending')}
          </span>
        );
      case 'declined':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
            <X className="w-3 h-3" />
            {t('nearby.discover.statusDeclined')}
          </span>
        );
      case 'revoked':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800">
            <ShieldAlert className="w-3 h-3" />
            {t('nearby.discover.statusRevoked')}
          </span>
        );
    }
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      <ModuleHeader
        module="tracking"
        icon={Navigation}
        title={t('nearby.title')}
        subtitle={t('nearby.subtitle')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => (myGpsActive ? stopGpsWatch() : startGpsWatch(false))}
              className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl text-xs font-semibold transition-colors ${
                myGpsActive
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white'
              }`}
            >
              <LocateFixed className="w-3.5 h-3.5" />
              <span>{myGpsActive ? t('nearby.map.stopMyGps') : t('nearby.map.startMyGps')}</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/logistics')}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <MapPin className="w-3.5 h-3.5 text-[#079B87]" />
              <span>NEXORA TRACK</span>
            </button>
          </div>
        }
      />

      {/* Privacy Notice Banner */}
      <div className="flex items-start gap-3 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 text-xs text-slate-700 dark:text-slate-300">
        <ShieldCheck className="w-4 h-4 text-[#079B87] shrink-0 mt-0.5" />
        <p className="leading-relaxed">{t('nearby.privacyBanner')}</p>
      </div>

      {/* Feedback Banners */}
      {statusMessage && (
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-xs font-medium text-emerald-800 dark:text-emerald-200">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {statusMessage}
          </span>
          <button type="button" onClick={() => setStatusMessage(null)} className="p-0.5 hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {(gpsError || dataError) && (
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {gpsError || dataError}
          </span>
          <button
            type="button"
            onClick={() => {
              setGpsError(null);
              setDataError(null);
            }}
            className="p-0.5 hover:opacity-75"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {spoofAlert && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-800 dark:text-amber-200">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{spoofAlert}</span>
        </div>
      )}

      {/* 4 Tabs */}
      <div className="flex flex-wrap gap-1 p-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        {(
          [
            { key: 'map', label: t('nearby.tabs.map'), icon: MapIcon, count: safeAuthorizedLocations.length },
            { key: 'discover', label: t('nearby.tabs.discover'), icon: Users, count: filteredDirectory.length },
            { key: 'sharing', label: t('nearby.tabs.sharing'), icon: Shield, count: incomingPendingCount },
            { key: 'devices', label: t('nearby.tabs.devices'), icon: Cpu, count: gpsDevices.length },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#101B35] text-white dark:bg-[#079B87] dark:text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
              {item.count > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono-tabular ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: MAP & NAVIGATE */}
      {tab === 'map' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('nearby.map.title')}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {t('nearby.map.subtitle')}
                </p>
              </div>
              {myFix && (
                <div className="text-[11px] font-mono-tabular text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  <span>
                    ±{myFix.accuracyMeters} m · {formatTimeShort(myFix.timestampIso)}
                  </span>
                </div>
              )}
            </div>

            <div className="h-[380px] sm:h-[440px] w-full relative">
              <GoogleLiveTrackMap
                items={mapItems}
                selectedId={selectedMapId || selectedPeer?.ownerUid || (myFix ? '__me__' : null)}
                onSelectItem={setSelectedMapId}
                defaultCenter={
                  selectedPeer
                    ? { lat: selectedPeer.lat, lng: selectedPeer.lng }
                    : myFix
                      ? { lat: myFix.lat, lng: myFix.lng }
                      : { lat: -6.7924, lng: 39.2083 }
                }
                defaultZoom={selectedPeer || myFix ? 13 : 11}
                language={i18n.language}
                className="h-full w-full"
              />
              {mapItems.length === 0 && (
                <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-6 pointer-events-none">
                  <div className="max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 text-center space-y-2 shadow-lg pointer-events-auto">
                    <Compass className="w-7 h-7 mx-auto text-[#079B87]" />
                    <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                      {t('nearby.map.noAuthorizedUsers')}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {t('nearby.map.noAuthorizedHint')}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Navigation Details Sidebar */}
          <div className="space-y-4">
            {/* Travel Mode & Selected Navigation Card */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Navigation className="w-3.5 h-3.5 text-[#079B87]" />
                  {selectedPeer ? selectedPeer.displayName : t('nearby.map.myPosition')}
                </span>
                {selectedPeer && (
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                      isNearbySignalFresh(selectedPeer.timestampIso)
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                    }`}
                  >
                    {isNearbySignalFresh(selectedPeer.timestampIso)
                      ? t('nearby.map.freshSignal')
                      : t('nearby.map.staleSignal')}
                  </span>
                )}
              </div>

              {selectedPeer ? (
                <>
                  {/* Mode Switch */}
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80">
                    {(
                      [
                        { key: 'driving', label: t('nearby.map.modeDriving') },
                        { key: 'motorcycle', label: t('nearby.map.modeMotorcycle') },
                        { key: 'walking', label: t('nearby.map.modeWalking') },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.key}
                        type="button"
                        onClick={() => setTravelMode(m.key)}
                        className={`py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                          travelMode === m.key
                            ? 'bg-white dark:bg-slate-900 text-[#101B35] dark:text-white shadow-xs'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  {selectedPeerMetrics ? (
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700">
                        <div className="text-[10px] text-slate-500">{t('nearby.map.distanceLabel')}</div>
                        <div className="text-sm font-mono-tabular font-bold text-[#101B35] dark:text-white mt-0.5">
                          {selectedPeerMetrics.distanceLabel}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700">
                        <div className="text-[10px] text-slate-500">ETA</div>
                        <div className="text-sm font-mono-tabular font-bold text-[#079B87] dark:text-teal-400 mt-0.5">
                          {selectedPeerMetrics.etaLabel}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700">
                        <div className="text-[10px] text-slate-500">{t('nearby.map.bearingLabel')}</div>
                        <div className="text-xs font-mono-tabular font-bold text-[#101B35] dark:text-white mt-1">
                          {selectedPeerMetrics.bearingLabel}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl p-3">
                      {t('nearby.map.noOriginHint')}
                    </p>
                  )}

                  <div className="text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
                    <div className="flex justify-between">
                      <span>{t('nearby.map.accuracyLabel')}</span>
                      <span className="font-mono-tabular font-medium text-slate-700 dark:text-slate-200">
                        ±{Math.round(selectedPeer.accuracyMeters)} m
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>{t('nearby.map.updatedLabel')}</span>
                      <span className="font-mono-tabular font-medium text-slate-700 dark:text-slate-200">
                        {formatTimeShort(selectedPeer.timestampIso)}
                      </span>
                    </div>
                  </div>

                  <p className="text-[10px] text-slate-400 leading-relaxed">{t('nearby.map.etaNote')}</p>

                  <a
                    href={buildExternalNavigationUrl(
                      selectedPeer,
                      myFix,
                      travelMode === 'motorcycle' ? 'two-wheeler' : travelMode,
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>{t('nearby.map.openExternalNav')}</span>
                  </a>
                </>
              ) : (
                <div className="text-xs text-slate-500 dark:text-slate-400 space-y-2">
                  <p>
                    {myFix
                      ? `${t('nearby.map.accuracyLabel')}: ±${myFix.accuracyMeters} m · ${formatTimeShort(myFix.timestampIso)}`
                      : myGpsActive
                        ? t('nearby.map.locating')
                        : t('nearby.map.myPositionOff')}
                  </p>
                  <button
                    type="button"
                    onClick={() => setTab('discover')}
                    className="text-xs font-semibold text-[#079B87] hover:underline"
                  >
                    {t('nearby.tabs.discover')} →
                  </button>
                </div>
              )}
            </div>

            {/* Authorized Peers List */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2.5">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {t('nearby.tabs.map')} ({safeAuthorizedLocations.length})
              </div>
              {safeAuthorizedLocations.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t('nearby.map.noAuthorizedUsers')}
                </p>
              ) : (
                <div className="space-y-2">
                  {safeAuthorizedLocations.map((loc) => {
                    const fresh = isNearbySignalFresh(loc.timestampIso);
                    const active = selectedPeer?.ownerUid === loc.ownerUid;
                    return (
                      <button
                        key={loc.ownerUid}
                        type="button"
                        onClick={() => setSelectedMapId(loc.ownerUid)}
                        className={`w-full p-2.5 rounded-xl border text-start transition-colors flex items-center justify-between gap-2 ${
                          active
                            ? 'border-[#079B87] bg-teal-50/60 dark:bg-teal-950/30'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#101B35] dark:text-white truncate">
                            {loc.displayName}
                          </div>
                          <div className="text-[10px] font-mono-tabular text-slate-500 mt-0.5">
                            ±{Math.round(loc.accuracyMeters)} m · {formatTimeShort(loc.timestampIso)}
                          </div>
                        </div>
                        <span
                          className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                            fresh ? 'bg-emerald-500' : 'bg-amber-500'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: DISCOVER OPTED-IN USERS */}
      {tab === 'discover' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('nearby.discover.title')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('nearby.discover.subtitle')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {myPresence?.visibilityEnabled && myPresence?.consentGranted && (
                  <button
                    type="button"
                    disabled={busyActionId === 'quick-hide'}
                    onClick={() => void handleQuickDisableVisibility()}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/60 transition-colors disabled:opacity-50"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>{t('nearby.radius.disableVisibilityBtn')}</span>
                  </button>
                )}
                <div className="relative w-full sm:w-56">
                  <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t('nearby.discover.searchPlaceholder')}
                    className="w-full ps-9 pe-3 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                  />
                </div>
              </div>
            </div>

            {/* Flexible Search Distance Selector */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5 shrink-0">
                <Compass className="w-3.5 h-3.5 text-[#079B87]" />
                {t('nearby.radius.label')}:
              </span>
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('nearby.radius.label')}>
                {NEARBY_SEARCH_RADII.map((opt) => {
                  const active = radiusKm === opt;
                  const label =
                    opt === 'all'
                      ? t('nearby.radius.allOption')
                      : t('nearby.radius.kmOption', { km: opt });
                  return (
                    <button
                      key={String(opt)}
                      type="button"
                      onClick={() => handleSelectRadius(opt)}
                      className={`px-3 min-h-[34px] rounded-lg text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-[#101B35] text-white dark:bg-[#079B87] dark:text-white shadow-xs'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#079B87]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Prompt to turn on own GPS when a numeric radius is selected */}
            {radiusKm !== 'all' && !myFix && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50/80 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-200">
                <span className="flex items-center gap-2">
                  <LocateFixed className="w-4 h-4 shrink-0" />
                  <span>{t('nearby.radius.needGpsBanner')}</span>
                </span>
                <button
                  type="button"
                  onClick={() => startGpsWatch(false)}
                  className="px-3 min-h-[34px] rounded-lg bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-xs font-semibold shrink-0"
                >
                  {t('nearby.map.startMyGps')}
                </button>
              </div>
            )}

            {filteredDirectory.length === 0 ? (
              <div className="py-10 text-center space-y-2 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                <Users className="w-7 h-7 mx-auto text-slate-400" />
                <div className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  {radiusKm === 'all'
                    ? t('nearby.discover.empty')
                    : t('nearby.radius.noMatchesInRadius', {
                        radius: t('nearby.radius.kmOption', { km: radiusKm }),
                      })}
                </div>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  {radiusKm === 'all'
                    ? t('nearby.discover.emptyHint')
                    : t('nearby.radius.tryWiderHint')}
                </p>
                {radiusKm !== 'all' && (
                  <button
                    type="button"
                    onClick={() => handleSelectRadius('all')}
                    className="mt-1 px-3.5 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#079B87] hover:bg-teal-50/50 dark:hover:bg-teal-950/30"
                  >
                    {t('nearby.radius.allOption')}
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredDirectory.map((entry) => {
                  const person = entry.presence;
                  const req = outgoingByTarget.get(person.ownerUid);
                  return (
                    <div
                      key={person.ownerUid}
                      className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-sm font-semibold text-[#101B35] dark:text-white truncate">
                            {person.displayName}
                          </div>
                          {req && renderStatusLabel(req.status)}
                        </div>
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span className="flex items-center gap-1.5 min-w-0">
                            <MapPin className="w-3.5 h-3.5 text-[#079B87] shrink-0" />
                            <span className="truncate">
                              {person.areaLabel || t('nearby.discover.noAreaLabel')}
                            </span>
                          </span>
                          {entry.distanceLabel ? (
                            <span
                              className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono-tabular font-semibold ${
                                entry.distanceKind === 'exact'
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                  : 'bg-slate-200/70 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                              }`}
                            >
                              <span>{entry.distanceLabel}</span>
                              <span>
                                ·{' '}
                                {entry.distanceKind === 'exact'
                                  ? t('nearby.radius.exactBadge')
                                  : t('nearby.radius.approxBadge')}
                              </span>
                            </span>
                          ) : (
                            <span className="shrink-0 text-[10px] text-slate-400">
                              {t('nearby.radius.unknownDistanceHint')}
                            </span>
                          )}
                        </div>
                        {!entry.isAuthorized && (
                          <p className="text-[10px] text-slate-400">
                            {t('nearby.radius.distanceHiddenLabel')}
                          </p>
                        )}
                      </div>

                      <div>
                        {entry.isAuthorized || req?.status === 'accepted' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedMapId(person.ownerUid);
                              setTab('map');
                            }}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 min-h-[38px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold transition-colors"
                          >
                            <MapIcon className="w-3.5 h-3.5" />
                            <span>{t('nearby.discover.viewOnMapBtn')}</span>
                          </button>
                        ) : req?.status === 'pending' ? (
                          <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300 text-center py-1.5">
                            {t('nearby.discover.statusPending')}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setRequestTarget(person);
                              setRequestNote('');
                            }}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 min-h-[38px] rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-semibold transition-colors"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>
                              {req ? t('nearby.discover.reRequestBtn') : t('nearby.discover.requestBtn')}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Inline Request Note Composer */}
          {requestTarget && (
            <div className="bg-white dark:bg-slate-900 border border-[#079B87]/50 rounded-2xl p-4 sm:p-5 space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('nearby.discover.requestBtn')}: {requestTarget.displayName}
                </h3>
                <button
                  type="button"
                  onClick={() => setRequestTarget(null)}
                  className="p-1 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <input
                type="text"
                maxLength={140}
                value={requestNote}
                onChange={(e) => setRequestNote(e.target.value)}
                placeholder={t('nearby.discover.notePlaceholder')}
                className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#079B87]"
              />
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRequestTarget(null)}
                  className="px-4 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
                >
                  {t('nearby.discover.cancelBtn')}
                </button>
                <button
                  type="button"
                  disabled={busyActionId === requestTarget.ownerUid}
                  onClick={() => void handleSendRequest()}
                  className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-60"
                >
                  {busyActionId === requestTarget.ownerUid ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>{t('nearby.discover.sendRequestBtn')}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SHARING & REQUESTS */}
      {tab === 'sharing' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Opt-In Visibility Settings Card */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white flex items-center gap-2">
                    {visibilityEnabled && consentGranted ? (
                      <Eye className="w-4 h-4 text-[#079B87]" />
                    ) : (
                      <EyeOff className="w-4 h-4 text-slate-400" />
                    )}
                    <span>{t('nearby.sharing.visibilityTitle')}</span>
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {t('nearby.sharing.visibilityBody')}
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={visibilityEnabled}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setVisibilityEnabled(checked);
                    if (!checked) setConsentGranted(false);
                  }}
                  aria-label={t('nearby.sharing.visibilityTitle')}
                  className="w-5 h-5 accent-[#079B87] shrink-0 mt-0.5 cursor-pointer"
                />
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentGranted}
                  disabled={!visibilityEnabled}
                  onChange={(e) => setConsentGranted(e.target.checked)}
                  className="w-4 h-4 accent-[#079B87] mt-0.5 shrink-0"
                />
                <span className="leading-relaxed">
                  {t('nearby.sharing.consentCheckbox')}
                  <span className="block text-[11px] text-slate-500 mt-1">
                    {t('nearby.radius.coarsePrivacyNote')}
                  </span>
                </span>
              </label>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {t('nearby.sharing.areaLabel')}
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={areaInput}
                  onChange={(e) => setAreaInput(e.target.value)}
                  placeholder={t('nearby.sharing.areaPlaceholder')}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                />
                <p className="text-[11px] text-slate-400">{t('nearby.sharing.areaHint')}</p>
              </div>

              <button
                type="button"
                disabled={savingVisibility || (visibilityEnabled && !consentGranted)}
                onClick={() => void handleSaveVisibility()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-50 transition-colors"
              >
                {savingVisibility && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{savingVisibility ? t('nearby.sharing.savingBtn') : t('nearby.sharing.saveVisibilityBtn')}</span>
              </button>
            </div>

            {/* Live GPS Broadcasting Card */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white flex items-center gap-2">
                  <Radio className={`w-4 h-4 ${broadcastingLive ? 'text-emerald-500 animate-pulse' : 'text-slate-400'}`} />
                  <span>{t('nearby.sharing.liveShareTitle')}</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {t('nearby.sharing.liveShareBody')}
                </p>

                {myFix && (
                  <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs font-mono-tabular text-emerald-800 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {myFix.lat.toFixed(5)}, {myFix.lng.toFixed(5)}
                    </span>
                    <span>
                      ±{myFix.accuracyMeters} m · {formatTimeShort(myFix.timestampIso)}
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                {broadcastingLive ? (
                  <button
                    type="button"
                    onClick={() => void handleStopLiveBroadcast()}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>{t('nearby.sharing.stopLiveBtn')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => startGpsWatch(true)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold transition-colors"
                  >
                    <LocateFixed className="w-3.5 h-3.5" />
                    <span>{t('nearby.sharing.startLiveBtn')}</span>
                  </button>
                )}

                {!confirmStopAllOpen ? (
                  <button
                    type="button"
                    onClick={() => setConfirmStopAllOpen(true)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 min-h-[40px] rounded-xl border border-rose-200 dark:border-rose-900 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>{t('nearby.sharing.stopAllBtn')}</span>
                  </button>
                ) : (
                  <div className="p-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 space-y-2.5">
                    <div className="text-xs font-semibold text-rose-800 dark:text-rose-200">
                      {t('nearby.sharing.stopAllConfirmTitle')}
                    </div>
                    <p className="text-[11px] text-rose-700 dark:text-rose-300 leading-relaxed">
                      {t('nearby.sharing.stopAllConfirmBody')}
                    </p>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmStopAllOpen(false)}
                        className="px-3 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200"
                      >
                        {t('nearby.discover.cancelBtn')}
                      </button>
                      <button
                        type="button"
                        disabled={busyActionId === 'stop-all'}
                        onClick={() => void handleStopAllSharing()}
                        className="px-3 min-h-[34px] rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-60"
                      >
                        {t('nearby.sharing.confirmStopAllBtn')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Incoming Requests & Approved Viewers */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                {t('nearby.sharing.incomingTitle')}
              </h3>
              {incomingRequests.length === 0 ? (
                <p className="text-xs text-slate-500">{t('nearby.sharing.incomingEmpty')}</p>
              ) : (
                <div className="space-y-2.5">
                  {incomingRequests.map((req) => (
                    <div
                      key={req.id}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#101B35] dark:text-white truncate">
                            {req.requesterName}
                          </div>
                          {req.note && (
                            <div className="text-[11px] text-slate-500 mt-0.5">{req.note}</div>
                          )}
                        </div>
                        {renderStatusLabel(req.status)}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {req.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              disabled={busyActionId === req.id}
                              onClick={() => void handleRespondRequest(req, 'accepted')}
                              className="inline-flex items-center gap-1 px-3 min-h-[34px] rounded-lg bg-[#079B87] hover:bg-[#067F6F] text-white text-[11px] font-semibold"
                            >
                              <Check className="w-3.5 h-3.5" />
                              {t('nearby.sharing.acceptBtn')}
                            </button>
                            <button
                              type="button"
                              disabled={busyActionId === req.id}
                              onClick={() => void handleRespondRequest(req, 'declined')}
                              className="inline-flex items-center gap-1 px-3 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300"
                            >
                              <X className="w-3.5 h-3.5" />
                              {t('nearby.sharing.declineBtn')}
                            </button>
                          </>
                        )}
                        {req.status === 'accepted' && (
                          <button
                            type="button"
                            disabled={busyActionId === req.id}
                            onClick={() => void handleRespondRequest(req, 'revoked')}
                            className="inline-flex items-center gap-1 px-3 min-h-[34px] rounded-lg border border-rose-200 dark:border-rose-900 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                          >
                            <ShieldAlert className="w-3.5 h-3.5" />
                            {t('nearby.sharing.revokeBtn')}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-4">
              {/* Approved Viewers */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-[#079B87]" />
                  <span>{t('nearby.sharing.approvedViewersTitle')}</span>
                </h3>
                {(myPresence?.approvedViewerUids || []).length === 0 ? (
                  <p className="text-xs text-slate-500">{t('nearby.sharing.approvedViewersEmpty')}</p>
                ) : (
                  <div className="space-y-2">
                    {(myPresence?.approvedViewerUids || []).map((viewerUid) => {
                      const req = incomingRequests.find((r) => r.requesterUid === viewerUid);
                      return (
                        <div
                          key={viewerUid}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800"
                        >
                          <span className="text-xs font-medium text-[#101B35] dark:text-white truncate">
                            {req?.requesterName || t('nearby.sharing.unknownViewer')}
                          </span>
                          <button
                            type="button"
                            disabled={busyActionId === `revoke-${viewerUid}`}
                            onClick={() => void handleRevokeViewer(viewerUid)}
                            className="px-2.5 min-h-[32px] rounded-lg border border-rose-200 dark:border-rose-900 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                          >
                            {t('nearby.sharing.revokeBtn')}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Outgoing Requests */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('nearby.sharing.outgoingTitle')}
                </h3>
                {outgoingRequests.length === 0 ? (
                  <p className="text-xs text-slate-500">{t('nearby.sharing.outgoingEmpty')}</p>
                ) : (
                  <div className="space-y-2">
                    {outgoingRequests.map((req) => (
                      <div
                        key={req.id}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#101B35] dark:text-white truncate">
                            {req.targetName}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {renderStatusLabel(req.status)}
                          {req.status === 'pending' && (
                            <button
                              type="button"
                              disabled={busyActionId === req.id}
                              onClick={() => void handleCancelOutgoingRequest(req.id)}
                              className="text-[11px] font-medium text-rose-600 hover:underline"
                            >
                              {t('nearby.discover.cancelBtn')}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: EXTERNAL GPS DEVICES (REUSED AUTHENTICATED GATEWAY) */}
      {tab === 'devices' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-start gap-3">
            <Cpu className="w-5 h-5 text-[#079B87] shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                {t('nearby.devices.title')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {t('nearby.devices.subtitle')} {t('nearby.devices.manageInTrackNote')}
              </p>
            </div>
          </div>

          {!activeBusiness?.id ? (
            <div className="bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-8 text-center text-xs text-slate-500">
              {t('nearby.devices.noWorkspaceHint')}
            </div>
          ) : (
            <Suspense fallback={<TableSkeleton rows={4} />}>
              <GpsDeviceGatewayPanel
                businessId={activeBusiness.id}
                providers={gpsProviders}
                devices={gpsDevices}
                vehicles={vehicles}
                geofences={geofences}
                securityLogs={securityAuditLogs}
                canManageDevices={canManageDevices}
              />
            </Suspense>
          )}
        </div>
      )}
    </div>
  );
}
