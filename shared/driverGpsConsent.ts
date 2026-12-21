import type {
  DriverGpsConsentStatus,
  NxShipmentStatus,
  Shipment,
  SupportedLanguage,
  TrackingSessionStatus,
} from '../src/types/domain.js';

export const GPS_HISTORY_RETENTION_DAYS = 30;
export const GPS_HISTORY_RETENTION_MS = GPS_HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export const DRIVER_GPS_CONSENT_STATES: readonly DriverGpsConsentStatus[] = [
  'pending',
  'accepted',
  'declined',
  'revoked',
] as const;

export const TRACKING_SESSION_STATES: readonly TrackingSessionStatus[] = [
  'idle',
  'pending_consent',
  'active',
  'paused',
  'stopped',
  'completed',
  'cancelled',
] as const;

export const TERMINAL_SHIPMENT_STATUS_SET = new Set<string>([
  'delivered',
  'cancelled',
  'returned',
]);

export function isTerminalStatus(status?: string | null): boolean {
  return Boolean(status && TERMINAL_SHIPMENT_STATUS_SET.has(status));
}

/**
 * Computes the UTC ISO expiration timestamp for historical/live GPS records
 * according to the NEXORA TRACK data retention policy (30 days).
 */
export function computeGpsRetentionExpiryIso(fromIsoOrMs: string | number = Date.now()): string {
  const baseMs =
    typeof fromIsoOrMs === 'number'
      ? fromIsoOrMs
      : Number.isNaN(Date.parse(fromIsoOrMs))
        ? Date.now()
        : Date.parse(fromIsoOrMs);
  return new Date(baseMs + GPS_HISTORY_RETENTION_MS).toISOString();
}

export function isGpsRecordExpired(
  timestampIso?: string | null,
  nowMs: number = Date.now(),
): boolean {
  if (!timestampIso) return true;
  const parsed = Date.parse(timestampIso);
  if (Number.isNaN(parsed)) return true;
  return nowMs - parsed > GPS_HISTORY_RETENTION_MS;
}

/**
 * Resolves the effective driver consent status while remaining backward-compatible
 * with legacy shipment records that only stored `gpsConsentGranted`.
 */
export function resolveEffectiveDriverConsentStatus(
  shipment: Pick<Shipment, 'driverConsentStatus' | 'gpsConsentGranted' | 'assignedDriverUid' | 'assignedDriverEmail'>,
): DriverGpsConsentStatus {
  if (
    shipment.driverConsentStatus === 'pending' ||
    shipment.driverConsentStatus === 'accepted' ||
    shipment.driverConsentStatus === 'declined' ||
    shipment.driverConsentStatus === 'revoked'
  ) {
    return shipment.driverConsentStatus;
  }
  if (shipment.gpsConsentGranted === true) {
    return 'accepted';
  }
  return 'pending';
}

export function deriveTrackingSessionStatus(
  shipment: Pick<
    Shipment,
    'status' | 'driverConsentStatus' | 'gpsConsentGranted' | 'liveGpsEnabled' | 'trackingSessionStatus'
  >,
): TrackingSessionStatus {
  if (shipment.status === 'cancelled') return 'cancelled';
  if (isTerminalStatus(shipment.status)) return 'completed';
  const consent = resolveEffectiveDriverConsentStatus(shipment);
  if (consent === 'revoked' || consent === 'declined') return 'stopped';
  if (consent === 'pending') return 'pending_consent';
  if (shipment.liveGpsEnabled === true && shipment.gpsConsentGranted === true) return 'active';
  if (shipment.trackingSessionStatus === 'paused') return 'paused';
  return 'idle';
}

export interface DriverGpsCollectionCheck {
  allowed: boolean;
  reason:
    | 'ok'
    | 'shipment_missing'
    | 'shipment_terminal'
    | 'consent_pending'
    | 'consent_declined'
    | 'consent_revoked'
    | 'consent_missing';
}

/**
 * Strict gate enforced on client, offline queue flush, and server heartbeat:
 * Coordinates may ONLY be collected or transmitted when the shipment is active
 * AND the driver has explicitly accepted GPS consent.
 */
export function canCollectDriverGps(
  shipment:
    | Pick<Shipment, 'status' | 'driverConsentStatus' | 'gpsConsentGranted'>
    | null
    | undefined,
): DriverGpsCollectionCheck {
  if (!shipment) return { allowed: false, reason: 'shipment_missing' };
  if (isTerminalStatus(shipment.status)) return { allowed: false, reason: 'shipment_terminal' };
  if (shipment.driverConsentStatus === 'revoked') return { allowed: false, reason: 'consent_revoked' };
  if (shipment.driverConsentStatus === 'declined') return { allowed: false, reason: 'consent_declined' };
  if (shipment.driverConsentStatus === 'pending') return { allowed: false, reason: 'consent_pending' };
  if (shipment.driverConsentStatus === 'accepted') {
    return shipment.gpsConsentGranted === false
      ? { allowed: false, reason: 'consent_revoked' }
      : { allowed: true, reason: 'ok' };
  }
  // Legacy record without explicit driverConsentStatus
  return shipment.gpsConsentGranted === true
    ? { allowed: true, reason: 'ok' }
    : { allowed: false, reason: 'consent_missing' };
}

export function shouldStopTrackingForShipment(
  shipment:
    | Pick<Shipment, 'status' | 'driverConsentStatus' | 'gpsConsentGranted'>
    | null
    | undefined,
): boolean {
  return !canCollectDriverGps(shipment).allowed;
}

export interface ManualProgressMilestone {
  id: string;
  status: NxShipmentStatus;
  labels: {
    sw: string;
    en: string;
    fr: string;
  };
  descriptions: {
    sw: string;
    en: string;
    fr: string;
  };
  requiresPod?: boolean;
}

/**
 * Exact 6 manual shipment progress updates available whenever GPS sharing is
 * declined, revoked, unavailable, or paused.
 */
export const MANUAL_PROGRESS_MILESTONES: readonly ManualProgressMilestone[] = [
  {
    id: 'received',
    status: 'package_received',
    labels: {
      sw: 'Mzigo umepokelewa.',
      en: 'Package received.',
      fr: 'Colis reçu.',
    },
    descriptions: {
      sw: 'Mzigo umepokelewa (taarifa ya hatua bila GPS).',
      en: 'Package received (manual milestone update without GPS).',
      fr: 'Colis reçu (mise à jour manuelle sans GPS).',
    },
  },
  {
    id: 'started',
    status: 'in_transit',
    labels: {
      sw: 'Safari imeanza.',
      en: 'Trip started.',
      fr: 'Trajet commencé.',
    },
    descriptions: {
      sw: 'Safari imeanza (taarifa ya hatua bila GPS).',
      en: 'Trip started (manual milestone update without GPS).',
      fr: 'Trajet commencé (mise à jour manuelle sans GPS).',
    },
  },
  {
    id: 'checkpoint',
    status: 'at_checkpoint',
    labels: {
      sw: 'Umefika kituo cha ukaguzi.',
      en: 'Arrived at checkpoint.',
      fr: 'Arrivé au point de contrôle.',
    },
    descriptions: {
      sw: 'Umefika kituo cha ukaguzi (taarifa ya hatua bila GPS).',
      en: 'Arrived at checkpoint (manual milestone update without GPS).',
      fr: 'Arrivé au point de contrôle (mise à jour manuelle sans GPS).',
    },
  },
  {
    id: 'continuing',
    status: 'in_transit',
    labels: {
      sw: 'Unaendelea na safari.',
      en: 'Trip continuing.',
      fr: 'Trajet en cours.',
    },
    descriptions: {
      sw: 'Unaendelea na safari (taarifa ya hatua bila GPS).',
      en: 'Trip continuing (manual milestone update without GPS).',
      fr: 'Trajet en cours (mise à jour manuelle sans GPS).',
    },
  },
  {
    id: 'arrived_destination',
    status: 'out_for_delivery',
    labels: {
      sw: 'Umefika unakopelekwa.',
      en: 'Arrived at destination.',
      fr: 'Arrivé à destination.',
    },
    descriptions: {
      sw: 'Umefika unakopelekwa (taarifa ya hatua bila GPS).',
      en: 'Arrived at destination (manual milestone update without GPS).',
      fr: 'Arrivé à destination (mise à jour manuelle sans GPS).',
    },
  },
  {
    id: 'delivered',
    status: 'delivered',
    labels: {
      sw: 'Mzigo umekabidhiwa.',
      en: 'Package delivered.',
      fr: 'Colis livré.',
    },
    descriptions: {
      sw: 'Mzigo umekabidhiwa.',
      en: 'Package delivered.',
      fr: 'Colis livré.',
    },
    requiresPod: true,
  },
] as const;

export function getDriverConsentLocaleCopy(language?: SupportedLanguage | string) {
  const norm = String(language || 'sw').toLowerCase().slice(0, 2);
  if (norm === 'en') {
    return {
      title: 'GPS Location Sharing Request',
      message:
        'Welcome to NEXORA TRACK. The shipment owner requests permission to use your GPS location to track this trip. Your location will only be visible to authorized people while this trip is active. You can stop sharing your location at any time. If you decline, the trip will continue to be tracked through shipment milestone updates without GPS.',
      acceptBtn: 'I AGREE TO SHARE GPS',
      declineBtn: 'DECLINE',
      stopBtn: 'Stop Sharing Location',
      whoCanViewTitle: 'Who can see your location & why',
      whoCanViewBody:
        'Only the shipment owner, authorized dispatchers, and you can view precise coordinates during this active trip for delivery safety and ETA. Public tracking links do not show your precise GPS coordinates by default.',
      backgroundLimitNotice:
        'Web & PWA browsers only support GPS tracking reliably while this page is open and active on screen. Continuous background GPS tracking is not guaranteed when the app is closed or the phone sleeps.',
      retentionNotice: `Historical GPS coordinates are retained for up to ${GPS_HISTORY_RETENTION_DAYS} days and automatically stop being collected when the trip ends, is cancelled, or you revoke consent.`,
      manualModeNotice:
        'GPS sharing is inactive. Update trip progress manually using the milestones below.',
    };
  }
  if (norm === 'fr') {
    return {
      title: 'Demande de partage de position GPS',
      message:
        "Bienvenue sur NEXORA TRACK. Le propriétaire de l'expédition demande l'autorisation d'utiliser votre position GPS pour suivre ce trajet. Votre position sera visible uniquement par les personnes autorisées pendant le trajet actif. Vous pouvez arrêter le partage à tout moment. Si vous refusez, le trajet continuera d'être suivi via les étapes de livraison sans GPS.",
      acceptBtn: 'J’ACCEPTE DE PARTAGER LE GPS',
      declineBtn: 'REFUSER',
      stopBtn: 'Arrêter le partage de position',
      whoCanViewTitle: 'Qui peut voir votre position et pourquoi',
      whoCanViewBody:
        "Seuls le propriétaire de l'expédition, les répartiteurs autorisés et vous-même pouvez voir les coordonnées précises pendant ce trajet actif. Les liens de suivi publics n'affichent pas vos coordonnées GPS précises par défaut.",
      backgroundLimitNotice:
        "Les navigateurs Web et PWA prennent en charge le suivi GPS uniquement lorsque cette page est ouverte et active à l'écran. Le suivi continu en arrière-plan n'est pas garanti lorsque l'application est fermée.",
      retentionNotice: `Les données GPS historiques sont conservées pendant ${GPS_HISTORY_RETENTION_DAYS} jours maximum et la collecte s'arrête dès la livraison, l'annulation ou le retrait du consentement.`,
      manualModeNotice:
        'Le partage GPS est inactif. Mettez à jour la progression manuellement avec les étapes ci-dessous.',
    };
  }
  // Exact requested Kiswahili consent screen copy
  return {
    title: 'Ombi la Ruhusa ya GPS',
    message:
      'Karibu NEXORA TRACK. Mmiliki wa mzigo anaomba ruhusa ya kutumia eneo lako la GPS kufuatilia safari hii. Eneo lako litaonekana kwa watu walioidhinishwa pekee wakati safari hii inaendelea. Unaweza kusitisha kushiriki eneo wakati wowote. Ukikataa, safari itaendelea kufuatiliwa kupitia taarifa za hatua za mzigo bila GPS.',
    acceptBtn: 'NAKUBALI KUSHIRIKI GPS',
    declineBtn: 'NAKATA',
    stopBtn: 'Sitisha Kushiriki Eneo (Stop Sharing Location)',
    whoCanViewTitle: 'Nani anaweza kuona eneo lako na kwa nini',
    whoCanViewBody:
      'Mmiliki wa mzigo, mratibu aliyeidhinishwa na wewe pekee mnaweza kuona eneo sahihi wakati safari inaendelea kwa usalama na makadirio ya kufika (ETA). Link ya ufuatiliaji ya umma haionyeshi eneo lako sahihi la GPS kwa chaguomsingi.',
    backgroundLimitNotice:
      'Kivinjari cha simu na PWA vinaunga mkono GPS kwa uhakika tu pale ukurasa huu ukiwa wazi kwenye skrini. Ufuatiliaji endelevu nyuma ya pazia (background GPS) hauwezi kuhakikishwa iwapo programu imefungwa au simu imelala.',
    retentionNotice: `Historia ya eneo la GPS inahifadhiwa kwa muda usiozidi siku ${GPS_HISTORY_RETENTION_DAYS} na ukusanyaji unasitishwa mara moja safari ikimalizika, ikighairiwa, au ukiondoa ruhusa.`,
    manualModeNotice:
      'Kushiriki GPS hakutumiki sasa. Sasisha hatua za mzigo kwa mkono hapa chini.',
  };
}
