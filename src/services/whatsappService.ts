import { auth } from '../lib/firebase';
import {
  formatCurrency,
  formatDateShort,
  formatDateTime,
  type RegionalFormatOptions,
} from '../lib/format';
import {
  generateBrandedReceiptPdf,
  type ReceiptPdfLineItem,
} from '../../shared/receiptPdf';
import type {
  Business,
  Sale,
  SupportedLanguage,
  WhatsAppConfigStatus,
  WhatsAppConversationRecord,
  WhatsAppDiagnosticsResponse,
  WhatsAppMessageRecord,
  WhatsAppMilestoneKey,
} from '../types/domain';

export interface SendShipmentWhatsAppParams {
  businessId: string;
  shipmentId: string;
  trackingCode: string;
  customerPhone: string;
  dialCode?: string;
  recipientName?: string;
  businessName?: string;
  routeLabel?: string;
  publicUrl?: string;
  consentGranted: boolean;
  language?: SupportedLanguage;
  idempotencyKey?: string;
}

export interface SendShipmentWhatsAppResult {
  ok: boolean;
  sent: boolean;
  duplicatePrevented?: boolean;
  optedOut?: boolean;
  unconfigured?: boolean;
  outsideServiceWindow?: boolean;
  pdfAttached?: boolean;
  messageId?: string;
  conversationId?: string;
  wamid?: string;
  status?: WhatsAppMessageRecord['status'];
  templateName?: string;
  withinServiceWindow?: boolean;
  usedTemplate?: boolean;
  errorCode?: string;
  error?: string;
  missingVars?: string[];
}

export type WhatsAppDispatchResult = SendShipmentWhatsAppResult;

export interface NotifyMilestoneWhatsAppParams {
  businessId: string;
  shipmentId: string;
  trackingCode: string;
  milestone: WhatsAppMilestoneKey;
  customerPhone: string;
  dialCode?: string;
  recipientName?: string;
  businessName?: string;
  locationLabel?: string;
  routeLabel?: string;
  publicUrl?: string;
  consentGranted: boolean;
  language?: SupportedLanguage;
}

export interface SendReceiptWhatsAppParams {
  businessId: string;
  saleId: string;
  receiptNumber: string;
  businessName: string;
  businessSubtitle?: string;
  businessPhone?: string;
  businessLocation?: string;
  businessLogoUrl?: string;
  customerName: string;
  customerPhone: string;
  dialCode?: string;
  saleDate: string;
  saleDateTime?: string;
  timezone?: string;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  paymentMethodLabel: string;
  items: ReceiptPdfLineItem[];
  subtotalLabel: string;
  discountLabel?: string;
  taxLabel?: string;
  totalLabel: string;
  amountPaidLabel: string;
  balanceDueLabel?: string;
  dueDate?: string;
  notes?: string;
  consentGranted: boolean;
  attachPdf?: boolean;
  language?: SupportedLanguage | string;
  idempotencyKey?: string;
}

export interface SendDebtWhatsAppParams {
  businessId: string;
  debtId: string;
  kind: 'reminder' | 'payment_confirmation';
  businessName: string;
  debtorName: string;
  customerPhone: string;
  dialCode?: string;
  remainingBalanceLabel: string;
  dueDate?: string;
  isOverdue?: boolean;
  daysDelta?: number;
  invoiceNumber?: string;
  customNote?: string;
  amountPaidLabel?: string;
  isSettled?: boolean;
  paymentDate?: string;
  paymentMethodLabel?: string;
  consentGranted: boolean;
  language?: SupportedLanguage | string;
  idempotencyKey?: string;
}

export interface SendInventoryWhatsAppParams {
  businessId: string;
  businessName: string;
  customerPhone: string;
  dialCode?: string;
  recipientName?: string;
  title?: string;
  note?: string;
  relatedEntityId?: string;
  items: Array<{
    name: string;
    quantity: number;
    unit?: string;
    priceLabel: string;
  }>;
  consentGranted: boolean;
  language?: SupportedLanguage | string;
  idempotencyKey?: string;
}

export interface SendConnectWhatsAppMessageParams {
  businessId: string;
  businessName?: string;
  conversationId?: string;
  customerPhone: string;
  dialCode?: string;
  customerName?: string;
  text?: string;
  mediaUrl?: string;
  mediaType?: 'document' | 'image';
  filename?: string;
  messageMode?: 'auto' | 'text' | 'template';
  consentGranted: boolean;
  language?: SupportedLanguage | string;
  idempotencyKey?: string;
}

async function getBearerHeaders(): Promise<Record<string, string>> {
  const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function normalizeDispatchResult(resOk: boolean, httpStatus: number, payload: Partial<WhatsAppDispatchResult>): WhatsAppDispatchResult {
  return {
    ok: Boolean(resOk && payload.ok),
    sent: Boolean(payload.sent),
    duplicatePrevented: payload.duplicatePrevented,
    optedOut: payload.optedOut,
    unconfigured: payload.unconfigured || httpStatus === 503,
    outsideServiceWindow: payload.outsideServiceWindow,
    pdfAttached: payload.pdfAttached,
    messageId: payload.messageId,
    conversationId: payload.conversationId,
    wamid: payload.wamid,
    status: payload.status,
    templateName: payload.templateName,
    withinServiceWindow: payload.withinServiceWindow,
    errorCode: payload.errorCode,
    error: payload.error,
    missingVars: payload.missingVars,
  };
}

export async function fetchWhatsAppConfigStatus(): Promise<WhatsAppConfigStatus | null> {
  try {
    const headers = await getBearerHeaders();
    const res = await fetch('/api/whatsapp/config', { method: 'GET', headers, cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as WhatsAppConfigStatus;
  } catch {
    return null;
  }
}

export async function fetchWhatsAppDiagnosticsApi(): Promise<WhatsAppDiagnosticsResponse | null> {
  try {
    const headers = await getBearerHeaders();
    const res = await fetch('/api/whatsapp/diagnostics', { method: 'GET', headers, cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as WhatsAppDiagnosticsResponse;
  } catch {
    return null;
  }
}

export async function testWhatsAppConnectivityApi(): Promise<{
  ok: boolean;
  configured: boolean;
  sendingConfigured?: boolean;
  webhookConfigured?: boolean;
  displayPhoneNumber?: string;
  verifiedName?: string;
  qualityRating?: string;
  error?: string;
  missingVars?: string[];
}> {
  try {
    const headers = await getBearerHeaders();
    const res = await fetch('/api/whatsapp/test-connectivity', {
      method: 'POST',
      headers,
      cache: 'no-store',
      body: JSON.stringify({}),
    });
    return (await res.json()) as {
      ok: boolean;
      configured: boolean;
      sendingConfigured?: boolean;
      webhookConfigured?: boolean;
      displayPhoneNumber?: string;
      verifiedName?: string;
      qualityRating?: string;
      error?: string;
      missingVars?: string[];
    };
  } catch {
    return {
      ok: false,
      configured: false,
      error: 'Unable to reach NEXORA WhatsApp Cloud API service.',
    };
  }
}

export async function sendTrackingLinkWhatsAppApi(
  params: SendShipmentWhatsAppParams,
): Promise<SendShipmentWhatsAppResult> {
  try {
    const headers = await getBearerHeaders();
    const res = await fetch('/api/whatsapp/send-tracking', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const payload = (await res.json().catch(() => ({}))) as Partial<WhatsAppDispatchResult>;
    return normalizeDispatchResult(res.ok, res.status, payload);
  } catch {
    return {
      ok: false,
      sent: false,
      errorCode: 'NETWORK_ERROR',
      error: 'Network error contacting WhatsApp Cloud API endpoint.',
    };
  }
}

export async function notifyShipmentMilestoneWhatsAppApi(
  params: NotifyMilestoneWhatsAppParams,
): Promise<SendShipmentWhatsAppResult> {
  try {
    const headers = await getBearerHeaders();
    const res = await fetch('/api/whatsapp/notify-milestone', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const payload = (await res.json().catch(() => ({}))) as Partial<WhatsAppDispatchResult>;
    return normalizeDispatchResult(res.ok, res.status, payload);
  } catch {
    return {
      ok: false,
      sent: false,
      errorCode: 'NETWORK_ERROR',
      error: 'Network error contacting WhatsApp milestone notification endpoint.',
    };
  }
}

export async function fetchShipmentWhatsAppLogsApi(
  shipmentId: string,
  businessId: string,
): Promise<WhatsAppMessageRecord[]> {
  try {
    const headers = await getBearerHeaders();
    const res = await fetch(
      `/api/whatsapp/status/${encodeURIComponent(shipmentId)}?businessId=${encodeURIComponent(businessId)}`,
      { method: 'GET', headers },
    );
    if (!res.ok) return [];
    const json = (await res.json().catch(() => ({}))) as { messages?: WhatsAppMessageRecord[] };
    return Array.isArray(json.messages) ? json.messages : [];
  } catch {
    return [];
  }
}

export async function sendReceiptWhatsAppApi(
  params: SendReceiptWhatsAppParams,
): Promise<WhatsAppDispatchResult> {
  try {
    const headers = await getBearerHeaders();
    const res = await fetch('/api/whatsapp/send-receipt', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const payload = (await res.json().catch(() => ({}))) as Partial<WhatsAppDispatchResult>;
    return normalizeDispatchResult(res.ok, res.status, payload);
  } catch {
    return {
      ok: false,
      sent: false,
      errorCode: 'NETWORK_ERROR',
      error: 'Network error contacting WhatsApp receipt endpoint.',
    };
  }
}

export async function sendDebtWhatsAppApi(
  params: SendDebtWhatsAppParams,
): Promise<WhatsAppDispatchResult> {
  try {
    const headers = await getBearerHeaders();
    const res = await fetch('/api/whatsapp/send-debt-reminder', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const payload = (await res.json().catch(() => ({}))) as Partial<WhatsAppDispatchResult>;
    return normalizeDispatchResult(res.ok, res.status, payload);
  } catch {
    return {
      ok: false,
      sent: false,
      errorCode: 'NETWORK_ERROR',
      error: 'Network error contacting WhatsApp debt notification endpoint.',
    };
  }
}

export async function sendInventoryWhatsAppApi(
  params: SendInventoryWhatsAppParams,
): Promise<WhatsAppDispatchResult> {
  try {
    const headers = await getBearerHeaders();
    const res = await fetch('/api/whatsapp/send-inventory', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const payload = (await res.json().catch(() => ({}))) as Partial<WhatsAppDispatchResult>;
    return normalizeDispatchResult(res.ok, res.status, payload);
  } catch {
    return {
      ok: false,
      sent: false,
      errorCode: 'NETWORK_ERROR',
      error: 'Network error contacting WhatsApp inventory sharing endpoint.',
    };
  }
}

export async function fetchWhatsAppEntityLogsApi(params: {
  businessId: string;
  relatedEntityType?: WhatsAppMessageRecord['relatedEntityType'];
  relatedEntityId?: string;
}): Promise<WhatsAppMessageRecord[]> {
  try {
    const headers = await getBearerHeaders();
    const qs = new URLSearchParams({ businessId: params.businessId });
    if (params.relatedEntityType) qs.set('relatedEntityType', params.relatedEntityType);
    if (params.relatedEntityId) qs.set('relatedEntityId', params.relatedEntityId);
    const res = await fetch(`/api/whatsapp/entity-status?${qs.toString()}`, {
      method: 'GET',
      headers,
    });
    if (!res.ok) return [];
    const json = (await res.json().catch(() => ({}))) as { messages?: WhatsAppMessageRecord[] };
    return Array.isArray(json.messages) ? json.messages : [];
  } catch {
    return [];
  }
}

export async function fetchWhatsAppConversationsApi(
  businessId: string,
): Promise<WhatsAppConversationRecord[]> {
  try {
    const headers = await getBearerHeaders();
    const res = await fetch(
      `/api/whatsapp/conversations?businessId=${encodeURIComponent(businessId)}`,
      { method: 'GET', headers },
    );
    if (!res.ok) return [];
    const json = (await res.json().catch(() => ({}))) as {
      conversations?: WhatsAppConversationRecord[];
    };
    return Array.isArray(json.conversations) ? json.conversations : [];
  } catch {
    return [];
  }
}

export async function fetchWhatsAppConversationMessagesApi(params: {
  businessId: string;
  conversationId: string;
  markRead?: boolean;
}): Promise<{
  conversation: WhatsAppConversationRecord | null;
  withinServiceWindow: boolean;
  messages: WhatsAppMessageRecord[];
}> {
  try {
    const headers = await getBearerHeaders();
    const qs = new URLSearchParams({ businessId: params.businessId });
    if (params.markRead === false) qs.set('markRead', '0');
    const res = await fetch(
      `/api/whatsapp/conversations/${encodeURIComponent(params.conversationId)}/messages?${qs.toString()}`,
      { method: 'GET', headers },
    );
    if (!res.ok) {
      return { conversation: null, withinServiceWindow: false, messages: [] };
    }
    const json = (await res.json().catch(() => ({}))) as {
      conversation?: WhatsAppConversationRecord | null;
      withinServiceWindow?: boolean;
      messages?: WhatsAppMessageRecord[];
    };
    return {
      conversation: json.conversation || null,
      withinServiceWindow: Boolean(json.withinServiceWindow),
      messages: Array.isArray(json.messages) ? json.messages : [],
    };
  } catch {
    return { conversation: null, withinServiceWindow: false, messages: [] };
  }
}

export async function sendConnectWhatsAppMessageApi(
  params: SendConnectWhatsAppMessageParams,
): Promise<WhatsAppDispatchResult> {
  try {
    const headers = await getBearerHeaders();
    const res = await fetch('/api/whatsapp/send-message', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const payload = (await res.json().catch(() => ({}))) as Partial<WhatsAppDispatchResult>;
    return normalizeDispatchResult(res.ok, res.status, payload);
  } catch {
    return {
      ok: false,
      sent: false,
      errorCode: 'NETWORK_ERROR',
      error: 'Network error sending WhatsApp message.',
    };
  }
}

export async function retryWhatsAppMessageApi(params: {
  messageId: string;
  businessId: string;
}): Promise<WhatsAppDispatchResult> {
  try {
    const headers = await getBearerHeaders();
    const res = await fetch(
      `/api/whatsapp/retry/${encodeURIComponent(params.messageId)}`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ businessId: params.businessId }),
      },
    );
    const payload = (await res.json().catch(() => ({}))) as Partial<WhatsAppDispatchResult>;
    return normalizeDispatchResult(res.ok, res.status, payload);
  } catch {
    return {
      ok: false,
      sent: false,
      errorCode: 'NETWORK_ERROR',
      error: 'Network error retrying WhatsApp delivery.',
    };
  }
}

export function buildReceiptDispatchPayloadFromSale(params: {
  sale: Sale;
  business: Business;
  paymentMethodLabel: string;
  language: string;
}): Omit<SendReceiptWhatsAppParams, 'customerPhone' | 'consentGranted'> {
  const { sale, business, paymentMethodLabel, language } = params;
  const regionalFormat: RegionalFormatOptions = {
    numberFormat: business.numberFormat,
    dateFormat: business.dateFormat,
    timezone: business.timezone,
  };
  const txCurrency = sale.currency || business.currency;
  const receiptNo = sale.receiptNumber || sale.invoiceNumber;

  return {
    businessId: business.id,
    saleId: sale.id,
    receiptNumber: receiptNo,
    businessName: business.name,
    businessSubtitle: `${business.industry} · ${business.country}`,
    businessPhone: business.phone,
    businessLocation: business.location,
    businessLogoUrl: business.logoUrl,
    customerName: sale.customerName,
    dialCode:
      String(business.country || '').trim().toLowerCase().includes('tanzania')
        ? '+255'
        : undefined,
    saleDate: formatDateShort(sale.saleDate, regionalFormat),
    saleDateTime: sale.createdAt ? formatDateTime(sale.createdAt, regionalFormat) : undefined,
    timezone: business.timezone || 'UTC',
    paymentStatus: sale.paymentStatus,
    paymentMethodLabel,
    items: sale.items.map((item) => ({
      productName: item.productName,
      sku: item.sku,
      quantity: item.quantity,
      unit: item.unit,
      unitPriceLabel: formatCurrency(item.unitPrice, txCurrency, regionalFormat),
      lineTotalLabel: formatCurrency(item.lineTotal, txCurrency, regionalFormat),
    })),
    subtotalLabel: formatCurrency(sale.subtotal, txCurrency, regionalFormat),
    discountLabel:
      sale.discountAmount > 0
        ? `-${formatCurrency(sale.discountAmount, txCurrency, regionalFormat)}`
        : undefined,
    taxLabel:
      sale.taxAmount > 0
        ? formatCurrency(sale.taxAmount, txCurrency, regionalFormat)
        : undefined,
    totalLabel: formatCurrency(sale.totalAmount, txCurrency, regionalFormat),
    amountPaidLabel: formatCurrency(sale.amountPaid, txCurrency, regionalFormat),
    balanceDueLabel:
      sale.balanceDue > 0
        ? formatCurrency(sale.balanceDue, txCurrency, regionalFormat)
        : undefined,
    dueDate: sale.dueDate ? formatDateShort(sale.dueDate, regionalFormat) : undefined,
    notes: sale.notes,
    attachPdf: true,
    language,
  };
}

export async function downloadBrandedReceiptPdfFile(params: {
  sale: Sale;
  business: Business;
  paymentMethodLabel: string;
  language: string;
}): Promise<void> {
  const payload = buildReceiptDispatchPayloadFromSale(params);

  let logoBytes: Uint8Array | null = null;
  let logoMimeType: string | null = null;
  if (params.business.logoUrl && /^https:\/\//i.test(params.business.logoUrl)) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 2500);
      try {
        const res = await fetch(params.business.logoUrl, { signal: controller.signal });
        if (res.ok) {
          const ct = String(res.headers.get('content-type') || '').toLowerCase();
          if (ct.includes('png') || ct.includes('jpeg') || ct.includes('jpg')) {
            const arr = new Uint8Array(await res.arrayBuffer());
            if (arr.byteLength > 0 && arr.byteLength <= 1_500_000) {
              logoBytes = arr;
              logoMimeType = ct;
            }
          }
        }
      } finally {
        window.clearTimeout(timer);
      }
    } catch {
      // Non-fatal: PDF generator uses clean branded monogram badge
    }
  }

  const pdfBytes = await generateBrandedReceiptPdf({
    businessName: payload.businessName,
    businessSubtitle: payload.businessSubtitle,
    businessPhone: payload.businessPhone,
    businessLocation: payload.businessLocation,
    logoBytes,
    logoMimeType,
    receiptNumber: payload.receiptNumber,
    saleDate: payload.saleDate,
    saleDateTime: payload.saleDateTime,
    timezone: payload.timezone,
    customerName: payload.customerName,
    customerPhone: params.sale.customerPhone,
    paymentStatus: payload.paymentStatus,
    paymentMethodLabel: payload.paymentMethodLabel,
    items: payload.items,
    subtotalLabel: payload.subtotalLabel,
    discountLabel: payload.discountLabel,
    taxLabel: payload.taxLabel,
    totalLabel: payload.totalLabel,
    amountPaidLabel: payload.amountPaidLabel,
    balanceDueLabel: payload.balanceDueLabel,
    dueDate: payload.dueDate,
    notes: payload.notes,
    language: params.language,
  });

  const blob = new Blob([pdfBytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = `${payload.receiptNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_Receipt.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
