import type { User } from 'firebase/auth';
import { logDevError, logDevWarn } from './friendlyError';

export type AiSupportedLanguage = 'en' | 'sw' | 'fr';

export function normalizeAiLanguage(lang?: string | null): AiSupportedLanguage {
  const lower = (lang || '').trim().toLowerCase();
  if (lower.startsWith('sw')) return 'sw';
  if (lower.startsWith('fr')) return 'fr';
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
      isEstimateNote?: string;
    }
  | {
      ok: false;
      status: number;
      errorCode: string;
      errorMessage: string;
      retryable: boolean;
    };

export function formatAiErrorForUser(params: {
  status?: number;
  errorCode?: string;
  isNetworkOffline?: boolean;
  isTimeout?: boolean;
  language?: string | null;
}): string {
  const lang = normalizeAiLanguage(params.language);
  const code = (params.errorCode || '').toUpperCase();
  const status = params.status || 0;

  if (params.isNetworkOffline) {
    if (lang === 'sw') {
      return 'Hakuna muunganisho wa intaneti au seva haikufikiwa. Tafadhali kagua intaneti yako kisha ujaribu tena.';
    }
    if (lang === 'fr') {
      return 'Impossible de joindre le service IA en raison d’un problème de connexion Internet ou réseau. Vérifiez votre connexion et réessayez.';
    }
    return 'Unable to reach the AI service due to a network or internet connection issue. Please check your connection and try again.';
  }

  if (params.isTimeout || status === 504 || status === 408 || code === 'AI_TIMEOUT') {
    if (lang === 'sw') {
      return 'Muda wa kusubiri jibu la AI umeisha. Tafadhali jaribu kutuma swali lako tena.';
    }
    if (lang === 'fr') {
      return 'La requête IA a expiré en attente de réponse. Veuillez renvoyer votre question.';
    }
    return 'The AI request timed out while waiting for a response. Please try sending your question again.';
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
      return 'Kikomo cha matumizi ya AI kwa muda kimefikiwa. Tafadhali subiri sekunde chache kisha ujaribu tena.';
    }
    if (lang === 'fr') {
      return 'La limite temporaire de requêtes IA ou de quota est atteinte. Patientez quelques instants puis réessayez.';
    }
    return 'AI request limit or usage quota was reached temporarily. Please wait a few seconds and try again.';
  }

  if (
    status === 403 ||
    code === 'AI_AUTH_INVALID' ||
    code === 'AI_PERMISSION_DENIED' ||
    code === 'AI_MODEL_NOT_FOUND'
  ) {
    if (lang === 'sw') {
      return 'Huduma ya AI imeshindwa kuthibitishwa kwa sasa. Tafadhali jaribu tena baadaye au wasiliana na msimamizi.';
    }
    if (lang === 'fr') {
      return 'Le service IA n’a pas pu s’authentifier pour le moment. Réessayez plus tard ou contactez l’administrateur.';
    }
    return 'The AI provider could not authorize this request right now. Please try again later or contact support.';
  }

  if (status === 503 || status === 502 || code === 'AI_UNAVAILABLE' || code === 'AI_NOT_CONFIGURED') {
    if (lang === 'sw') {
      return 'Mtoa huduma wa AI ana msongamano wa maombi au hayupo hewani kwa sasa. Tafadhali jaribu tena baada ya muda mfupi.';
    }
    if (lang === 'fr') {
      return 'Le service IA est temporairement surchargé ou indisponible. Veuillez réessayer dans un instant.';
    }
    return 'The AI provider is temporarily experiencing high demand or is unavailable. Please try again shortly.';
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

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit,
  timeoutMs = 40_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

const inFlightChatRequests = new Map<string, Promise<AiChatResponseResult>>();

export async function requestNexoraAiChat(params: {
  user: User;
  businessId?: string;
  message: string;
  language?: string | null;
  history: AiChatHistoryItem[];
  businessContext?: Record<string, unknown>;
}): Promise<AiChatResponseResult> {
  const lang = normalizeAiLanguage(params.language);

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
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
  const dedupKey = `${params.user.uid}:${normalizedBusinessId || 'global'}:${lang}:${trimmedMessage}:${outboundHistory.length}`;
  const existingFlight = inFlightChatRequests.get(dedupKey);
  if (existingFlight) {
    return existingFlight;
  }

  const requestPayload: Record<string, unknown> = {
    message: trimmedMessage,
    language: lang,
    history: outboundHistory,
  };
  if (normalizedBusinessId) {
    requestPayload.businessId = normalizedBusinessId;
    if (params.businessContext) {
      requestPayload.businessContext = params.businessContext;
    }
  }

  const sendAttempt = async (forceRefreshToken: boolean) => {
    const idToken = await params.user.getIdToken(forceRefreshToken);
    const res = await fetchWithTimeout(
      '/api/ai/chat',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(requestPayload),
      },
      40_000,
    );
    const rawText = await res.text().catch(() => '');
    let payload: {
      reply?: string;
      model?: string;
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
          isEstimateNote?: string;
          error?: string;
          errorCode?: string;
          stage?: string;
        };
      } catch {
        payload = null;
      }
    }
    return { res, payload, rawText };
  };

  const task = (async (): Promise<AiChatResponseResult> => {
    try {
      let { res, payload, rawText } = await sendAttempt(false);

      // Automatically refresh Firebase ID token once if rejected with 401
      if (res.status === 401) {
        ({ res, payload, rawText } = await sendAttempt(true));
      }

      if (!res.ok || !payload?.reply) {
        const lowerRaw = rawText.toLowerCase();
        const isProxyTimeout =
          res.status === 504 ||
          res.status === 408 ||
          (!payload && /function_invocation_timeout|gateway time-?out|timed out/i.test(lowerRaw));
        const isProxyUnavailable =
          res.status === 503 ||
          res.status === 502 ||
          (!payload &&
            res.status >= 500 &&
            (!rawText.trim() || rawText.trim().startsWith('<') || /bad gateway|unavailable/i.test(lowerRaw)));

        const errorCode =
          payload?.errorCode ||
          (res.status === 429
            ? 'AI_RATE_LIMIT'
            : isProxyTimeout
              ? 'AI_TIMEOUT'
              : isProxyUnavailable
                ? 'AI_UNAVAILABLE'
                : res.status === 401
                  ? 'AUTH_INVALID'
                  : res.status === 413 || res.status === 400
                    ? 'AI_INVALID_REQUEST'
                    : 'AI_SERVER_ERROR');

        logDevWarn('NEXORA AI Chat HTTP error', {
          status: res.status,
          errorCode,
          stage: payload?.stage,
          contentType: res.headers.get('content-type') || '',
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
          retryable: res.status >= 500 || res.status === 429 || res.status === 408,
        };
      }

      return {
        ok: true,
        reply: payload.reply,
        model: payload.model || 'gemini-4-hydrogen',
        isEstimateNote: payload.isEstimateNote,
      };
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      logDevError('NEXORA AI Chat request exception', err);
      return {
        ok: false,
        status: isTimeout ? 504 : 0,
        errorCode: isTimeout ? 'AI_TIMEOUT' : 'NETWORK_OFFLINE',
        errorMessage: formatAiErrorForUser({
          isTimeout,
          isNetworkOffline: !isTimeout,
          language: lang,
        }),
        retryable: true,
      };
    } finally {
      inFlightChatRequests.delete(dedupKey);
    }
  })();

  inFlightChatRequests.set(dedupKey, task);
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

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      status: 0,
      errorCode: 'NETWORK_OFFLINE',
      errorMessage: formatAiErrorForUser({ isNetworkOffline: true, language: lang }),
    };
  }

  const sendAttempt = async (forceRefreshToken: boolean) => {
    const idToken = await params.user.getIdToken(forceRefreshToken);
    const res = await fetchWithTimeout(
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
      40_000,
    );
    const payload = (await res.json().catch(() => null)) as {
      summary?: string;
      model?: string;
      error?: string;
      errorCode?: string;
    } | null;
    return { res, payload };
  };

  try {
    let { res, payload } = await sendAttempt(false);
    if (res.status === 401) {
      ({ res, payload } = await sendAttempt(true));
    }

    if (!res.ok || !payload?.summary) {
      const errorCode = payload?.errorCode || 'AI_SERVER_ERROR';
      logDevWarn('NEXORA AI Analyze HTTP error', {
        status: res.status,
        errorCode,
        serverError: payload?.error,
      });
      return {
        ok: false,
        status: res.status,
        errorCode,
        errorMessage: formatAiErrorForUser({
          status: res.status,
          errorCode,
          language: lang,
        }),
      };
    }

    return {
      ok: true,
      summary: payload.summary,
      model: payload.model || 'gemini-4-hydrogen',
    };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    logDevError('NEXORA AI Analyze request exception', err);
    return {
      ok: false,
      status: isTimeout ? 504 : 0,
      errorCode: isTimeout ? 'AI_TIMEOUT' : 'NETWORK_OFFLINE',
      errorMessage: formatAiErrorForUser({
        isTimeout,
        isNetworkOffline: !isTimeout,
        language: lang,
      }),
    };
  }
}
