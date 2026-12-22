import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Ban,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Info,
  MapPin,
  MessageCircle,
  Navigation,
  PackageCheck,
  QrCode,
  Radio,
  RefreshCw,
  Send,
  Share2,
  ShieldCheck,
  Truck,
  UserX,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { NexoraConnectIcon } from '../messaging/NexoraConnectButton';
import {
  buildNexoraConnectUrl,
  resolveShipmentChatPeer,
} from '../../../shared/messagingEngine';
import {
  buildCustomerTrackingWhatsAppHref,
  buildPublicTrackingUrl,
  copyTextSafe,
  shareTrackingDetails,
} from '../../lib/trackingShare';
import {
  fetchShipmentWhatsAppLogsApi,
  sendTrackingLinkWhatsAppApi,
} from '../../services/whatsappService';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import {
  resolveEffectiveDriverConsentStatus,
} from '../../../shared/driverGpsConsent';
import { notifyDriverConsentRequestApi } from '../../services/gpsGatewayService';
import {
  canTransitionShipmentStatus,
  computeReliableEtaEstimate,
  DEFAULT_GPS_STALE_THRESHOLD_SEC,
  evaluateGpsSignal,
  getLocalizedStatusLabel,
  getStatusMeta,
  getSuggestedNextStatus,
  isTerminalShipmentStatus,
  NX_SHIPMENT_STATUS_LIST,
} from '../../../shared/nexoraTrackEngine';
import type {
  Driver,
  NxShipmentStatus,
  Shipment,
  ShipmentEvent,
  SupportedLanguage,
  WhatsAppMessageRecord,
} from '../../types/domain';

interface ShipmentDetailDrawerProps {
  shipment: Shipment;
  events: ShipmentEvent[];
  drivers?: Driver[];
  busy: boolean;
  staleThresholdSec?: number;
  gpsIntervalSec?: 30 | 60 | 180;
  fmtMoney: (val: number, cur?: Shipment['currency']) => string;
  fmtDate: (val: string) => string;
  onClose: () => void;
  onOpenQr: (shipment: Shipment) => void;
  onOpenPod: (shipment: Shipment) => void;
  onFocusMap: (shipmentId: string) => void;
  onSyncPublic: (shipment: Shipment) => Promise<void>;
  onAssignDriver?: (params: {
    shipment: Shipment;
    driverName?: string;
    assignedDriverEmail?: string;
    assignedDriverUid?: string;
    vehicleReg?: string;
  }) => Promise<void>;
  onCancelShipment?: (params: {
    shipment: Shipment;
    reason?: string;
  }) => Promise<void>;
  onTransitionStatus: (params: {
    shipment: Shipment;
    nextStatus: NxShipmentStatus;
    location: string;
    description: string;
  }) => Promise<void>;
  onRecordGpsPing: (params: {
    shipment: Shipment;
    latitude: number;
    longitude: number;
    accuracyMeters?: number;
    locationNote?: string;
    gpsConsentGranted: boolean;
  }) => Promise<void>;
  onToggleLiveGps: (params: {
    shipment: Shipment;
    liveGpsEnabled: boolean;
    gpsConsentGranted: boolean;
  }) => Promise<void>;
}

export function ShipmentDetailDrawer({
  shipment,
  events,
  drivers = [],
  busy,
  staleThresholdSec = DEFAULT_GPS_STALE_THRESHOLD_SEC,
  gpsIntervalSec = 60,
  fmtMoney,
  fmtDate,
  onClose,
  onOpenQr,
  onOpenPod,
  onFocusMap,
  onSyncPublic,
  onAssignDriver,
  onCancelShipment,
  onTransitionStatus,
  onRecordGpsPing,
  onToggleLiveGps,
}: ShipmentDetailDrawerProps) {
  const { t, i18n } = useTranslation();
  const { user, activeBusiness } = useAuth();
  const shipmentEvents = events
    .filter((e) => e.shipmentId === shipment.id)
    .sort((a, b) => b.timestampIso.localeCompare(a.timestampIso));

  const meta = getStatusMeta(shipment.status);
  const statusLabel = getLocalizedStatusLabel(meta, i18n.language);
  const terminal = isTerminalShipmentStatus(shipment.status);

  const [nextStatus, setNextStatus] = useState<NxShipmentStatus>(
    getSuggestedNextStatus(shipment.status),
  );
  const [locationInput, setLocationInput] = useState(
    shipment.latestLocation || shipment.origin,
  );
  const [descriptionInput, setDescriptionInput] = useState('');
  const [statusError, setStatusError] = useState<string | null>(null);

  const [driverNameInput, setDriverNameInput] = useState(shipment.driverName || '');
  const [driverEmailInput, setDriverEmailInput] = useState(shipment.assignedDriverEmail || '');
  const [driverSaveMsg, setDriverSaveMsg] = useState<string | null>(null);

  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelReasonInput, setCancelReasonInput] = useState('');

  const [consentChecked, setConsentChecked] = useState(Boolean(shipment.gpsConsentGranted));
  const [autoSharing, setAutoSharing] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const [shareState, setShareState] = useState<'idle' | 'done'>('idle');
  const [waLogs, setWaLogs] = useState<WhatsAppMessageRecord[]>([]);
  const [waBusy, setWaBusy] = useState(false);
  const [waNotice, setWaNotice] = useState<string | null>(null);
  const [consentNotifyBusy, setConsentNotifyBusy] = useState(false);
  const [consentNotifyMsg, setConsentNotifyMsg] = useState<string | null>(null);
  const intervalRef = useRef<number | null>(null);

  const handleCopyCode = async () => {
    const ok = await copyTextSafe(shipment.trackingCode);
    if (ok) {
      setCodeCopied(true);
      window.setTimeout(() => setCodeCopied(false), 2000);
    }
  };

  const handleShareTracking = async () => {
    const result = await shareTrackingDetails({
      trackingCode: shipment.trackingCode,
      routeLabel: `${shipment.origin} → ${shipment.destination}`,
      language: i18n.language,
    });
    if (result === 'shared' || result === 'copied') {
      setShareState('done');
      window.setTimeout(() => setShareState('idle'), 2200);
    }
  };

  useEffect(() => {
    setNextStatus(getSuggestedNextStatus(shipment.status));
    setLocationInput(shipment.latestLocation || shipment.origin);
    setConsentChecked(Boolean(shipment.gpsConsentGranted));
    setDriverNameInput(shipment.driverName || '');
    setDriverEmailInput(shipment.assignedDriverEmail || '');
    setDriverSaveMsg(null);
    setCancelConfirmOpen(false);
    setCancelReasonInput('');
    setWaNotice(null);
    setConsentNotifyMsg(null);
  }, [shipment]);

  useEffect(() => {
    let cancelled = false;
    if (!shipment.id || !shipment.businessId) return;
    void fetchShipmentWhatsAppLogsApi(shipment.id, shipment.businessId).then((logs) => {
      if (!cancelled) setWaLogs(logs);
    });
    return () => {
      cancelled = true;
    };
  }, [shipment.id, shipment.businessId]);

  const handleSendCloudApiTracking = async () => {
    if (!shipment.recipientPhone?.trim()) return;
    setWaBusy(true);
    setWaNotice(null);
    try {
      const publicUrl = buildPublicTrackingUrl(shipment.trackingCode, { canonicalOrigin: true });
      const res = await sendTrackingLinkWhatsAppApi({
        businessId: shipment.businessId,
        shipmentId: shipment.id,
        trackingCode: shipment.trackingCode,
        customerPhone: shipment.recipientPhone.trim(),
        dialCode: shipment.recipientDialCode,
        recipientName: shipment.recipientName,
        businessName: activeBusiness?.name,
        routeLabel: `${shipment.origin} → ${shipment.destination}`,
        publicUrl,
        consentGranted: shipment.whatsappConsentGranted !== false,
        language: (i18n.language || activeBusiness?.language || 'en') as SupportedLanguage,
        idempotencyKey: `manual_${shipment.id}_${Date.now()}`,
      });
      if (res.sent) {
        setWaNotice(t('trackPublic.waSentNotice'));
      } else if (res.optedOut) {
        setWaNotice(t('trackPublic.waOptedOutNotice'));
      } else {
        setWaNotice(t('trackPublic.waQueuedNotice'));
      }
      const refreshed = await fetchShipmentWhatsAppLogsApi(shipment.id, shipment.businessId);
      setWaLogs(refreshed);
    } finally {
      setWaBusy(false);
    }
  };

  useEffect(() => {
    return () => {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, []);

  const effectiveDriverConsent = resolveEffectiveDriverConsentStatus(shipment);
  const hasExternalDriverAssigned = Boolean(
    (shipment.assignedDriverUid && shipment.assignedDriverUid !== user?.uid) ||
      (shipment.assignedDriverEmail &&
        shipment.assignedDriverEmail.trim().toLowerCase() !== (user?.email || '').trim().toLowerCase()),
  );

  // Stop local GPS polling immediately if shipment changes, reaches terminal state, or consent is revoked/declined
  useEffect(() => {
    if (
      intervalRef.current !== null &&
      (terminal || effectiveDriverConsent === 'declined' || effectiveDriverConsent === 'revoked')
    ) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
      setAutoSharing(false);
    }
  }, [terminal, effectiveDriverConsent]);

  useEffect(() => {
    return () => {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      setAutoSharing(false);
    };
  }, [shipment.id]);

  const handleSendDriverConsentRequest = async () => {
    if (!shipment.id || !shipment.businessId) return;
    setConsentNotifyBusy(true);
    setConsentNotifyMsg(null);
    try {
      const res = await notifyDriverConsentRequestApi({
        businessId: shipment.businessId,
        shipmentId: shipment.id,
        trackingCode: shipment.trackingCode,
        ownerBusinessName: activeBusiness?.name,
        language: i18n.language || activeBusiness?.language || 'sw',
      });
      if (!res.ok) {
        setConsentNotifyMsg(res.error || t('common.errorOccurred'));
      } else if (res.pushSentCount > 0) {
        setConsentNotifyMsg(`Request sent (${res.pushSentCount} push + in-app notification).`);
      } else if (!res.pushConfigured) {
        setConsentNotifyMsg('In-app request saved. Push server key not configured yet.');
      } else {
        setConsentNotifyMsg('In-app request saved. Driver has no active push token yet.');
      }
    } catch (err) {
      setConsentNotifyMsg(getFriendlyErrorMessage(err));
    } finally {
      setConsentNotifyBusy(false);
    }
  };

  const gpsEval = evaluateGpsSignal({
    liveGpsEnabled: shipment.liveGpsEnabled,
    gpsConsentGranted: shipment.gpsConsentGranted,
    lastGpsUpdateAt: shipment.lastGpsUpdateAt,
    hasCurrentCoords:
      typeof shipment.currentLat === 'number' && typeof shipment.currentLng === 'number',
    staleThresholdSec,
  });

  const liveEta = computeReliableEtaEstimate({
    status: shipment.status,
    liveGpsActive: gpsEval.isLive,
    lastGpsUpdateAt: shipment.lastGpsUpdateAt,
    currentLat: shipment.currentLat,
    currentLng: shipment.currentLng,
    destinationLat: shipment.destinationLat,
    destinationLng: shipment.destinationLng,
    speedKmh: shipment.gpsSpeedKmh,
    staleThresholdSec,
  });

  const handleStatusSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusError(null);
    const lastEv = shipmentEvents[0];
    const check = canTransitionShipmentStatus({
      currentStatus: shipment.status,
      nextStatus,
      lastEventStatus: lastEv?.status,
      lastEventLocation: lastEv?.location,
      nextLocation: locationInput,
    });
    if (!check.allowed) {
      setStatusError(check.reason || t('common.errorOccurred'));
      return;
    }

    try {
      await onTransitionStatus({
        shipment,
        nextStatus,
        location: locationInput.trim() || shipment.origin,
        description:
          descriptionInput.trim() ||
          `${getStatusMeta(nextStatus).enLabel} at ${locationInput.trim() || shipment.origin}`,
      });
      setDescriptionInput('');
    } catch (err) {
      setStatusError(getFriendlyErrorMessage(err));
    }
  };

  const captureBrowserGpsAndSend = async () => {
    setGpsError(null);
    if (hasExternalDriverAssigned && effectiveDriverConsent !== 'accepted') {
      setGpsError(t('logistics.nx.gpsConsentRequired'));
      return;
    }
    if (!consentChecked) {
      setGpsError(t('logistics.nx.gpsConsentRequired'));
      return;
    }
    if (!navigator.geolocation) {
      setGpsError('Geolocation is not supported by this browser.');
      return;
    }

    setGpsBusy(true);
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 10000,
        });
      });

      await onRecordGpsPing({
        shipment,
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracyMeters: pos.coords.accuracy,
        locationNote: `Vehicle GPS (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`,
        gpsConsentGranted: true,
      });
    } catch (err) {
      setGpsError(getFriendlyErrorMessage(err));
    } finally {
      setGpsBusy(false);
    }
  };

  const toggleContinuousGps = async () => {
    setGpsError(null);
    if (autoSharing) {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      setAutoSharing(false);
      await onToggleLiveGps({
        shipment,
        liveGpsEnabled: false,
        gpsConsentGranted: consentChecked,
      });
      return;
    }

    if (hasExternalDriverAssigned && effectiveDriverConsent !== 'accepted') {
      setGpsError(t('logistics.nx.gpsConsentRequired'));
      return;
    }

    if (!consentChecked) {
      setGpsError(t('logistics.nx.gpsConsentRequired'));
      return;
    }

    await captureBrowserGpsAndSend();
    setAutoSharing(true);
    intervalRef.current = window.setInterval(() => {
      void captureBrowserGpsAndSend();
    }, gpsIntervalSec * 1000);
  };

  const canonicalSteps: NxShipmentStatus[] = [
    'shipment_created',
    'awaiting_pickup',
    'picked_up',
    'in_transit',
    'at_checkpoint',
    'out_for_delivery',
    'delivered',
  ];
  const isCancelledOrClosed = meta.code === 'cancelled' || meta.code === 'returned';
  const isException = meta.group === 'exception';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-end bg-slate-950/60 backdrop-blur-xs">
      <div className="w-full max-w-2xl h-full bg-white dark:bg-slate-900 border-s border-slate-200 dark:border-slate-800 shadow-2xl overflow-y-auto p-6 space-y-5">
        {/* Top Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-lg font-bold text-slate-900 dark:text-slate-100 select-all">
                {shipment.trackingCode}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {codeCopied ? (
                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>
                  {codeCopied ? t('logistics.nx.copiedCode') : t('logistics.nx.copyCode')}
                </span>
              </button>
              <span
                className={`px-2 py-0.5 rounded border text-xs font-semibold ${
                  meta.group === 'delivered'
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                    : isException
                      ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                      : 'bg-teal-50 dark:bg-teal-950/50 border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300'
                }`}
              >
                {statusLabel}
              </span>
            </div>
            {shipment.shipmentName && (
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200 mt-1">
                {shipment.shipmentName}
              </p>
            )}
            <p className="text-xs text-slate-500 mt-0.5">
              {shipment.origin} → {shipment.destination} · {shipment.cargoDescription}
            </p>
            <p className="text-[11px] font-mono text-slate-400 mt-0.5">
              {t('logistics.nx.createdDateLabel')}:{' '}
              {shipment.createdAtIso
                ? shipment.createdAtIso.slice(0, 16).replace('T', ' ')
                : fmtDate(shipment.scheduledDate)}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Action Strip */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenQr(shipment)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <QrCode className="w-3.5 h-3.5 text-teal-600" />
            <span>{t('logistics.nx.qrLabelBtn')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleShareTracking()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {shareState === 'done' ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Share2 className="w-3.5 h-3.5 text-teal-600" />
            )}
            <span>
              {shareState === 'done'
                ? t('logistics.nx.sharedTracking')
                : t('logistics.nx.shareTracking')}
            </span>
          </button>

          <a
            href={buildCustomerTrackingWhatsAppHref({
              trackingCode: shipment.trackingCode,
              trackingUrl: buildPublicTrackingUrl(shipment.trackingCode, {
                canonicalOrigin: true,
              }),
              routeLabel: `${shipment.origin} → ${shipment.destination}`,
              language: i18n.language,
              customerPhone: shipment.recipientPhone,
            })}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#25D366] hover:bg-[#1FB857] text-slate-950 text-xs font-semibold"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>{t('trackPublic.shareWhatsAppCustomerBtn')}</span>
          </a>

          <a
            href={`/track/${encodeURIComponent(shipment.trackingCode)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>{t('logistics.nx.openPublicPage')}</span>
          </a>

          <Link
            to={buildNexoraConnectUrl({
              from: 'logistics',
              chat:
                resolveShipmentChatPeer({
                  currentUid: user?.uid,
                  ownerId: shipment.ownerId,
                  createdBy: shipment.createdBy,
                  assignedDriverUid: shipment.assignedDriverUid,
                }) || undefined,
              shipment: shipment.trackingCode,
              shipmentId: shipment.id,
              route: `${shipment.origin} -> ${shipment.destination}`,
              cargo: shipment.cargoDescription,
              businessId: shipment.businessId,
              businessName: activeBusiness?.name,
              status: shipment.status,
            })}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-xs font-semibold text-[#066B5D] dark:text-teal-300 hover:bg-teal-100/80 dark:hover:bg-teal-950/70"
          >
            <NexoraConnectIcon className="w-3.5 h-3.5" />
            <span>{t('nexoraConnect.messageTransporterBtn')}</span>
          </Link>

          <button
            type="button"
            onClick={() => {
              onFocusMap(shipment.id);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <MapPin className="w-3.5 h-3.5 text-indigo-600" />
            <span>{t('logistics.locateOnMap')}</span>
          </button>

          {!terminal && (
            <button
              type="button"
              onClick={() => onOpenPod(shipment)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
            >
              <PackageCheck className="w-3.5 h-3.5" />
              <span>{t('logistics.nx.capturePodBtn')}</span>
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => void onSyncPublic(shipment)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            title="Sync non-PII tracking snapshot to public portal"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('logistics.nx.syncPublicBtn')}</span>
          </button>
          {!terminal && onCancelShipment && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setCancelConfirmOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 dark:border-rose-900 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50"
            >
              <Ban className="w-3.5 h-3.5" />
              <span>{t('logistics.nx.cancelShipmentBtn')}</span>
            </button>
          )}
        </div>

        {!terminal && cancelConfirmOpen && onCancelShipment && (
          <div className="p-3.5 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 space-y-2.5 text-xs">
            <p className="font-semibold text-rose-800 dark:text-rose-300">
              {t('logistics.nx.cancelShipmentConfirm')}
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={cancelReasonInput}
                onChange={(e) => setCancelReasonInput(e.target.value)}
                placeholder={t('logistics.nx.cancelReasonPlaceholder')}
                className="flex-1 px-3 py-2 rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-950 text-xs"
              />
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setStatusError(null);
                  await onCancelShipment({
                    shipment,
                    reason: cancelReasonInput.trim() || undefined,
                  });
                  setCancelConfirmOpen(false);
                }}
                className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold shrink-0 disabled:opacity-50"
              >
                {busy ? '...' : t('logistics.nx.confirmCancelBtn')}
              </button>
            </div>
          </div>
        )}

        {/* Canonical Milestone Progress Visual */}
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {t('logistics.nx.timelineProgress')}
            </span>
            <span className="font-mono text-slate-500">
              {isCancelledOrClosed ? statusLabel : `Stage ${Math.min(12, meta.stage)} / 12`}
            </span>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {canonicalSteps.map((stepCode) => {
              const stepMeta = getStatusMeta(stepCode);
              const reached = !isCancelledOrClosed && stepMeta.stage <= meta.stage;
              return (
                <div
                  key={stepCode}
                  title={getLocalizedStatusLabel(stepMeta, i18n.language)}
                  className={`h-2 rounded-sm ${
                    isCancelledOrClosed
                      ? 'bg-rose-500/70'
                      : reached
                        ? isException
                          ? 'bg-amber-600'
                          : 'bg-teal-600'
                        : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                />
              );
            })}
          </div>
          {shipment.estimatedDeliveryDate && (
            <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              <span>
                {t('logistics.nx.etaLabel')}: {fmtDate(shipment.estimatedDeliveryDate)}
              </span>
            </p>
          )}
          {liveEta.available && liveEta.etaIso && (
            <p className="text-[11px] font-mono-tabular text-teal-700 dark:text-teal-400 flex items-center gap-1.5">
              <Navigation className="w-3.5 h-3.5" />
              <span>
                {t('logistics.nx.etaPreviewLabel')}: ~{liveEta.durationMinutes} min ({liveEta.remainingKm} km · {liveEta.speedKmh} km/h · {liveEta.etaIso.slice(11, 16)} UTC)
              </span>
            </p>
          )}
        </div>

        {/* Internal Private Details Grid (NEVER exposed on public tracking) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
            <p className="font-semibold text-slate-500 uppercase tracking-wider text-[10px]">
              {t('logistics.nx.senderDetails')}
            </p>
            <p className="font-medium text-slate-900 dark:text-slate-100">
              {shipment.senderName || '—'}
            </p>
            {shipment.senderPhone && <p className="text-slate-500">{shipment.senderPhone}</p>}
            {shipment.senderAddress && <p className="text-slate-500">{shipment.senderAddress}</p>}
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
            <p className="font-semibold text-slate-500 uppercase tracking-wider text-[10px]">
              {t('logistics.nx.recipientDetails')}
            </p>
            <p className="font-medium text-slate-900 dark:text-slate-100">
              {shipment.recipientName || '—'}
            </p>
            {shipment.recipientPhone && <p className="text-slate-500">{shipment.recipientPhone}</p>}
            {shipment.recipientAddress && (
              <p className="text-slate-500">{shipment.recipientAddress}</p>
            )}
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
            <p className="font-semibold text-slate-500 uppercase tracking-wider text-[10px]">
              {t('logistics.nx.packageSpecs')}
            </p>
            <p className="text-slate-700 dark:text-slate-200">
              {shipment.weightKg} kg
              {shipment.dimensionsCm
                ? ` · ${shipment.dimensionsCm.lengthCm} × ${shipment.dimensionsCm.widthCm} × ${shipment.dimensionsCm.heightCm} cm`
                : ''}
            </p>
            <p className="font-mono font-semibold text-teal-700 dark:text-teal-400">
              {t('logistics.deliveryFee')}: {fmtMoney(shipment.deliveryFee, shipment.currency)}
            </p>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
            <p className="font-semibold text-slate-500 uppercase tracking-wider text-[10px]">
              {t('logistics.nx.assignmentSpecs')}
            </p>
            <p className="text-slate-700 dark:text-slate-200">
              {[shipment.carrierName, shipment.vehicleReg, shipment.driverName]
                .filter(Boolean)
                .join(' • ') || '—'}
            </p>
            {shipment.assignedDriverEmail && (
              <p className="font-mono text-[11px] text-teal-700 dark:text-teal-400 truncate">
                {shipment.assignedDriverEmail}
              </p>
            )}
            {shipment.externalTrackingNumber && (
              <p className="font-mono text-slate-500">Ref: {shipment.externalTrackingNumber}</p>
            )}
            {!terminal && onAssignDriver && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <input
                  type="text"
                  list="drawer-drivers-list"
                  value={driverNameInput}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setDriverNameInput(nextName);
                    const matched = drivers.find(
                      (d) => d.fullName.trim().toLowerCase() === nextName.trim().toLowerCase(),
                    );
                    if (matched?.driverEmail && !driverEmailInput.trim()) {
                      setDriverEmailInput(matched.driverEmail);
                    }
                  }}
                  placeholder={t('logistics.driversTab')}
                  className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <datalist id="drawer-drivers-list">
                  {drivers.map((d) => (
                    <option key={d.id} value={d.fullName} />
                  ))}
                </datalist>
                <div className="flex items-center gap-1.5">
                  <input
                    type="email"
                    value={driverEmailInput}
                    onChange={(e) => setDriverEmailInput(e.target.value)}
                    placeholder={t('logistics.nx.assignDriverEmail')}
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      const matched = drivers.find(
                        (d) =>
                          d.fullName.trim().toLowerCase() === driverNameInput.trim().toLowerCase() ||
                          (d.driverEmail &&
                            d.driverEmail.trim().toLowerCase() === driverEmailInput.trim().toLowerCase()),
                      );
                      await onAssignDriver({
                        shipment,
                        driverName: driverNameInput.trim() || undefined,
                        assignedDriverEmail: driverEmailInput.trim().toLowerCase() || undefined,
                        assignedDriverUid: matched?.accountUid,
                        vehicleReg: shipment.vehicleReg,
                      });
                      setDriverSaveMsg(t('common.saved'));
                    }}
                    className="px-2.5 py-1.5 rounded bg-slate-900 dark:bg-teal-600 text-white text-[11px] font-semibold shrink-0 disabled:opacity-50"
                  >
                    {t('common.save')}
                  </button>
                  {(shipment.driverName || shipment.assignedDriverEmail || shipment.assignedDriverUid) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setDriverNameInput('');
                        setDriverEmailInput('');
                        await onAssignDriver({
                          shipment,
                          driverName: undefined,
                          assignedDriverEmail: undefined,
                          assignedDriverUid: undefined,
                          vehicleReg: shipment.vehicleReg,
                        });
                        setDriverSaveMsg(t('logistics.nx.driverUnassigned'));
                      }}
                      title={t('logistics.nx.unassignDriverBtn')}
                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 disabled:opacity-50"
                    >
                      <UserX className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {driverSaveMsg && (
                  <p className="text-[11px] text-emerald-600 font-medium">{driverSaveMsg}</p>
                )}
                {(shipment.assignedDriverUid || shipment.assignedDriverEmail) &&
                  effectiveDriverConsent === 'pending' && (
                    <div className="pt-1.5 space-y-1">
                      <button
                        type="button"
                        disabled={consentNotifyBusy || busy}
                        onClick={() => void handleSendDriverConsentRequest()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold disabled:opacity-50"
                      >
                        <Send className="w-3 h-3" />
                        <span>{consentNotifyBusy ? '...' : 'Send GPS Consent Request'}</span>
                      </button>
                      {consentNotifyMsg && (
                        <p className="text-[11px] text-slate-600 dark:text-slate-300">{consentNotifyMsg}</p>
                      )}
                    </div>
                  )}
              </div>
            )}
          </div>
        </div>

        {/* Official WhatsApp Cloud API Delivery Status & Resend */}
        {shipment.recipientPhone && (
          <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-emerald-900 dark:text-emerald-200">
                <MessageCircle className="w-4 h-4 text-emerald-600" />
                <span>{t('trackPublic.waDeliveryStatusLabel')}</span>
              </div>
              <button
                type="button"
                disabled={waBusy || busy}
                onClick={() => void handleSendCloudApiTracking()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#079B87] hover:opacity-90 text-white font-semibold disabled:opacity-50"
              >
                <Send className="w-3 h-3" />
                <span>{waBusy ? '...' : t('trackPublic.waResendBtn')}</span>
              </button>
            </div>
            {waNotice && (
              <p className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
                {waNotice}
              </p>
            )}
            {waLogs.length > 0 && (
              <div className="space-y-1 pt-1 border-t border-emerald-200/70 dark:border-emerald-900/60">
                {waLogs.slice(0, 3).map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-600 dark:text-slate-300"
                  >
                    <span className="truncate">
                      {log.milestone || 'tracking_link'} ·{' '}
                      {log.recipientPhoneE164
                        ? `+***${log.recipientPhoneE164.replace(/\D/g, '').slice(-4)}`
                        : 'WhatsApp'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 uppercase text-[10px] font-bold">
                      {log.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Proof of Delivery Summary if delivered */}
        {shipment.proofOfDelivery && (
          <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 space-y-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4" />
              <span>{t('logistics.nx.podVerifiedHeading')}</span>
            </div>
            <p>
              {t('logistics.nx.recipientConfirmedBy')}:{' '}
              <strong>{shipment.proofOfDelivery.confirmedByName}</strong> ·{' '}
              {shipment.proofOfDelivery.deliveredAt.slice(0, 16).replace('T', ' ')}
            </p>
            {shipment.proofOfDelivery.notes && (
              <p className="text-slate-600 dark:text-slate-300">{shipment.proofOfDelivery.notes}</p>
            )}
            <div className="flex flex-wrap gap-3 pt-1">
              {shipment.proofOfDelivery.signatureDataUrl && (
                <img
                  src={shipment.proofOfDelivery.signatureDataUrl}
                  alt="Recipient Signature"
                  className="h-14 rounded border border-emerald-200 bg-white p-1"
                />
              )}
              {shipment.proofOfDelivery.photoDataUrl && (
                <img
                  src={shipment.proofOfDelivery.photoDataUrl}
                  alt="Delivery Photo"
                  className="h-14 rounded border border-emerald-200 object-cover"
                />
              )}
            </div>
          </div>
        )}

        {/* Consented Live Vehicle GPS Sharing Panel */}
        {!terminal && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radio
                  className={`w-4 h-4 ${
                    gpsEval.isLive ? 'text-emerald-600' : 'text-slate-400'
                  }`}
                />
                <h3 className="text-xs font-bold uppercase tracking-wider">
                  {t('logistics.nx.liveGpsTitle')}
                </h3>
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                {gpsEval.isLive
                  ? `${t('logistics.nx.liveGpsBadge')} (${gpsEval.ageSeconds}s ago)`
                  : gpsEval.reason === 'stale'
                    ? `${t('logistics.nx.staleGpsBadge')} (${gpsEval.ageSeconds}s ago)`
                    : gpsEval.reason === 'no_consent'
                      ? 'Consent Required'
                      : 'Paused'}
              </span>
            </div>

            <label className="flex items-start gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-teal-600"
              />
              <span className="text-slate-700 dark:text-slate-300">
                <ShieldCheck className="w-3.5 h-3.5 inline text-teal-600 me-1" />
                {t('logistics.nx.gpsConsentLabel')}
              </span>
            </label>

            {shipment.lastGpsUpdateAt && (
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono-tabular text-slate-500">
                <span>
                  {t('trackPublic.lastGpsUpdateLabel')}: {shipment.lastGpsUpdateAt.slice(0, 19).replace('T', ' ')}
                </span>
                {typeof shipment.gpsAccuracyMeters === 'number' && (
                  <span>
                    {t('logistics.nx.gpsAccuracyLabel')}: ±{shipment.gpsAccuracyMeters}m
                  </span>
                )}
                {typeof shipment.gpsSpeedKmh === 'number' && (
                  <span>
                    {t('logistics.nx.gpsSpeedLabel')}: {shipment.gpsSpeedKmh} km/h
                  </span>
                )}
              </div>
            )}

            {gpsError && <p className="text-xs text-rose-600">{gpsError}</p>}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={gpsBusy || busy}
                onClick={() => void captureBrowserGpsAndSend()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <Navigation className="w-3.5 h-3.5 text-teal-600" />
                <span>{gpsBusy ? '...' : t('logistics.nx.sendGpsPingBtn')}</span>
              </button>

              <button
                type="button"
                disabled={gpsBusy || busy}
                onClick={() => void toggleContinuousGps()}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-white disabled:opacity-50 ${
                  autoSharing
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-slate-900 dark:bg-teal-600 hover:opacity-90'
                }`}
              >
                <Truck className="w-3.5 h-3.5" />
                <span>
                  {autoSharing
                    ? t('logistics.nx.stopLiveGpsBtn')
                    : t('logistics.nx.startLiveGpsBtn', { sec: gpsIntervalSec })}
                </span>
              </button>
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-start gap-1.5 pt-1">
              <Info className="w-3.5 h-3.5 text-teal-600 shrink-0 mt-0.5" />
              <span>{t('driverPortal.browserGpsNotice')}</span>
            </p>
          </div>
        )}

        {/* Update Status Checkpoint Form */}
        {!terminal && (
          <form
            onSubmit={(e) => void handleStatusSubmit(e)}
            className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3"
          >
            <h3 className="text-xs font-bold uppercase tracking-wider">
              {t('logistics.nx.recordCheckpointHeading')}
            </h3>
            {statusError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{statusError}</p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={nextStatus}
                onChange={(e) => setNextStatus(e.target.value as NxShipmentStatus)}
                className="px-3 min-h-[40px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {NX_SHIPMENT_STATUS_LIST.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.stage}. {getLocalizedStatusLabel(st, i18n.language)}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={locationInput}
                onChange={(e) => setLocationInput(e.target.value)}
                placeholder={t('logistics.nx.checkpointLocation')}
                className="px-3 min-h-[40px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={descriptionInput}
                onChange={(e) => setDescriptionInput(e.target.value)}
                placeholder={t('logistics.nx.eventNotes')}
                className="flex-1 px-3 min-h-[40px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-4 min-h-[40px] rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold disabled:opacity-50"
              >
                {busy ? '...' : t('logistics.nx.addCheckpointBtn')}
              </button>
            </div>
          </form>
        )}

        {/* Complete Shipment Event History Timeline */}
        <div className="space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            {t('logistics.nx.historyTimelineHeading')} ({shipmentEvents.length})
          </h3>
          {shipmentEvents.length === 0 ? (
            <p className="text-xs text-slate-500">{t('logistics.nx.noEventsYet')}</p>
          ) : (
            <div className="space-y-2.5 border-s-2 border-slate-200 dark:border-slate-800 ms-2 ps-4">
              {shipmentEvents.map((ev) => {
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
                    <p className="text-[11px] text-slate-400">
                      {ev.location} · {ev.actorName} ({ev.source})
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
