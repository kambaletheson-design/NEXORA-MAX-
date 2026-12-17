import { auth } from '../lib/firebase';
import type {
  SupportedLanguage,
  WhatsAppConfigStatus,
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
  messageId?: string;
  wamid?: string;
  status?: WhatsAppMessageRecord['status'];
  templateName?: string;
  errorCode?: string;
  error?: string;
  missingVars?: string[];
}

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

async function getBearerHeaders(): Promise<Record<string, string>> {
  const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function fetchWhatsAppConfigStatus(): Promise<WhatsAppConfigStatus | null> {
  try {
    const headers = await getBearerHeaders();
    const res = await fetch('/api/whatsapp/config', { method: 'GET', headers });
    if (!res.ok) return null;
    return (await res.json()) as WhatsAppConfigStatus;
  } catch {
    return null;
  }
}

export async function testWhatsAppConnectivityApi(): Promise<{
  ok: boolean;
  configured: boolean;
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
      body: JSON.stringify({}),
    });
    return (await res.json()) as {
      ok: boolean;
      configured: boolean;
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
    const payload = (await res.json().catch(() => ({}))) as SendShipmentWhatsAppResult;
    return {
      ok: Boolean(res.ok && payload.ok),
      sent: Boolean(payload.sent),
      duplicatePrevented: payload.duplicatePrevented,
      optedOut: payload.optedOut,
      unconfigured: payload.unconfigured || res.status === 503,
      messageId: payload.messageId,
      wamid: payload.wamid,
      status: payload.status,
      templateName: payload.templateName,
      errorCode: payload.errorCode,
      error: payload.error,
      missingVars: payload.missingVars,
    };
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
    const payload = (await res.json().catch(() => ({}))) as SendShipmentWhatsAppResult;
    return {
      ok: Boolean(res.ok && payload.ok),
      sent: Boolean(payload.sent),
      duplicatePrevented: payload.duplicatePrevented,
      optedOut: payload.optedOut,
      unconfigured: payload.unconfigured || res.status === 503,
      messageId: payload.messageId,
      wamid: payload.wamid,
      status: payload.status,
      templateName: payload.templateName,
      errorCode: payload.errorCode,
      error: payload.error,
      missingVars: payload.missingVars,
    };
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
