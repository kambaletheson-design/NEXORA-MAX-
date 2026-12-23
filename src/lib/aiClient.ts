import type { User } from 'firebase/auth';
import { detectClientLocalTime } from '../../shared/aiTimeGreeting';
import type {
  AiMessageFeedback,
  AiUserImageAttachment,
  AiVisualAttachment,
  AiVisualStatus,
} from '../../shared/aiVisualTypes';
import { logDevError, logDevWarn } from './friendlyError';

export type AiSupportedLanguage =
  | 'en'
  | 'sw'
  | 'fr'
  | 'ar'
  | 'es'
  | 'pt'
  | 'de'
  | 'zh'
  | 'ja'
  | 'hi'
  | 'it'
  | 'ru'
  | 'tr'
  | 'id'
  | 'ko';

const AI_SUPPORTED_LANGUAGES: ReadonlySet<AiSupportedLanguage> = new Set([
  'en',
  'sw',
  'fr',
  'ar',
  'es',
  'pt',
  'de',
  'zh',
  'ja',
  'hi',
  'it',
  'ru',
  'tr',
  'id',
  'ko',
]);

export function normalizeAiLanguage(lang?: string | null): AiSupportedLanguage {
  const base = (lang || '').trim().toLowerCase().split(/[-_]/)[0] as AiSupportedLanguage;
  if (AI_SUPPORTED_LANGUAGES.has(base)) return base;
  return 'en';
}

function normalizeAiErrorCopyLanguage(lang?: string | null): 'en' | 'sw' | 'fr' {
  const normalized = normalizeAiLanguage(lang);
  if (normalized === 'sw' || normalized === 'fr') return normalized;
  return 'en';
}

export interface AiChatHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

export type AiChatResponseResult =
  | {
      ok: true;
      reply: string;
      model: string;
      visuals?: AiVisualAttachment[];
      visualStatus?: AiVisualStatus;
      visualNotice?: string;
      isEstimateNote?: string;
    }
  | {
      ok: false;
      status: number;
      errorCode: string;
      errorMessage: string;
      retryable: boolean;
      aborted?: boolean;
    };

export function formatAiErrorForUser(params: {
  status?: number;
  errorCode?: string;
  isNetworkOffline?: boolean;
  isTimeout?: boolean;
  language?: string | null;
}): string {
  const lang = normalizeAiErrorCopyLanguage(params.language);
  const code = (params.errorCode || '').toUpperCase();
  const status = params.status || 0;

  if (params.isNetworkOffline || code === 'NETWORK_OFFLINE') {
    if (lang === 'sw') {
      return 'Hakuna muunganisho wa intaneti kwenye kifaa chako. Tafadhali kagua intaneti yako kisha ujaribu tena.';
    }
    if (lang === 'fr') {
      return 'Aucune connexion Internet détectée sur votre appareil. Vérifiez votre réseau et réessayez.';
    }
    return 'No internet connection detected on your device. Please check your connection and try again.';
  }

  if (code === 'SERVER_UNREACHABLE') {
    if (lang === 'sw') {
      return 'Intaneti yako ipo lakini seva ya NEXORA AI haikujibu. Tafadhali jaribu tena baada ya muda mfupi.';
    }
    if (lang === 'fr') {
      return 'Votre connexion est active mais le serveur NEXORA IA est injoignable pour le moment. Réessayez dans un instant.';
    }
    return 'Your internet connection is active, but the NEXORA AI server could not be reached. Please try again shortly.';
  }

  if (code === 'VERCEL_SERVER_ERROR') {
    if (lang === 'sw') {
      return 'Seva ya uzalishaji ya NEXORA (Vercel) imepata hitilafu ya uendeshaji kabla ya AI kujibu. Tafadhali wasiliana na msimamizi au jaribu tena baadaye.';
    }
    if (lang === 'fr') {
      return 'Le serveur de production NEXORA (Vercel) a rencontré une erreur d’exécution avant la réponse IA. Réessayez plus tard ou contactez l’administrateur.';
    }
    return 'The NEXORA production server (Vercel) encountered a runtime error before AI could respond. Please try again later or contact support.';
  }

  if (code === 'FIREBASE_AUTH_ERROR') {
    if (lang === 'sw') {
      return 'Imeshindwa kuthibitisha akaunti yako ya Firebase kwa sasa. Tafadhali ingia tena au jaribu tena.';
    }
    if (lang === 'fr') {
      return 'Impossible de vérifier votre session Firebase pour le moment. Reconnectez-vous ou réessayez.';
    }
    return 'Could not verify your Firebase sign-in token right now. Please sign in again or retry.';
  }

  if (code === 'FIREBASE_ERROR') {
    if (lang === 'sw') {
      return 'Seva imeshindwa kusoma taarifa za biashara kutoka hifadhidata ya Firebase kwa sasa. Tafadhali jaribu tena.';
    }
    if (lang === 'fr') {
      return 'Le serveur n’a pas pu lire les données de l’entreprise depuis Firebase pour le moment. Veuillez réessayer.';
    }
    return 'The server could not read your business records from Firebase right now. Please try again shortly.';
  }

  if (params.isTimeout || status === 504 || status === 408 || code === 'AI_TIMEOUT') {
    if (lang === 'sw') {
      return 'Muda wa kusubiri jibu la AI umeisha. Tafadhali jaribu kutuma swali fupi au jaribu tena.';
    }
    if (lang === 'fr') {
      return 'La requête IA a expiré en attente de réponse. Essayez une question plus courte ou réessayez.';
    }
    return 'The AI request timed out while waiting for a response. Please try a shorter question or send it again.';
  }

  if (code === 'EMAIL_NOT_VERIFIED') {
    if (lang === 'sw') {
      return 'Tafadhali thibitisha barua pepe yako kwanza kabla ya kutumia NEXORA AI.';
    }
    if (lang === 'fr') {
      return 'Veuillez vérifier votre adresse e-mail avant d’utiliser NEXORA IA.';
    }
    return 'Please verify your email address before using NEXORA AI.';
  }

  if (code === 'ACCOUNT_DISABLED') {
    if (lang === 'sw') {
      return 'Akaunti hii imezimwa. Wasiliana na msimamizi wa biashara.';
    }
    if (lang === 'fr') {
      return 'Ce compte est désactivé. Contactez votre administrateur.';
    }
    return 'This account is currently disabled. Please contact your administrator.';
  }

  if (code === 'BUSINESS_ACCESS_DENIED') {
    if (lang === 'sw') {
      return 'Huna ruhusa ya kufikia taarifa za biashara hii kupitia NEXORA AI.';
    }
    if (lang === 'fr') {
      return 'Vous n’avez pas l’autorisation d’accéder aux données de cette entreprise via NEXORA IA.';
    }
    return 'You do not have permission to access this business workspace in NEXORA AI.';
  }

  if (status === 401 || code === 'AUTH_REQUIRED' || code === 'AUTH_INVALID') {
    if (lang === 'sw') {
      return 'Kipindi chako cha kuingia kimeisha. Tafadhali ingia tena kisha ujaribu.';
    }
    if (lang === 'fr') {
      return 'Votre session a expiré. Veuillez vous reconnecter puis réessayer.';
    }
    return 'Your sign-in session expired or could not be verified. Please sign in again and retry.';
  }

  if (status === 429 || code === 'AI_RATE_LIMIT') {
    if (lang === 'sw') {
      return 'Kikomo cha matumizi ya AI (rate limit) kimefikiwa kwa muda. Tafadhali subiri sekunde chache kisha ujaribu tena.';
    }
    if (lang === 'fr') {
      return 'La limite temporaire de requêtes IA est atteinte. Patientez quelques instants puis réessayez.';
    }
    return 'AI request limit or usage quota was reached temporarily. Please wait a few seconds and try again.';
  }

  if (code === 'AI_NOT_CONFIGURED') {
    if (lang === 'sw') {
      return 'Huduma ya Gemini AI haijasanidiwa kwenye seva hii kwa sasa. Tafadhali wasiliana na msimamizi.';
    }
    if (lang === 'fr') {
      return 'Le service Gemini IA n’est pas encore configuré sur ce serveur. Veuillez contacter l’administrateur.';
    }
    return 'The Gemini AI service is not configured on this server yet. Please contact the administrator.';
  }

  if (
    status === 403 ||
    code === 'AI_AUTH_INVALID' ||
    code === 'AI_PERMISSION_DENIED' ||
    code === 'AI_MODEL_NOT_FOUND'
  ) {
    if (lang === 'sw') {
      return 'Ufunguo au ruhusa ya Gemini API imekataliwa na mtoa huduma. Tafadhali wasiliana na msimamizi.';
    }
    if (lang === 'fr') {
      return 'La clé ou les autorisations de l’API Gemini ont été refusées. Veuillez contacter l’administrateur.';
    }
    return 'The Gemini API key or permissions were rejected by the provider. Please contact the administrator.';
  }

  if (status === 503 || status === 502 || code === 'AI_UNAVAILABLE') {
    if (lang === 'sw') {
      return 'Huduma ya Gemini AI ina msongamano wa maombi au haipatikani kwa muda. Tafadhali jaribu tena baada ya muda mfupi.';
    }
    if (lang === 'fr') {
      return 'Le service Gemini IA est temporairement surchargé ou indisponible. Veuillez réessayer dans un instant.';
    }
    return 'The Gemini AI service is temporarily experiencing high demand or is unavailable. Please try again shortly.';
  }

  if (status === 400 || status === 413 || code === 'AI_INVALID_REQUEST') {
    if (lang === 'sw') {
      return 'Swali au ombi halikukubalika. Hakikisha umeandika swali fupi na sahihi kisha ujaribu tena.';
    }
    if (lang === 'fr') {
      return 'La requête est invalide. Vérifiez ou raccourcissez votre message puis réessayez.';
    }
    return 'The request could not be processed as formatted. Please shorten or simplify your question and retry.';
  }

  if (lang === 'sw') {
    return 'Hitilafu ya seva imetokea wakati wa kuchakata swali la AI. Tafadhali jaribu tena.';
  }
  if (lang === 'fr') {
    return 'Une erreur serveur s’est produite lors du traitement de votre demande IA. Veuillez réessayer.';
  }
  return 'A server error occurred while processing your AI request. Please try again.';
}

const CLIENT_AI_TOTAL_TIMEOUT_MS = 28_000;
const CLIENT_AI_STREAM_IDLE_TIMEOUT_MS = 18_000;

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit,
  timeoutMs = CLIENT_AI_TOTAL_TIMEOUT_MS,
): Promise<{ res: Response; controller: AbortController; clear: () => void }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const clear = () => clearTimeout(timer);
  try {
    const res = await fetch(input, { ...init, signal: controller.signal });
    return { res, controller, clear };
  } catch (err) {
    clear();
    throw err;
  }
}

function classifyProxyHttpError(
  res: Response,
  rawText: string,
  payloadErrorCode?: string,
): string {
  const vercelErrorHeader = (res.headers.get('x-vercel-error') || '').toUpperCase();
  const lowerRaw = rawText.toLowerCase();

  if (payloadErrorCode) return payloadErrorCode;
  if (vercelErrorHeader.includes('TIMEOUT') || lowerRaw.includes('function_invocation_timeout')) {
    return 'AI_TIMEOUT';
  }
  if (
    vercelErrorHeader ||
    lowerRaw.includes('function_invocation_failed') ||
    lowerRaw.includes('function_throttled')
  ) {
    return 'VERCEL_SERVER_ERROR';
  }
  if (res.status === 429) return 'AI_RATE_LIMIT';
  if (res.status === 504 || res.status === 408 || /gateway time-?out|timed out/i.test(lowerRaw)) {
    return 'AI_TIMEOUT';
  }
  if (
    res.status === 503 ||
    res.status === 502 ||
    (!rawText.trim() && res.status >= 500) ||
    (res.status >= 500 && rawText.trim().startsWith('<'))
  ) {
    return 'AI_UNAVAILABLE';
  }
  if (res.status === 401) return 'AUTH_INVALID';
  if (res.status === 413 || res.status === 400) return 'AI_INVALID_REQUEST';
  return 'AI_SERVER_ERROR';
}

function isDeviceOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

const inFlightChatRequests = new Map<string, Promise<AiChatResponseResult>>();

async function consumeSseChatStream(params: {
  res: Response;
  controller: AbortController;
  lang: AiSupportedLanguage;
  onStreamDelta?: (partialText: string) => void;
}): Promise<AiChatResponseResult> {
  const { res, controller, lang, onStreamDelta } = params;
  const reader = res.body?.getReader();
  if (!reader) {
    return {
      ok: false,
      status: 502,
      errorCode: 'AI_UNAVAILABLE',
      errorMessage: formatAiErrorForUser({ status: 502, errorCode: 'AI_UNAVAILABLE', language: lang }),
      retryable: true,
    };
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let accumulated = '';
  let finalReply = '';
  let finalModel = 'gemini-4-hydrogen';
  let finalVisuals: AiVisualAttachment[] | undefined;
  let finalVisualStatus: AiVisualStatus | undefined;
  let finalVisualNotice: string | undefined;
  let finalEstimateNote: string | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  const resetIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => controller.abort(), CLIENT_AI_STREAM_IDLE_TIMEOUT_MS);
  };

  try {
    resetIdle();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      resetIdle();
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';

      for (const frame of frames) {
        const lines = frame.split('\n');
        let eventName = 'message';
        const dataLines: string[] = [];
        for (const line of lines) {
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trim());
          }
        }
        if (dataLines.length === 0) continue;
        let parsed: Record<string, unknown> | null = null;
        try {
          parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
        } catch {
          continue;
        }

        if (eventName === 'delta' && typeof parsed.text === 'string') {
          accumulated += parsed.text;
          onStreamDelta?.(accumulated);
        } else if (eventName === 'done') {
          if (typeof parsed.reply === 'string') finalReply = parsed.reply;
          if (typeof parsed.model === 'string') finalModel = parsed.model;
          if (Array.isArray(parsed.visuals)) {
            finalVisuals = parsed.visuals as AiVisualAttachment[];
          }
          if (typeof parsed.visualStatus === 'string') {
            finalVisualStatus = parsed.visualStatus as AiVisualStatus;
          }
          if (typeof parsed.visualNotice === 'string') {
            finalVisualNotice = parsed.visualNotice;
          }
          if (typeof parsed.isEstimateNote === 'string') finalEstimateNote = parsed.isEstimateNote;
        } else if (eventName === 'error') {
          const status = typeof parsed.status === 'number' ? parsed.status : 500;
          const errorCode =
            typeof parsed.errorCode === 'string' ? parsed.errorCode : 'AI_SERVER_ERROR';
          logDevWarn('NEXORA AI Chat stream error event', {
            status,
            errorCode,
            stage: parsed.stage,
            serverError: parsed.error,
          });
          return {
            ok: false,
            status,
            errorCode,
            errorMessage: formatAiErrorForUser({
              status,
              errorCode,
              isTimeout: errorCode === 'AI_TIMEOUT',
              language: lang,
            }),
            retryable: status >= 500 || status === 429 || status === 408,
          };
        }
      }
    }

    const reply = (finalReply || accumulated).trim();
    if (!reply) {
      return {
        ok: false,
        status: 502,
        errorCode: 'AI_UNAVAILABLE',
        errorMessage: formatAiErrorForUser({ status: 502, errorCode: 'AI_UNAVAILABLE', language: lang }),
        retryable: true,
      };
    }

    return {
      ok: true,
      reply,
      model: finalModel,
      ...(finalVisuals && finalVisuals.length > 0 ? { visuals: finalVisuals } : {}),
      ...(finalVisualStatus ? { visualStatus: finalVisualStatus } : {}),
      ...(finalVisualNotice ? { visualNotice: finalVisualNotice } : {}),
      isEstimateNote: finalEstimateNote,
    };
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    reader.releaseLock();
  }
}

export async function requestNexoraAiChat(params: {
  user: User;
  businessId?: string;
  message: string;
  language?: string | null;
  history: AiChatHistoryItem[];
  businessContext?: Record<string, unknown>;
  fallbackTimezone?: string | null;
  image?: AiUserImageAttachment | null;
  includeVisuals?: boolean;
  signal?: AbortSignal;
  onStreamDelta?: (partialText: string) => void;
}): Promise<AiChatResponseResult> {
  const lang = normalizeAiLanguage(params.language);

  if (isDeviceOffline()) {
    return {
      ok: false,
      status: 0,
      errorCode: 'NETWORK_OFFLINE',
      errorMessage: formatAiErrorForUser({ isNetworkOffline: true, language: lang }),
      retryable: true,
    };
  }

  const outboundHistory = params.history
    .slice(-10)
    .map((m) => ({
      role: m.role,
      text: String(m.text || '').trim().slice(0, 6000),
    }))
    .filter((m) => m.text.length > 0);

  const normalizedBusinessId = (params.businessId || '').trim();
  const trimmedMessage = params.message.trim().slice(0, 1800);
  const useStream = typeof params.onStreamDelta === 'function';
  const dedupKey = `${params.user.uid}:${normalizedBusinessId || 'global'}:${lang}:${useStream ? 's' : 'j'}:${trimmedMessage}:${outboundHistory.length}:${params.image ? params.image.data.slice(0, 24) : ''}`;
  if (!useStream) {
    const existingFlight = inFlightChatRequests.get(dedupKey);
    if (existingFlight) {
      return existingFlight;
    }
  }

  const localClock = detectClientLocalTime(params.fallbackTimezone);
  const requestPayload: Record<string, unknown> = {
    message: trimmedMessage,
    language: lang,
    history: outboundHistory,
    clientTimezone: localClock.timezone,
    clientHour: localClock.hour,
    clientLocalTime: localClock.localTime,
    includeVisuals: params.includeVisuals !== false,
    ...(useStream ? { stream: true } : {}),
  };
  if (params.image?.data) {
    requestPayload.image = {
      data: params.image.data,
      mimeType: params.image.mimeType,
      ...(params.image.name ? { name: params.image.name.slice(0, 140) } : {}),
    };
  }
  if (normalizedBusinessId) {
    requestPayload.businessId = normalizedBusinessId;
    if (params.businessContext) {
      requestPayload.businessContext = params.businessContext;
    }
  }

  const sendAttempt = async (forceRefreshToken: boolean): Promise<AiChatResponseResult | 'RETRY_AUTH'> => {
    let idToken: string;
    try {
      idToken = await params.user.getIdToken(forceRefreshToken);
    } catch (authErr) {
      logDevError('NEXORA AI Chat getIdToken failed', authErr);
      const offline = isDeviceOffline();
      return {
        ok: false,
        status: 401,
        errorCode: offline ? 'NETWORK_OFFLINE' : 'FIREBASE_AUTH_ERROR',
        errorMessage: formatAiErrorForUser({
          isNetworkOffline: offline,
          errorCode: offline ? 'NETWORK_OFFLINE' : 'FIREBASE_AUTH_ERROR',
          language: lang,
        }),
        retryable: true,
      };
    }

    const { res, controller, clear } = await fetchWithTimeout(
      '/api/ai/chat',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: useStream ? 'text/event-stream, application/json' : 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(requestPayload),
      },
      CLIENT_AI_TOTAL_TIMEOUT_MS,
    );
    const onExternalAbort = () => controller.abort();
    if (params.signal) {
      if (params.signal.aborted) {
        controller.abort();
      } else {
        params.signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      if (res.status === 401 && !forceRefreshToken) {
        return 'RETRY_AUTH';
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && contentType.includes('text/event-stream')) {
        return await consumeSseChatStream({
          res,
          controller,
          lang,
          onStreamDelta: params.onStreamDelta,
        });
      }

      const rawText = await res.text().catch(() => '');
      let payload: {
        reply?: string;
        model?: string;
        visuals?: AiVisualAttachment[];
        visualStatus?: AiVisualStatus;
        visualNotice?: string;
        isEstimateNote?: string;
        error?: string;
        errorCode?: string;
        stage?: string;
      } | null = null;
      if (rawText) {
        try {
          payload = JSON.parse(rawText) as {
            reply?: string;
            model?: string;
            visuals?: AiVisualAttachment[];
            visualStatus?: AiVisualStatus;
            visualNotice?: string;
            isEstimateNote?: string;
            error?: string;
            errorCode?: string;
            stage?: string;
          };
        } catch {
          payload = null;
        }
      }

      if (!res.ok || !payload?.reply) {
        const errorCode = classifyProxyHttpError(res, rawText, payload?.errorCode);
        logDevWarn('NEXORA AI Chat HTTP error', {
          status: res.status,
          errorCode,
          stage: payload?.stage,
          vercelError: res.headers.get('x-vercel-error') || undefined,
          contentType,
          serverError: payload?.error || rawText.slice(0, 140),
        });

        return {
          ok: false,
          status: res.status,
          errorCode,
          errorMessage: formatAiErrorForUser({
            status: res.status,
            errorCode,
            isTimeout: errorCode === 'AI_TIMEOUT',
            language: lang,
          }),
          retryable:
            res.status >= 500 ||
            res.status === 429 ||
            res.status === 408 ||
            errorCode === 'VERCEL_SERVER_ERROR',
        };
      }

      return {
        ok: true,
        reply: payload.reply,
        model: payload.model || 'gemini-4-hydrogen',
        ...(Array.isArray(payload.visuals) && payload.visuals.length > 0
          ? { visuals: payload.visuals }
          : {}),
        ...(payload.visualStatus ? { visualStatus: payload.visualStatus } : {}),
        ...(payload.visualNotice ? { visualNotice: payload.visualNotice } : {}),
        isEstimateNote: payload.isEstimateNote,
      };
    } finally {
      if (params.signal) {
        params.signal.removeEventListener('abort', onExternalAbort);
      }
      clear();
    }
  };

  const task = (async (): Promise<AiChatResponseResult> => {
    try {
      const first = await sendAttempt(false);
      if (first === 'RETRY_AUTH') {
        const second = await sendAttempt(true);
        if (second === 'RETRY_AUTH') {
          return {
            ok: false,
            status: 401,
            errorCode: 'AUTH_INVALID',
            errorMessage: formatAiErrorForUser({ status: 401, errorCode: 'AUTH_INVALID', language: lang }),
            retryable: false,
          };
        }
        return second;
      }
      return first;
    } catch (err) {
      const userAborted = Boolean(params.signal?.aborted);
      const isTimeout = !userAborted && err instanceof Error && err.name === 'AbortError';
      const offline = !userAborted && !isTimeout && isDeviceOffline();
      const errorCode = userAborted
        ? 'ABORTED'
        : isTimeout
          ? 'AI_TIMEOUT'
          : offline
            ? 'NETWORK_OFFLINE'
            : 'SERVER_UNREACHABLE';
      if (!userAborted) {
        logDevError('NEXORA AI Chat request exception', { errorCode, err });
      }
      return {
        ok: false,
        status: userAborted ? 499 : isTimeout ? 504 : 0,
        errorCode,
        errorMessage: userAborted
          ? ''
          : formatAiErrorForUser({
              isTimeout,
              isNetworkOffline: offline,
              errorCode,
              language: lang,
            }),
        retryable: !userAborted,
        aborted: userAborted,
      };
    } finally {
      if (!useStream) {
        inFlightChatRequests.delete(dedupKey);
      }
    }
  })();

  if (!useStream) {
    inFlightChatRequests.set(dedupKey, task);
  }
  return task;
}

export type AiAnalyzeResponseResult =
  | {
      ok: true;
      summary: string;
      model: string;
    }
  | {
      ok: false;
      status: number;
      errorCode: string;
      errorMessage: string;
    };

export async function requestNexoraAiAnalyze(params: {
  user: User;
  businessId: string;
  reportType: string;
  language?: string | null;
  prompt: string;
  businessContext: Record<string, unknown>;
}): Promise<AiAnalyzeResponseResult> {
  const lang = normalizeAiLanguage(params.language);

  if (isDeviceOffline()) {
    return {
      ok: false,
      status: 0,
      errorCode: 'NETWORK_OFFLINE',
      errorMessage: formatAiErrorForUser({ isNetworkOffline: true, language: lang }),
    };
  }

  const sendAttempt = async (forceRefreshToken: boolean): Promise<AiAnalyzeResponseResult | 'RETRY_AUTH'> => {
    let idToken: string;
    try {
      idToken = await params.user.getIdToken(forceRefreshToken);
    } catch (authErr) {
      logDevError('NEXORA AI Analyze getIdToken failed', authErr);
      const offline = isDeviceOffline();
      return {
        ok: false,
        status: 401,
        errorCode: offline ? 'NETWORK_OFFLINE' : 'FIREBASE_AUTH_ERROR',
        errorMessage: formatAiErrorForUser({
          isNetworkOffline: offline,
          errorCode: offline ? 'NETWORK_OFFLINE' : 'FIREBASE_AUTH_ERROR',
          language: lang,
        }),
      };
    }

    const { res, clear } = await fetchWithTimeout(
      '/api/ai/analyze',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          businessId: params.businessId,
          reportType: params.reportType,
          language: lang,
          prompt: params.prompt.slice(0, 900),
          businessContext: params.businessContext,
        }),
      },
      CLIENT_AI_TOTAL_TIMEOUT_MS,
    );

    try {
      if (res.status === 401 && !forceRefreshToken) {
        return 'RETRY_AUTH';
      }

      const rawText = await res.text().catch(() => '');
      let payload: {
        summary?: string;
        model?: string;
        error?: string;
        errorCode?: string;
      } | null = null;
      if (rawText) {
        try {
          payload = JSON.parse(rawText) as {
            summary?: string;
            model?: string;
            error?: string;
            errorCode?: string;
          };
        } catch {
          payload = null;
        }
      }

      if (!res.ok || !payload?.summary) {
        const errorCode = classifyProxyHttpError(res, rawText, payload?.errorCode);
        logDevWarn('NEXORA AI Analyze HTTP error', {
          status: res.status,
          errorCode,
          vercelError: res.headers.get('x-vercel-error') || undefined,
          serverError: payload?.error || rawText.slice(0, 140),
        });
        return {
          ok: false,
          status: res.status,
          errorCode,
          errorMessage: formatAiErrorForUser({
            status: res.status,
            errorCode,
            isTimeout: errorCode === 'AI_TIMEOUT',
            language: lang,
          }),
        };
      }

      return {
        ok: true,
        summary: payload.summary,
        model: payload.model || 'gemini-4-hydrogen',
      };
    } finally {
      clear();
    }
  };

  try {
    const first = await sendAttempt(false);
    if (first === 'RETRY_AUTH') {
      const second = await sendAttempt(true);
      if (second === 'RETRY_AUTH') {
        return {
          ok: false,
          status: 401,
          errorCode: 'AUTH_INVALID',
          errorMessage: formatAiErrorForUser({ status: 401, errorCode: 'AUTH_INVALID', language: lang }),
        };
      }
      return second;
    }
    return first;
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const offline = !isTimeout && isDeviceOffline();
    const errorCode = isTimeout
      ? 'AI_TIMEOUT'
      : offline
        ? 'NETWORK_OFFLINE'
        : 'SERVER_UNREACHABLE';
    logDevError('NEXORA AI Analyze request exception', { errorCode, err });
    return {
      ok: false,
      status: isTimeout ? 504 : 0,
      errorCode,
      errorMessage: formatAiErrorForUser({
        isTimeout,
        isNetworkOffline: offline,
        errorCode,
        language: lang,
      }),
    };
  }
}

/**
 * Compresses an uploaded image client-side so mobile photos stay fast and well
 * within the server multimodal payload budget.
 */
export async function compressAiChatImage(file: File): Promise<AiUserImageAttachment> {
  const allowed = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
  const sourceMime = allowed.has(file.type) ? file.type : 'image/jpeg';

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  // Skip canvas re-encoding for animated GIFs or already-small PNG/WebP
  if (sourceMime === 'image/gif' || (file.size <= 350_000 && allowed.has(sourceMime))) {
    const commaIdx = dataUrl.indexOf(',');
    const rawBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
    return {
      data: rawBase64,
      mimeType: sourceMime as AiUserImageAttachment['mimeType'],
      name: file.name.slice(0, 140),
      previewUrl: dataUrl,
    };
  }

  return await new Promise<AiUserImageAttachment>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxSide = 1280;
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;
        if (width > maxSide || height > maxSide) {
          const ratio = Math.min(maxSide / width, maxSide / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable for image compression.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressedUrl = canvas.toDataURL('image/jpeg', 0.82);
        const commaIdx = compressedUrl.indexOf(',');
        resolve({
          data: commaIdx >= 0 ? compressedUrl.slice(commaIdx + 1) : '',
          mimeType: 'image/jpeg',
          name: file.name.slice(0, 140),
          previewUrl: compressedUrl,
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Image compression failed.'));
      }
    };
    img.onerror = () => reject(new Error('Could not decode selected image.'));
    img.src = dataUrl;
  });
}

const FEEDBACK_STORAGE_PREFIX = 'nexora_ai_feedback_';

export function loadAiMessageFeedbackMap(userId?: string | null): Record<string, AiMessageFeedback> {
  if (!userId || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${FEEDBACK_STORAGE_PREFIX}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, AiMessageFeedback>)
      : {};
  } catch {
    return {};
  }
}

export function saveAiMessageFeedback(
  userId: string | null | undefined,
  messageId: string,
  feedback: AiMessageFeedback,
): void {
  if (!userId || !messageId || typeof window === 'undefined') return;
  try {
    const map = loadAiMessageFeedbackMap(userId);
    if (feedback === null) delete map[messageId];
    else map[messageId] = feedback;
    // Keep map compact (last 300 entries)
    const keys = Object.keys(map);
    if (keys.length > 300) {
      for (const oldKey of keys.slice(0, keys.length - 300)) {
        delete map[oldKey];
      }
    }
    window.localStorage.setItem(`${FEEDBACK_STORAGE_PREFIX}${userId}`, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function getDefaultImagePrompt(language?: string | null): string {
  const base = normalizeAiLanguage(language);
  if (base === 'sw') return 'Chambua picha hii na unieleze maelezo muhimu unayoona.';
  if (base === 'fr') return 'Analysez cette image et expliquez les détails importants que vous observez.';
  return 'Analyze this image and explain the key details you see.';
}

export type GrowthRadarAdvisorResult =
  | {
      ok: true;
      reply: string;
      model: string;
      advisoryOnly: boolean;
    }
  | {
      ok: false;
      status: number;
      errorCode: string;
      errorMessage: string;
      retryable: boolean;
    };

export async function requestGrowthRadarAdvisor(params: {
  user: User;
  businessId: string;
  question: string;
  language?: string | null;
  mode?: 'advisor' | 'morning_briefing' | 'evening_briefing';
  history?: AiChatHistoryItem[];
  radarContext?: Record<string, unknown>;
}): Promise<GrowthRadarAdvisorResult> {
  const lang = normalizeAiLanguage(params.language);

  if (isDeviceOffline()) {
    return {
      ok: false,
      status: 0,
      errorCode: 'NETWORK_OFFLINE',
      errorMessage: formatAiErrorForUser({ isNetworkOffline: true, language: lang }),
      retryable: true,
    };
  }

  const sendAttempt = async (forceRefresh: boolean): Promise<GrowthRadarAdvisorResult | 'RETRY_AUTH'> => {
    let idToken: string;
    try {
      idToken = await params.user.getIdToken(forceRefresh);
    } catch (authErr) {
      logDevError('Growth Radar getIdToken failed', authErr);
      const offline = isDeviceOffline();
      return {
        ok: false,
        status: 401,
        errorCode: offline ? 'NETWORK_OFFLINE' : 'FIREBASE_AUTH_ERROR',
        errorMessage: formatAiErrorForUser({
          isNetworkOffline: offline,
          errorCode: offline ? 'NETWORK_OFFLINE' : 'FIREBASE_AUTH_ERROR',
          language: lang,
        }),
        retryable: true,
      };
    }

    const { res, clear } = await fetchWithTimeout(
      '/api/ai/growth-radar',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          businessId: params.businessId,
          question: params.question.trim().slice(0, 1400),
          language: lang,
          mode: params.mode ?? 'advisor',
          history: (params.history ?? []).slice(-6).map((m) => ({
            role: m.role,
            text: String(m.text || '').slice(0, 4000),
          })),
          radarContext: params.radarContext ?? {},
        }),
      },
      CLIENT_AI_TOTAL_TIMEOUT_MS,
    );

    try {
      if (res.status === 401 && !forceRefresh) {
        return 'RETRY_AUTH';
      }

      const rawText = await res.text().catch(() => '');
      let payload: {
        ok?: boolean;
        reply?: string;
        model?: string;
        advisoryOnly?: boolean;
        error?: string;
        errorCode?: string;
      } | null = null;
      if (rawText) {
        try {
          payload = JSON.parse(rawText) as {
            ok?: boolean;
            reply?: string;
            model?: string;
            advisoryOnly?: boolean;
            error?: string;
            errorCode?: string;
          };
        } catch {
          payload = null;
        }
      }

      if (!res.ok || !payload?.reply) {
        const errorCode = classifyProxyHttpError(res, rawText, payload?.errorCode);
        return {
          ok: false,
          status: res.status,
          errorCode,
          errorMessage:
            payload?.error && payload.error.trim().length > 0 && payload.errorCode === 'AI_NOT_CONFIGURED'
              ? formatAiErrorForUser({ status: res.status, errorCode, language: lang })
              : formatAiErrorForUser({
                  status: res.status,
                  errorCode,
                  isTimeout: errorCode === 'AI_TIMEOUT',
                  language: lang,
                }),
          retryable: res.status >= 500 || res.status === 429 || res.status === 408,
        };
      }

      return {
        ok: true,
        reply: payload.reply,
        model: payload.model || 'gemini-4-hydrogen',
        advisoryOnly: payload.advisoryOnly !== false,
      };
    } finally {
      clear();
    }
  };

  try {
    const first = await sendAttempt(false);
    if (first === 'RETRY_AUTH') {
      const second = await sendAttempt(true);
      if (second === 'RETRY_AUTH') {
        return {
          ok: false,
          status: 401,
          errorCode: 'AUTH_INVALID',
          errorMessage: formatAiErrorForUser({ status: 401, errorCode: 'AUTH_INVALID', language: lang }),
          retryable: false,
        };
      }
      return second;
    }
    return first;
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const offline = !isTimeout && isDeviceOffline();
    const errorCode = isTimeout ? 'AI_TIMEOUT' : offline ? 'NETWORK_OFFLINE' : 'SERVER_UNREACHABLE';
    return {
      ok: false,
      status: isTimeout ? 504 : 0,
      errorCode,
      errorMessage: formatAiErrorForUser({
        isTimeout,
        isNetworkOffline: offline,
        errorCode,
        language: lang,
      }),
      retryable: true,
    };
  }
}


