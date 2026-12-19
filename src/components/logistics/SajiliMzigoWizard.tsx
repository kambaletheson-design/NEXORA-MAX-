import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Info,
  MapPin,
  MessageCircle,
  Package,
  ShieldCheck,
  ShieldOff,
  Truck,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { CoordinateFieldGroup } from './PlaceCoordPicker';
import { EastAfricaLocationPicker } from './EastAfricaLocationPicker';
import {
  classifyDeliveryType,
  DELIVERY_SCOPE_TYPES,
  isLocalDeliveryType,
  suggestLogisticsHubs,
  type DeliveryScopeType,
  type StructuredLocation,
} from '../../../shared/eastAfricaLocations';
import {
  mergeHubsWithDefaults,
  subscribeLocationOverrides,
  subscribeLogisticsHubs,
  toLocationOverrideEngineList,
} from '../../services/eastAfricaLogisticsService';
import { uploadBlobToCloudinarySigned } from '../../services/cloudinaryMediaService';
import {
  COUNTRY_DIAL_CODES,
  detectDefaultDialCode,
  formatInternationalPhone,
} from '../../../shared/personalTrackingEngine';
import { resolveStandaloneBusinessId } from '../../../shared/entryHub';
import { todayIsoDate } from '../../lib/format';
import { parseOptionalCoord } from '../../lib/shipmentGeo';
import {
  buildCustomerTrackingWhatsAppHref,
  buildPublicTrackingUrl,
} from '../../lib/trackingShare';
import {
  registerPersonalShipmentWithInvite,
  revokeTrackingAccessApi,
} from '../../services/gpsGatewayService';
import {
  sendTrackingLinkWhatsAppApi,
  type SendShipmentWhatsAppResult,
} from '../../services/whatsappService';
import type {
  CustomLocationRecord,
  LogisticsHubRecord,
  SupportedLanguage,
} from '../../types/domain';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';

interface SajiliMzigoWizardProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (result: {
    shipmentId: string;
    trackingCode: string;
    shareUrl?: string;
  }) => void;
}

interface WizardDraftState {
  shipmentName: string;
  cargoDescription: string;
  weightKg: string;
  packageCount: string;
  deliveryInstructions: string;
  photoUrl: string;
  deliveryTypeOverride: DeliveryScopeType | '';
  selectedHubId: string;
  pickupLocation: StructuredLocation;
  destinationLocation: StructuredLocation;
  pickupContactName: string;
  pickupContactPhone: string;
  origin: string;
  originLat: string;
  originLng: string;
  destination: string;
  destinationLat: string;
  destinationLng: string;
  recipientName: string;
  recipientDialCode: string;
  recipientPhone: string;
  recipientEmail: string;
  recipientConfirmPin: string;
  sendRecipientInvite: boolean;
  senderName: string;
  senderDialCode: string;
  senderPhone: string;
  driverName: string;
  assignedDriverEmail: string;
  vehicleReg: string;
  carrierName: string;
  scheduledDate: string;
  estimatedDeliveryDate: string;
  gpsConsentGranted: boolean;
  whatsappConsentGranted: boolean;
}

const EMPTY_TZ_LOC: StructuredLocation = {
  countryCode: 'TZ',
  countryName: 'Tanzania',
  region: '',
  district: '',
  city: '',
  ward: '',
  street: '',
  isManualEntry: false,
};

function buildInitialDraft(defaultName: string): WizardDraftState {
  const dial = detectDefaultDialCode();
  return {
    shipmentName: '',
    cargoDescription: '',
    weightKg: '5',
    packageCount: '1',
    deliveryInstructions: '',
    photoUrl: '',
    deliveryTypeOverride: '',
    selectedHubId: '',
    pickupLocation: { ...EMPTY_TZ_LOC },
    destinationLocation: { ...EMPTY_TZ_LOC },
    pickupContactName: defaultName,
    pickupContactPhone: '',
    origin: '',
    originLat: '',
    originLng: '',
    destination: '',
    destinationLat: '',
    destinationLng: '',
    recipientName: '',
    recipientDialCode: dial,
    recipientPhone: '',
    recipientEmail: '',
    recipientConfirmPin: '',
    sendRecipientInvite: true,
    senderName: defaultName,
    senderDialCode: dial,
    senderPhone: '',
    driverName: '',
    assignedDriverEmail: '',
    vehicleReg: '',
    carrierName: '',
    scheduledDate: todayIsoDate(),
    estimatedDeliveryDate: '',
    gpsConsentGranted: true,
    whatsappConsentGranted: true,
  };
}

export function SajiliMzigoWizard({ open, onClose, onCreated }: SajiliMzigoWizardProps) {
  const { t, i18n } = useTranslation();
  const { user, profile, activeBusiness, shipments } = useAuth();
  const actorUid = user?.uid || '';
  const actorName = profile?.displayName || user?.displayName || user?.email || 'Sender';
  const draftStorageKey = actorUid ? `nexora_sajili_mzigo_draft_v1_${actorUid}` : '';

  const [step, setStep] = useState<number>(1);
  const [form, setForm] = useState<WizardDraftState>(() => buildInitialDraft(actorName));
  const [draftRestored, setDraftRestored] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    shipmentId: string;
    trackingCode: string;
    shareToken?: string;
    shareUrl?: string;
    businessId: string;
    recipientPhone?: string;
    routeLabel?: string;
    waSendResult?: SendShipmentWhatsAppResult | null;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<'code' | 'link' | null>(null);
  const [revoked, setRevoked] = useState(false);
  const [hubRecords, setHubRecords] = useState<LogisticsHubRecord[]>([]);
  const [locationOverrides, setLocationOverrides] = useState<CustomLocationRecord[]>([]);
  const [photoUploading, setPhotoUploading] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open || !user) return;
    const unsubHubs = subscribeLogisticsHubs({ includeInactive: false }, setHubRecords);
    const unsubLocs = subscribeLocationOverrides({ includeInactive: false }, setLocationOverrides);
    return () => {
      unsubHubs();
      unsubLocs();
    };
  }, [open, user]);

  const overrideList = useMemo(() => toLocationOverrideEngineList(locationOverrides), [locationOverrides]);
  const mergedHubs = useMemo(() => mergeHubsWithDefaults(hubRecords), [hubRecords]);
  const autoDeliveryType = useMemo(
    () => classifyDeliveryType(form.pickupLocation, form.destinationLocation),
    [form.pickupLocation, form.destinationLocation],
  );
  const effectiveDeliveryType = (form.deliveryTypeOverride || autoDeliveryType) as DeliveryScopeType;
  const isLocalDelivery = isLocalDeliveryType(effectiveDeliveryType);
  const hubSuggestions = useMemo(
    () =>
      suggestLogisticsHubs({
        pickup: form.pickupLocation,
        destination: form.destinationLocation,
        hubs: mergedHubs,
        deliveryType: effectiveDeliveryType,
      }),
    [form.pickupLocation, form.destinationLocation, mergedHubs, effectiveDeliveryType],
  );

  // Restore auto-saved draft on open
  useEffect(() => {
    if (!open || !draftStorageKey) return;
    try {
      const raw = localStorage.getItem(draftStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<WizardDraftState>;
        if (parsed && typeof parsed === 'object') {
          setForm((prev) => ({ ...prev, ...parsed, senderName: parsed.senderName || actorName }));
          setDraftRestored(true);
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    setDraftRestored(false);
  }, [open, draftStorageKey, actorName]);

  // Auto-save draft changes while typing
  useEffect(() => {
    if (!open || !draftStorageKey || createdResult) return;
    try {
      localStorage.setItem(draftStorageKey, JSON.stringify(form));
    } catch {
      // ignore quota errors
    }
  }, [open, draftStorageKey, form, createdResult]);

  const clearSavedDraft = () => {
    if (draftStorageKey) {
      try {
        localStorage.removeItem(draftStorageKey);
      } catch {
        // ignore
      }
    }
    setForm(buildInitialDraft(actorName));
    setDraftRestored(false);
    setStep(1);
    setError(null);
  };

  const dialOptions = useMemo(() => COUNTRY_DIAL_CODES, []);

  if (!open) return null;

  const validateCurrentStep = (): string | null => {
    if (step === 1) {
      if (form.cargoDescription.trim().length < 2) {
        return t('common.required');
      }
      const w = Number(form.weightKg);
      if (!Number.isFinite(w) || w <= 0) {
        return t('logistics.weightKg');
      }
    }
    if (step === 2 && form.origin.trim().length < 2) {
      return t('logistics.origin');
    }
    if (step === 3 && form.destination.trim().length < 2) {
      return t('logistics.destination');
    }
    if (step === 4 && form.recipientName.trim().length < 2) {
      return t('logistics.nx.recipientNamePlaceholder');
    }
    if (step === 5 && form.senderName.trim().length < 2) {
      return t('logistics.nx.senderNamePlaceholder');
    }
    return null;
  };

  const handleNext = () => {
    const err = validateCurrentStep();
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    setStep((s) => Math.min(6, s + 1));
  };

  const handleSubmit = async () => {
    if (!user?.uid) {
      setError(t('trackPublic.confirmSignInRequired'));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const businessId = resolveStandaloneBusinessId(activeBusiness?.id, user.uid);
      const ownerId = activeBusiness?.ownerId || user.uid;
      const formattedSenderPhone = formatInternationalPhone(form.senderDialCode, form.senderPhone);
      const formattedRecipientPhone = formatInternationalPhone(
        form.recipientDialCode,
        form.recipientPhone,
      );

      const res = await registerPersonalShipmentWithInvite({
        businessId,
        ownerId,
        actorUid: user.uid,
        actorName: form.senderName.trim() || actorName,
        actorEmail: user.email,
        existingShipments: shipments,
        shipmentName: form.shipmentName.trim() || undefined,
        cargoDescription: form.cargoDescription.trim(),
        weightKg: Math.max(0.1, Number(form.weightKg) || 1),
        origin: form.origin.trim(),
        destination: form.destination.trim(),
        originLat: parseOptionalCoord(form.originLat),
        originLng: parseOptionalCoord(form.originLng),
        destinationLat: parseOptionalCoord(form.destinationLat),
        destinationLng: parseOptionalCoord(form.destinationLng),
        senderName: form.senderName.trim() || actorName,
        senderPhone: formattedSenderPhone || undefined,
        senderDialCode: form.senderDialCode,
        recipientName: form.recipientName.trim(),
        recipientPhone: formattedRecipientPhone || undefined,
        recipientDialCode: form.recipientDialCode,
        recipientEmail: form.recipientEmail.trim() || undefined,
        driverName: form.driverName.trim() || undefined,
        assignedDriverEmail: form.assignedDriverEmail.trim() || undefined,
        vehicleReg: form.vehicleReg.trim() || undefined,
        carrierName: form.carrierName.trim() || undefined,
        deliveryFee: 0,
        currency: activeBusiness?.currency || 'TZS',
        scheduledDate: form.scheduledDate || todayIsoDate(),
        estimatedDeliveryDate: form.estimatedDeliveryDate.trim() || undefined,
        recipientConfirmPin: form.recipientConfirmPin.trim() || undefined,
        gpsConsentGranted: form.gpsConsentGranted,
        whatsappConsentGranted: form.whatsappConsentGranted,
        sendRecipientInvite: form.sendRecipientInvite,
        pickupLocation: form.pickupLocation.region ? form.pickupLocation : undefined,
        destinationLocation: form.destinationLocation.region ? form.destinationLocation : undefined,
        pickupContactName: form.pickupContactName.trim() || undefined,
        pickupContactPhone: form.pickupContactPhone.trim() || undefined,
        deliveryType: effectiveDeliveryType,
        packageCount: Math.max(1, Math.round(Number(form.packageCount) || 1)),
        deliveryInstructions: form.deliveryInstructions.trim() || undefined,
        photoUrl: form.photoUrl.trim() || undefined,
        requiresHub: false,
        hubOptional: true,
        suggestedHubId: !isLocalDelivery ? (form.selectedHubId || hubSuggestions[0]?.hub.id || undefined) : undefined,
      });

      const routeLabel = `${form.origin.trim()} → ${form.destination.trim()}`;
      let waSendResult: SendShipmentWhatsAppResult | null = null;
      if (form.whatsappConsentGranted && formattedRecipientPhone) {
        try {
          const publicUrl = res.shareUrl
            ? buildPublicTrackingUrl(res.trackingCode, {
                sharePath: res.shareUrl,
                canonicalOrigin: true,
              })
            : buildPublicTrackingUrl(res.trackingCode, { canonicalOrigin: true });
          waSendResult = await sendTrackingLinkWhatsAppApi({
            businessId,
            shipmentId: res.shipmentId,
            trackingCode: res.trackingCode,
            customerPhone: formattedRecipientPhone,
            dialCode: form.recipientDialCode,
            recipientName: form.recipientName.trim(),
            businessName: activeBusiness?.name,
            routeLabel,
            publicUrl,
            consentGranted: true,
            language: (i18n.language || activeBusiness?.language || 'en') as SupportedLanguage,
          });
        } catch {
          // Best-effort dispatch; manual WhatsApp share remains available below
        }
      }

      if (draftStorageKey) {
        try {
          localStorage.removeItem(draftStorageKey);
        } catch {
          // ignore
        }
      }

      setCreatedResult({
        shipmentId: res.shipmentId,
        trackingCode: res.trackingCode,
        shareToken: res.shareToken,
        shareUrl: res.shareUrl,
        businessId,
        recipientPhone: formattedRecipientPhone || undefined,
        routeLabel,
        waSendResult,
      });
      setRevoked(false);
      onCreated?.({
        shipmentId: res.shipmentId,
        trackingCode: res.trackingCode,
        shareUrl: res.shareUrl,
      });
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async (text: string, key: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleRevokeShareLink = async () => {
    if (!createdResult) return;
    setBusy(true);
    setError(null);
    try {
      await revokeTrackingAccessApi({
        businessId: createdResult.businessId,
        shipmentId: createdResult.shipmentId,
        trackingCode: createdResult.trackingCode,
        reason: 'Sender revoked private tracking share link from Sajili Mzigo.',
      });
      setRevoked(true);
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const stepTitles = [
    t('trackPublic.stepCargo'),
    t('trackPublic.stepOrigin'),
    t('trackPublic.stepDestination'),
    t('trackPublic.stepRecipient'),
    t('trackPublic.stepTransporter'),
    t('trackPublic.stepReview'),
  ];

  const resolvedShareHref =
    createdResult && !revoked
      ? createdResult.shareUrl || `/track/${encodeURIComponent(createdResult.trackingCode)}`
      : createdResult
        ? `/track/${encodeURIComponent(createdResult.trackingCode)}`
        : '/track';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sajili-mzigo-title"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        <div aria-hidden="true" className="h-1.5 w-full bg-gradient-to-r from-[#101B35] via-[#079B87] to-[#F59E0B]" />
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div>
            <h2 id="sajili-mzigo-title" className="text-base sm:text-lg font-display font-bold text-[#101B35] dark:text-white flex items-center gap-2">
              <Package className="w-5 h-5 text-[#F59E0B]" />
              <span>{t('trackPublic.sajiliWizardTitle')}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('trackPublic.sajiliWizardSubtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          {!user ? (
            <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center space-y-3">
              <ShieldCheck className="w-8 h-8 text-[#079B87] mx-auto" />
              <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
                {t('trackPublic.confirmSignInRequired')}
              </p>
              <Link
                to="/auth"
                className="inline-flex items-center gap-2 px-5 min-h-[42px] rounded-xl bg-[#101B35] dark:bg-[#079B87] text-white font-semibold"
              >
                <span>{t('auth.signInBtn')}</span>
                <ArrowRight className="w-4 h-4 rtl:rotate-180" />
              </Link>
            </div>
          ) : createdResult ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-emerald-50/90 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800 space-y-2">
                <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-bold text-sm">
                  <CheckCircle2 className="w-5 h-5" />
                  <span>{t('trackPublic.createdSuccessHeadline')}</span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="font-mono text-xl font-bold text-[#101B35] dark:text-white select-all">
                    {createdResult.trackingCode}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy(createdResult.trackingCode, 'code')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 font-semibold"
                  >
                    {copiedKey === 'code' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedKey === 'code' ? t('logistics.nx.copiedCode') : t('logistics.nx.copyCode')}</span>
                  </button>
                </div>
              </div>

              {createdResult.shareUrl && !revoked && (
                <div className="p-4 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-teal-900 dark:text-teal-200 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-[#079B87]" />
                      <span>{t('trackPublic.privateShareLinkLabel')}</span>
                    </span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-teal-200 dark:border-teal-800 font-mono text-[11px] break-all select-all">
                    {`${window.location.origin}${createdResult.shareUrl}`}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(`${window.location.origin}${createdResult.shareUrl}`, 'link')
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#079B87] text-white font-semibold"
                    >
                      {copiedKey === 'link' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedKey === 'link' ? t('logistics.nx.copiedCode') : t('trackPublic.copyShareLinkBtn')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRevokeShareLink()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
                    >
                      <ShieldOff className="w-3.5 h-3.5" />
                      <span>{t('trackPublic.revokeShareLinkBtn')}</span>
                    </button>
                    <a
                      href={buildCustomerTrackingWhatsAppHref({
                        trackingCode: createdResult.trackingCode,
                        trackingUrl: buildPublicTrackingUrl(createdResult.trackingCode, {
                          sharePath: createdResult.shareUrl,
                          canonicalOrigin: true,
                        }),
                        routeLabel: createdResult.routeLabel,
                        language: i18n.language,
                        customerPhone: createdResult.recipientPhone,
                      })}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#25D366] hover:bg-[#1FB857] text-slate-950 font-semibold"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>{t('trackPublic.shareWhatsAppCustomerBtn')}</span>
                    </a>
                  </div>
                </div>
              )}

              {!createdResult.shareUrl && !revoked && (
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={buildCustomerTrackingWhatsAppHref({
                      trackingCode: createdResult.trackingCode,
                      trackingUrl: buildPublicTrackingUrl(createdResult.trackingCode, {
                        canonicalOrigin: true,
                      }),
                      routeLabel: createdResult.routeLabel,
                      language: i18n.language,
                      customerPhone: createdResult.recipientPhone,
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#25D366] hover:bg-[#1FB857] text-slate-950 font-semibold"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>{t('trackPublic.shareWhatsAppCustomerBtn')}</span>
                  </a>
                </div>
              )}

              {createdResult.waSendResult && (
                <div
                  className={`p-3 rounded-xl border text-xs font-medium ${
                    createdResult.waSendResult.sent
                      ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {createdResult.waSendResult.sent
                    ? t('trackPublic.waSentNotice')
                    : createdResult.waSendResult.optedOut
                      ? t('trackPublic.waOptedOutNotice')
                      : createdResult.waSendResult.unconfigured
                        ? t('trackPublic.waNotConfiguredFallback')
                        : createdResult.waSendResult.error || t('trackPublic.waQueuedNotice')}
                </div>
              )}

              {revoked && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-medium">
                  {t('trackPublic.linkRevokedToast')}
                </div>
              )}

              {error && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              <div className="flex flex-wrap justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setCreatedResult(null);
                    clearSavedDraft();
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  {t('trackPublic.sajiliMzigoBtn')}
                </button>
                <div className="flex items-center gap-2">
                  <Link
                    to={resolvedShareHref}
                    onClick={onClose}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#101B35] text-white font-semibold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>{t('trackPublic.trackBtn')}</span>
                  </Link>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                  >
                    {t('common.close')}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Step Indicator */}
              <div className="space-y-2">
                <div className="grid grid-cols-6 gap-1">
                  {[1, 2, 3, 4, 5, 6].map((idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        if (idx <= step) setStep(idx);
                      }}
                      className={`h-2 rounded-full transition-colors ${
                        idx < step
                          ? 'bg-[#079B87]'
                          : idx === step
                            ? 'bg-[#F59E0B]'
                            : 'bg-slate-200 dark:bg-slate-800'
                      }`}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-display font-bold text-sm text-[#101B35] dark:text-white">
                    {stepTitles[step - 1]}
                  </span>
                  <div className="flex items-center gap-2">
                    {draftRestored && (
                      <span className="text-[11px] text-teal-700 dark:text-teal-400">
                        {t('trackPublic.draftRestoredHint')}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={clearSavedDraft}
                      className="text-[11px] text-slate-500 hover:text-rose-600 underline"
                    >
                      {t('trackPublic.clearDraftBtn')}
                    </button>
                  </div>
                </div>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              {/* Step 1: Cargo */}
              {step === 1 && (
                <div className="space-y-3">
                  <div>
                    <label className="block font-semibold mb-1">{t('logistics.nx.shipmentNameLabel')}</label>
                    <input
                      type="text"
                      value={form.shipmentName}
                      onChange={(e) => setForm((f) => ({ ...f, shipmentName: e.target.value }))}
                      placeholder={t('logistics.nx.shipmentNamePlaceholder')}
                      className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block font-semibold mb-1">{t('logistics.cargo')} *</label>
                      <input
                        type="text"
                        required
                        value={form.cargoDescription}
                        onChange={(e) => setForm((f) => ({ ...f, cargoDescription: e.target.value }))}
                        placeholder={t('driverPortal.cargoDescPlaceholder')}
                        className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{t('eacLogistics.packageCountLabel')}</label>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={form.packageCount}
                        onChange={(e) => setForm((f) => ({ ...f, packageCount: e.target.value }))}
                        className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{t('logistics.weightKg')} *</label>
                      <input
                        type="number"
                        min="0.1"
                        step="0.1"
                        value={form.weightKg}
                        onChange={(e) => setForm((f) => ({ ...f, weightKg: e.target.value }))}
                        className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">{t('eacLogistics.deliveryInstructionsLabel')}</label>
                    <textarea
                      rows={2}
                      value={form.deliveryInstructions}
                      onChange={(e) => setForm((f) => ({ ...f, deliveryInstructions: e.target.value }))}
                      placeholder={t('eacLogistics.deliveryInstructionsPlaceholder')}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  {/* Optional Shipment Photo via existing Cloudinary signed upload */}
                  <div className="p-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Camera className="w-4 h-4 text-[#079B87] shrink-0" />
                      <div className="text-[11px] truncate">
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {t('eacLogistics.shipmentPhotoLabel')}
                        </span>
                        {form.photoUrl && (
                          <span className="ms-2 text-emerald-600 dark:text-emerald-400">
                            {t('eacLogistics.photoUploadedBadge')}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        ref={photoInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file || !user?.uid) return;
                          if (file.size > 5 * 1024 * 1024) {
                            setError(t('eacLogistics.photoTooLargeError'));
                            return;
                          }
                          setPhotoUploading(true);
                          setError(null);
                          try {
                            const uploaded = await uploadBlobToCloudinarySigned({
                              scope: 'marketplace_image',
                              blob: file,
                              mimeType: file.type || 'image/jpeg',
                              fileName: file.name,
                              expectedUid: user.uid,
                              businessId: activeBusiness?.id,
                            });
                            setForm((f) => ({ ...f, photoUrl: uploaded.url }));
                          } catch (err) {
                            setError(getFriendlyErrorMessage(err));
                          } finally {
                            setPhotoUploading(false);
                          }
                        }}
                      />
                      {form.photoUrl && (
                        <button
                          type="button"
                          onClick={() => setForm((f) => ({ ...f, photoUrl: '' }))}
                          className="text-[11px] text-rose-600 hover:underline"
                        >
                          {t('common.delete')}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={photoUploading}
                        onClick={() => photoInputRef.current?.click()}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium disabled:opacity-50"
                      >
                        {photoUploading ? t('eacLogistics.uploadingPhoto') : t('eacLogistics.choosePhotoBtn')}
                      </button>
                    </div>
                    {form.photoUrl && (
                      <img
                        src={form.photoUrl}
                        alt={t('eacLogistics.shipmentPhotoLabel')}
                        className="w-full max-h-32 object-cover rounded-lg mt-1 border border-slate-200 dark:border-slate-800"
                      />
                    )}
                  </div>
                </div>
              )}

              {/* Step 2: Origin / Pickup (Structured EAC Location Picker) */}
              {step === 2 && (
                <div className="space-y-3">
                  <EastAfricaLocationPicker
                    idPrefix="pickup"
                    label={t('eacLogistics.pickupLocationTitle')}
                    value={form.pickupLocation}
                    overrides={overrideList}
                    required
                    onChange={(nextLoc, formatted) =>
                      setForm((f) => ({
                        ...f,
                        pickupLocation: nextLoc,
                        origin: formatted || f.origin,
                      }))
                    }
                    onCoordsSuggested={(lat, lng) =>
                      setForm((f) => ({
                        ...f,
                        originLat: f.originLat || String(lat),
                        originLng: f.originLng || String(lng),
                      }))
                    }
                  />
                  <div>
                    <label className="block font-semibold mb-1">{t('logistics.origin')} *</label>
                    <input
                      type="text"
                      required
                      value={form.origin}
                      onChange={(e) => setForm((f) => ({ ...f, origin: e.target.value }))}
                      placeholder="Kariakoo, Dar es Salaam, Tanzania"
                      className="w-full px-3 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold mb-1">{t('eacLogistics.pickupContactName')}</label>
                      <input
                        type="text"
                        value={form.pickupContactName}
                        onChange={(e) => setForm((f) => ({ ...f, pickupContactName: e.target.value }))}
                        className="w-full px-3 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{t('eacLogistics.pickupContactPhone')}</label>
                      <input
                        type="tel"
                        value={form.pickupContactPhone}
                        onChange={(e) => setForm((f) => ({ ...f, pickupContactPhone: e.target.value }))}
                        placeholder="+255 7XX XXX XXX"
                        className="w-full px-3 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                    </div>
                  </div>
                  <CoordinateFieldGroup
                    label={t('logistics.originCoords')}
                    latValue={form.originLat}
                    lngValue={form.originLng}
                    onLatChange={(val) => setForm((f) => ({ ...f, originLat: val }))}
                    onLngChange={(val) => setForm((f) => ({ ...f, originLng: val }))}
                    onPlaceNameSelected={(name) => {
                      if (!form.origin.trim()) setForm((f) => ({ ...f, origin: name.slice(0, 120) }));
                    }}
                    allowGpsCapture
                    gpsLabel={t('logistics.useCurrentGps')}
                  />
                </div>
              )}

              {/* Step 3: Destination + Auto-Detected Delivery Type & Optional Hub Suggestion */}
              {step === 3 && (
                <div className="space-y-3">
                  <EastAfricaLocationPicker
                    idPrefix="dest"
                    label={t('eacLogistics.destinationLocationTitle')}
                    value={form.destinationLocation}
                    overrides={overrideList}
                    required
                    onChange={(nextLoc, formatted) =>
                      setForm((f) => ({
                        ...f,
                        destinationLocation: nextLoc,
                        destination: formatted || f.destination,
                      }))
                    }
                    onCoordsSuggested={(lat, lng) =>
                      setForm((f) => ({
                        ...f,
                        destinationLat: f.destinationLat || String(lat),
                        destinationLng: f.destinationLng || String(lng),
                      }))
                    }
                  />
                  <div>
                    <label className="block font-semibold mb-1">{t('logistics.destination')} *</label>
                    <input
                      type="text"
                      required
                      value={form.destination}
                      onChange={(e) => setForm((f) => ({ ...f, destination: e.target.value }))}
                      placeholder="Westlands, Nairobi, Kenya"
                      className="w-full px-3 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  {/* Delivery Scope (auto-detected & editable) + Hub guidance */}
                  <div className="p-3 rounded-xl border border-teal-200 dark:border-teal-900 bg-teal-50/70 dark:bg-teal-950/30 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                      <div>
                        <label className="block font-semibold text-teal-900 dark:text-teal-200 mb-1">
                          {t('eacLogistics.deliveryTypeLabel')}
                        </label>
                        <select
                          value={effectiveDeliveryType}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              deliveryTypeOverride: e.target.value as DeliveryScopeType,
                            }))
                          }
                          className="w-full px-2.5 min-h-[38px] rounded-xl border border-teal-300 dark:border-teal-800 bg-white dark:bg-slate-900 text-xs font-medium"
                        >
                          {DELIVERY_SCOPE_TYPES.map((dt) => (
                            <option key={dt} value={dt}>
                              {t(`eacLogistics.deliveryTypes.${dt}`)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="text-[11px] text-teal-900 dark:text-teal-200 flex items-start gap-1.5">
                        <Info className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#079B87]" />
                        <span>
                          {isLocalDelivery
                            ? t('eacLogistics.directDeliveryNoHub')
                            : t('eacLogistics.optionalHubHint')}
                        </span>
                      </div>
                    </div>
                    {!isLocalDelivery && hubSuggestions.length > 0 && (
                      <div className="pt-1 border-t border-teal-200/70 dark:border-teal-800/60">
                        <label className="block text-[11px] font-semibold text-teal-900 dark:text-teal-200 mb-1">
                          {t('eacLogistics.suggestedHubLabel')}
                        </label>
                        <select
                          value={form.selectedHubId}
                          onChange={(e) => setForm((f) => ({ ...f, selectedHubId: e.target.value }))}
                          className="w-full px-2.5 min-h-[36px] rounded-xl border border-teal-200 dark:border-teal-800 bg-white dark:bg-slate-900 text-xs"
                        >
                          <option value="">{t('eacLogistics.noHubDirectOption')}</option>
                          {hubSuggestions.map((s) => (
                            <option key={s.hub.id} value={s.hub.id}>
                              {s.hub.name} ({s.hub.code}) — {s.reason}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                  <CoordinateFieldGroup
                    label={t('logistics.destinationCoords')}
                    latValue={form.destinationLat}
                    lngValue={form.destinationLng}
                    onLatChange={(val) => setForm((f) => ({ ...f, destinationLat: val }))}
                    onLngChange={(val) => setForm((f) => ({ ...f, destinationLng: val }))}
                    onPlaceNameSelected={(name) => {
                      if (!form.destination.trim()) {
                        setForm((f) => ({ ...f, destination: name.slice(0, 120) }));
                      }
                    }}
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold mb-1">{t('driverPortal.scheduledDateLabel')}</label>
                      <input
                        type="date"
                        value={form.scheduledDate}
                        onChange={(e) => setForm((f) => ({ ...f, scheduledDate: e.target.value }))}
                        className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{t('driverPortal.estimatedDeliveryLabel')}</label>
                      <input
                        type="date"
                        value={form.estimatedDeliveryDate}
                        onChange={(e) => setForm((f) => ({ ...f, estimatedDeliveryDate: e.target.value }))}
                        className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Step 4: Recipient & Private Invite */}
              {step === 4 && (
                <div className="space-y-3">
                  <div>
                    <label className="block font-semibold mb-1">{t('driverPortal.recipientNameLabel')} *</label>
                    <input
                      type="text"
                      required
                      value={form.recipientName}
                      onChange={(e) => setForm((f) => ({ ...f, recipientName: e.target.value }))}
                      placeholder={t('logistics.nx.recipientNamePlaceholder')}
                      className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block font-semibold mb-1">{t('trackPublic.countryDialCodeLabel')}</label>
                      <select
                        value={form.recipientDialCode}
                        onChange={(e) => setForm((f) => ({ ...f, recipientDialCode: e.target.value }))}
                        className="w-full px-2.5 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        {dialOptions.map((d) => (
                          <option key={d.code} value={d.dialCode}>
                            {d.code} ({d.dialCode}) {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block font-semibold mb-1">{t('driverPortal.recipientPhoneLabel')}</label>
                      <input
                        type="tel"
                        value={form.recipientPhone}
                        onChange={(e) => setForm((f) => ({ ...f, recipientPhone: e.target.value }))}
                        placeholder="712 345 678"
                        className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold mb-1">{t('trackPublic.recipientEmailOptional')}</label>
                      <input
                        type="email"
                        value={form.recipientEmail}
                        onChange={(e) => setForm((f) => ({ ...f, recipientEmail: e.target.value }))}
                        placeholder="recipient@example.com"
                        className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{t('logistics.nx.confirmPinLabel')}</label>
                      <input
                        type="text"
                        maxLength={8}
                        value={form.recipientConfirmPin}
                        onChange={(e) => setForm((f) => ({ ...f, recipientConfirmPin: e.target.value }))}
                        placeholder={t('logistics.nx.confirmPinPlaceholder')}
                        className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                      />
                    </div>
                  </div>
                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.sendRecipientInvite}
                      onChange={(e) => setForm((f) => ({ ...f, sendRecipientInvite: e.target.checked }))}
                      className="mt-0.5 rounded border-slate-300 text-[#079B87]"
                    />
                    <span className="text-slate-700 dark:text-slate-200 leading-snug">
                      {t('trackPublic.sendInviteToggle')}
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.whatsappConsentGranted}
                      onChange={(e) => setForm((f) => ({ ...f, whatsappConsentGranted: e.target.checked }))}
                      className="mt-0.5 rounded border-slate-300 text-emerald-600"
                    />
                    <span className="text-slate-700 dark:text-slate-200 leading-snug">
                      {t('trackPublic.waConsentPrompt')}
                    </span>
                  </label>
                </div>
              )}

              {/* Step 5: Sender / Transporter & Explicit Revocable GPS Consent */}
              {step === 5 && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block font-semibold mb-1">{t('logistics.nx.senderNamePlaceholder')} *</label>
                      <input
                        type="text"
                        required
                        value={form.senderName}
                        onChange={(e) => setForm((f) => ({ ...f, senderName: e.target.value }))}
                        className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{t('trackPublic.countryDialCodeLabel')}</label>
                      <select
                        value={form.senderDialCode}
                        onChange={(e) => setForm((f) => ({ ...f, senderDialCode: e.target.value }))}
                        className="w-full px-2.5 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        {dialOptions.map((d) => (
                          <option key={d.code} value={d.dialCode}>
                            {d.code} ({d.dialCode})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{t('logistics.nx.senderPhonePlaceholder')}</label>
                      <input
                        type="tel"
                        value={form.senderPhone}
                        onChange={(e) => setForm((f) => ({ ...f, senderPhone: e.target.value }))}
                        className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold mb-1">{t('logistics.driversTab')}</label>
                      <input
                        type="text"
                        value={form.driverName}
                        onChange={(e) => setForm((f) => ({ ...f, driverName: e.target.value }))}
                        placeholder="Driver / Transporter Name"
                        className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{t('logistics.nx.assignDriverEmail')}</label>
                      <input
                        type="email"
                        value={form.assignedDriverEmail}
                        onChange={(e) => setForm((f) => ({ ...f, assignedDriverEmail: e.target.value }))}
                        placeholder="driver@example.com"
                        className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold mb-1">{t('logistics.registration')}</label>
                      <input
                        type="text"
                        value={form.vehicleReg}
                        onChange={(e) => setForm((f) => ({ ...f, vehicleReg: e.target.value }))}
                        placeholder="T 123 ABC"
                        className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{t('logistics.nx.carrierName')}</label>
                      <input
                        type="text"
                        value={form.carrierName}
                        onChange={(e) => setForm((f) => ({ ...f, carrierName: e.target.value }))}
                        placeholder="Courier / Bus / Fleet Co."
                        className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                      />
                    </div>
                  </div>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.gpsConsentGranted}
                      onChange={(e) => setForm((f) => ({ ...f, gpsConsentGranted: e.target.checked }))}
                      className="mt-0.5 rounded border-slate-300 text-[#079B87]"
                    />
                    <span className="text-slate-700 dark:text-slate-300 leading-snug">
                      {t('trackPublic.gpsConsentPrompt')}
                    </span>
                  </label>
                </div>
              )}

              {/* Step 6: Review */}
              {step === 6 && (
                <div className="space-y-3">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center gap-2 font-bold text-sm text-[#101B35] dark:text-white">
                      <Truck className="w-4 h-4 text-[#079B87]" />
                      <span>{form.shipmentName || form.cargoDescription}</span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">
                      {form.cargoDescription} · {form.weightKg} kg
                    </p>
                    <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 font-medium">
                      <MapPin className="w-3.5 h-3.5 text-[#F59E0B]" />
                      <span>
                        {form.origin} → {form.destination}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                      <UserCheck className="w-3.5 h-3.5 text-[#079B87]" />
                      <span>
                        {form.recipientName}{' '}
                        {form.recipientPhone
                          ? `(${formatInternationalPhone(form.recipientDialCode, form.recipientPhone)})`
                          : ''}
                      </span>
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 flex items-start gap-2">
                    <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <span>{t('trackPublic.privacyLockedBody')}</span>
                  </div>
                </div>
              )}

              {/* Wizard Footer Actions */}
              <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => (step > 1 ? setStep((s) => s - 1) : onClose())}
                  className="inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
                  <span>{step > 1 ? t('trackPublic.stepBackBtn') : t('common.cancel')}</span>
                </button>

                {step < 6 ? (
                  <button
                    type="button"
                    onClick={handleNext}
                    className="inline-flex items-center gap-1.5 px-5 min-h-[42px] rounded-xl bg-[#101B35] hover:bg-[#19284C] text-white font-semibold"
                  >
                    <span>{t('trackPublic.stepNextBtn')}</span>
                    <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSubmit()}
                    className="inline-flex items-center gap-1.5 px-5 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white font-semibold disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{busy ? '...' : t('trackPublic.stepFinishBtn')}</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
