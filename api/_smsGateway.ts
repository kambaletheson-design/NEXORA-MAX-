/**
 * NEXORA MAX — Real Server-Side SMS Gateway Adapters
 *
 * Supported official SMS providers (Tanzania +255 & International):
 *  1. Beem Africa SMS API (BEEM_API_KEY, BEEM_SECRET_KEY, BEEM_SOURCE_ADDR)
 *  2. Africa's Talking SMS API (AFRICASTALKING_API_KEY, AFRICASTALKING_USERNAME, AFRICASTALKING_SENDER_ID)
 *  3. Twilio Programmable SMS API (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER)
 *
 * Zero mock delivery statuses. All credentials remain strictly server-side.
 */

import crypto from 'node:crypto';
import type { SmsConfigStatus, SmsProviderKey } from '../src/types/domain.js';
import {
  estimateSmsSegments,
  formatCommunicationPhoneDigits,
  sanitizeSmsText,
} from '../shared/communicationEngine.js';

export interface SmsEnvConfig {
  preferredProvider: SmsProviderKey | 'auto';
  webhookSecret: string;
  // Beem Africa (Primary TZ/East Africa)
  beemApiKey: string;
  beemSecretKey: string;
  beemSourceAddr: string;
  // Africa's Talking (TZ/KE/UG/RW/NG/GH)
  atApiKey: string;
  atUsername: string;
  atSenderId: string;
  // Twilio (Global E.164)
  twilioAccountSid: string;
  twilioAuthToken: string;
  twilioFromNumber: string;
  twilioStatusCallbackUrl: string;
}

export interface SmsDispatchResult {
  ok: boolean;
  sent: boolean;
  unconfigured?: boolean;
  provider: SmsProviderKey;
  providerMessageId?: string;
  status: 'sent' | 'queued' | 'pending' | 'delivered' | 'failed';
  segments: number;
  encoding: 'gsm7' | 'ucs2';
  costAmount?: number;
  costCurrency?: string;
  errorCode?: string;
  error?: string;
  missingVars?: string[];
  rawStatus?: string;
}

export function resolveSmsEnvConfig(override?: Partial<SmsEnvConfig>): SmsEnvConfig {
  const rawPref = String(override?.preferredProvider ?? process.env.SMS_PROVIDER ?? 'auto')
    .trim()
    .toLowerCase();
  const preferredProvider: SmsProviderKey | 'auto' =
    rawPref === 'beem' || rawPref === 'africastalking' || rawPref === 'twilio'
      ? rawPref
      : 'auto';

  return {
    preferredProvider,
    webhookSecret: String(override?.webhookSecret ?? process.env.SMS_WEBHOOK_SECRET ?? '').trim(),
    beemApiKey: String(override?.beemApiKey ?? process.env.BEEM_API_KEY ?? '').trim(),
    beemSecretKey: String(override?.beemSecretKey ?? process.env.BEEM_SECRET_KEY ?? '').trim(),
    beemSourceAddr: String(override?.beemSourceAddr ?? process.env.BEEM_SOURCE_ADDR ?? 'NEXORAMAX').trim(),
    atApiKey: String(override?.atApiKey ?? process.env.AFRICASTALKING_API_KEY ?? '').trim(),
    atUsername: String(override?.atUsername ?? process.env.AFRICASTALKING_USERNAME ?? '').trim(),
    atSenderId: String(override?.atSenderId ?? process.env.AFRICASTALKING_SENDER_ID ?? '').trim(),
    twilioAccountSid: String(override?.twilioAccountSid ?? process.env.TWILIO_ACCOUNT_SID ?? '').trim(),
    twilioAuthToken: String(override?.twilioAuthToken ?? process.env.TWILIO_AUTH_TOKEN ?? '').trim(),
    twilioFromNumber: String(override?.twilioFromNumber ?? process.env.TWILIO_FROM_NUMBER ?? '').trim(),
    twilioStatusCallbackUrl: String(
      override?.twilioStatusCallbackUrl ?? process.env.TWILIO_STATUS_CALLBACK_URL ?? '',
    ).trim(),
  };
}

export function getSmsConfigStatus(cfg: SmsEnvConfig): SmsConfigStatus {
  const beemReady = Boolean(cfg.beemApiKey && cfg.beemSecretKey);
  const atReady = Boolean(cfg.atApiKey && cfg.atUsername);
  const twilioReady = Boolean(cfg.twilioAccountSid && cfg.twilioAuthToken && cfg.twilioFromNumber);

  const availableProviders: SmsProviderKey[] = [];
  if (beemReady) availableProviders.push('beem');
  if (atReady) availableProviders.push('africastalking');
  if (twilioReady) availableProviders.push('twilio');

  let activeProvider: SmsProviderKey = 'none';
  if (cfg.preferredProvider !== 'auto' && availableProviders.includes(cfg.preferredProvider)) {
    activeProvider = cfg.preferredProvider;
  } else if (cfg.preferredProvider === 'auto' && availableProviders.length > 0) {
    activeProvider = availableProviders[0];
  }

  const missingVars: string[] = [];
  if (activeProvider === 'none') {
    if (cfg.preferredProvider === 'beem') {
      if (!cfg.beemApiKey) missingVars.push('BEEM_API_KEY');
      if (!cfg.beemSecretKey) missingVars.push('BEEM_SECRET_KEY');
    } else if (cfg.preferredProvider === 'africastalking') {
      if (!cfg.atApiKey) missingVars.push('AFRICASTALKING_API_KEY');
      if (!cfg.atUsername) missingVars.push('AFRICASTALKING_USERNAME');
    } else if (cfg.preferredProvider === 'twilio') {
      if (!cfg.twilioAccountSid) missingVars.push('TWILIO_ACCOUNT_SID');
      if (!cfg.twilioAuthToken) missingVars.push('TWILIO_AUTH_TOKEN');
      if (!cfg.twilioFromNumber) missingVars.push('TWILIO_FROM_NUMBER');
    } else {
      missingVars.push(
        'BEEM_API_KEY',
        'BEEM_SECRET_KEY',
        'AFRICASTALKING_API_KEY',
        'AFRICASTALKING_USERNAME',
        'TWILIO_ACCOUNT_SID',
        'TWILIO_AUTH_TOKEN',
        'TWILIO_FROM_NUMBER',
      );
    }
  }

  const senderId =
    activeProvider === 'beem'
      ? cfg.beemSourceAddr || 'NEXORAMAX'
      : activeProvider === 'africastalking'
        ? cfg.atSenderId || undefined
        : activeProvider === 'twilio'
          ? cfg.twilioFromNumber || undefined
          : undefined;

  const mode: SmsConfigStatus['mode'] =
    activeProvider === 'none'
      ? 'unconfigured'
      : activeProvider === 'africastalking' && cfg.atUsername.toLowerCase() === 'sandbox'
        ? 'sandbox'
        : 'live';

  return {
    configured: activeProvider !== 'none',
    activeProvider,
    availableProviders,
    ...(senderId ? { senderId } : {}),
    webhookSecretConfigured: Boolean(cfg.webhookSecret || cfg.twilioAuthToken),
    missingVars,
    mode,
  };
}

function parseCostString(rawCost: unknown): { amount?: number; currency?: string } {
  if (typeof rawCost === 'number' && Number.isFinite(rawCost)) {
    return { amount: rawCost };
  }
  const s = String(rawCost || '').trim();
  if (!s) return {};
  const match = s.match(/^([A-Za-z]{3})\s*([-+]?\d+(?:\.\d+)?)$/);
  if (match) {
    const amount = Math.abs(Number(match[2]));
    return Number.isFinite(amount) ? { currency: match[1].toUpperCase(), amount } : {};
  }
  const matchNumFirst = s.match(/^([-+]?\d+(?:\.\d+)?)\s*([A-Za-z]{3})?$/);
  if (matchNumFirst) {
    const amount = Math.abs(Number(matchNumFirst[1]));
    return Number.isFinite(amount)
      ? { amount, ...(matchNumFirst[2] ? { currency: matchNumFirst[2].toUpperCase() } : {}) }
      : {};
  }
  return {};
}

export async function dispatchSmsViaProvider(params: {
  cfg: SmsEnvConfig;
  toE164: string;
  bodyText: string;
  customSenderId?: string;
  referenceId?: string;
  fetchImpl?: typeof fetch;
}): Promise<SmsDispatchResult> {
  const fetchFn = params.fetchImpl ?? fetch;
  const status = getSmsConfigStatus(params.cfg);
  const safeBody = sanitizeSmsText(params.bodyText, 640);
  const estimate = estimateSmsSegments(safeBody);

  if (!status.configured || status.activeProvider === 'none') {
    return {
      ok: false,
      sent: false,
      unconfigured: true,
      provider: 'none',
      status: 'failed',
      segments: estimate.segments,
      encoding: estimate.encoding,
      errorCode: 'SMS_NOT_CONFIGURED',
      error:
        'SMS gateway is not configured on the server. Set Beem Africa, Africa\'s Talking, or Twilio environment variables.',
      missingVars: status.missingVars,
    };
  }

  const destDigits = formatCommunicationPhoneDigits(params.toE164);
  if (!destDigits || destDigits.length < 8) {
    return {
      ok: false,
      sent: false,
      provider: status.activeProvider,
      status: 'failed',
      segments: estimate.segments,
      encoding: estimate.encoding,
      errorCode: 'INVALID_SMS_PHONE',
      error: 'Valid recipient phone number in international format is required for SMS.',
    };
  }

  const provider = status.activeProvider;

  // ---------------------------------------------------------------------------
  // 1. BEEM AFRICA SMS API (Tanzania +255 & International)
  // ---------------------------------------------------------------------------
  if (provider === 'beem') {
    const sourceAddr = (params.customSenderId || params.cfg.beemSourceAddr || 'NEXORAMAX').slice(0, 11);
    const authB64 = Buffer.from(`${params.cfg.beemApiKey}:${params.cfg.beemSecretKey}`).toString('base64');
    try {
      const resp = await fetchFn('https://apisms.beem.africa/v1/send', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authB64}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          source_addr: sourceAddr,
          encoding: estimate.encoding === 'ucs2' ? 8 : 0,
          message: safeBody,
          recipients: [
            {
              recipient_id: params.referenceId ? Number(params.referenceId.replace(/\D/g, '').slice(0, 8)) || 1 : 1,
              dest_addr: destDigits,
            },
          ],
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        successful?: boolean;
        request_id?: string | number;
        code?: number;
        message?: string;
        valid?: number;
        invalid?: number;
      };
      if (!resp.ok || json.successful === false || (typeof json.invalid === 'number' && json.invalid > 0 && !json.valid)) {
        return {
          ok: false,
          sent: false,
          provider: 'beem',
          status: 'failed',
          segments: estimate.segments,
          encoding: estimate.encoding,
          errorCode: `BEEM_${json.code || resp.status}`,
          error: json.message || `Beem SMS gateway rejected request (HTTP ${resp.status}).`,
        };
      }
      return {
        ok: true,
        sent: true,
        provider: 'beem',
        providerMessageId: json.request_id !== undefined ? String(json.request_id) : undefined,
        status: 'sent',
        segments: estimate.segments,
        encoding: estimate.encoding,
        rawStatus: json.message || 'submitted',
      };
    } catch (err) {
      return {
        ok: false,
        sent: false,
        provider: 'beem',
        status: 'failed',
        segments: estimate.segments,
        encoding: estimate.encoding,
        errorCode: 'BEEM_NETWORK_ERROR',
        error: err instanceof Error ? err.message : 'Unable to reach Beem Africa SMS gateway.',
      };
    }
  }

  // ---------------------------------------------------------------------------
  // 2. AFRICA'S TALKING SMS API
  // ---------------------------------------------------------------------------
  if (provider === 'africastalking') {
    const isSandbox = params.cfg.atUsername.toLowerCase() === 'sandbox';
    const endpoint = isSandbox
      ? 'https://api.sandbox.africastalking.com/version1/messaging'
      : 'https://api.africastalking.com/version1/messaging';
    const form = new URLSearchParams();
    form.set('username', params.cfg.atUsername);
    form.set('to', params.toE164.startsWith('+') ? params.toE164 : `+${destDigits}`);
    form.set('message', safeBody);
    const sender = params.customSenderId || params.cfg.atSenderId;
    if (sender) form.set('from', sender.slice(0, 11));

    try {
      const resp = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          apiKey: params.cfg.atApiKey,
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        SMSMessageData?: {
          Message?: string;
          Recipients?: Array<{
            statusCode?: number;
            status?: string;
            messageId?: string;
            cost?: string;
          }>;
        };
      };
      const first = json.SMSMessageData?.Recipients?.[0];
      const code = Number(first?.statusCode || 0);
      const accepted = resp.ok && first && (code === 100 || code === 101 || code === 102);
      const costInfo = parseCostString(first?.cost);

      if (!accepted) {
        return {
          ok: false,
          sent: false,
          provider: 'africastalking',
          status: 'failed',
          segments: estimate.segments,
          encoding: estimate.encoding,
          errorCode: `AT_${code || resp.status}`,
          error:
            first?.status ||
            json.SMSMessageData?.Message ||
            `Africa's Talking rejected SMS request (HTTP ${resp.status}).`,
        };
      }

      return {
        ok: true,
        sent: true,
        provider: 'africastalking',
        providerMessageId: first?.messageId || undefined,
        status: code === 102 ? 'queued' : 'sent',
        segments: estimate.segments,
        encoding: estimate.encoding,
        ...(costInfo.amount !== undefined ? { costAmount: costInfo.amount } : {}),
        ...(costInfo.currency ? { costCurrency: costInfo.currency } : {}),
        rawStatus: first?.status,
      };
    } catch (err) {
      return {
        ok: false,
        sent: false,
        provider: 'africastalking',
        status: 'failed',
        segments: estimate.segments,
        encoding: estimate.encoding,
        errorCode: 'AT_NETWORK_ERROR',
        error: err instanceof Error ? err.message : "Unable to reach Africa's Talking SMS API.",
      };
    }
  }

  // ---------------------------------------------------------------------------
  // 3. TWILIO PROGRAMMABLE SMS API
  // ---------------------------------------------------------------------------
  const authB64 = Buffer.from(`${params.cfg.twilioAccountSid}:${params.cfg.twilioAuthToken}`).toString('base64');
  const form = new URLSearchParams();
  form.set('To', params.toE164.startsWith('+') ? params.toE164 : `+${destDigits}`);
  form.set('From', params.customSenderId || params.cfg.twilioFromNumber);
  form.set('Body', safeBody);
  if (params.cfg.twilioStatusCallbackUrl) {
    form.set('StatusCallback', params.cfg.twilioStatusCallbackUrl);
  }

  try {
    const resp = await fetchFn(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(params.cfg.twilioAccountSid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authB64}`,
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      },
    );
    const json = (await resp.json().catch(() => ({}))) as {
      sid?: string;
      status?: string;
      num_segments?: string;
      price?: string | null;
      price_unit?: string | null;
      code?: number;
      message?: string;
    };
    if (!resp.ok || !json.sid) {
      return {
        ok: false,
        sent: false,
        provider: 'twilio',
        status: 'failed',
        segments: estimate.segments,
        encoding: estimate.encoding,
        errorCode: `TWILIO_${json.code || resp.status}`,
        error: json.message || `Twilio SMS request failed (HTTP ${resp.status}).`,
      };
    }
    const priceInfo = json.price ? parseCostString(json.price) : {};
    const mappedStatus: SmsDispatchResult['status'] =
      json.status === 'delivered'
        ? 'delivered'
        : json.status === 'queued' || json.status === 'accepted'
          ? 'queued'
          : 'sent';
    return {
      ok: true,
      sent: true,
      provider: 'twilio',
      providerMessageId: json.sid,
      status: mappedStatus,
      segments: Number(json.num_segments) || estimate.segments,
      encoding: estimate.encoding,
      ...(priceInfo.amount !== undefined ? { costAmount: priceInfo.amount } : {}),
      ...(json.price_unit ? { costCurrency: json.price_unit.toUpperCase() } : {}),
      rawStatus: json.status,
    };
  } catch (err) {
    return {
      ok: false,
      sent: false,
      provider: 'twilio',
      status: 'failed',
      segments: estimate.segments,
      encoding: estimate.encoding,
      errorCode: 'TWILIO_NETWORK_ERROR',
      error: err instanceof Error ? err.message : 'Unable to reach Twilio SMS API.',
    };
  }
}

export async function checkSmsProviderConnectivity(
  cfg: SmsEnvConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  ok: boolean;
  provider: SmsProviderKey;
  balanceLabel?: string;
  error?: string;
  unconfigured?: boolean;
}> {
  const status = getSmsConfigStatus(cfg);
  if (!status.configured || status.activeProvider === 'none') {
    return {
      ok: false,
      provider: 'none',
      unconfigured: true,
      error: 'No SMS gateway credentials are configured on the server.',
    };
  }

  try {
    if (status.activeProvider === 'beem') {
      const authB64 = Buffer.from(`${cfg.beemApiKey}:${cfg.beemSecretKey}`).toString('base64');
      const r = await fetchImpl('https://apisms.beem.africa/public/v1/vendors/balance', {
        method: 'GET',
        headers: { Authorization: `Basic ${authB64}`, Accept: 'application/json' },
      });
      const json = (await r.json().catch(() => ({}))) as {
        data?: { credit_balance?: number };
        message?: string;
      };
      if (!r.ok) {
        return {
          ok: false,
          provider: 'beem',
          error: json.message || `Beem balance check failed (HTTP ${r.status}).`,
        };
      }
      return {
        ok: true,
        provider: 'beem',
        balanceLabel:
          json.data?.credit_balance !== undefined
            ? `${json.data.credit_balance} SMS credits`
            : 'Connected',
      };
    }

    if (status.activeProvider === 'africastalking') {
      const isSandbox = cfg.atUsername.toLowerCase() === 'sandbox';
      const url = `${isSandbox ? 'https://api.sandbox.africastalking.com' : 'https://api.africastalking.com'}/version1/user?username=${encodeURIComponent(cfg.atUsername)}`;
      const r = await fetchImpl(url, {
        method: 'GET',
        headers: { apiKey: cfg.atApiKey, Accept: 'application/json' },
      });
      const json = (await r.json().catch(() => ({}))) as {
        UserData?: { balance?: string };
        message?: string;
      };
      if (!r.ok) {
        return {
          ok: false,
          provider: 'africastalking',
          error: json.message || `Africa's Talking connectivity check failed (HTTP ${r.status}).`,
        };
      }
      return {
        ok: true,
        provider: 'africastalking',
        balanceLabel: json.UserData?.balance || 'Connected',
      };
    }

    // Twilio Balance check
    const authB64 = Buffer.from(`${cfg.twilioAccountSid}:${cfg.twilioAuthToken}`).toString('base64');
    const r = await fetchImpl(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.twilioAccountSid)}/Balance.json`,
      {
        method: 'GET',
        headers: { Authorization: `Basic ${authB64}`, Accept: 'application/json' },
      },
    );
    const json = (await r.json().catch(() => ({}))) as {
      balance?: string;
      currency?: string;
      message?: string;
    };
    if (!r.ok) {
      return {
        ok: false,
        provider: 'twilio',
        error: json.message || `Twilio balance check failed (HTTP ${r.status}).`,
      };
    }
    return {
      ok: true,
      provider: 'twilio',
      balanceLabel: json.balance ? `${json.currency || 'USD'} ${json.balance}` : 'Connected',
    };
  } catch (err) {
    return {
      ok: false,
      provider: status.activeProvider,
      error: err instanceof Error ? err.message : 'SMS connectivity check failed.',
    };
  }
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verify SMS DLR webhook requests using either:
 * - Timing-safe shared token via Authorization Bearer, x-sms-webhook-secret header, or ?token=
 * - Twilio X-Twilio-Signature HMAC-SHA1 over full URL + sorted form params
 */
export function verifySmsWebhookAuth(params: {
  cfg: SmsEnvConfig;
  bearerOrHeaderSecret?: string;
  queryToken?: string;
  twilioSignature?: string;
  fullUrl?: string;
  formParams?: Record<string, string>;
}): boolean {
  if (params.cfg.webhookSecret && (params.bearerOrHeaderSecret || params.queryToken)) {
    const provided = (params.bearerOrHeaderSecret || params.queryToken || '').replace(/^Bearer\s+/i, '').trim();
    if (provided && timingSafeEqualStr(provided, params.cfg.webhookSecret)) {
      return true;
    }
  }

  if (params.cfg.twilioAuthToken && params.twilioSignature && params.fullUrl && params.formParams) {
    const keys = Object.keys(params.formParams).sort();
    let payload = params.fullUrl;
    for (const k of keys) {
      payload += `${k}${params.formParams[k] ?? ''}`;
    }
    const expected = crypto
      .createHmac('sha1', params.cfg.twilioAuthToken)
      .update(payload, 'utf8')
      .digest('base64');
    if (timingSafeEqualStr(params.twilioSignature.trim(), expected)) {
      return true;
    }
  }

  return false;
}
