import { auth } from '../lib/firebase';
import type {
  BusinessCommunicationSettings,
  CommunicationCategory,
  CommunicationChannel,
  CommunicationConfigStatus,
  CommunicationDashboardStats,
  CommunicationDeliveryMode,
  CommunicationMessageRecord,
  CustomerCommunicationPreference,
  SmsProviderKey,
} from '../types/domain';

export interface UnifiedChannelResult {
  logId: string;
  channel: CommunicationChannel;
  provider: string;
  status: CommunicationMessageRecord['status'];
  fallbackUsed?: boolean;
  providerMessageId?: string;
  conversationId?: string;
  segments?: number;
  encoding?: 'gsm7' | 'ucs2';
  costAmount?: number;
  costCurrency?: string;
  errorCode?: string;
  error?: string;
}

export interface SendUnifiedCommunicationParams {
  businessId: string;
  businessName?: string;
  customerPhone: string;
  dialCode?: string;
  recipientName?: string;
  category: CommunicationCategory;
  deliveryMode?: CommunicationDeliveryMode;
  whatsappText?: string;
  smsText?: string;
  message?: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
  consentGranted: boolean;
  isPromotional?: boolean;
  language?: string;
  idempotencyKey?: string;
}

export interface SendUnifiedCommunicationResponse {
  ok: boolean;
  sent: boolean;
  deliveryMode?: CommunicationDeliveryMode;
  fallbackUsed?: boolean;
  optedOut?: boolean;
  unconfigured?: boolean;
  results: UnifiedChannelResult[];
  error?: string;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  const token = user ? await user.getIdToken().catch(() => '') : '';
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function fetchCommunicationConfigApi(): Promise<
  CommunicationConfigStatus & { ok: boolean; error?: string }
> {
  try {
    const res = await fetch('/api/communications/config', {
      method: 'GET',
      headers: await getAuthHeaders(),
      cache: 'no-store',
    });
    const json = (await res.json().catch(() => ({}))) as CommunicationConfigStatus & {
      ok?: boolean;
      error?: string;
    };
    const emptyWaStatus = {
      configured: false,
      sendingConfigured: false,
      businessAccountConfigured: false,
      webhookConfigured: false,
      webhookVerifyConfigured: false,
      signatureVerificationConfigured: false,
      apiVersion: 'v21.0',
      missingVars: [],
      missingSendingVars: [],
      missingWebhookVars: [],
      webhookPath: '/api/whatsapp/webhook',
      variables: {
        WHATSAPP_ACCESS_TOKEN: false,
        WHATSAPP_PHONE_NUMBER_ID: false,
        WHATSAPP_BUSINESS_ACCOUNT_ID: false,
        WHATSAPP_APP_SECRET: false,
        WHATSAPP_WEBHOOK_VERIFY_TOKEN: false,
      },
    };
    return {
      ok: Boolean(res.ok && json.ok),
      whatsapp: json.whatsapp || emptyWaStatus,
      sms: json.sms || {
        configured: false,
        activeProvider: 'none',
        availableProviders: [],
        webhookSecretConfigured: false,
        missingVars: [],
        mode: 'unconfigured',
      },
      unifiedReady: Boolean(json.unifiedReady),
      error: json.error,
    };
  } catch (err) {
    return {
      ok: false,
      unifiedReady: false,
      whatsapp: {
        configured: false,
        sendingConfigured: false,
        businessAccountConfigured: false,
        webhookConfigured: false,
        webhookVerifyConfigured: false,
        signatureVerificationConfigured: false,
        apiVersion: 'v21.0',
        missingVars: [],
        missingSendingVars: [],
        missingWebhookVars: [],
        webhookPath: '/api/whatsapp/webhook',
        variables: {
          WHATSAPP_ACCESS_TOKEN: false,
          WHATSAPP_PHONE_NUMBER_ID: false,
          WHATSAPP_BUSINESS_ACCOUNT_ID: false,
          WHATSAPP_APP_SECRET: false,
          WHATSAPP_WEBHOOK_VERIFY_TOKEN: false,
        },
      },
      sms: {
        configured: false,
        activeProvider: 'none',
        availableProviders: [],
        webhookSecretConfigured: false,
        missingVars: [],
        mode: 'unconfigured',
      },
      error: err instanceof Error ? err.message : 'Unable to check communication configuration.',
    };
  }
}

export async function testSmsConnectivityApi(): Promise<{
  ok: boolean;
  provider: SmsProviderKey;
  balanceLabel?: string;
  error?: string;
  unconfigured?: boolean;
}> {
  try {
    const res = await fetch('/api/communications/test-sms', {
      method: 'POST',
      headers: await getAuthHeaders(),
    });
    return (await res.json().catch(() => ({
      ok: false,
      provider: 'none',
      error: 'Unable to parse SMS test response.',
    }))) as {
      ok: boolean;
      provider: SmsProviderKey;
      balanceLabel?: string;
      error?: string;
      unconfigured?: boolean;
    };
  } catch (err) {
    return {
      ok: false,
      provider: 'none',
      error: err instanceof Error ? err.message : 'SMS connectivity check failed.',
    };
  }
}

export async function sendUnifiedCommunicationApi(
  params: SendUnifiedCommunicationParams,
): Promise<SendUnifiedCommunicationResponse> {
  try {
    const res = await fetch('/api/communications/send', {
      method: 'POST',
      headers: await getAuthHeaders(),
      body: JSON.stringify(params),
    });
    const json = (await res.json().catch(() => ({}))) as SendUnifiedCommunicationResponse & {
      error?: string;
    };
    return {
      ok: Boolean(json.ok),
      sent: Boolean(json.sent),
      deliveryMode: json.deliveryMode,
      fallbackUsed: Boolean(json.fallbackUsed),
      optedOut: Boolean(json.optedOut),
      unconfigured: Boolean(json.unconfigured),
      results: Array.isArray(json.results) ? json.results : [],
      error: json.error,
    };
  } catch (err) {
    return {
      ok: false,
      sent: false,
      results: [],
      error: err instanceof Error ? err.message : 'Network error sending notification.',
    };
  }
}

export async function retryCommunicationLogApi(
  logId: string,
): Promise<{ ok: boolean; sent: boolean; status?: string; error?: string }> {
  try {
    const res = await fetch(`/api/communications/retry/${encodeURIComponent(logId)}`, {
      method: 'POST',
      headers: await getAuthHeaders(),
    });
    return (await res.json().catch(() => ({ ok: false, sent: false, error: 'Retry failed.' }))) as {
      ok: boolean;
      sent: boolean;
      status?: string;
      error?: string;
    };
  } catch (err) {
    return {
      ok: false,
      sent: false,
      error: err instanceof Error ? err.message : 'Retry request failed.',
    };
  }
}

export async function fetchCommunicationLogsApi(params: {
  businessId: string;
  channel?: string;
  status?: string;
  category?: string;
  search?: string;
  limit?: number;
}): Promise<{ ok: boolean; logs: CommunicationMessageRecord[]; total: number; error?: string }> {
  try {
    const qs = new URLSearchParams({ businessId: params.businessId });
    if (params.channel) qs.set('channel', params.channel);
    if (params.status) qs.set('status', params.status);
    if (params.category) qs.set('category', params.category);
    if (params.search) qs.set('search', params.search);
    if (params.limit) qs.set('limit', String(params.limit));
    const res = await fetch(`/api/communications/logs?${qs.toString()}`, {
      method: 'GET',
      headers: await getAuthHeaders(),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      logs?: CommunicationMessageRecord[];
      total?: number;
      error?: string;
    };
    return {
      ok: Boolean(res.ok && json.ok),
      logs: Array.isArray(json.logs) ? json.logs : [],
      total: Number(json.total || 0),
      error: json.error,
    };
  } catch (err) {
    return {
      ok: false,
      logs: [],
      total: 0,
      error: err instanceof Error ? err.message : 'Failed to load communication logs.',
    };
  }
}

export async function fetchCommunicationStatsApi(businessId: string): Promise<{
  ok: boolean;
  stats: CommunicationDashboardStats | null;
  error?: string;
}> {
  try {
    const res = await fetch(
      `/api/communications/stats?businessId=${encodeURIComponent(businessId)}`,
      { method: 'GET', headers: await getAuthHeaders() },
    );
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      stats?: CommunicationDashboardStats;
      error?: string;
    };
    return {
      ok: Boolean(res.ok && json.ok),
      stats: json.stats || null,
      error: json.error,
    };
  } catch (err) {
    return {
      ok: false,
      stats: null,
      error: err instanceof Error ? err.message : 'Failed to load communication metrics.',
    };
  }
}

export async function fetchCustomerPreferencesApi(businessId: string): Promise<{
  ok: boolean;
  preferences: CustomerCommunicationPreference[];
  error?: string;
}> {
  try {
    const res = await fetch(
      `/api/communications/preferences?businessId=${encodeURIComponent(businessId)}`,
      { method: 'GET', headers: await getAuthHeaders() },
    );
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      preferences?: CustomerCommunicationPreference[];
      error?: string;
    };
    return {
      ok: Boolean(res.ok && json.ok),
      preferences: Array.isArray(json.preferences) ? json.preferences : [],
      error: json.error,
    };
  } catch (err) {
    return {
      ok: false,
      preferences: [],
      error: err instanceof Error ? err.message : 'Failed to load customer preferences.',
    };
  }
}

export async function upsertCustomerPreferenceApi(params: {
  businessId: string;
  phone: string;
  dialCode?: string;
  customerId?: string;
  customerName?: string;
  preferredChannel: 'whatsapp' | 'sms' | 'both';
  allowTransactional: boolean;
  allowPromotional: boolean;
  whatsappOptedOut: boolean;
  smsOptedOut: boolean;
  optOutReason?: string;
}): Promise<{ ok: boolean; preference?: CustomerCommunicationPreference; error?: string }> {
  try {
    const res = await fetch('/api/communications/preferences', {
      method: 'PUT',
      headers: await getAuthHeaders(),
      body: JSON.stringify(params),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      preference?: CustomerCommunicationPreference;
      error?: string;
    };
    return { ok: Boolean(res.ok && json.ok), preference: json.preference, error: json.error };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to save customer preference.',
    };
  }
}

export async function fetchBusinessCommSettingsApi(businessId: string): Promise<{
  ok: boolean;
  settings: BusinessCommunicationSettings | null;
  error?: string;
}> {
  try {
    const res = await fetch(
      `/api/communications/settings?businessId=${encodeURIComponent(businessId)}`,
      { method: 'GET', headers: await getAuthHeaders() },
    );
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      settings?: BusinessCommunicationSettings;
      error?: string;
    };
    return {
      ok: Boolean(res.ok && json.ok),
      settings: json.settings || null,
      error: json.error,
    };
  } catch (err) {
    return {
      ok: false,
      settings: null,
      error: err instanceof Error ? err.message : 'Failed to load communication settings.',
    };
  }
}

export async function saveBusinessCommSettingsApi(params: {
  businessId: string;
  defaultDeliveryMode: CommunicationDeliveryMode;
  enableSmsFallback: boolean;
  autoSendReceipts: boolean;
  autoSendDebtAlerts: boolean;
  autoSendOrderUpdates: boolean;
  autoSendTrackingLinks: boolean;
  smsSenderIdLabel?: string;
}): Promise<{ ok: boolean; settings?: BusinessCommunicationSettings; error?: string }> {
  try {
    const res = await fetch('/api/communications/settings', {
      method: 'PUT',
      headers: await getAuthHeaders(),
      body: JSON.stringify(params),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      settings?: BusinessCommunicationSettings;
      error?: string;
    };
    return { ok: Boolean(res.ok && json.ok), settings: json.settings, error: json.error };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to save communication settings.',
    };
  }
}
