import type { NxShipmentStatus, WhatsAppMilestoneKey } from '../src/types/domain';

export const WHATSAPP_CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export const WHATSAPP_TEMPLATE_NAMES: Record<WhatsAppMilestoneKey, string> = {
  shipment_created: 'nexora_shipment_registered',
  picked_up: 'nexora_shipment_picked_up',
  in_transit: 'nexora_shipment_in_transit',
  out_for_delivery: 'nexora_shipment_approaching_destination',
  delayed: 'nexora_shipment_delayed',
  delivered: 'nexora_shipment_delivered',
};

const OPT_OUT_KEYWORDS = new Set([
  'STOP',
  'STOPALL',
  'UNSUBSCRIBE',
  'CANCEL',
  'END',
  'QUIT',
  'ACHA',
  'ONDOA',
  'SIMAMISHA',
]);

const OPT_IN_KEYWORDS = new Set(['START', 'UNSTOP', 'RESUME', 'ANZA', 'ENDELEA']);

export function normalizeWhatsAppPhone(
  rawPhone: string | undefined | null,
  defaultDialCode?: string | null,
): string | null {
  if (!rawPhone) return null;
  let cleaned = String(rawPhone).trim();
  if (!cleaned) return null;
  // Strip visual formatting characters while preserving leading '+'
  const hasPlus = cleaned.startsWith('+');
  const digitsOnly = cleaned.replace(/\D/g, '');
  if (!digitsOnly) return null;

  let finalDigits = digitsOnly;
  if (!hasPlus) {
    if (finalDigits.startsWith('00') && finalDigits.length > 9) {
      finalDigits = finalDigits.slice(2);
    } else if (finalDigits.startsWith('0') && defaultDialCode) {
      const dialDigits = String(defaultDialCode).replace(/\D/g, '');
      if (dialDigits) {
        finalDigits = `${dialDigits}${finalDigits.slice(1)}`;
      }
    } else if (defaultDialCode && finalDigits.length >= 7 && finalDigits.length <= 10) {
      const dialDigits = String(defaultDialCode).replace(/\D/g, '');
      if (dialDigits && !finalDigits.startsWith(dialDigits)) {
        finalDigits = `${dialDigits}${finalDigits}`;
      }
    }
  }

  // E.164 international phone numbers contain between 8 and 15 digits
  if (finalDigits.length < 8 || finalDigits.length > 15) {
    return null;
  }
  if (/^0+$/.test(finalDigits)) {
    return null;
  }
  return `+${finalDigits}`;
}

export function formatWhatsAppPhoneDigits(
  rawPhone: string | undefined | null,
  defaultDialCode?: string | null,
): string | null {
  const e164 = normalizeWhatsAppPhone(rawPhone, defaultDialCode);
  return e164 ? e164.slice(1) : null;
}

export function isValidWhatsAppPhone(
  rawPhone: string | undefined | null,
  defaultDialCode?: string | null,
): boolean {
  return normalizeWhatsAppPhone(rawPhone, defaultDialCode) !== null;
}

export function maskPhoneForDisplay(rawPhone: string | undefined | null): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length < 4) return '***';
  return `+***${digits.slice(-4)}`;
}

export function detectWhatsAppOptOutKeyword(text: string | undefined | null): boolean {
  if (!text) return false;
  const firstToken = text
    .trim()
    .toUpperCase()
    .split(/[\s.,!?]+/)[0];
  return Boolean(firstToken && OPT_OUT_KEYWORDS.has(firstToken));
}

export function detectWhatsAppOptInKeyword(text: string | undefined | null): boolean {
  if (!text) return false;
  const firstToken = text
    .trim()
    .toUpperCase()
    .split(/[\s.,!?]+/)[0];
  return Boolean(firstToken && OPT_IN_KEYWORDS.has(firstToken));
}

export function isWithinCustomerServiceWindow(
  lastInboundAtIso: string | undefined | null,
  nowMs = Date.now(),
): boolean {
  if (!lastInboundAtIso) return false;
  const parsed = Date.parse(lastInboundAtIso);
  if (!Number.isFinite(parsed)) return false;
  const diff = nowMs - parsed;
  return diff >= 0 && diff <= WHATSAPP_CUSTOMER_SERVICE_WINDOW_MS;
}

export function mapShipmentStatusToWhatsAppMilestone(
  status: NxShipmentStatus | string,
): WhatsAppMilestoneKey | null {
  const clean = String(status || '').trim().toLowerCase();
  if (clean === 'shipment_created' || clean === 'pending' || clean === 'awaiting_pickup') {
    return 'shipment_created';
  }
  if (clean === 'picked_up' || clean === 'dispatched' || clean === 'package_received') {
    return 'picked_up';
  }
  if (clean === 'in_transit' || clean === 'at_origin_warehouse' || clean === 'processing') {
    return 'in_transit';
  }
  if (
    clean === 'out_for_delivery' ||
    clean === 'at_checkpoint' ||
    clean === 'arrived_at_facility'
  ) {
    return 'out_for_delivery';
  }
  if (clean === 'delayed' || clean === 'delivery_attempt_failed') {
    return 'delayed';
  }
  if (clean === 'delivered') {
    return 'delivered';
  }
  return null;
}

export function mapLanguageToWhatsAppTemplateLocale(language?: string | null): string {
  const base = String(language || 'en')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  if (base === 'sw') return 'sw';
  if (base === 'fr') return 'fr';
  return 'en_US';
}

function clampParam(value: string | undefined | null, fallback: string, maxLen = 120): string {
  const trimmed = String(value || '').trim().replace(/[\r\n\t]+/g, ' ');
  return (trimmed || fallback).slice(0, maxLen);
}

export function buildWhatsAppTrackingTextMessage(params: {
  businessName?: string;
  recipientName?: string;
  trackingCode: string;
  routeLabel?: string;
  trackingUrl: string;
  language?: string;
}): string {
  const baseLang = String(params.language || 'sw')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  const code = params.trackingCode.trim().toUpperCase();
  const biz = clampParam(params.businessName, 'NEXORA MAX', 80);
  const recipient = clampParam(params.recipientName, '', 80);
  const route = clampParam(params.routeLabel, '', 120);

  if (baseLang === 'sw') {
    const greeting = recipient ? `Habari ${recipient}, ` : 'Habari, ';
    return (
      `${greeting}mzigo wako kutoka *${biz}* umesajiliwa na uko tayari kufuatiliwa.\n` +
      `Namba ya Mzigo: *${code}*\n` +
      (route ? `Njia: ${route}\n` : '') +
      `Fuatilia mubashara hapa: ${params.trackingUrl}\n` +
      `Jibu STOP kusitisha taarifa za WhatsApp.`
    );
  }
  if (baseLang === 'fr') {
    const greeting = recipient ? `Bonjour ${recipient}, ` : 'Bonjour, ';
    return (
      `${greeting}votre expédition de *${biz}* est enregistrée.\n` +
      `Numéro de suivi : *${code}*\n` +
      (route ? `Itinéraire : ${route}\n` : '') +
      `Suivre en direct : ${params.trackingUrl}\n` +
      `Répondez STOP pour arrêter ces messages.`
    );
  }
  const greeting = recipient ? `Hello ${recipient}, ` : 'Hello, ';
  return (
    `${greeting}your shipment from *${biz}* has been registered.\n` +
    `Tracking Number: *${code}*\n` +
    (route ? `Route: ${route}\n` : '') +
    `Track live here: ${params.trackingUrl}\n` +
    `Reply STOP to opt out of WhatsApp updates.`
  );
}

export function buildWhatsAppTemplatePayload(params: {
  milestone: WhatsAppMilestoneKey;
  toDigits: string;
  trackingCode: string;
  recipientName?: string;
  businessName?: string;
  routeLabel?: string;
  locationLabel?: string;
  trackingUrl: string;
  language?: string;
}): {
  messaging_product: 'whatsapp';
  recipient_type: 'individual';
  to: string;
  type: 'template';
  template: {
    name: string;
    language: { code: string };
    components: Array<{
      type: 'body';
      parameters: Array<{ type: 'text'; text: string }>;
    }>;
  };
} {
  const templateName = WHATSAPP_TEMPLATE_NAMES[params.milestone];
  const languageCode = mapLanguageToWhatsAppTemplateLocale(params.language);
  const trackingUpper = clampParam(params.trackingCode, 'NXR-TRACK', 64).toUpperCase();
  const recipient = clampParam(params.recipientName, 'Customer', 80);
  const business = clampParam(params.businessName, 'NEXORA MAX', 80);
  const route = clampParam(params.routeLabel, 'Active Corridor', 120);
  const location = clampParam(params.locationLabel, route, 120);
  const url = clampParam(params.trackingUrl, `https://nexora-max-ebon.vercel.app/track/${trackingUpper}`, 300);

  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: params.toDigits,
    type: 'template',
    template: {
      name: templateName,
      language: { code: languageCode },
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: recipient },
            { type: 'text', text: trackingUpper },
            { type: 'text', text: business },
            { type: 'text', text: location },
            { type: 'text', text: url },
          ],
        },
      ],
    },
  };
}
