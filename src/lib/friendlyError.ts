export type FriendlyErrorKind =
  | 'permission_denied'
  | 'auth_required'
  | 'not_found'
  | 'network'
  | 'general';

export interface FriendlyErrorOptions {
  language?: string;
  context?: 'report' | 'general' | 'auth';
  operation?: 'read' | 'write';
  fallback?: string;
  allowCleanValidationMessage?: boolean;
}

export function isDevLoggingEnabled(): boolean {
  try {
    const metaEnv = (import.meta as { env?: { DEV?: boolean } }).env;
    if (metaEnv && typeof metaEnv.DEV === 'boolean') {
      return metaEnv.DEV;
    }
  } catch {
    // Ignore in non-Vite environments
  }
  return false;
}

export function logDevWarn(scope: string, error: unknown): void {
  if (!isDevLoggingEnabled()) return;
  console.warn(`[NEXORA DEV] ${scope}:`, error);
}

export function logDevError(scope: string, error: unknown): void {
  if (!isDevLoggingEnabled()) return;
  console.error(`[NEXORA DEV] ${scope}:`, error);
}

function resolveActiveLanguage(explicit?: string): string {
  if (explicit && typeof explicit === 'string') {
    return explicit.toLowerCase();
  }
  if (typeof document !== 'undefined' && document.documentElement?.lang) {
    return document.documentElement.lang.toLowerCase();
  }
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem('nexora_lang');
      if (saved) return saved.toLowerCase();
    } catch {
      // Ignore storage access restrictions
    }
  }
  return 'sw';
}

function extractRawErrorDetails(error: unknown): {
  code: string;
  rawMessage: string;
  parsedInnerError: string;
} {
  let code = '';
  if (error && typeof error === 'object' && 'code' in error) {
    const c = (error as { code?: unknown }).code;
    if (typeof c === 'string') code = c.toLowerCase();
  }

  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';

  let parsedInnerError = '';
  const trimmed = rawMessage.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: unknown; code?: unknown };
      if (typeof parsed.error === 'string') {
        parsedInnerError = parsed.error;
      }
      if (!code && typeof parsed.code === 'string') {
        code = parsed.code.toLowerCase();
      }
    } catch {
      // Not valid JSON
    }
  }

  return { code, rawMessage, parsedInnerError };
}

export function containsSensitiveOrTechnicalDetails(text: string): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (!trimmed) return false;

  if (trimmed.startsWith('{') || trimmed.includes('"authInfo"') || trimmed.includes('"operationType"')) {
    return true;
  }

  const technicalPattern =
    /(firebase|firestore|firebaseerror|permission[-_\s]?denied|insufficient permissions|missing or insufficient|unauthenticated|operationtype|authinfo|userid|providerinfo|daily_business_reports\/|notification_preferences\/|business_notifications\/|fcm_tokens\/|businesses\/|users\/|projects\/|databases\/|documents\/|auth\/[a-z-]+|typeerror|referenceerror|syntaxerror|rangeerror|cannot read propert|cannot set propert|undefined is not|null is not|failed to fetch|networkerror|network request failed|grpc|quota|deadline-exceeded|failed-precondition|already-exists|resource-exhausted|\bat\s+[a-zA-Z0-9_$.]+\s*\()/i;
  if (technicalPattern.test(trimmed)) {
    return true;
  }

  // Email address or likely Firebase UID tokens
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(trimmed)) {
    return true;
  }
  if (/\b(uid|user_id|ownerid|businessid|token)\s*[:=]/i.test(trimmed)) {
    return true;
  }

  return false;
}

export function classifyErrorKind(error: unknown): FriendlyErrorKind {
  const { code, rawMessage, parsedInnerError } = extractRawErrorDetails(error);
  const combined = `${code} ${parsedInnerError} ${rawMessage}`.toLowerCase();

  if (
    code.includes('permission-denied') ||
    code.includes('permission_denied') ||
    code === 'auth/insufficient-permission' ||
    combined.includes('missing or insufficient permissions') ||
    combined.includes('insufficient permissions') ||
    combined.includes('permission denied')
  ) {
    return 'permission_denied';
  }

  if (
    code.includes('unauthenticated') ||
    code === 'auth/user-token-expired' ||
    code === 'auth/requires-recent-login' ||
    code === 'auth/invalid-user-token' ||
    code === 'auth/no-current-user' ||
    combined.includes('unauthenticated') ||
    combined.includes('not signed in') ||
    combined.includes('verify your email') ||
    combined.includes('email not verified') ||
    combined.includes('session expired')
  ) {
    return 'auth_required';
  }

  if (
    code.includes('not-found') ||
    code.includes('not_found') ||
    combined.includes('no document to update') ||
    combined.includes('not found')
  ) {
    return 'not_found';
  }

  if (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code === 'auth/network-request-failed' ||
    combined.includes('client is offline') ||
    combined.includes('network') ||
    combined.includes('failed to fetch')
  ) {
    return 'network';
  }

  return 'general';
}

export function getFriendlyErrorMessage(
  error: unknown,
  options: FriendlyErrorOptions = {},
): string {
  const lang = resolveActiveLanguage(options.language);
  const isSw = lang.startsWith('sw');
  const kind = classifyErrorKind(error);
  const { rawMessage } = extractRawErrorDetails(error);

  if (kind === 'permission_denied') {
    if (options.operation === 'write') {
      return isSw
        ? 'Huna ruhusa ya kuhifadhi au kubadilisha taarifa hizi.'
        : 'You do not have permission to save or update this information.';
    }
    return isSw
      ? 'Huna ruhusa ya kuona taarifa hizi.'
      : 'You do not have permission to view this information.';
  }

  if (kind === 'auth_required') {
    return isSw
      ? 'Tafadhali ingia tena kwenye akaunti yako.'
      : 'Please sign in again to your account.';
  }

  if (kind === 'not_found') {
    if (options.context === 'report') {
      return isSw
        ? 'Hakuna ripoti iliyopatikana kwa tarehe hii.'
        : 'No report was found for this date.';
    }
    return isSw
      ? 'Taarifa iliyoombwa haikupatikana.'
      : 'The requested information could not be found.';
  }

  if (
    options.allowCleanValidationMessage &&
    rawMessage &&
    rawMessage.trim().length > 0 &&
    rawMessage.trim().length <= 200 &&
    !containsSensitiveOrTechnicalDetails(rawMessage)
  ) {
    return rawMessage.trim();
  }

  if (options.fallback && !containsSensitiveOrTechnicalDetails(options.fallback)) {
    return options.fallback;
  }

  return isSw
    ? 'Tatizo la kupata taarifa. Jaribu tena.'
    : 'Unable to load or save information. Please try again.';
}

export function getFriendlyAuthErrorMessage(
  error: unknown,
  language?: string,
): { code?: string; message: string } {
  const lang = resolveActiveLanguage(language);
  const isSw = lang.startsWith('sw');
  const { code } = extractRawErrorDetails(error);

  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-login-credentials'
  ) {
    return {
      code,
      message: isSw
        ? 'Barua pepe au nenosiri si sahihi. Tafadhali hakikisha na ujaribu tena.'
        : 'Incorrect email or password. Please check your details and try again.',
    };
  }

  if (code === 'auth/invalid-email') {
    return {
      code,
      message: isSw
        ? 'Tafadhali weka anwani sahihi ya barua pepe.'
        : 'Please enter a valid email address.',
    };
  }

  if (code === 'auth/email-already-in-use') {
    return {
      code,
      message: isSw
        ? 'Akaunti yenye barua pepe hii tayari ipo. Tafadhali ingia.'
        : 'An account with this email already exists. Please sign in instead.',
    };
  }

  if (code === 'auth/weak-password') {
    return {
      code,
      message: isSw
        ? 'Nenosiri lazima liwe na angalau herufi 6.'
        : 'Password must be at least 6 characters long.',
    };
  }

  if (code === 'auth/too-many-requests') {
    return {
      code,
      message: isSw
        ? 'Majaribio mengi yamefanyika. Tafadhali subiri dakika chache kisha ujaribu tena.'
        : 'Too many attempts. Please wait a minute and try again.',
    };
  }

  if (code === 'auth/user-disabled') {
    return {
      code,
      message: isSw
        ? 'Akaunti hii imezimwa kwa muda. Wasiliana na msimamizi.'
        : 'This account has been disabled. Please contact support.',
    };
  }

  if (code === 'auth/popup-closed-by-user') {
    return {
      code,
      message: isSw
        ? 'Dirisha la kuingia lilifungwa kabla ya kukamilika.'
        : 'Sign-in window was closed before completing.',
    };
  }

  if (code === 'auth/account-exists-with-different-credential') {
    return {
      code,
      message: isSw
        ? 'Akaunti ya barua pepe hii tayari inatumia njia nyingine ya kuingia.'
        : 'An account already exists for this email using another sign-in method.',
    };
  }

  if (code === 'auth/unauthorized-domain') {
    return {
      code,
      message: isSw
        ? 'Huduma ya kuingia haijaidhinishwa kwa anwani hii ya tovuti.'
        : 'Sign-in is not currently authorized for this site address.',
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      code,
      message: isSw
        ? 'Tatizo la mtandao. Hakikisha intaneti yako na ujaribu tena.'
        : 'Network error. Please check your internet connection and try again.',
    };
  }

  if (code === 'auth/user-token-expired' || code === 'auth/requires-recent-login') {
    return {
      code,
      message: isSw
        ? 'Tafadhali ingia tena kwenye akaunti yako.'
        : 'Please sign in again to your account.',
    };
  }

  return {
    code: code || undefined,
    message: getFriendlyErrorMessage(error, { language: lang, context: 'auth' }),
  };
}
