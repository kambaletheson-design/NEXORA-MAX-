/**
 * NEXORA MAX — Pure Shared Unified WhatsApp & SMS Communication Engine
 *
 * Strictly zero secrets, zero Node-only APIs, zero fake delivery statuses.
 * Used identically by frontend previews/dashboards and backend orchestration routes.
 */

import {
  formatWhatsAppPhoneDigits,
  isValidWhatsAppPhone,
  maskPhoneForDisplay,
  normalizeWhatsAppPhone,
} from './whatsappEngine.js';
import type {
  CommunicationCategory,
  CommunicationChannel,
  CommunicationDashboardStats,
  CommunicationDeliveryMode,
  CommunicationMessageRecord,
  CustomerCommunicationPreference,
} from '../src/types/domain.js';

export type CommLang = 'en' | 'sw' | 'fr';

export function resolveCommLang(raw?: string): CommLang {
  const s = String(raw || '').toLowerCase();
  if (s.startsWith('sw')) return 'sw';
  if (s.startsWith('fr')) return 'fr';
  return 'en';
}

/**
 * Re-export unified E.164 normalization supporting Tanzania (07xx/06xx -> +255...)
 * and international destinations.
 */
export function normalizeCommunicationPhone(rawPhone: string, dialCode?: string): string {
  return normalizeWhatsAppPhone(rawPhone, dialCode) || '';
}

export function isValidCommunicationPhone(rawPhone: string, dialCode?: string): boolean {
  return isValidWhatsAppPhone(rawPhone, dialCode);
}

export function formatCommunicationPhoneDigits(e164: string, dialCode?: string): string {
  return formatWhatsAppPhoneDigits(e164, dialCode) || '';
}

export function maskCommunicationPhone(e164: string): string {
  return maskPhoneForDisplay(e164);
}

// Standard GSM-7 basic charset + extended charset (count as 2 chars in septets)
const GSM7_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM7_EXTENDED = '^{}\\[~]|€\f';

export interface SmsSegmentEstimate {
  encoding: 'gsm7' | 'ucs2';
  charCount: number;
  unitCount: number;
  segments: number;
  maxPerSingle: number;
  maxPerMulti: number;
}

export function estimateSmsSegments(text: string): SmsSegmentEstimate {
  const safe = String(text || '');
  if (!safe) {
    return {
      encoding: 'gsm7',
      charCount: 0,
      unitCount: 0,
      segments: 0,
      maxPerSingle: 160,
      maxPerMulti: 153,
    };
  }

  let isGsm7 = true;
  let septets = 0;
  for (const ch of safe) {
    if (GSM7_BASIC.includes(ch)) {
      septets += 1;
    } else if (GSM7_EXTENDED.includes(ch)) {
      septets += 2;
    } else {
      isGsm7 = false;
      break;
    }
  }

  if (isGsm7) {
    const segments = septets <= 160 ? 1 : Math.ceil(septets / 153);
    return {
      encoding: 'gsm7',
      charCount: safe.length,
      unitCount: septets,
      segments,
      maxPerSingle: 160,
      maxPerMulti: 153,
    };
  }

  // UCS-2 (UTF-16 code units — emojis, curly quotes, special chars)
  const units = safe.length;
  const segments = units <= 70 ? 1 : Math.ceil(units / 67);
  return {
    encoding: 'ucs2',
    charCount: safe.length,
    unitCount: units,
    segments,
    maxPerSingle: 70,
    maxPerMulti: 67,
  };
}

/**
 * Strip smart quotes / excess whitespace so standard business SMS stays GSM-7
 * where possible (reducing customer SMS segment costs).
 */
export function sanitizeSmsText(raw: string, maxChars = 640): string {
  const cleaned = String(raw || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
}

export function isPromotionalCategory(category: CommunicationCategory): boolean {
  return category === 'promotional_update';
}

export function resolveChannelPlan(params: {
  requestedMode?: CommunicationDeliveryMode;
  customerPreference?: Pick<CustomerCommunicationPreference, 'preferredChannel'> | null;
  whatsappConfigured: boolean;
  smsConfigured: boolean;
}): {
  primaryChannels: CommunicationChannel[];
  fallbackChannel: CommunicationChannel | null;
  effectiveMode: CommunicationDeliveryMode;
} {
  let mode: CommunicationDeliveryMode = params.requestedMode || 'whatsapp_first_sms_fallback';

  // If caller didn't force a specific mode, honor customer's preference when unambiguous
  if (!params.requestedMode && params.customerPreference?.preferredChannel) {
    if (params.customerPreference.preferredChannel === 'sms') mode = 'sms_only';
    else if (params.customerPreference.preferredChannel === 'both') mode = 'both';
    else mode = 'whatsapp_only';
  }

  if (mode === 'whatsapp_only') {
    return { primaryChannels: ['whatsapp'], fallbackChannel: null, effectiveMode: mode };
  }
  if (mode === 'sms_only') {
    return { primaryChannels: ['sms'], fallbackChannel: null, effectiveMode: mode };
  }
  if (mode === 'both') {
    return { primaryChannels: ['whatsapp', 'sms'], fallbackChannel: null, effectiveMode: mode };
  }

  // whatsapp_first_sms_fallback
  if (!params.whatsappConfigured && params.smsConfigured) {
    return {
      primaryChannels: ['sms'],
      fallbackChannel: null,
      effectiveMode: 'whatsapp_first_sms_fallback',
    };
  }
  return {
    primaryChannels: ['whatsapp'],
    fallbackChannel: params.smsConfigured ? 'sms' : null,
    effectiveMode: 'whatsapp_first_sms_fallback',
  };
}

export function shouldFallbackToSms(params: {
  deliveryMode: CommunicationDeliveryMode;
  whatsappSucceeded: boolean;
  whatsappOptedOut?: boolean;
  whatsappErrorCode?: string;
  smsConfigured: boolean;
}): boolean {
  if (params.deliveryMode !== 'whatsapp_first_sms_fallback') return false;
  if (params.whatsappSucceeded) return false;
  if (!params.smsConfigured) return false;
  // Never bypass an explicit customer STOP/opt-out if it was marked as consent refusal
  // Only fall back when WA is unconfigured, outside 24h CSW without template, invalid WA user, or transient failure
  const code = String(params.whatsappErrorCode || '').toUpperCase();
  if (code === 'OPTED_OUT_GLOBAL') return false;
  return true;
}

export interface ConsentCheckResult {
  allowed: boolean;
  reason?: string;
  errorCode?: string;
}

export function checkRecipientConsentForChannel(params: {
  channel: CommunicationChannel;
  category: CommunicationCategory;
  consentGranted: boolean;
  isPromotional?: boolean;
  preference?: Pick<
    CustomerCommunicationPreference,
    'allowTransactional' | 'allowPromotional' | 'whatsappOptedOut' | 'smsOptedOut'
  > | null;
  legacyWhatsappOptedOut?: boolean;
}): ConsentCheckResult {
  const promotional = Boolean(params.isPromotional || isPromotionalCategory(params.category));
  if (!params.consentGranted) {
    return {
      allowed: false,
      errorCode: 'CONSENT_REQUIRED',
      reason: 'Customer consent is required before sending this notification.',
    };
  }

  const pref = params.preference;
  if (params.channel === 'whatsapp' && (params.legacyWhatsappOptedOut || pref?.whatsappOptedOut)) {
    return {
      allowed: false,
      errorCode: 'WHATSAPP_OPTED_OUT',
      reason: 'Customer has opted out of WhatsApp messages.',
    };
  }
  if (params.channel === 'sms' && pref?.smsOptedOut) {
    return {
      allowed: false,
      errorCode: 'SMS_OPTED_OUT',
      reason: 'Customer has opted out of SMS messages.',
    };
  }
  if (promotional && pref && pref.allowPromotional === false) {
    return {
      allowed: false,
      errorCode: 'PROMOTIONAL_OPTED_OUT',
      reason: 'Customer has opted out of promotional updates.',
    };
  }
  if (!promotional && pref && pref.allowTransactional === false) {
    return {
      allowed: false,
      errorCode: 'TRANSACTIONAL_OPTED_OUT',
      reason: 'Customer has disabled transactional notifications.',
    };
  }

  return { allowed: true };
}

export function buildCommunicationIdempotencyKey(params: {
  businessId: string;
  channel: CommunicationChannel;
  category: CommunicationCategory;
  recipientPhoneE164: string;
  relatedEntityId?: string;
  callerKey?: string;
}): string {
  const raw = params.callerKey
    ? `${params.businessId}:${params.channel}:${params.callerKey.trim()}`
    : `${params.businessId}:${params.channel}:${params.category}:${params.relatedEntityId || 'general'}:${params.recipientPhoneE164}:${new Date().toISOString().slice(0, 10)}`;
  return raw.slice(0, 180);
}

/**
 * Detect standard STOP / START keywords for both WhatsApp and SMS inbound webhooks.
 */
export function detectSmsOptOutKeyword(text: string): boolean {
  const normalized = String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[!.,?]+$/g, '');
  return ['stop', 'unsubscribe', 'optout', 'opt out', 'sitisha', 'acha', 'arret', 'arrêt'].includes(
    normalized,
  );
}

export function detectSmsOptInKeyword(text: string): boolean {
  const normalized = String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[!.,?]+$/g, '');
  return ['start', 'subscribe', 'optin', 'opt in', 'anza', 'endelea', 'reprendre'].includes(
    normalized,
  );
}

// ---------------------------------------------------------------------------
// COMPACT BRANDED SMS BUILDERS (EN / SW / FR) — ALL NEXORA MAX MODULES
// ---------------------------------------------------------------------------

export interface BuildSmsReceiptParams {
  businessName: string;
  receiptNumber: string;
  customerName?: string;
  totalLabel: string;
  amountPaidLabel?: string;
  balanceDueLabel?: string;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  itemsSummary?: string;
  saleDate?: string;
  isCorrection?: boolean;
  isPaymentConfirmation?: boolean;
  language?: string;
}

export function buildSmsReceiptMessage(p: BuildSmsReceiptParams): string {
  const lang = resolveCommLang(p.language);
  const biz = sanitizeSmsText(p.businessName || 'NEXORA MAX', 40);
  const itemsPart = p.itemsSummary ? ` | ${sanitizeSmsText(p.itemsSummary, 90)}` : '';
  const paidPart = p.amountPaidLabel ? ` | Paid: ${p.amountPaidLabel}` : '';
  const balPart =
    p.paymentStatus !== 'paid' && p.balanceDueLabel ? ` | Bal: ${p.balanceDueLabel}` : '';

  if (lang === 'sw') {
    const header = p.isCorrection
      ? `${biz} - Risiti Iliyosahihishwa #${p.receiptNumber}`
      : p.isPaymentConfirmation
        ? `${biz} - Uthibitisho wa Malipo #${p.receiptNumber}`
        : `${biz} - Risiti #${p.receiptNumber}`;
    const balSw =
      p.paymentStatus !== 'paid' && p.balanceDueLabel ? ` | Baki: ${p.balanceDueLabel}` : '';
    const paidSw = p.amountPaidLabel ? ` | Imelipwa: ${p.amountPaidLabel}` : '';
    return sanitizeSmsText(
      `${header}. Jumla: ${p.totalLabel}${paidSw}${balSw}${itemsPart}. Hali: ${p.paymentStatus.toUpperCase()}. Asante! (NEXORA MAX)`,
    );
  }
  if (lang === 'fr') {
    const header = p.isCorrection
      ? `${biz} - Recu mis a jour #${p.receiptNumber}`
      : p.isPaymentConfirmation
        ? `${biz} - Paiement confirme #${p.receiptNumber}`
        : `${biz} - Recu #${p.receiptNumber}`;
    const balFr =
      p.paymentStatus !== 'paid' && p.balanceDueLabel ? ` | Reste: ${p.balanceDueLabel}` : '';
    const paidFr = p.amountPaidLabel ? ` | Paye: ${p.amountPaidLabel}` : '';
    return sanitizeSmsText(
      `${header}. Total: ${p.totalLabel}${paidFr}${balFr}${itemsPart}. Statut: ${p.paymentStatus.toUpperCase()}. Merci! (NEXORA MAX)`,
    );
  }
  const header = p.isCorrection
    ? `${biz} - Updated Receipt #${p.receiptNumber}`
    : p.isPaymentConfirmation
      ? `${biz} - Payment Confirmed #${p.receiptNumber}`
      : `${biz} - Receipt #${p.receiptNumber}`;
  return sanitizeSmsText(
    `${header}. Total: ${p.totalLabel}${paidPart}${balPart}${itemsPart}. Status: ${p.paymentStatus.toUpperCase()}. Thank you! (NEXORA MAX)`,
  );
}

export interface BuildSmsDebtParams {
  businessName: string;
  debtorName: string;
  kind: 'created' | 'reminder' | 'payment_confirmation';
  remainingBalanceLabel: string;
  amountPaidLabel?: string;
  dueDate?: string;
  isOverdue?: boolean;
  isSettled?: boolean;
  invoiceNumber?: string;
  customNote?: string;
  language?: string;
}

export function buildSmsDebtMessage(p: BuildSmsDebtParams): string {
  const lang = resolveCommLang(p.language);
  const biz = sanitizeSmsText(p.businessName || 'NEXORA MAX', 40);
  const name = sanitizeSmsText(p.debtorName || '', 28);
  const ref = p.invoiceNumber ? ` (#${p.invoiceNumber})` : '';
  const note = p.customNote ? ` ${sanitizeSmsText(p.customNote, 80)}` : '';

  if (lang === 'sw') {
    if (p.kind === 'created') {
      return sanitizeSmsText(
        `${biz}: Habari ${name}, deni jipya limerekodiwa${ref}. Kiasi: ${p.remainingBalanceLabel}. Mwisho: ${p.dueDate || '-'}.${note} (NEXORA MAX)`,
      );
    }
    if (p.kind === 'payment_confirmation') {
      return sanitizeSmsText(
        p.isSettled
          ? `${biz}: Asante ${name}! Malipo ya ${p.amountPaidLabel || ''} yamepokelewa${ref}. Deni limekwisha. (NEXORA MAX)`
          : `${biz}: Asante ${name}! Malipo ya ${p.amountPaidLabel || ''} yamepokelewa${ref}. Baki: ${p.remainingBalanceLabel}. (NEXORA MAX)`,
      );
    }
    const urgency = p.isOverdue ? 'limechelewa' : 'linakaribia muda';
    return sanitizeSmsText(
      `${biz}: Kikumbusho ${name}, deni lako${ref} ${urgency}. Baki: ${p.remainingBalanceLabel}. Mwisho: ${p.dueDate || '-'}.${note} (NEXORA MAX)`,
    );
  }
  if (lang === 'fr') {
    if (p.kind === 'created') {
      return sanitizeSmsText(
        `${biz}: Bonjour ${name}, credit enregistre${ref}. Montant: ${p.remainingBalanceLabel}. Echeance: ${p.dueDate || '-'}.${note} (NEXORA MAX)`,
      );
    }
    if (p.kind === 'payment_confirmation') {
      return sanitizeSmsText(
        p.isSettled
          ? `${biz}: Merci ${name}! Paiement de ${p.amountPaidLabel || ''} recu${ref}. Solde regle. (NEXORA MAX)`
          : `${biz}: Merci ${name}! Paiement de ${p.amountPaidLabel || ''} recu${ref}. Reste: ${p.remainingBalanceLabel}. (NEXORA MAX)`,
      );
    }
    const urgency = p.isOverdue ? 'en retard' : 'bientot du';
    return sanitizeSmsText(
      `${biz}: Rappel ${name}, solde${ref} ${urgency}. Reste: ${p.remainingBalanceLabel}. Echeance: ${p.dueDate || '-'}.${note} (NEXORA MAX)`,
    );
  }
  if (p.kind === 'created') {
    return sanitizeSmsText(
      `${biz}: Hi ${name}, a credit balance${ref} of ${p.remainingBalanceLabel} has been recorded. Due: ${p.dueDate || '-'}.${note} (NEXORA MAX)`,
    );
  }
  if (p.kind === 'payment_confirmation') {
    return sanitizeSmsText(
      p.isSettled
        ? `${biz}: Thank you ${name}! Payment of ${p.amountPaidLabel || ''} received${ref}. Balance cleared. (NEXORA MAX)`
        : `${biz}: Thank you ${name}! Payment of ${p.amountPaidLabel || ''} received${ref}. Remaining balance: ${p.remainingBalanceLabel}. (NEXORA MAX)`,
    );
  }
  const urgency = p.isOverdue ? 'is overdue' : 'is due soon';
  return sanitizeSmsText(
    `${biz}: Reminder for ${name}, your balance${ref} ${urgency}. Outstanding: ${p.remainingBalanceLabel}. Due: ${p.dueDate || '-'}.${note} (NEXORA MAX)`,
  );
}

export interface BuildSmsInventoryParams {
  businessName: string;
  title?: string;
  items: Array<{ name: string; quantity: number; unit?: string; priceLabel: string }>;
  note?: string;
  isPromotional?: boolean;
  language?: string;
}

export function buildSmsInventoryMessage(p: BuildSmsInventoryParams): string {
  const lang = resolveCommLang(p.language);
  const biz = sanitizeSmsText(p.businessName || 'NEXORA MAX', 35);
  const preview = p.items
    .slice(0, 5)
    .map((i) => `${sanitizeSmsText(i.name, 22)} (${i.quantity}${i.unit ? ` ${i.unit}` : ''}): ${i.priceLabel}`)
    .join('; ');
  const extra = p.items.length > 5 ? ` +${p.items.length - 5}` : '';
  const note = p.note ? ` ${sanitizeSmsText(p.note, 60)}` : '';
  const optOut = p.isPromotional
    ? lang === 'sw'
      ? ' Jibu STOP kusitisha.'
      : lang === 'fr'
        ? ' Repondez STOP pour arreter.'
        : ' Reply STOP to opt out.'
    : '';
  const label = p.title
    ? sanitizeSmsText(p.title, 30)
    : lang === 'sw'
      ? 'Orodha ya Bidhaa'
      : lang === 'fr'
        ? 'Liste produits'
        : 'Product List';
  return sanitizeSmsText(`${biz} - ${label}: ${preview}${extra}.${note}${optOut} (NEXORA MAX)`);
}

export interface BuildSmsMarketplaceOrderParams {
  businessName: string;
  orderNumber: string;
  productTitle: string;
  quantity: number;
  totalLabel: string;
  orderStatus: 'new' | 'pending' | 'confirmed' | 'processing' | 'shipped' | 'completed' | 'cancelled' | 'rejected';
  buyerName?: string;
  note?: string;
  language?: string;
}

export function buildSmsMarketplaceOrderMessage(p: BuildSmsMarketplaceOrderParams): string {
  const lang = resolveCommLang(p.language);
  const biz = sanitizeSmsText(p.businessName || 'NEXORA MAX', 35);
  const prod = sanitizeSmsText(p.productTitle, 32);
  const note = p.note ? ` ${sanitizeSmsText(p.note, 70)}` : '';

  const statusLabels: Record<CommLang, Record<BuildSmsMarketplaceOrderParams['orderStatus'], string>> = {
    en: {
      new: 'received',
      pending: 'pending confirmation',
      confirmed: 'accepted & confirmed',
      processing: 'being processed',
      shipped: 'dispatched',
      completed: 'delivered & completed',
      cancelled: 'cancelled',
      rejected: 'declined',
    },
    sw: {
      new: 'imepokelewa',
      pending: 'inasubiri uthibitisho',
      confirmed: 'imekubaliwa na kuthibitishwa',
      processing: 'inaandaliwa',
      shipped: 'imetumwa',
      completed: 'imefika na kukamilika',
      cancelled: 'imeghairiwa',
      rejected: 'imekataliwa',
    },
    fr: {
      new: 'recue',
      pending: 'en attente de confirmation',
      confirmed: 'acceptee et confirmee',
      processing: 'en preparation',
      shipped: 'expediee',
      completed: 'livree et terminee',
      cancelled: 'annulee',
      rejected: 'refusee',
    },
  };

  const st = statusLabels[lang][p.orderStatus] || p.orderStatus;
  if (lang === 'sw') {
    return sanitizeSmsText(
      `${biz}: Oda #${p.orderNumber} (${prod} x${p.quantity}, ${p.totalLabel}) ${st}.${note} (NEXORA MAX)`,
    );
  }
  if (lang === 'fr') {
    return sanitizeSmsText(
      `${biz}: Commande #${p.orderNumber} (${prod} x${p.quantity}, ${p.totalLabel}) ${st}.${note} (NEXORA MAX)`,
    );
  }
  return sanitizeSmsText(
    `${biz}: Order #${p.orderNumber} (${prod} x${p.quantity}, ${p.totalLabel}) is ${st}.${note} (NEXORA MAX)`,
  );
}

export interface BuildSmsTrackingParams {
  businessName: string;
  trackingCode: string;
  trackingUrl: string;
  milestone?: string;
  locationLabel?: string;
  routeLabel?: string;
  language?: string;
}

export function buildSmsTrackingMessage(p: BuildSmsTrackingParams): string {
  const lang = resolveCommLang(p.language);
  const biz = sanitizeSmsText(p.businessName || 'NEXORA MAX', 32);
  const loc = p.locationLabel ? ` (${sanitizeSmsText(p.locationLabel, 36)})` : '';
  const status = p.milestone ? ` - ${p.milestone.replace(/_/g, ' ').toUpperCase()}` : '';
  if (lang === 'sw') {
    return sanitizeSmsText(
      `${biz}: Mzigo ${p.trackingCode}${status}${loc}. Fuatilia hapa: ${p.trackingUrl} (NEXORA MAX)`,
      320,
    );
  }
  if (lang === 'fr') {
    return sanitizeSmsText(
      `${biz}: Colis ${p.trackingCode}${status}${loc}. Suivre ici: ${p.trackingUrl} (NEXORA MAX)`,
      320,
    );
  }
  return sanitizeSmsText(
    `${biz}: Shipment ${p.trackingCode}${status}${loc}. Track live: ${p.trackingUrl} (NEXORA MAX)`,
    320,
  );
}

export interface BuildSmsBusinessEventParams {
  businessName: string;
  category: 'new_customer' | 'business_announcement' | 'promotional_update' | 'business_event';
  recipientName?: string;
  title?: string;
  message: string;
  language?: string;
}

export function buildSmsBusinessEventMessage(p: BuildSmsBusinessEventParams): string {
  const lang = resolveCommLang(p.language);
  const biz = sanitizeSmsText(p.businessName || 'NEXORA MAX', 35);
  const body = sanitizeSmsText(p.message, 260);
  const promoFooter =
    p.category === 'promotional_update'
      ? lang === 'sw'
        ? ' Jibu STOP kusitisha.'
        : lang === 'fr'
          ? ' Repondez STOP pour arreter.'
          : ' Reply STOP to opt out.'
      : '';
  const prefix = p.title ? `${biz} - ${sanitizeSmsText(p.title, 36)}: ` : `${biz}: `;
  return sanitizeSmsText(`${prefix}${body}${promoFooter} (NEXORA MAX)`);
}

// ---------------------------------------------------------------------------
// WHATSAPP FORMATTED EQUIVALENTS FOR MARKETPLACE & BUSINESS EVENTS
// ---------------------------------------------------------------------------

export function buildWhatsAppMarketplaceOrderMessage(p: BuildSmsMarketplaceOrderParams): string {
  const lang = resolveCommLang(p.language);
  const biz = p.businessName || 'NEXORA MAX';
  const greeting = p.buyerName
    ? lang === 'sw'
      ? `Habari ${p.buyerName},`
      : lang === 'fr'
        ? `Bonjour ${p.buyerName},`
        : `Hello ${p.buyerName},`
    : lang === 'sw'
      ? 'Habari,'
      : lang === 'fr'
        ? 'Bonjour,'
        : 'Hello,';

  const statusLine =
    lang === 'sw'
      ? `Hali ya oda yako: *${p.orderStatus.toUpperCase()}*`
      : lang === 'fr'
        ? `Statut de votre commande : *${p.orderStatus.toUpperCase()}*`
        : `Order status: *${p.orderStatus.toUpperCase()}*`;

  const lines = [
    `*${biz}*`,
    greeting,
    '',
    lang === 'sw'
      ? `Taarifa kuhusu oda yako *#${p.orderNumber}*:`
      : lang === 'fr'
        ? `Mise a jour de votre commande *#${p.orderNumber}* :`
        : `Update for your order *#${p.orderNumber}*:`,
    `• ${p.productTitle} x${p.quantity}`,
    `• ${lang === 'sw' ? 'Jumla' : lang === 'fr' ? 'Total' : 'Total'}: ${p.totalLabel}`,
    `• ${statusLine}`,
  ];
  if (p.note) lines.push('', p.note);
  lines.push('', '_Powered by NEXORA MAX_');
  return lines.join('\n');
}

export function buildWhatsAppBusinessEventMessage(p: BuildSmsBusinessEventParams): string {
  const lang = resolveCommLang(p.language);
  const biz = p.businessName || 'NEXORA MAX';
  const lines = [`*${biz}*`];
  if (p.title) lines.push(`*${p.title}*`);
  if (p.recipientName) {
    lines.push(
      lang === 'sw'
        ? `Habari ${p.recipientName},`
        : lang === 'fr'
          ? `Bonjour ${p.recipientName},`
          : `Hello ${p.recipientName},`,
    );
  }
  lines.push('', p.message);
  if (p.category === 'promotional_update') {
    lines.push(
      '',
      lang === 'sw'
        ? '_Jibu STOP kama hutaki kupokea taarifa za promosheni._'
        : lang === 'fr'
          ? '_Repondez STOP pour ne plus recevoir nos promotions._'
          : '_Reply STOP to opt out of promotional updates._',
    );
  }
  lines.push('', '_Powered by NEXORA MAX_');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// DASHBOARD ANALYTICS AGGREGATOR
// ---------------------------------------------------------------------------

export function computeCommunicationStats(
  logs: CommunicationMessageRecord[],
  nowMs = Date.now(),
): CommunicationDashboardStats {
  const stats: CommunicationDashboardStats = {
    totalSent: 0,
    whatsappCount: 0,
    smsCount: 0,
    deliveredCount: 0,
    readCount: 0,
    failedCount: 0,
    pendingCount: 0,
    optedOutBlockedCount: 0,
    fallbackUsedCount: 0,
    totalSegments: 0,
    costByCurrency: {},
    byCategory: {},
    recentTotal24h: 0,
  };

  const dayAgoMs = nowMs - 24 * 60 * 60 * 1000;

  for (const log of logs) {
    stats.totalSent += 1;
    if (log.channel === 'whatsapp') stats.whatsappCount += 1;
    if (log.channel === 'sms') stats.smsCount += 1;

    if (log.status === 'delivered') stats.deliveredCount += 1;
    else if (log.status === 'read') {
      stats.readCount += 1;
      stats.deliveredCount += 1;
    } else if (log.status === 'failed') stats.failedCount += 1;
    else if (log.status === 'pending' || log.status === 'queued') stats.pendingCount += 1;
    else if (log.status === 'opted_out_blocked') stats.optedOutBlockedCount += 1;

    if (log.fallbackUsed) stats.fallbackUsedCount += 1;
    if (typeof log.segments === 'number' && Number.isFinite(log.segments)) {
      stats.totalSegments += log.segments;
    }
    if (typeof log.costAmount === 'number' && Number.isFinite(log.costAmount) && log.costAmount > 0) {
      const cur = (log.costCurrency || 'USD').toUpperCase();
      stats.costByCurrency[cur] = Number(((stats.costByCurrency[cur] || 0) + log.costAmount).toFixed(6));
    }

    const cat = log.category || 'business_event';
    stats.byCategory[cat] = (stats.byCategory[cat] || 0) + 1;

    const ts = Date.parse(log.createdAtIso || '');
    if (Number.isFinite(ts) && ts >= dayAgoMs) {
      stats.recentTotal24h += 1;
    }
  }

  return stats;
}
