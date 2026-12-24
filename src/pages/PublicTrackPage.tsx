import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  Globe,
  Layers,
  Lock,
  MailCheck,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Truck,
  WifiOff,
} from 'lucide-react';
import { getDefaultNasaGibsDateIso, SATELLITE_IMAGERY_DISCLAIMER } from '../lib/mapConfig';
import {
  buildCustomerTrackingWhatsAppHref,
  buildPublicTrackingUrl,
} from '../lib/trackingShare';
import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { db } from '../lib/firebase';
import { setAppLanguage } from '../lib/i18n';
import { getPublicShipmentByTrackingCode } from '../services/nexoraTrackService';
import {
  deriveTrackingDisplayStatus,
  getTrackingDisplayStatusLabel,
} from '../../shared/driverGpsConsent';
import {
  respondToTrackingInvite,
  subscribeMyTrackingInvites,
  verifyTrackingAccessApi,
} from '../services/gpsGatewayService';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import { QrCodeLookupModal } from '../components/logistics/ShipmentQrTools';
import { SajiliMzigoWizard } from '../components/logistics/SajiliMzigoWizard';
import { NexoraConnectButton, NexoraConnectIcon } from '../components/messaging/NexoraConnectButton';
import { HeaderLanguageToggle } from '../components/layout/HeaderLanguageToggle';
import { NexoraLogoMark } from '../components/layout/NexoraLogo';
import {
  buildNexoraConnectUrl,
  resolveShipmentChatPeer,
} from '../../shared/messagingEngine';
import {
  computeRouteEtaCountdown,
  DEFAULT_GPS_STALE_THRESHOLD_SEC,
  deriveVehicleOperationalStatus,
  evaluateGpsSignal,
  extractTrackingCodeFromInput,
  formatCountdownParts,
  getLocalizedStatusLabel,
  getStatusMeta,
  isTerminalShipmentStatus,
  isValidTrackingCodeFormat,
} from '../../shared/nexoraTrackEngine';
import {
  GoogleLiveTrackMap,
  type ComputedGoogleRouteInfo,
  type LiveMapItem,
} from '../components/logistics/GoogleLiveTrackMap';
import {
  confirmCustomerDeliveryAtomic,
  getCustomerConfirmationByTrackingCode,
} from '../services/fleetManagementService';
import {
  canExposeLiveGpsToViewer,
  formatDistanceWithUnit,
  formatSpeedWithUnit,
  formatUtcToLocalTimestamp,
} from '../../shared/personalTrackingEngine';
import type {
  CustomerDeliveryConfirmation,
  GpsDistanceUnit,
  LiveLocationRecord,
  NxShipmentStatus,
  PublicShipmentRecord,
  Shipment,
  SupportedLanguage,
  TrackingInvite,
} from '../types/domain';

const PUBLIC_TRACK_CACHE_PREFIX = 'nexora_public_track_cache_v1_';

function savePublicSnapshotCache(record: PublicShipmentRecord): void {
  try {
    localStorage.setItem(
      `${PUBLIC_TRACK_CACHE_PREFIX}${record.trackingCode.toUpperCase()}`,
      JSON.stringify(record),
    );
  } catch {
    // ignore storage quota errors
  }
}

function loadPublicSnapshotCache(code: string): PublicShipmentRecord | null {
  try {
    const raw = localStorage.getItem(`${PUBLIC_TRACK_CACHE_PREFIX}${code.toUpperCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PublicShipmentRecord;
    return parsed && typeof parsed.trackingCode === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function PublicTrackPage() {
  const { t, i18n } = useTranslation();
  const { user, profile, shipments, messagingUnreadCount, changeLanguage } = useAuth();
  const { trackingNumber } = useParams<{ trackingNumber?: string }>();
  const [searchParams] = useSearchParams();
  const urlAccessToken = (searchParams.get('token') || '').trim();
  const wantsRegister = searchParams.get('register') === '1';
  const navigate = useNavigate();

  const [queryInput, setQueryInput] = useState(trackingNumber || '');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [record, setRecord] = useState<PublicShipmentRecord | null>(null);
  const [authorizedShipment, setAuthorizedShipment] = useState<Shipment | null>(null);
  const [liveRouteHistory, setLiveRouteHistory] = useState<Array<{ lat: number; lng: number; timestampUtc?: string }>>([]);
  const [accessState, setAccessState] = useState<{
    checked: boolean;
    liveGpsAuthorized: boolean;
    reason: string;
    liveLocation: LiveLocationRecord | null;
  }>({ checked: false, liveGpsAuthorized: false, reason: 'unauthorized_bare_code', liveLocation: null });
  const [distanceUnit, setDistanceUnit] = useState<GpsDistanceUnit>('km');
  const [sajiliOpen, setSajiliOpen] = useState(false);
  const autoOpenedRegisterRef = useRef(false);

  useEffect(() => {
    if (wantsRegister && !autoOpenedRegisterRef.current && user && user.emailVerified) {
      autoOpenedRegisterRef.current = true;
      setSajiliOpen(true);
    }
  }, [wantsRegister, user]);
  const [myInvites, setMyInvites] = useState<TrackingInvite[]>([]);
  const [inviteBusyId, setInviteBusyId] = useState<string | null>(null);
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);
  const [notFoundCode, setNotFoundCode] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [isCachedOffline, setIsCachedOffline] = useState(false);
  const [isBrowserOnline, setIsBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [mapTypeId, setMapTypeId] = useState<'roadmap' | 'satellite' | 'hybrid'>('roadmap');
  const [showNasaOverlay, setShowNasaOverlay] = useState(false);
  const nasaDateIso = useMemo(() => getDefaultNasaGibsDateIso(), []);
  const [accessRefreshTick, setAccessRefreshTick] = useState(0);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [googleRouteInfo, setGoogleRouteInfo] = useState<ComputedGoogleRouteInfo | null>(null);
  const [customerConfirmation, setCustomerConfirmation] = useState<CustomerDeliveryConfirmation | null>(null);
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [confirmNoteInput, setConfirmNoteInput] = useState('');
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirmSuccess, setConfirmSuccess] = useState<string | null>(null);
  const routeAnchorRef = useRef<{ key: string; ms: number } | null>(null);

  const runLookup = useCallback(
    async (rawCode: string, opts?: { silent?: boolean }) => {
      const cleaned = extractTrackingCodeFromInput(rawCode);
      if (!cleaned) return;
      if (!isValidTrackingCodeFormat(cleaned)) {
        setRecord(null);
        setNotFoundCode(null);
        setIsCachedOffline(false);
        setLookupError(t('trackPublic.invalidCodeFormat'));
        return;
      }

      if (opts?.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
        setLookupError(null);
        setNotFoundCode(null);
        setIsCachedOffline(false);
      }

      try {
        const res = await getPublicShipmentByTrackingCode(cleaned);
        if (!res) {
          if (!opts?.silent) {
            setRecord(null);
            setNotFoundCode(cleaned);
            setIsCachedOffline(false);
          }
        } else {
          setRecord(res);
          setNotFoundCode(null);
          setLookupError(null);
          setIsCachedOffline(false);
          savePublicSnapshotCache(res);
          void getCustomerConfirmationByTrackingCode(res.trackingCode)
            .then((conf) => setCustomerConfirmation(conf))
            .catch(() => setCustomerConfirmation(null));
        }
      } catch (err) {
        const cached = loadPublicSnapshotCache(cleaned);
        if (cached) {
          setRecord(cached);
          setNotFoundCode(null);
          setLookupError(null);
          setIsCachedOffline(true);
        } else if (!opts?.silent) {
          setRecord(null);
          setLookupError(getFriendlyErrorMessage(err));
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [t],
  );

  // Track real browser connectivity so cached data never masquerades as LIVE
  useEffect(() => {
    const onOnline = () => {
      setIsBrowserOnline(true);
      setAccessRefreshTick((n) => n + 1);
    };
    const onOffline = () => setIsBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (trackingNumber) {
      setQueryInput(trackingNumber);
      void runLookup(trackingNumber);
    } else {
      setRecord(null);
      setNotFoundCode(null);
      setLookupError(null);
      setIsCachedOffline(false);
    }
  }, [trackingNumber, runLookup]);

  // Real-time listener for public_shipments/{trackingCode} (privacy-sanitized, zero PII)
  useEffect(() => {
    if (!record?.trackingCode || isTerminalShipmentStatus(record.status)) return;
    const code = record.trackingCode.trim().toUpperCase();
    return onSnapshot(
      doc(db, 'public_shipments', code),
      (snap) => {
        if (!snap.exists()) return;
        const liveRec = snap.data() as PublicShipmentRecord;
        setRecord(liveRec);
        setIsCachedOffline(false);
        savePublicSnapshotCache(liveRec);
      },
      () => {
        // Keep existing state/fallback silently if offline
      },
    );
  }, [record?.trackingCode, record?.status]);

  // Real-time listener for full stakeholder metadata ONLY when authenticated, verified, and authorized by Firestore rules
  useEffect(() => {
    if (!user?.uid || !user.emailVerified || !record?.shipmentId) {
      setAuthorizedShipment(null);
      return;
    }
    return onSnapshot(
      doc(db, 'shipments', record.shipmentId),
      (snap) => {
        setAuthorizedShipment(snap.exists() ? (snap.data() as Shipment) : null);
      },
      () => {
        setAuthorizedShipment(null);
      },
    );
  }, [user?.uid, user?.emailVerified, record?.shipmentId]);

  // Real-time listener for live_locations/{shipmentId} ONLY for authorized verified viewers on active shipments
  useEffect(() => {
    if (
      !user?.uid ||
      !user.emailVerified ||
      !record?.shipmentId ||
      !accessState.liveGpsAuthorized ||
      isTerminalShipmentStatus(record.status)
    ) {
      return;
    }
    return onSnapshot(
      doc(db, 'live_locations', record.shipmentId),
      (snap) => {
        if (!snap.exists()) return;
        const loc = snap.data() as LiveLocationRecord;
        if (
          !loc.consentGranted ||
          typeof loc.lat !== 'number' ||
          typeof loc.lng !== 'number' ||
          !Number.isFinite(loc.lat) ||
          !Number.isFinite(loc.lng) ||
          (Math.abs(loc.lat) < 0.0001 && Math.abs(loc.lng) < 0.0001)
        ) {
          return;
        }
        setAccessState((prev) => ({
          ...prev,
          liveLocation: loc,
        }));
      },
      () => {
        // Keep existing authorized fallback silently
      },
    );
  }, [user?.uid, user?.emailVerified, record?.shipmentId, record?.status, accessState.liveGpsAuthorized]);

  const authorizedShipmentId = authorizedShipment?.id || '';
  const authorizedShipmentStatus = authorizedShipment?.status || '';
  const authorizedShipmentConsent = authorizedShipment?.driverConsentStatus || '';
  const authorizedShipmentPrivacy = authorizedShipment?.gpsPrivacyMode || '';
  const authorizedShipmentBizId = authorizedShipment?.businessId || '';

  // Verify strict tracking access gate (bare tracking codes never expose live GPS)
  useEffect(() => {
    let active = true;
    if (!record?.trackingCode) {
      setAccessState({
        checked: false,
        liveGpsAuthorized: false,
        reason: 'unauthorized_bare_code',
        liveLocation: null,
      });
      return;
    }

    const computeDirectStakeholderCheck = () => {
      if (!user?.uid || !user.emailVerified || !authorizedShipment) return null;
      const emailLower = (user.email || '').toLowerCase();
      return canExposeLiveGpsToViewer({
        shipment: authorizedShipment,
        isOwner: authorizedShipment.ownerId === user.uid || authorizedShipment.createdBy === user.uid,
        isAssignedDriver:
          authorizedShipment.assignedDriverUid === user.uid ||
          Boolean(
            emailLower &&
              authorizedShipment.assignedDriverEmail?.toLowerCase() === emailLower,
          ),
      });
    };

    void verifyTrackingAccessApi({
      trackingCode: record.trackingCode,
      token: urlAccessToken || undefined,
    })
      .then((res) => {
        if (!active) return;
        const direct = computeDirectStakeholderCheck();
        setAccessState({
          checked: true,
          liveGpsAuthorized: res.liveGpsAuthorized || Boolean(direct?.allowed),
          reason: res.liveGpsAuthorized ? res.reason : (direct?.allowed ? direct.reason : res.reason),
          liveLocation: res.liveLocation ?? null,
        });
      })
      .catch(() => {
        if (!active) return;
        const direct = computeDirectStakeholderCheck();
        if (direct) {
          setAccessState({
            checked: true,
            liveGpsAuthorized: direct.allowed,
            reason: direct.reason,
            liveLocation: null,
          });
        } else {
          setAccessState({
            checked: true,
            liveGpsAuthorized: false,
            reason: 'unauthorized_bare_code',
            liveLocation: null,
          });
        }
      });

    return () => {
      active = false;
    };
  }, [
    record?.trackingCode,
    urlAccessToken,
    user?.uid,
    user?.emailVerified,
    user?.email,
    authorizedShipmentId,
    authorizedShipmentStatus,
    authorizedShipmentConsent,
    authorizedShipmentPrivacy,
    accessRefreshTick,
  ]);

  const authorizedShipmentOwnerId = authorizedShipment?.ownerId || '';
  const authorizedShipmentDriverUid = authorizedShipment?.assignedDriverUid || '';
  const authorizedShipmentDriverEmail = (authorizedShipment?.assignedDriverEmail || '').toLowerCase();

  // Real-time breadcrumb trail from consented delivery_tracking_logs ONLY for authorized viewers
  useEffect(() => {
    if (!accessState.liveGpsAuthorized || !record?.shipmentId || !authorizedShipmentBizId) {
      setLiveRouteHistory([]);
      return;
    }
    const viewerUid = user?.uid || '';
    const viewerEmail = (user?.email || '').toLowerCase();
    const isOwner = Boolean(viewerUid && authorizedShipmentOwnerId === viewerUid);
    const isDriverByUid = Boolean(viewerUid && authorizedShipmentDriverUid === viewerUid);
    const isDriverByEmail = Boolean(
      viewerEmail && authorizedShipmentDriverEmail && authorizedShipmentDriverEmail === viewerEmail,
    );

    const constraints = [
      where('businessId', '==', authorizedShipmentBizId),
      where('shipmentId', '==', record.shipmentId),
    ];
    if (isOwner) {
      constraints.push(where('ownerId', '==', viewerUid));
    } else if (isDriverByUid) {
      constraints.push(where('assignedDriverUid', '==', viewerUid));
    } else if (isDriverByEmail) {
      constraints.push(where('assignedDriverEmail', '==', viewerEmail));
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
        setLiveRouteHistory(pts);
      },
      () => {
        setLiveRouteHistory([]);
      },
    );
  }, [
    accessState.liveGpsAuthorized,
    record?.shipmentId,
    authorizedShipmentBizId,
    authorizedShipmentOwnerId,
    authorizedShipmentDriverUid,
    authorizedShipmentDriverEmail,
    user?.uid,
    user?.email,
  ]);

  // Subscribe to pending recipient tracking invites when signed in
  useEffect(() => {
    if (!user?.uid || !user.emailVerified) {
      setMyInvites([]);
      return;
    }
    return subscribeMyTrackingInvites(user.uid, setMyInvites);
  }, [user?.uid, user?.emailVerified]);

  const pendingInvites = useMemo(
    () =>
      myInvites.filter(
        (inv) => inv.status === 'pending' && inv.inviterUid !== user?.uid,
      ),
    [myInvites, user?.uid],
  );

  // Smart 30s polling only when tracking an active shipment while online & tab visible
  useEffect(() => {
    if (!record || isTerminalShipmentStatus(record.status)) return;
    const code = record.trackingCode;

    const timer = window.setInterval(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void runLookup(code, { silent: true });
      setAccessRefreshTick((n) => n + 1);
    }, 30_000);

    return () => window.clearInterval(timer);
  }, [record, runLookup]);

  const nexoraConnectTrackHref = useMemo(() => {
    if (!user) return '/auth';
    const peerUid = authorizedShipment
      ? resolveShipmentChatPeer({
          currentUid: user.uid,
          ownerId: authorizedShipment.ownerId,
          createdBy: authorizedShipment.createdBy,
          assignedDriverUid: authorizedShipment.assignedDriverUid,
        })
      : null;
    return buildNexoraConnectUrl({
      from: 'track',
      chat: peerUid || undefined,
      shipment: record?.trackingCode,
      shipmentId: record?.shipmentId,
      route: record ? `${record.origin} -> ${record.destination}` : undefined,
      cargo: authorizedShipment?.cargoDescription,
      businessId: authorizedShipment?.businessId,
      status: record?.status,
    });
  }, [user, authorizedShipment, record]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = extractTrackingCodeFromInput(queryInput);
    if (!cleaned) return;
    if (!isValidTrackingCodeFormat(cleaned)) {
      setLookupError(t('trackPublic.invalidCodeFormat'));
      return;
    }
    setLookupError(null);
    navigate(`/track/${encodeURIComponent(cleaned)}`);
  };

  const handleSelectLanguage = (code: SupportedLanguage) => {
    if (user) {
      void changeLanguage(code);
    } else {
      void setAppLanguage(code);
    }
  };

  const statusMeta = record ? getStatusMeta(record.status) : null;
  const statusLabel = statusMeta ? getLocalizedStatusLabel(statusMeta, i18n.language) : '';

  const sortedEvents = useMemo(() => {
    if (!record) return [];
    return [...record.events].sort((a, b) => b.timestampIso.localeCompare(a.timestampIso));
  }, [record]);

  const liveGpsAuthorized = accessState.liveGpsAuthorized;

  // Pick the freshest genuine GPS fix between real-time Firestore authorizedShipment and server-verified liveLocation
  const freshestAuthorizedFix = useMemo(() => {
    if (!liveGpsAuthorized) return null;
    const candidates: Array<{
      lat: number;
      lng: number;
      speedKmh?: number;
      accuracyMeters?: number;
      atIso?: string;
      tsMs: number;
    }> = [];
    if (
      authorizedShipment &&
      typeof authorizedShipment.currentLat === 'number' &&
      typeof authorizedShipment.currentLng === 'number' &&
      Number.isFinite(authorizedShipment.currentLat) &&
      Number.isFinite(authorizedShipment.currentLng) &&
      !(Math.abs(authorizedShipment.currentLat) < 0.0001 && Math.abs(authorizedShipment.currentLng) < 0.0001)
    ) {
      candidates.push({
        lat: authorizedShipment.currentLat,
        lng: authorizedShipment.currentLng,
        speedKmh: authorizedShipment.gpsSpeedKmh,
        accuracyMeters: authorizedShipment.gpsAccuracyMeters,
        atIso: authorizedShipment.lastGpsUpdateAt,
        tsMs: Date.parse(authorizedShipment.lastGpsUpdateAt || '') || 0,
      });
    }
    if (
      accessState.liveLocation &&
      typeof accessState.liveLocation.lat === 'number' &&
      typeof accessState.liveLocation.lng === 'number' &&
      Number.isFinite(accessState.liveLocation.lat) &&
      Number.isFinite(accessState.liveLocation.lng) &&
      !(Math.abs(accessState.liveLocation.lat) < 0.0001 && Math.abs(accessState.liveLocation.lng) < 0.0001)
    ) {
      candidates.push({
        lat: accessState.liveLocation.lat,
        lng: accessState.liveLocation.lng,
        speedKmh: accessState.liveLocation.speedKmh,
        accuracyMeters: accessState.liveLocation.accuracyMeters,
        atIso: accessState.liveLocation.timestampUtc,
        tsMs: Date.parse(accessState.liveLocation.timestampUtc || '') || 0,
      });
    }
    if (
      record &&
      typeof record.currentLat === 'number' &&
      typeof record.currentLng === 'number' &&
      Number.isFinite(record.currentLat) &&
      Number.isFinite(record.currentLng) &&
      !(Math.abs(record.currentLat) < 0.0001 && Math.abs(record.currentLng) < 0.0001)
    ) {
      candidates.push({
        lat: record.currentLat,
        lng: record.currentLng,
        speedKmh: record.gpsSpeedKmh,
        atIso: record.lastGpsUpdateAt,
        tsMs: Date.parse(record.lastGpsUpdateAt || '') || 0,
      });
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.tsMs - a.tsMs);
    return candidates[0];
  }, [liveGpsAuthorized, authorizedShipment, accessState.liveLocation, record]);

  const effectiveLat = freshestAuthorizedFix?.lat;
  const effectiveLng = freshestAuthorizedFix?.lng;
  const effectiveSpeedKmh = freshestAuthorizedFix?.speedKmh;
  const effectiveAccuracyMeters = freshestAuthorizedFix?.accuracyMeters;
  const effectiveLastGpsAt = freshestAuthorizedFix?.atIso;

  // Tick every 15s while tracking is live so staleness / lost signal updates automatically
  useEffect(() => {
    if (!liveGpsAuthorized || !record || isTerminalShipmentStatus(record.status)) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [liveGpsAuthorized, record]);

  const gpsStatus = useMemo(() => {
    if (!record || !liveGpsAuthorized) {
      return { isLive: false, reason: 'disabled' as const, ageSeconds: null };
    }
    if (
      authorizedShipment?.driverConsentStatus === 'declined' ||
      authorizedShipment?.driverConsentStatus === 'revoked'
    ) {
      return { isLive: false, reason: 'disabled' as const, ageSeconds: null };
    }
    const baseEval = evaluateGpsSignal({
      liveGpsEnabled: Boolean(
        authorizedShipment?.liveGpsEnabled ||
          record.liveGpsActive ||
          accessState.liveLocation?.signalHealth === 'live',
      ),
      gpsConsentGranted: Boolean(
        authorizedShipment?.gpsConsentGranted ||
          record.liveGpsActive ||
          accessState.liveLocation?.consentGranted ||
          effectiveLastGpsAt,
      ),
      lastGpsUpdateAt: effectiveLastGpsAt || undefined,
      hasCurrentCoords:
        typeof effectiveLat === 'number' && typeof effectiveLng === 'number',
      nowMs,
      staleThresholdSec: DEFAULT_GPS_STALE_THRESHOLD_SEC,
    });
    // Cached or offline data must NEVER be reported as LIVE
    if (isCachedOffline || !isBrowserOnline) {
      return {
        isLive: false,
        reason: effectiveLastGpsAt ? ('stale' as const) : ('disabled' as const),
        ageSeconds: baseEval.ageSeconds,
      };
    }
    return baseEval;
  }, [record, liveGpsAuthorized, authorizedShipment?.driverConsentStatus, authorizedShipment?.liveGpsEnabled, authorizedShipment?.gpsConsentGranted, accessState.liveLocation, effectiveLastGpsAt, effectiveLat, effectiveLng, nowMs, isCachedOffline, isBrowserOnline]);

  const routeEta = useMemo(() => {
    if (!record) return { available: false as const, reason: 'no_routing_data' as const };
    const routeKey = [
      record.trackingCode,
      effectiveLat ?? '',
      effectiveLng ?? '',
      record.originLat ?? '',
      record.originLng ?? '',
      record.destinationLat ?? '',
      record.destinationLng ?? '',
      effectiveSpeedKmh ?? '',
    ].join(':');
    if (!routeAnchorRef.current || routeAnchorRef.current.key !== routeKey) {
      routeAnchorRef.current = { key: routeKey, ms: Date.now() };
    }
    return computeRouteEtaCountdown({
      status: record.status,
      currentLat: effectiveLat,
      currentLng: effectiveLng,
      originLat: record.originLat,
      originLng: record.originLng,
      destinationLat: record.destinationLat,
      destinationLng: record.destinationLng,
      liveGpsActive: gpsStatus.isLive,
      lastGpsUpdateAt: effectiveLastGpsAt,
      observedSpeedKmh: effectiveSpeedKmh,
      anchorMs: routeAnchorRef.current.ms,
      nowMs: routeAnchorRef.current.ms,
      staleThresholdSec: DEFAULT_GPS_STALE_THRESHOLD_SEC,
    });
  }, [record, effectiveLat, effectiveLng, effectiveSpeedKmh, effectiveLastGpsAt, gpsStatus.isLive]);

  useEffect(() => {
    if (!routeEta.available || !routeEta.etaIso) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [routeEta.available, routeEta.etaIso]);

  const countdown = useMemo(() => {
    if (!routeEta.available || !routeEta.etaIso) return null;
    return formatCountdownParts(routeEta.etaIso, nowMs);
  }, [routeEta.available, routeEta.etaIso, nowMs]);

  const hasMapPoints = Boolean(
    record &&
      ((typeof record.originLat === 'number' && typeof record.originLng === 'number') ||
        (typeof record.destinationLat === 'number' && typeof record.destinationLng === 'number') ||
        (liveGpsAuthorized && typeof effectiveLat === 'number' && typeof effectiveLng === 'number')),
  );

  const mapCenter = useMemo(() => {
    if (!record) return { lat: -6.7924, lng: 39.2083 };
    if (liveGpsAuthorized && typeof effectiveLat === 'number' && typeof effectiveLng === 'number') {
      return { lat: effectiveLat, lng: effectiveLng };
    }
    if (typeof record.originLat === 'number' && typeof record.originLng === 'number') {
      return { lat: record.originLat, lng: record.originLng };
    }
    if (typeof record.destinationLat === 'number' && typeof record.destinationLng === 'number') {
      return { lat: record.destinationLat, lng: record.destinationLng };
    }
    return { lat: -6.7924, lng: 39.2083 };
  }, [record, liveGpsAuthorized, effectiveLat, effectiveLng]);

  const publicOpStatus = useMemo(() => {
    if (!record) return 'offline' as const;
    if (!liveGpsAuthorized) {
      return record.status === 'delivered' ? ('arrived' as const) : ('offline' as const);
    }
    return (
      record.vehicleOperationalStatus ||
      deriveVehicleOperationalStatus({
        shipmentStatus: record.status,
        liveGpsEnabled: Boolean(record.liveGpsActive),
        gpsConsentGranted: Boolean(record.liveGpsActive || effectiveLastGpsAt),
        lastGpsUpdateAt: effectiveLastGpsAt,
        hasCurrentCoords:
          typeof effectiveLat === 'number' && typeof effectiveLng === 'number',
        speedKmh: effectiveSpeedKmh,
      })
    );
  }, [record, liveGpsAuthorized, effectiveLastGpsAt, effectiveLat, effectiveLng, effectiveSpeedKmh]);

  const publicMapItems = useMemo<LiveMapItem[]>(() => {
    if (!record || !hasMapPoints) return [];
    const origin =
      typeof record.originLat === 'number' && typeof record.originLng === 'number'
        ? { lat: record.originLat, lng: record.originLng }
        : undefined;
    const destination =
      typeof record.destinationLat === 'number' && typeof record.destinationLng === 'number'
        ? { lat: record.destinationLat, lng: record.destinationLng }
        : undefined;
    const current =
      liveGpsAuthorized && typeof effectiveLat === 'number' && typeof effectiveLng === 'number'
        ? { lat: effectiveLat, lng: effectiveLng }
        : undefined;

    return [
      {
        id: record.shipmentId || record.trackingCode,
        trackingCode: record.trackingCode,
        statusLabel,
        operationalStatus: publicOpStatus,
        routeLabel: `${record.origin} → ${record.destination}`,
        subtitle: record.latestLocation,
        speedKmh: liveGpsAuthorized ? effectiveSpeedKmh : undefined,
        accuracyMeters: liveGpsAuthorized ? effectiveAccuracyMeters : undefined,
        lastUpdatedAt: liveGpsAuthorized ? effectiveLastGpsAt : undefined,
        gpsBadgeText: !liveGpsAuthorized
          ? t('trackPublic.privacyLockedTitle')
          : gpsStatus.isLive
            ? t('logistics.nx.liveGpsBadge')
            : gpsStatus.reason === 'stale'
              ? t('logistics.nx.staleGpsBadge')
              : t('logistics.checkpointLabel'),
        isSelected: true,
        origin,
        destination,
        current,
      },
    ];
  }, [
    record,
    hasMapPoints,
    liveGpsAuthorized,
    effectiveLat,
    effectiveLng,
    effectiveSpeedKmh,
    effectiveAccuracyMeters,
    effectiveLastGpsAt,
    statusLabel,
    publicOpStatus,
    gpsStatus.isLive,
    gpsStatus.reason,
    t,
  ]);

  const explicitDisplayStatus = useMemo(() => {
    if (!record) return null;
    if (!authorizedShipment && !liveGpsAuthorized) return null;
    const derived = deriveTrackingDisplayStatus({
      shipmentStatus: authorizedShipment?.status || record.status,
      driverConsentStatus: authorizedShipment?.driverConsentStatus,
      gpsConsentGranted: authorizedShipment?.gpsConsentGranted ?? Boolean(record.liveGpsActive),
      liveGpsEnabled: authorizedShipment?.liveGpsEnabled ?? Boolean(record.liveGpsActive),
      trackingSessionStatus: authorizedShipment?.trackingSessionStatus,
      hasAssignedDriver: Boolean(
        authorizedShipment?.assignedDriverUid || authorizedShipment?.assignedDriverEmail,
      ),
      isGpsSignalFresh: gpsStatus.isLive,
      hasCurrentCoords:
        typeof effectiveLat === 'number' && typeof effectiveLng === 'number',
      lastGpsUpdateAt: effectiveLastGpsAt,
    });
    return {
      code: derived,
      ...getTrackingDisplayStatusLabel(derived, i18n.language),
    };
  }, [record, authorizedShipment, liveGpsAuthorized, gpsStatus.isLive, effectiveLat, effectiveLng, effectiveLastGpsAt, i18n.language]);

  const gpsBannerState = useMemo(() => {
    if (!record) return null;
    if (isCachedOffline || !isBrowserOnline) {
      return {
        tone: 'amber' as const,
        badge: 'OFFLINE',
        title: effectiveLastGpsAt
          ? 'OFFLINE — Showing last known cached location'
          : 'OFFLINE — Showing cached shipment snapshot',
      };
    }
    if (accessState.checked && !liveGpsAuthorized) {
      return {
        tone: 'amber' as const,
        badge: 'PROTECTED',
        title: explicitDisplayStatus?.label || t('trackPublic.privacyLockedTitle'),
      };
    }
    if (gpsStatus.isLive) {
      return {
        tone: 'emerald' as const,
        badge: 'LIVE',
        title: explicitDisplayStatus?.label || t('trackPublic.gpsLiveMsg'),
      };
    }
    if (gpsStatus.reason === 'stale' || effectiveLastGpsAt) {
      return {
        tone: 'amber' as const,
        badge: 'DELAYED',
        title: explicitDisplayStatus?.label || t('trackPublic.gpsOutdatedMsg'),
      };
    }
    return {
      tone: explicitDisplayStatus?.tone === 'danger' ? ('amber' as const) : ('slate' as const),
      badge: explicitDisplayStatus?.code === 'delivered' ? 'DELIVERED' : 'STOPPED',
      title: explicitDisplayStatus?.label || t('trackPublic.gpsNoRecordMsg'),
    };
  }, [record, isCachedOffline, isBrowserOnline, accessState.checked, liveGpsAuthorized, explicitDisplayStatus, effectiveLastGpsAt, gpsStatus.isLive, gpsStatus.reason, t]);

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F1F5F9] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Header */}
      <header className="border-b border-slate-200/90 dark:border-slate-800/90 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md sticky top-0 z-30 shadow-[0_1px_2px_rgba(16,27,53,0.04)]">
        <div aria-hidden="true" className="h-1 w-full bg-gradient-to-r from-[#101B35] via-[#F59E0B] to-amber-400" />
        <div className="max-w-5xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <Link to="/" className="flex items-center gap-2 min-w-0 shrink-0">
            <NexoraLogoMark className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />
            <div className="min-w-0">
              <span className="font-display font-bold text-xs sm:text-sm tracking-tight block leading-none text-[#101B35] dark:text-white truncate">
                NEXORA <span className="text-[#F59E0B]">TRACK</span>
              </span>
              <span className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 block truncate">
                {t('trackPublic.portalTag')}
              </span>
            </div>
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <NexoraConnectButton
              to={nexoraConnectTrackHref}
              unreadCount={user ? messagingUnreadCount : 0}
              compactOnMobile
              ariaLabel={t('nexoraConnect.openAria')}
            />
            <div className="flex items-center">
              <HeaderLanguageToggle
                language={i18n.language}
                onSelect={(code) => handleSelectLanguage(code)}
                ariaLabel={t('common.language')}
              />
            </div>
            <Link
              to={user ? '/hub' : '/auth'}
              className="inline-flex items-center gap-1.5 px-3 h-9 sm:h-10 rounded-xl bg-[#101B35] dark:bg-[#079B87] text-white text-xs font-semibold hover:opacity-90 whitespace-nowrap"
            >
              <span className="hidden min-[380px]:inline">
                {user ? t('serviceHub.backToHubBtn') : t('auth.signInBtn')}
              </span>
              <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Search Banner */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_1px_3px_rgba(16,27,53,0.04)]">
          <div aria-hidden="true" className="h-1 w-full bg-gradient-to-r from-[#F59E0B] to-amber-400" />
          <div className="p-6 sm:p-8 space-y-4">
            <div className="max-w-2xl space-y-1.5">
              <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight text-[#101B35] dark:text-white">
                {FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? t('trackPublic.title') : t('liveTracking.navLabel')}
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? t('trackPublic.subtitle') : t('liveTracking.hubDesc')}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2.5 max-w-2xl">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={queryInput}
                  onChange={(e) => setQueryInput(e.target.value)}
                  placeholder="NXR-2026-8K92PL"
                  aria-label={t('logistics.trackingCode')}
                  className="w-full ps-10 pe-3 min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#F59E0B]"
                />
              </div>
              <button
                type="button"
                onClick={() => setQrModalOpen(true)}
                className="inline-flex items-center justify-center gap-2 px-4 min-h-[46px] rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100/70 text-amber-900 dark:text-amber-300 text-xs font-semibold shrink-0"
              >
                <QrCode className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                <span>{t('trackPublic.scanQrBtn')}</span>
              </button>
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center justify-center gap-2 px-6 min-h-[46px] rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-[#101B35] text-sm font-semibold disabled:opacity-60 shrink-0 transition-colors"
              >
                <MapPin className="w-4 h-4" />
                <span>{loading ? '...' : t('trackPublic.trackBtn')}</span>
              </button>
            </form>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#079B87] shrink-0" />
                <span>{t('trackPublic.privacyNotice')}</span>
              </p>
              <button
                type="button"
                onClick={() => {
                  if (!user || !user.emailVerified) {
                    navigate('/auth');
                  } else {
                    setSajiliOpen(true);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-xl bg-[#101B35] hover:bg-[#19284D] dark:bg-[#079B87] text-white text-xs font-semibold shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? t('trackPublic.sajiliMzigoBtn') : t('liveTracking.createIdBtn')}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* Pending Recipient Tracking Invites Inbox (Authenticated users) */}
        {user && user.emailVerified && pendingInvites.length > 0 && (
          <div className="bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-800 rounded-2xl p-5 space-y-3 shadow-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-display font-bold flex items-center gap-2 text-[#101B35] dark:text-white">
                  <MailCheck className="w-4 h-4 text-[#079B87]" />
                  <span>{t('trackPublic.pendingInvitesTitle')}</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">{t('trackPublic.pendingInvitesSubtitle')}</p>
              </div>
              {inviteNotice && (
                <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  {inviteNotice}
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {pendingInvites.map((inv) => (
                <div
                  key={inv.id}
                  className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-2.5 text-xs"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-[#101B35] dark:text-white">
                        {inv.trackingCode}
                      </span>
                      <span className="text-[11px] text-slate-500">{inv.inviterName}</span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                      {inv.origin} → {inv.destination}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={inviteBusyId === inv.id}
                      onClick={async () => {
                        setInviteBusyId(inv.id);
                        setInviteNotice(null);
                        try {
                          await respondToTrackingInvite({
                            invite: inv,
                            decision: 'accepted',
                            actorUid: user.uid,
                            actorName: profile?.displayName || user.displayName || user.email || 'Recipient',
                            actorEmail: user.email,
                          });
                          setInviteNotice(inv.trackingCode);
                          navigate(`/track/${encodeURIComponent(inv.trackingCode)}`);
                        } finally {
                          setInviteBusyId(null);
                        }
                      }}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-[#079B87] hover:bg-[#067F6F] text-white font-semibold disabled:opacity-50"
                    >
                      {t('trackPublic.inviteAcceptBtn')}
                    </button>
                    <button
                      type="button"
                      disabled={inviteBusyId === inv.id}
                      onClick={async () => {
                        setInviteBusyId(inv.id);
                        try {
                          await respondToTrackingInvite({
                            invite: inv,
                            decision: 'declined',
                            actorUid: user.uid,
                            actorName: profile?.displayName || user.displayName || user.email || 'Recipient',
                            actorEmail: user.email,
                          });
                        } finally {
                          setInviteBusyId(null);
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-medium disabled:opacity-50"
                    >
                      {t('trackPublic.inviteDeclineBtn')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {user && user.emailVerified && shipments.filter((s) => !isTerminalShipmentStatus(s.status)).length > 0 && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-display font-bold flex items-center gap-2 text-[#101B35] dark:text-white">
                <Truck className="w-4 h-4 text-[#079B87]" />
                <span>{t('trackPublic.activeShipmentsTitle')}</span>
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {shipments
                .filter((s) => !isTerminalShipmentStatus(s.status))
                .slice(0, 6)
                .map((s) => (
                  <div
                    key={s.id}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <Link
                        to={`/track/${encodeURIComponent(s.trackingCode)}`}
                        className="font-mono font-bold text-[#101B35] dark:text-white hover:underline block truncate"
                      >
                        {s.trackingCode}
                      </Link>
                      <p className="text-[11px] text-slate-500 truncate">
                        {s.origin} → {s.destination}
                      </p>
                    </div>
                    <a
                      href={buildCustomerTrackingWhatsAppHref({
                        trackingCode: s.trackingCode,
                        trackingUrl: buildPublicTrackingUrl(s.trackingCode, {
                          canonicalOrigin: true,
                        }),
                        routeLabel: `${s.origin} → ${s.destination}`,
                        language: i18n.language,
                        customerPhone: s.recipientPhone,
                      })}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#25D366] hover:bg-[#1FB857] text-slate-950 font-semibold shrink-0"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>{t('trackPublic.shareWhatsAppCustomerShort')}</span>
                    </a>
                  </div>
                ))}
            </div>
          </section>
        )}

        {isCachedOffline && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>{t('trackPublic.offlineBanner')}</span>
          </div>
        )}

        {lookupError && (
          <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
            {lookupError}
          </div>
        )}

        {notFoundCode && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-2">
            <Package className="w-10 h-10 text-slate-400 mx-auto" />
            <h2 className="text-base font-display font-bold">
              {t('trackPublic.notFoundTitle')}
            </h2>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {t('trackPublic.notFoundBody', { code: notFoundCode })}
            </p>
          </div>
        )}

        {!record && !notFoundCode && !loading && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6 shadow-[0_1px_3px_rgba(16,27,53,0.04)]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-lg sm:text-xl font-display font-bold text-[#101B35] dark:text-white">
                  {t('liveTracking.guideHeading')}
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                  {t('liveTracking.guideSubheading')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!user || !user.emailVerified) {
                    navigate('/auth');
                  } else {
                    setSajiliOpen(true);
                  }
                }}
                className="inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-[#101B35] text-xs sm:text-sm font-bold shrink-0 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {user && user.emailVerified ? t('liveTracking.startNowBtn') : t('liveTracking.signInToStartBtn')}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                {
                  icon: QrCode,
                  title: t('liveTracking.steps.createTitle'),
                  desc: t('liveTracking.steps.createDesc'),
                  tone: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-800',
                },
                {
                  icon: MapPin,
                  title: t('liveTracking.steps.mapTitle'),
                  desc: t('liveTracking.steps.mapDesc'),
                  tone: 'bg-teal-50 dark:bg-teal-950/40 text-[#079B87] dark:text-teal-400 border-teal-200 dark:border-teal-800',
                },
                {
                  icon: Lock,
                  title: t('liveTracking.steps.accessTitle'),
                  desc: t('liveTracking.steps.accessDesc'),
                  tone: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800',
                },
                {
                  icon: Clock,
                  title: t('liveTracking.steps.historyTitle'),
                  desc: t('liveTracking.steps.historyDesc'),
                  tone: 'bg-slate-100 dark:bg-slate-800 text-[#101B35] dark:text-slate-200 border-slate-200 dark:border-slate-700',
                },
              ].map((step, idx) => {
                const StepIcon = step.icon;
                return (
                  <div
                    key={step.title}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className={`w-9 h-9 rounded-lg border flex items-center justify-center ${step.tone}`}>
                        <StepIcon className="w-4 h-4" />
                      </div>
                      <span className="font-mono text-[11px] font-bold text-slate-400">
                        0{idx + 1}
                      </span>
                    </div>
                    <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                      {step.title}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {step.desc}
                    </p>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-2 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              <Radio className="w-4 h-4 text-[#079B87] shrink-0" />
              <span>{t('liveTracking.gpsReadyNote')}</span>
            </div>
          </section>
        )}

        {record && statusMeta && (
          <div className="space-y-6">
            {/* Primary Status Card */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                    {t('logistics.trackingCode')}
                  </span>
                  <div className="flex items-center gap-2.5 flex-wrap mt-0.5">
                    <h2 className="font-mono text-xl font-bold">{record.trackingCode}</h2>
                    <span
                      className={`text-xs font-semibold ${
                        statusMeta.group === 'delivered'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : statusMeta.group === 'exception'
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-teal-700 dark:text-teal-400'
                      }`}
                    >
                      · {statusLabel}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                        publicOpStatus === 'moving'
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                          : publicOpStatus === 'stopped'
                            ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
                            : publicOpStatus === 'arrived'
                              ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300'
                              : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {publicOpStatus === 'moving'
                        ? t('logistics.nx.opStatusMoving')
                        : publicOpStatus === 'stopped'
                          ? t('logistics.nx.opStatusStopped')
                          : publicOpStatus === 'arrived'
                            ? t('logistics.nx.opStatusArrived')
                            : t('logistics.nx.opStatusOffline')}
                    </span>
                    {record.deliveryType && (
                      <span className="px-2 py-0.5 rounded border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-200 text-[11px] font-semibold">
                        {t(`eacLogistics.deliveryTypes.${record.deliveryType}`)}
                      </span>
                    )}
                  </div>
                  {(record.pickupSummary && record.destinationSummary) ||
                  (record.deliveryType &&
                    (record.deliveryType === 'same_city' ||
                      record.deliveryType === 'same_region' ||
                      record.deliveryType === 'inter_district') &&
                    record.hubOptional !== false) ? (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                      {record.pickupSummary && record.destinationSummary && (
                        <span>
                          {record.pickupSummary} → {record.destinationSummary}
                        </span>
                      )}
                      {record.deliveryType &&
                        (record.deliveryType === 'same_city' ||
                          record.deliveryType === 'same_region' ||
                          record.deliveryType === 'inter_district') &&
                        record.hubOptional !== false && (
                          <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            {t('eacLogistics.directDeliveryNoHub')}
                          </span>
                        )}
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-col sm:items-end gap-1.5 text-xs text-slate-500">
                  <div className="flex items-center gap-2 flex-wrap">
                    {record.estimatedDeliveryDate && (
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                        <Clock className="w-3.5 h-3.5 text-teal-600" />
                        <span>
                          {t('logistics.nx.etaLabel')}: {record.estimatedDeliveryDate}
                        </span>
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={refreshing}
                      onClick={() => {
                        void runLookup(record.trackingCode, { silent: true });
                        setAccessRefreshTick((n) => n + 1);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                      <span>{t('trackPublic.refreshBtn')}</span>
                    </button>
                    {user && (
                      <Link
                        to={`/ai?q=${encodeURIComponent(`Summarize tracking status, GPS freshness, and any delays for shipment ${record.trackingCode} (${record.origin} -> ${record.destination}).`)}`}
                        className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/80 dark:bg-indigo-950/40 text-xs font-semibold text-indigo-800 dark:text-indigo-300 hover:bg-indigo-100/80"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Ask AI</span>
                      </Link>
                    )}
                    <a
                      href={buildCustomerTrackingWhatsAppHref({
                        trackingCode: record.trackingCode,
                        trackingUrl: buildPublicTrackingUrl(record.trackingCode, {
                          token: urlAccessToken || undefined,
                          canonicalOrigin: true,
                        }),
                        routeLabel: `${record.origin} → ${record.destination}`,
                        language: i18n.language,
                      })}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-[#25D366] hover:bg-[#1FB857] text-slate-950 text-xs font-semibold"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>{t('trackPublic.shareWhatsAppCustomerBtn')}</span>
                    </a>
                    <Link
                      to={nexoraConnectTrackHref}
                      className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/80 dark:bg-teal-950/40 text-xs font-semibold text-[#066B5D] dark:text-teal-300 hover:bg-teal-100/80 dark:hover:bg-teal-950/70"
                    >
                      <NexoraConnectIcon className="w-3.5 h-3.5" />
                      <span>
                        {user
                          ? authorizedShipment
                            ? t('nexoraConnect.messageTransporterBtn')
                            : t('nexoraConnect.askAboutShipmentBtn')
                          : t('nexoraConnect.signInToChatHint')}
                      </span>
                    </Link>
                  </div>
                  {record.deliveredAt && (
                    <div className="flex items-center sm:justify-end gap-1.5 text-emerald-700 dark:text-emerald-400 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {t('trackPublic.deliveredAtLabel')}: {record.deliveredAt.slice(0, 10)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Explicit Real GPS Signal & Privacy Gate Banner (never simulated) */}
              {gpsBannerState && (
                <div
                  className={`p-3.5 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                    gpsBannerState.tone === 'emerald'
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200'
                      : gpsBannerState.tone === 'amber'
                        ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {accessState.checked && !liveGpsAuthorized ? (
                      <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    ) : gpsBannerState.tone === 'emerald' ? (
                      <Radio className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : gpsBannerState.tone === 'amber' ? (
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    ) : (
                      <Radio className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-[10px] font-bold tracking-wider uppercase px-1.5 py-0.5 rounded border border-current/25">
                          {gpsBannerState.badge}
                        </span>
                        <span className="font-semibold">{gpsBannerState.title}</span>
                      </div>
                      {accessState.checked && !liveGpsAuthorized && (
                        <p className="text-[11px] opacity-90">{t('trackPublic.privacyLockedBody')}</p>
                      )}
                    </div>
                  </div>
                  <div className="text-[11px] font-mono opacity-90 flex flex-wrap items-center gap-3 tabular-nums shrink-0">
                    {accessState.checked && !liveGpsAuthorized && !user && (
                      <Link
                        to="/auth"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#101B35] text-white font-sans font-semibold text-[11px]"
                      >
                        {t('trackPublic.signInToUnlockBtn')}
                      </Link>
                    )}
                    {liveGpsAuthorized && effectiveLastGpsAt && (
                      <span>
                        {t('trackPublic.lastUpdatedLabel')}:{' '}
                        {formatUtcToLocalTimestamp(effectiveLastGpsAt, i18n.language)}
                      </span>
                    )}
                    {liveGpsAuthorized &&
                      typeof effectiveLat === 'number' &&
                      typeof effectiveLng === 'number' && (
                        <span>
                          {effectiveLat.toFixed(4)}, {effectiveLng.toFixed(4)}
                        </span>
                      )}
                  </div>
                </div>
              )}

              {/* Non-PII Route Summary Metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block">{t('logistics.origin')}</span>
                  <span className="font-semibold text-sm mt-0.5 block">{record.origin}</span>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block">{t('logistics.destination')}</span>
                  <span className="font-semibold text-sm mt-0.5 block">{record.destination}</span>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block">{t('trackPublic.latestLocation')}</span>
                  <span className="font-semibold text-sm mt-0.5 block">{record.latestLocation}</span>
                  {(effectiveLastGpsAt || sortedEvents[0]?.timestampIso || record.updatedAtIso) && (
                    <span className="text-[11px] font-mono text-slate-500 mt-1 block">
                      {t('trackPublic.lastVerifiedAtLabel')}:{' '}
                      {formatUtcToLocalTimestamp(
                        effectiveLastGpsAt || sortedEvents[0]?.timestampIso || record.updatedAtIso,
                        i18n.language,
                      )}
                    </span>
                  )}
                </div>
              </div>

              {/* Dynamic Estimated Arrival Countdown Timer (only shown when real routing data exists) */}
              {!isTerminalShipmentStatus(record.status) && (
                <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-display font-bold text-slate-900 dark:text-slate-100">
                      <Navigation className="w-4 h-4 text-teal-600 shrink-0" />
                      <span>{t('trackPublic.etaReliableTitle')}</span>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {routeEta.available && (
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {routeEta.mode === 'live_observed'
                            ? t('trackPublic.etaModeLive')
                            : t('trackPublic.etaModeTypical', { speed: routeEta.speedKmh })}
                        </span>
                      )}
                      <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-[11px]">
                        {(['km', 'mi'] as const).map((unit) => (
                          <button
                            key={unit}
                            type="button"
                            onClick={() => setDistanceUnit(unit)}
                            className={`px-2 py-0.5 rounded font-semibold uppercase ${
                              distanceUnit === unit
                                ? 'bg-[#101B35] text-white dark:bg-[#079B87]'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {unit}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {routeEta.available && countdown ? (
                    <div className="space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {t('trackPublic.etaCountdownLabel')}
                        </span>
                        {countdown.overdue ? (
                          <span className="font-mono text-xl sm:text-2xl font-bold text-teal-700 dark:text-teal-400 tabular-nums">
                            {t('trackPublic.etaArrivingSoon')}
                          </span>
                        ) : (
                          <div
                            aria-live="off"
                            className="font-mono text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums flex items-baseline gap-2"
                          >
                            {countdown.days > 0 && (
                              <span>
                                {String(countdown.days).padStart(2, '0')}
                                <span className="text-sm font-sans font-medium text-slate-500 ms-0.5">
                                  {t('trackPublic.etaDaysUnit')}
                                </span>
                              </span>
                            )}
                            <span>
                              {String(countdown.hours).padStart(2, '0')}
                              <span className="text-sm font-sans font-medium text-slate-500 ms-0.5">
                                {t('trackPublic.etaHoursUnit')}
                              </span>
                            </span>
                            <span>
                              {String(countdown.minutes).padStart(2, '0')}
                              <span className="text-sm font-sans font-medium text-slate-500 ms-0.5">
                                {t('trackPublic.etaMinsUnit')}
                              </span>
                            </span>
                            <span className="text-teal-700 dark:text-teal-400">
                              {String(countdown.seconds).padStart(2, '0')}
                              <span className="text-sm font-sans font-medium text-teal-600/80 dark:text-teal-400/80 ms-0.5">
                                {t('trackPublic.etaSecsUnit')}
                              </span>
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs tabular-nums pt-2 border-t border-slate-100 dark:border-slate-800/70">
                        <div>
                          <span className="text-slate-500 block">
                            {t('trackPublic.remainingKmLabel')}
                          </span>
                          <span className="font-bold text-sm mt-0.5 block">
                            {formatDistanceWithUnit(routeEta.remainingKm ?? 0, distanceUnit)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">
                            {t('trackPublic.observedSpeedLabel')}
                          </span>
                          <span className="font-bold text-sm mt-0.5 block">
                            {formatSpeedWithUnit(routeEta.speedKmh ?? 0, distanceUnit)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">
                            {t('trackPublic.etaMinutesLabel')}
                          </span>
                          <span className="font-bold text-sm mt-0.5 block">
                            {routeEta.durationMinutes} min
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">
                            {t('trackPublic.etaArrivalTimeLabel')}
                          </span>
                          <span className="font-bold text-sm text-teal-700 dark:text-teal-400 mt-0.5 block">
                            {routeEta.etaIso
                              ? new Date(routeEta.etaIso).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : '—'}
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">{t('trackPublic.etaUnavailableMsg')}</p>
                  )}
                </div>
              )}

              {/* Visual Progress */}
              {(() => {
                const canonicalSteps: NxShipmentStatus[] = [
                  'shipment_created',
                  'awaiting_pickup',
                  'picked_up',
                  'in_transit',
                  'at_checkpoint',
                  'out_for_delivery',
                  'delivered',
                ];
                const isClosedException =
                  statusMeta.code === 'cancelled' || statusMeta.code === 'returned';
                const isDelayed = statusMeta.group === 'exception' && !isClosedException;
                const firstMeta = getStatusMeta('shipment_created');
                const endMeta = isClosedException ? statusMeta : getStatusMeta('delivered');
                return (
                  <div className="space-y-2">
                    <div className="grid grid-cols-7 gap-1">
                      {canonicalSteps.map((code) => {
                        const step = getStatusMeta(code);
                        const reached = !isClosedException && step.stage <= statusMeta.stage;
                        return (
                          <div
                            key={code}
                            title={getLocalizedStatusLabel(step, i18n.language)}
                            className={`h-2 rounded-sm ${
                              isClosedException
                                ? 'bg-rose-500/70'
                                : reached
                                  ? isDelayed
                                    ? 'bg-rose-500'
                                    : statusMeta.group === 'delivered'
                                      ? 'bg-emerald-600'
                                      : 'bg-[#F59E0B]'
                                  : 'bg-slate-200 dark:bg-slate-800'
                            }`}
                          />
                        );
                      })}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>{getLocalizedStatusLabel(firstMeta, i18n.language)}</span>
                      <span className={isClosedException ? 'text-rose-600 font-semibold' : ''}>
                        {getLocalizedStatusLabel(endMeta, i18n.language)}
                      </span>
                    </div>
                  </div>
                );
              })()}

              {(record.carrierName || record.externalTrackingNumber) && (
                <div className="text-xs text-slate-500 flex flex-wrap items-center gap-3 pt-1">
                  {record.carrierName && (
                    <span>
                      {t('trackPublic.carrierLabel')}: <strong>{record.carrierName}</strong>
                    </span>
                  )}
                  {record.externalTrackingNumber && (
                    <span className="font-mono">Ref: {record.externalTrackingNumber}</span>
                  )}
                </div>
              )}
            </div>

            {/* Map + Timeline Split */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Public Timeline */}
              <div
                className={`${
                  hasMapPoints ? 'lg:col-span-6' : 'lg:col-span-12'
                } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4`}
              >
                <h3 className="text-sm font-display font-bold">
                  {t('trackPublic.historyHeading')}
                </h3>
                {sortedEvents.length === 0 ? (
                  <p className="text-xs text-slate-500">{t('logistics.nx.noEventsYet')}</p>
                ) : (
                  <div className="space-y-3 border-s-2 border-slate-200 dark:border-slate-800 ms-2 ps-4">
                    {sortedEvents.map((ev, idx) => {
                      const evMeta = getStatusMeta(ev.status);
                      const evLabel = getLocalizedStatusLabel(evMeta, i18n.language);
                      return (
                        <div key={`${ev.timestampIso}-${idx}`} className="relative text-xs space-y-0.5">
                          <span
                            className={`w-2.5 h-2.5 rounded-full absolute -start-[21px] top-1 ring-2 ring-white dark:ring-slate-900 ${
                              idx === 0 ? 'bg-teal-600' : 'bg-slate-400'
                            }`}
                          />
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

              {/* Non-PII Live / Satellite Route Map */}
              {hasMapPoints && (
                <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-display font-bold">{t('trackPublic.routeMapLabel')}</span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950 text-[11px]">
                        {(['roadmap', 'satellite', 'hybrid'] as const).map((layer) => (
                          <button
                            key={layer}
                            type="button"
                            onClick={() => setMapTypeId(layer)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold capitalize ${
                              mapTypeId === layer
                                ? 'bg-[#101B35] text-white dark:bg-[#079B87]'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {layer === 'satellite' && <Layers className="w-3 h-3" />}
                            <span>{t(`logistics.nx.mapLayer_${layer}`, { defaultValue: layer })}</span>
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowNasaOverlay((v) => !v)}
                        title={`NASA GIBS VIIRS Earth Observation (${nasaDateIso})`}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold ${
                          showNasaOverlay
                            ? 'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-700 dark:bg-sky-950/40 dark:text-sky-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Globe className="w-3 h-3" />
                        <span>NASA</span>
                      </button>
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold text-slate-600 dark:text-slate-300">
                        <Radio
                          className={`w-3 h-3 ${
                            gpsStatus.isLive
                              ? 'text-emerald-600'
                              : isCachedOffline || !isBrowserOnline || effectiveLastGpsAt
                                ? 'text-amber-500'
                                : 'text-slate-400'
                          }`}
                        />
                        <span>
                          {isCachedOffline || !isBrowserOnline
                            ? 'OFFLINE'
                            : gpsStatus.isLive
                              ? 'LIVE'
                              : effectiveLastGpsAt
                                ? 'LAST KNOWN'
                                : 'OFFLINE'}
                        </span>
                      </span>
                    </div>
                  </div>
                  <div className="h-[320px] w-full bg-slate-100 dark:bg-slate-950">
                    <GoogleLiveTrackMap
                      items={publicMapItems}
                      selectedId={record.shipmentId || record.trackingCode}
                      defaultCenter={mapCenter}
                      defaultZoom={6}
                      language={i18n.language}
                      mapTypeId={mapTypeId}
                      showNasaOverlay={showNasaOverlay}
                      nasaDateIso={nasaDateIso}
                      routeHistory={liveGpsAuthorized ? liveRouteHistory : []}
                      publicMode
                      onRouteComputed={setGoogleRouteInfo}
                      className="w-full h-full"
                    />
                  </div>
                  <div className="px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {googleRouteInfo
                        ? t('logistics.nx.roadRouteSummary', {
                            km: googleRouteInfo.distanceKm,
                            min: googleRouteInfo.durationMinutes,
                            provider: 'Google Maps',
                          })
                        : t('logistics.nx.markersOnlyNotice')}
                    </span>
                    <span className="uppercase font-mono text-[10px] text-slate-400">
                      {publicOpStatus}
                    </span>
                  </div>
                  {(mapTypeId !== 'roadmap' || showNasaOverlay) && (
                    <div className="px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-sky-50/50 dark:bg-sky-950/20 text-[10px] text-slate-600 dark:text-slate-300 flex items-center justify-between gap-2">
                      <span>{SATELLITE_IMAGERY_DISCLAIMER}</span>
                      {showNasaOverlay && (
                        <span className="font-mono text-sky-700 dark:text-sky-300 shrink-0">
                          {nasaDateIso}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Recipient Delivery Confirmation (Zero Public PII Exposure) */}
            {record.status !== 'cancelled' && record.status !== 'returned' && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-display font-bold flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-[#079B87]" />
                      <span>{t('trackPublic.confirmSectionTitle')}</span>
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {t('trackPublic.confirmSectionSub')}
                    </p>
                  </div>
                </div>

                {customerConfirmation || record.customerConfirmed ? (
                  <div className="p-4 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs space-y-1">
                    <div className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{t('trackPublic.confirmVerifiedTitle')}</span>
                    </div>
                    <p className="text-emerald-700 dark:text-emerald-400 font-mono text-[11px]">
                      {(customerConfirmation?.confirmedAtIso || record.customerConfirmedAt || '').slice(0, 19).replace('T', ' ')}
                    </p>
                    {customerConfirmation?.confirmationNote && (
                      <p className="text-slate-700 dark:text-slate-200 pt-1">
                        {customerConfirmation.confirmationNote}
                      </p>
                    )}
                  </div>
                ) : user && user.emailVerified ? (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setConfirmError(null);
                      setConfirmSuccess(null);
                      setConfirmBusy(true);
                      try {
                        const created = await confirmCustomerDeliveryAtomic({
                          publicRecord: record,
                          actorUid: user.uid,
                          pin: confirmPinInput.trim() || undefined,
                          confirmationNote: confirmNoteInput.trim() || undefined,
                        });
                        setCustomerConfirmation(created);
                        setConfirmPinInput('');
                        setConfirmNoteInput('');
                        setConfirmSuccess(t('trackPublic.confirmSuccessToast'));
                      } catch (err) {
                        setConfirmError(getFriendlyErrorMessage(err));
                      } finally {
                        setConfirmBusy(false);
                      }
                    }}
                    className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
                  >
                    <div>
                      <label className="block text-xs font-medium mb-1">
                        {t('trackPublic.confirmPinInputLabel')}
                      </label>
                      <input
                        type="password"
                        value={confirmPinInput}
                        onChange={(e) => setConfirmPinInput(e.target.value)}
                        placeholder="••••"
                        className="w-full px-3 min-h-[42px] text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">
                        {t('trackPublic.confirmNoteInputLabel')}
                      </label>
                      <input
                        type="text"
                        value={confirmNoteInput}
                        onChange={(e) => setConfirmNoteInput(e.target.value)}
                        className="w-full px-3 min-h-[42px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <button
                        type="submit"
                        disabled={confirmBusy}
                        className="w-full px-4 min-h-[42px] rounded-lg bg-[#079B87] hover:opacity-90 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        {confirmBusy ? '...' : t('trackPublic.confirmDeliveryAction')}
                      </button>
                    </div>
                    {confirmError && (
                      <p className="sm:col-span-3 text-xs text-rose-600">{confirmError}</p>
                    )}
                    {confirmSuccess && (
                      <p className="sm:col-span-3 text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                        {confirmSuccess}
                      </p>
                    )}
                  </form>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                    <span className="text-slate-600 dark:text-slate-300">
                      {t('trackPublic.confirmSignInRequired')}
                    </span>
                    <Link
                      to="/auth"
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#101B35] dark:bg-[#079B87] text-white font-semibold shrink-0"
                    >
                      <span>{t('auth.signInBtn')}</span>
                      <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                    </Link>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      <footer className="max-w-5xl mx-auto px-4 pb-8 pt-2">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <NexoraLogoMark className="w-8 h-8 shrink-0" />
            <div className="text-xs">
              <p className="font-display font-bold text-[#101B35] dark:text-white">
                {t('trackPublic.poweredByPrefix')} NEXORA MAX
              </p>
              <p className="text-slate-500 dark:text-slate-400">
                {t('trackPublic.poweredBySubtitle')}
              </p>
            </div>
          </div>
          <Link
            to="/welcome"
            className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[38px] rounded-xl bg-[#101B35] hover:bg-[#19284D] dark:bg-[#079B87] text-white text-xs font-semibold shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t('trackPublic.downloadAppBtn')}</span>
          </Link>
        </div>
      </footer>

      <QrCodeLookupModal
        isOpen={qrModalOpen}
        onClose={() => setQrModalOpen(false)}
        onCodeDetected={(code) => {
          setQrModalOpen(false);
          setQueryInput(code);
          navigate(`/track/${encodeURIComponent(code)}`);
        }}
      />

      <SajiliMzigoWizard
        open={sajiliOpen}
        onClose={() => setSajiliOpen(false)}
        onCreated={(res) => {
          setSajiliOpen(false);
          navigate(`/track/${encodeURIComponent(res.trackingCode)}`);
        }}
      />
    </div>
  );
}
