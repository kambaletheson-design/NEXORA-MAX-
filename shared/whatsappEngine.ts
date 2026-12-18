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

export const WHATSAPP_BUSINESS_TEMPLATE_NAMES = {
  receipt: 'nexora_business_receipt',
  debt_reminder: 'nexora_debt_payment_reminder',
  debt_payment_confirmation: 'nexora_debt_payment_confirmation',
  inventory_share: 'nexora_inventory_list_share',
  connect_message: 'nexora_customer_connect_update',
} as const;

export function buildWhatsAppConversationId(businessId: string, phoneHash: string): string {
  const cleanBiz = String(businessId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60);
  const cleanHash = String(phoneHash || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  return `waconv_${cleanBiz}_${cleanHash}`;
}

function normalizeLang3(language?: string | null): 'en' | 'sw' | 'fr' {
  const base = String(language || 'en')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  if (base === 'sw') return 'sw';
  if (base === 'fr') return 'fr';
  return 'en';
}

export interface WhatsAppReceiptMessageParams {
  businessName: string;
  receiptNumber: string;
  customerName: string;
  customerPhone?: string;
  saleDate: string;
  saleTimeLabel?: string;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  paymentMethodLabel?: string;
  items: Array<{
    productName: string;
    quantity: number;
    unit?: string;
    unitPriceLabel: string;
    lineTotalLabel: string;
  }>;
  totalLabel: string;
  amountPaidLabel: string;
  balanceDueLabel?: string;
  language?: string;
}

export function buildWhatsAppReceiptTextMessage(params: WhatsAppReceiptMessageParams): string {
  const lang = normalizeLang3(params.language);
  const biz = clampParam(params.businessName, 'NEXORA MAX Business', 80);
  const recNo = clampParam(params.receiptNumber, 'RCPT', 48);
  const cust = clampParam(params.customerName, 'Customer', 80);
  const custPhone = params.customerPhone ? clampParam(params.customerPhone, '', 32) : '';
  const dtLabel = params.saleTimeLabel ? `${params.saleDate} ${params.saleTimeLabel}` : params.saleDate;

  const statusText =
    lang === 'sw'
      ? params.paymentStatus === 'paid'
        ? 'IMELIPWA KAMILI'
        : params.paymentStatus === 'partial'
          ? 'IMELIPWA NUSU'
          : 'HAIJALIPWA'
      : lang === 'fr'
        ? params.paymentStatus === 'paid'
          ? 'PAYÉ'
          : params.paymentStatus === 'partial'
            ? 'PAIEMENT PARTIEL'
            : 'IMPAYÉ'
        : params.paymentStatus === 'paid'
          ? 'PAID'
          : params.paymentStatus === 'partial'
            ? 'PARTIALLY PAID'
            : 'UNPAID';

  const maxLines = 18;
  const shownItems = params.items.slice(0, maxLines);
  const extraCount = Math.max(0, params.items.length - maxLines);
  const itemLines = shownItems.map(
    (it, i) =>
      `${i + 1}. ${clampParam(it.productName, 'Item', 60)} — ${it.quantity}${it.unit ? ` ${it.unit}` : ''} × ${it.unitPriceLabel} = ${it.lineTotalLabel}`,
  );
  if (extraCount > 0) {
    itemLines.push(
      lang === 'sw'
        ? `...na bidhaa nyingine ${extraCount} (tazama PDF iliyoambatanishwa)`
        : lang === 'fr'
          ? `...et ${extraCount} autre(s) article(s) (voir le PDF joint)`
          : `...and ${extraCount} more item(s) (see attached PDF)`,
    );
  }

  if (lang === 'sw') {
    return [
      `🧾 *RISITI YA BIASHARA — ${biz}*`,
      `_Imethibitishwa na NEXORA MAX_`,
      `Namba ya Risiti: *${recNo}*`,
      `Tarehe & Muda: ${dtLabel}`,
      `Mteja: ${cust}${custPhone ? ` (${custPhone})` : ''}`,
      `Hali ya Malipo: *${statusText}*${params.paymentMethodLabel ? ` (${params.paymentMethodLabel})` : ''}`,
      '',
      `*Bidhaa:*`,
      ...itemLines,
      '',
      `Jumla Kuu: *${params.totalLabel}*`,
      `Kiasi Kilicholipwa: ${params.amountPaidLabel}`,
      ...(params.balanceDueLabel ? [`Baki Linalodaiwa: *${params.balanceDueLabel}*`] : []),
      '',
      `Asante kwa kufanya biashara nasi! Jibu STOP kusitisha taarifa.`,
    ].join('\n');
  }

  if (lang === 'fr') {
    return [
      `🧾 *REÇU COMMERCIAL — ${biz}*`,
      `_Propulsé par NEXORA MAX_`,
      `N° de reçu : *${recNo}*`,
      `Date et heure : ${dtLabel}`,
      `Client : ${cust}${custPhone ? ` (${custPhone})` : ''}`,
      `Statut : *${statusText}*${params.paymentMethodLabel ? ` (${params.paymentMethodLabel})` : ''}`,
      '',
      `*Articles :*`,
      ...itemLines,
      '',
      `Total : *${params.totalLabel}*`,
      `Montant payé : ${params.amountPaidLabel}`,
      ...(params.balanceDueLabel ? [`Solde restant : *${params.balanceDueLabel}*`] : []),
      '',
      `Merci pour votre confiance ! Répondez STOP pour vous désabonner.`,
    ].join('\n');
  }

  return [
    `🧾 *BUSINESS RECEIPT — ${biz}*`,
    `_Powered by NEXORA MAX_`,
    `Receipt No: *${recNo}*`,
    `Date & Time: ${dtLabel}`,
    `Customer: ${cust}${custPhone ? ` (${custPhone})` : ''}`,
    `Payment Status: *${statusText}*${params.paymentMethodLabel ? ` (${params.paymentMethodLabel})` : ''}`,
    '',
    `*Items:*`,
    ...itemLines,
    '',
    `Total Amount: *${params.totalLabel}*`,
    `Amount Paid: ${params.amountPaidLabel}`,
    ...(params.balanceDueLabel ? [`Balance Due: *${params.balanceDueLabel}*`] : []),
    '',
    `Thank you for your business! Reply STOP to opt out.`,
  ].join('\n');
}

export function buildWhatsAppDebtReminderTextMessage(params: {
  businessName: string;
  debtorName: string;
  remainingBalanceLabel: string;
  dueDate: string;
  isOverdue?: boolean;
  daysDelta?: number;
  invoiceNumber?: string;
  customNote?: string;
  language?: string;
}): string {
  const lang = normalizeLang3(params.language);
  const biz = clampParam(params.businessName, 'NEXORA MAX Business', 80);
  const debtor = clampParam(params.debtorName, 'Customer', 80);
  const days = Math.abs(Math.round(params.daysDelta || 0));

  if (lang === 'sw') {
    const urgencyLine = params.isOverdue
      ? `Kikumbusho: Deni limepita muda wa malipo kwa siku *${days}* (Tarehe ya mwisho ilikuwa ${params.dueDate}).`
      : `Kikumbusho cha kirafiki: Tarehe ya malipo ni *${params.dueDate}*.`;
    return [
      `Habari ${debtor},`,
      `Hili ni tangazo kutoka *${biz}* kupitia *NEXORA MAX*.`,
      urgencyLine,
      `Kiasi Kinachodaiwa: *${params.remainingBalanceLabel}*`,
      ...(params.invoiceNumber ? [`Kumbukumbu ya Ankara: ${params.invoiceNumber}`] : []),
      ...(params.customNote ? [clampParam(params.customNote, '', 160)] : []),
      `Tafadhali wasiliana nasi ukishakamilisha malipo. Jibu STOP kusitisha vikumbusho.`,
    ].join('\n');
  }

  if (lang === 'fr') {
    const urgencyLine = params.isOverdue
      ? `Rappel : ce solde est en retard de *${days}* jour(s) (échéance le ${params.dueDate}).`
      : `Rappel courtois : la date d'échéance est le *${params.dueDate}*.`;
    return [
      `Bonjour ${debtor},`,
      `Message de *${biz}* via *NEXORA MAX*.`,
      urgencyLine,
      `Solde restant dû : *${params.remainingBalanceLabel}*`,
      ...(params.invoiceNumber ? [`Référence facture : ${params.invoiceNumber}`] : []),
      ...(params.customNote ? [clampParam(params.customNote, '', 160)] : []),
      `Merci de nous informer dès le règlement effectué. Répondez STOP pour vous désabonner.`,
    ].join('\n');
  }

  const urgencyLine = params.isOverdue
    ? `Reminder: this balance is overdue by *${days}* day(s) (due date was ${params.dueDate}).`
    : `Friendly reminder: payment is due on *${params.dueDate}*.`;
  return [
    `Hello ${debtor},`,
    `This is a payment reminder from *${biz}* via *NEXORA MAX*.`,
    urgencyLine,
    `Remaining Balance Due: *${params.remainingBalanceLabel}*`,
    ...(params.invoiceNumber ? [`Invoice Ref: ${params.invoiceNumber}`] : []),
    ...(params.customNote ? [clampParam(params.customNote, '', 160)] : []),
    `Please reply once payment is sent. Reply STOP to opt out.`,
  ].join('\n');
}

export function buildWhatsAppDebtPaymentConfirmTextMessage(params: {
  businessName: string;
  debtorName: string;
  amountPaidLabel: string;
  remainingBalanceLabel: string;
  isSettled: boolean;
  paymentDate: string;
  paymentMethodLabel?: string;
  invoiceNumber?: string;
  language?: string;
}): string {
  const lang = normalizeLang3(params.language);
  const biz = clampParam(params.businessName, 'NEXORA MAX Business', 80);
  const debtor = clampParam(params.debtorName, 'Customer', 80);

  if (lang === 'sw') {
    return [
      `✅ *UTHIBITISHO WA MALIPO — ${biz}*`,
      `Habari ${debtor}, tumepokea malipo yako ya *${params.amountPaidLabel}*.`,
      `Tarehe: ${params.paymentDate}${params.paymentMethodLabel ? ` (${params.paymentMethodLabel})` : ''}`,
      ...(params.invoiceNumber ? [`Kumbukumbu: ${params.invoiceNumber}`] : []),
      params.isSettled
        ? `Hali ya Deni: *LIMELIPWA KAMILI (Baki: ${params.remainingBalanceLabel})* 🎉`
        : `Salio Linalobaki: *${params.remainingBalanceLabel}*`,
      `Asante! — _NEXORA MAX_`,
    ].join('\n');
  }

  if (lang === 'fr') {
    return [
      `✅ *CONFIRMATION DE PAIEMENT — ${biz}*`,
      `Bonjour ${debtor}, nous avons bien reçu votre paiement de *${params.amountPaidLabel}*.`,
      `Date : ${params.paymentDate}${params.paymentMethodLabel ? ` (${params.paymentMethodLabel})` : ''}`,
      ...(params.invoiceNumber ? [`Référence : ${params.invoiceNumber}`] : []),
      params.isSettled
        ? `Statut : *ENTIÈREMENT SOLDÉ (Reste : ${params.remainingBalanceLabel})* 🎉`
        : `Nouveau solde restant : *${params.remainingBalanceLabel}*`,
      `Merci ! — _NEXORA MAX_`,
    ].join('\n');
  }

  return [
    `✅ *PAYMENT CONFIRMATION — ${biz}*`,
    `Hello ${debtor}, we have received your payment of *${params.amountPaidLabel}*.`,
    `Date: ${params.paymentDate}${params.paymentMethodLabel ? ` (${params.paymentMethodLabel})` : ''}`,
    ...(params.invoiceNumber ? [`Reference: ${params.invoiceNumber}`] : []),
    params.isSettled
      ? `Status: *FULLY PAID (Remaining: ${params.remainingBalanceLabel})* 🎉`
      : `Updated Remaining Balance: *${params.remainingBalanceLabel}*`,
    `Thank you! — _NEXORA MAX_`,
  ].join('\n');
}

export function buildWhatsAppInventoryShareTextMessage(params: {
  businessName: string;
  title?: string;
  items: Array<{
    name: string;
    quantity: number;
    unit?: string;
    priceLabel: string;
  }>;
  note?: string;
  language?: string;
}): string {
  const lang = normalizeLang3(params.language);
  const biz = clampParam(params.businessName, 'NEXORA MAX Business', 80);
  const header = params.title
    ? clampParam(params.title, biz, 80)
    : lang === 'sw'
      ? `Orodha ya Bidhaa — ${biz}`
      : lang === 'fr'
        ? `Catalogue de Produits — ${biz}`
        : `Product & Price List — ${biz}`;

  const capped = params.items.slice(0, 30);
  const extra = Math.max(0, params.items.length - 30);
  const lines = capped.map(
    (item, idx) =>
      `${idx + 1}. *${clampParam(item.name, 'Product', 60)}* — ${item.quantity}${item.unit ? ` ${item.unit}` : ''} | ${item.priceLabel}`,
  );
  if (extra > 0) {
    lines.push(
      lang === 'sw'
        ? `...na bidhaa nyingine ${extra}`
        : lang === 'fr'
          ? `...et ${extra} autre(s) article(s)`
          : `...and ${extra} more product(s)`,
    );
  }

  return [
    `📦 *${header}*`,
    `_NEXORA MAX_`,
    '',
    ...lines,
    ...(params.note ? ['', clampParam(params.note, '', 180)] : []),
  ].join('\n');
}

export function buildWhatsAppBusinessTemplatePayload(params: {
  templateKey: keyof typeof WHATSAPP_BUSINESS_TEMPLATE_NAMES;
  toDigits: string;
  language?: string;
  bodyParameters: string[];
}) {
  const templateName = WHATSAPP_BUSINESS_TEMPLATE_NAMES[params.templateKey];
  const languageCode = mapLanguageToWhatsAppTemplateLocale(params.language);
  return {
    messaging_product: 'whatsapp' as const,
    recipient_type: 'individual' as const,
    to: params.toDigits,
    type: 'template' as const,
    template: {
      name: templateName,
      language: { code: languageCode },
      components: [
        {
          type: 'body' as const,
          parameters: params.bodyParameters.slice(0, 6).map((val, i) => ({
            type: 'text' as const,
            text: clampParam(val, i === 0 ? 'Customer' : 'NEXORA MAX', 200),
          })),
        },
      ],
    },
  };
}

