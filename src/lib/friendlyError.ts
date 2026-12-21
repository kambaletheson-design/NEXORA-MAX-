export type FriendlyErrorKind =
  | 'permission_denied'
  | 'auth_required'
  | 'not_found'
  | 'network'
  | 'storage_config'
  | 'storage_config_mismatch'
  | 'storage_size'
  | 'storage_type'
  | 'storage_canceled'
  | 'general';

export interface FriendlyErrorOptions {
  language?: string;
  context?: 'report' | 'general' | 'auth' | 'storage';
  operation?: 'read' | 'write';
  fallback?: string;
  allowCleanValidationMessage?: boolean;
}

export function isDevLoggingEnabled(): boolean {
  try {
    return Boolean(import.meta.env.DEV);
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
  return 'en';
}

function extractRawErrorDetails(error: unknown): {
  code: string;
  rawMessage: string;
  parsedInnerError: string;
  serverResponse: string;
  parsedOperationType: string;
  parsedEmailVerified: boolean | null;
} {
  let code = '';
  if (error && typeof error === 'object' && 'code' in error) {
    const c = (error as { code?: unknown }).code;
    if (typeof c === 'string') code = c.toLowerCase();
  }

  let serverResponse = '';
  if (error && typeof error === 'object') {
    const customData = (error as { customData?: { serverResponse?: unknown } }).customData;
    if (customData && typeof customData.serverResponse === 'string') {
      serverResponse = customData.serverResponse;
    } else if ('serverResponse' in error && typeof (error as { serverResponse?: unknown }).serverResponse === 'string') {
      serverResponse = (error as { serverResponse: string }).serverResponse;
    }
  }

  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';

  let parsedInnerError = '';
  let parsedOperationType = '';
  let parsedEmailVerified: boolean | null = null;
  const trimmed = rawMessage.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: unknown;
        code?: unknown;
        operationType?: unknown;
        authInfo?: { emailVerified?: unknown; userId?: unknown };
      };
      if (typeof parsed.error === 'string') {
        parsedInnerError = parsed.error;
      }
      if (!code && typeof parsed.code === 'string') {
        code = parsed.code.toLowerCase();
      }
      if (typeof parsed.operationType === 'string') {
        parsedOperationType = parsed.operationType.toLowerCase();
      }
      if (parsed.authInfo && typeof parsed.authInfo.emailVerified === 'boolean') {
        parsedEmailVerified = parsed.authInfo.emailVerified;
      }
    } catch {
      // Not valid JSON
    }
  }

  return {
    code,
    rawMessage,
    parsedInnerError,
    serverResponse,
    parsedOperationType,
    parsedEmailVerified,
  };
}

export function containsSensitiveOrTechnicalDetails(text: string): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (!trimmed) return false;

  if (trimmed.startsWith('{') || trimmed.includes('"authInfo"') || trimmed.includes('"operationType"')) {
    return true;
  }

  const technicalPattern =
    /(firebase|firestore|firebaseerror|firebasestorage|storage\/[a-z-]+|permission[-_\s]?denied|insufficient permissions|missing or insufficient|unauthenticated|operationtype|authinfo|userid|providerinfo|daily_business_reports\/|notification_preferences\/|business_notifications\/|fcm_tokens\/|businesses\/|users\/|projects\/|databases\/|documents\/|auth\/[a-z-]+|typeerror|referenceerror|syntaxerror|rangeerror|cannot read propert|cannot set propert|undefined is not|null is not|failed to fetch|networkerror|network request failed|grpc|quota|deadline-exceeded|failed-precondition|already-exists|resource-exhausted|\bat\s+[a-zA-Z0-9_$.]+\s*\()/i;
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
  const { code, rawMessage, parsedInnerError, serverResponse } = extractRawErrorDetails(error);
  const combined = `${code} ${parsedInnerError} ${rawMessage} ${serverResponse}`.toLowerCase();

  if (
    code === 'storage/canceled' ||
    (error instanceof Error && error.name === 'AbortError')
  ) {
    return 'storage_canceled';
  }

  if (
    code === 'storage/app-not-authorized' ||
    code === 'storage/project-not-found' ||
    code === 'storage/no-default-bucket' ||
    code === 'media/cloudinary-credentials-invalid' ||
    combined.includes('storage bucket is not configured') ||
    combined.includes('invalid signature') ||
    combined.includes('unknown api key')
  ) {
    return 'storage_config_mismatch';
  }

  if (
    code === 'storage/bucket-not-found' ||
    code === 'media/service-not-configured' ||
    code === 'media_service_not_configured' ||
    combined.includes('specified bucket does not exist') ||
    combined.includes('central media upload service is not configured') ||
    combined.includes('has not been configured on the server') ||
    combined.includes('media_service_not_configured') ||
    (code === 'storage/unknown' &&
      (combined.includes('"code": 404') || combined.includes('404') || combined.includes('not found')))
  ) {
    return 'storage_config';
  }

  if (
    code === 'storage/quota-exceeded' ||
    combined.includes('exceeds') ||
    combined.includes('too large') ||
    combined.includes('maximum is')
  ) {
    return 'storage_size';
  }

  if (
    code === 'storage/invalid-argument' ||
    combined.includes('unsupported') ||
    combined.includes('only jpeg') ||
    combined.includes('only mp4')
  ) {
    return 'storage_type';
  }

  if (
    code.includes('permission-denied') ||
    code.includes('permission_denied') ||
    code === 'storage/unauthorized' ||
    code === 'auth/insufficient-permission' ||
    code === 'auth/email-not-verified' ||
    combined.includes('missing or insufficient permissions') ||
    combined.includes('insufficient permissions') ||
    combined.includes('permission denied') ||
    combined.includes('verify your email') ||
    combined.includes('email not verified')
  ) {
    return 'permission_denied';
  }

  if (
    code.includes('unauthenticated') ||
    code === 'storage/unauthenticated' ||
    code === 'auth/user-token-expired' ||
    code === 'auth/requires-recent-login' ||
    code === 'auth/invalid-user-token' ||
    code === 'auth/no-current-user' ||
    combined.includes('unauthenticated') ||
    combined.includes('not signed in') ||
    combined.includes('session expired')
  ) {
    return 'auth_required';
  }

  if (code === 'media/api-endpoint-unavailable') {
    return 'network';
  }

  if (
    code.includes('not-found') ||
    code.includes('not_found') ||
    code === 'storage/object-not-found' ||
    combined.includes('no document to update') ||
    combined.includes('not found')
  ) {
    return 'not_found';
  }

  if (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code === 'auth/network-request-failed' ||
    code === 'storage/retry-limit-exceeded' ||
    code === 'storage/invalid-checksum' ||
    code === 'storage/server-file-wrong-size' ||
    combined.includes('client is offline') ||
    combined.includes('network') ||
    combined.includes('failed to fetch') ||
    combined.includes('timed out')
  ) {
    return 'network';
  }

  return 'general';
}

export function getFriendlyStorageErrorMessage(
  error: unknown,
  language?: string,
): string {
  const lang = resolveActiveLanguage(language);
  const isSw = lang.startsWith('sw');
  const isFr = lang.startsWith('fr');
  const { code, rawMessage } = extractRawErrorDetails(error);
  const kind = classifyErrorKind(error);

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return isSw
      ? 'Hakuna muunganisho wa intaneti. Washa intaneti kisha ujaribu kupakia tena.'
      : isFr
        ? 'Pas de connexion Internet. Reconnectez-vous puis réessayez.'
        : 'No internet connection. Please reconnect and try uploading again.';
  }

  if (kind === 'storage_config_mismatch') {
    return isSw
      ? 'Mpangilio wa huduma ya kuhifadhi picha na video haujakamilishwa ipasavyo kwenye seva. Tafadhali hakikisha taarifa za Cloudinary.'
      : isFr
        ? 'La configuration du service média cloud est incomplète sur le serveur. Vérifiez la configuration Cloudinary.'
        : 'Central media upload configuration is incomplete on the server. Verify the server Cloudinary environment variables.';
  }

  if (kind === 'storage_config') {
    return isSw
      ? 'Huduma ya kuhifadhi picha na video (Cloudinary) haijasanidiwa bado kwenye seva. Tafadhali weka taarifa za Cloudinary kwenye mipangilio ya seva kisha ujaribu tena.'
      : isFr
        ? "Le service central de stockage des médias (Cloudinary) n'est pas encore configuré sur le serveur. Veuillez configurer les identifiants Cloudinary côté serveur puis réessayer."
        : 'Central media storage (Cloudinary) is not configured on the server yet. Please configure the Cloudinary server environment variables and try again.';
  }

  if (kind === 'permission_denied' || code === 'auth/email-not-verified') {
    if (code === 'auth/email-not-verified' || rawMessage.toLowerCase().includes('verify your email')) {
      return isSw
        ? 'Tafadhali thibitisha barua pepe yako kwanza kabla ya kupakia picha au video.'
        : isFr
          ? 'Veuillez vérifier votre adresse e-mail avant de téléverser des médias.'
          : 'Please verify your email address before uploading media.';
    }
    return isSw
      ? 'Huna ruhusa ya kupakia faili hili. Hakikisha umeingia na akaunti sahihi.'
      : isFr
        ? "Permission refusée pour téléverser ce fichier."
        : 'Permission denied while uploading this file. Please confirm your account permissions.';
  }

  if (kind === 'auth_required') {
    return isSw
      ? 'Kipindi chako kimeisha. Tafadhali ingia tena kisha ujaribu kupakia.'
      : isFr
        ? 'Session expirée. Veuillez vous reconnecter puis réessayer.'
        : 'Your session expired. Please sign in again before uploading.';
  }

  if (kind === 'storage_size') {
    return isSw
      ? 'Faili ni kubwa mno. Tafadhali chagua faili dogo au lipunguze ukubwa kabla ya kupakia.'
      : isFr
        ? 'Fichier trop volumineux. Choisissez un fichier plus léger.'
        : 'File is too large to upload. Please select a smaller file or shorter clip.';
  }

  if (kind === 'storage_type') {
    return isSw
      ? 'Aina hii ya faili haiungwi mkono. Tumia JPG, PNG, WebP, MP4, WebM au nyaraka zinazoruhusiwa.'
      : isFr
        ? 'Format de fichier non pris en charge.'
        : 'Unsupported file type. Please use JPG, PNG, WebP, MP4, WebM, or a supported document.';
  }

  if (kind === 'storage_canceled') {
    return isSw
      ? 'Upakiaji umesitishwa.'
      : isFr
        ? 'Téléversement annulé.'
        : 'Upload was cancelled.';
  }

  if (
    kind === 'network' ||
    code === 'storage/unknown' ||
    code === 'storage/invalid-checksum' ||
    code === 'storage/server-file-wrong-size'
  ) {
    return isSw
      ? 'Upakiaji umekatizwa au mtandao umesuasua. Hakikisha intaneti yako ipo imara kisha ubofye Jaribu Tena.'
      : isFr
        ? 'Téléversement interrompu. Vérifiez votre connexion Internet et réessayez.'
        : 'Upload was interrupted or failed to reach Storage. Check your connection and try again.';
  }

  if (
    rawMessage &&
    rawMessage.trim().length > 0 &&
    rawMessage.trim().length <= 180 &&
    !containsSensitiveOrTechnicalDetails(rawMessage)
  ) {
    return rawMessage.trim();
  }

  return isSw
    ? 'Imeshindikana kupakia faili. Tafadhali jaribu tena.'
    : isFr
      ? 'Échec du téléversement du fichier. Veuillez réessayer.'
      : 'Could not upload file. Please try again.';
}

export function getFriendlyErrorMessage(
  error: unknown,
  options: FriendlyErrorOptions = {},
): string {
  const lang = resolveActiveLanguage(options.language);
  const isSw = lang.startsWith('sw');
  const isFr = lang.startsWith('fr');
  const { code, rawMessage, parsedOperationType, parsedEmailVerified } =
    extractRawErrorDetails(error);

  if (options.context === 'storage' || code.startsWith('storage/') || code === 'auth/email-not-verified') {
    return getFriendlyStorageErrorMessage(error, lang);
  }

  const kind = classifyErrorKind(error);

  if (
    kind === 'storage_config' ||
    kind === 'storage_config_mismatch' ||
    kind === 'storage_size' ||
    kind === 'storage_type' ||
    kind === 'storage_canceled'
  ) {
    return getFriendlyStorageErrorMessage(error, lang);
  }

  if (kind === 'permission_denied') {
    if (parsedEmailVerified === false) {
      return isSw
        ? 'Tafadhali thibitisha barua pepe yako kwanza ili uweze kuhifadhi au kubadilisha taarifa hizi.'
        : isFr
          ? 'Veuillez vérifier votre adresse e-mail avant d’enregistrer ou de modifier ces informations.'
          : 'Please verify your email address before saving or updating this information.';
    }
    const isWriteOp =
      options.operation === 'write' ||
      parsedOperationType === 'create' ||
      parsedOperationType === 'update' ||
      parsedOperationType === 'delete';
    if (isWriteOp) {
      return isSw
        ? 'Huna ruhusa ya kuhifadhi au kubadilisha taarifa hizi.'
        : isFr
          ? 'Vous n’avez pas l’autorisation d’enregistrer ou de modifier ces informations.'
          : 'You do not have permission to save or update this information.';
    }
    return isSw
      ? 'Huna ruhusa ya kuona taarifa hizi.'
      : isFr
        ? 'Vous n’avez pas l’autorisation de consulter ces informations.'
        : 'You do not have permission to view this information.';
  }

  if (kind === 'auth_required') {
    return isSw
      ? 'Tafadhali ingia tena kwenye akaunti yako.'
      : isFr
        ? 'Veuillez vous reconnecter à votre compte.'
        : 'Please sign in again to your account.';
  }

  if (kind === 'not_found') {
    if (options.context === 'report') {
      return isSw
        ? 'Hakuna ripoti iliyopatikana kwa tarehe hii.'
        : isFr
          ? 'Aucun rapport trouvé pour cette date.'
          : 'No report was found for this date.';
    }
    return isSw
      ? 'Taarifa iliyoombwa haikupatikana.'
      : isFr
        ? 'Les informations demandées sont introuvables.'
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
    : isFr
      ? 'Impossible de charger ou d’enregistrer les informations. Veuillez réessayer.'
      : 'Unable to load or save information. Please try again.';
}

export function getFriendlyAuthErrorMessage(
  error: unknown,
  language?: string,
): { code?: string; message: string } {
  const lang = resolveActiveLanguage(language);
  const isSw = lang.startsWith('sw');
  const isFr = lang.startsWith('fr');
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
        : isFr
          ? 'Adresse e-mail ou mot de passe incorrect. Veuillez vérifier et réessayer.'
          : 'Incorrect email or password. Please check your details and try again.',
    };
  }

  if (code === 'auth/invalid-email') {
    return {
      code,
      message: isSw
        ? 'Tafadhali weka anwani sahihi ya barua pepe.'
        : isFr
          ? 'Veuillez saisir une adresse e-mail valide.'
          : 'Please enter a valid email address.',
    };
  }

  if (code === 'auth/email-already-in-use') {
    return {
      code,
      message: isSw
        ? 'Akaunti yenye barua pepe hii tayari ipo. Tafadhali ingia.'
        : isFr
          ? 'Un compte avec cette adresse e-mail existe déjà. Veuillez vous connecter.'
          : 'An account with this email already exists. Please sign in instead.',
    };
  }

  if (code === 'auth/weak-password') {
    return {
      code,
      message: isSw
        ? 'Nenosiri lazima liwe na angalau herufi 6.'
        : isFr
          ? 'Le mot de passe doit contenir au moins 6 caractères.'
          : 'Password must be at least 6 characters long.',
    };
  }

  if (code === 'auth/too-many-requests') {
    return {
      code,
      message: isSw
        ? 'Majaribio mengi yamefanyika. Tafadhali subiri dakika chache kisha ujaribu tena.'
        : isFr
          ? 'Trop de tentatives. Veuillez patienter un instant puis réessayer.'
          : 'Too many attempts. Please wait a minute and try again.',
    };
  }

  if (code === 'auth/user-disabled') {
    return {
      code,
      message: isSw
        ? 'Akaunti hii imezimwa kwa muda. Wasiliana na msimamizi.'
        : isFr
          ? 'Ce compte a été désactivé. Veuillez contacter le support.'
          : 'This account has been disabled. Please contact support.',
    };
  }

  if (code === 'auth/popup-closed-by-user') {
    return {
      code,
      message: isSw
        ? 'Dirisha la kuingia lilifungwa kabla ya kukamilika.'
        : isFr
          ? 'La fenêtre de connexion a été fermée avant la fin.'
          : 'Sign-in window was closed before completing.',
    };
  }

  if (code === 'auth/popup-blocked') {
    return {
      code,
      message: isSw
        ? 'Dirisha la kuingia na Google limezuiwa na kivinjari. Tafadhali ruhusu madirisha ibukizi kisha ujaribu tena.'
        : isFr
          ? 'La fenêtre contextuelle de connexion a été bloquée par votre navigateur. Veuillez autoriser les pop-ups puis réessayer.'
          : 'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.',
    };
  }

  if (code === 'auth/cancelled-popup-request') {
    return {
      code,
      message: isSw
        ? 'Ombi la kuingia lilifutwa. Tafadhali bofya tena kuendelea.'
        : isFr
          ? 'La demande de connexion a été interrompue. Veuillez cliquer à nouveau.'
          : 'Sign-in request was interrupted. Please tap again to continue.',
    };
  }

  if (code === 'auth/operation-not-supported-in-this-environment') {
    return {
      code,
      message: isSw
        ? 'Njia hii ya kuingia haipatikani kwenye kivinjari hiki. Tafadhali tumia barua pepe na nenosiri.'
        : isFr
          ? 'Ce mode de connexion n’est pas pris en charge dans ce navigateur. Utilisez votre e-mail et mot de passe.'
          : 'This sign-in method is not supported in this browser mode. Please sign in with email and password.',
    };
  }

  if (code === 'auth/expired-action-code' || code === 'auth/invalid-action-code') {
    return {
      code,
      message: isSw
        ? 'Kiungo hiki cha uthibitisho kimeisha muda au kimekwishatumika. Tafadhali omba kiungo kipya.'
        : isFr
          ? 'Ce lien de vérification ou de réinitialisation a expiré ou a déjà été utilisé. Veuillez en demander un nouveau.'
          : 'This verification or reset link has expired or already been used. Please request a new link.',
    };
  }

  if (code === 'auth/missing-password') {
    return {
      code,
      message: isSw
        ? 'Tafadhali weka nenosiri lako.'
        : isFr
          ? 'Veuillez saisir votre mot de passe.'
          : 'Please enter your password.',
    };
  }

  if (code === 'auth/account-exists-with-different-credential') {
    return {
      code,
      message: isSw
        ? 'Akaunti ya barua pepe hii tayari inatumia njia nyingine ya kuingia.'
        : isFr
          ? 'Un compte existe déjà pour cette adresse e-mail avec un autre mode de connexion.'
          : 'An account already exists for this email using another sign-in method.',
    };
  }

  if (code === 'auth/unauthorized-domain') {
    return {
      code,
      message: isSw
        ? 'Huduma ya kuingia haijaidhinishwa kwa anwani hii ya tovuti.'
        : isFr
          ? 'La connexion n’est pas autorisée pour cette adresse web.'
          : 'Sign-in is not currently authorized for this site address.',
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      code,
      message: isSw
        ? 'Tatizo la mtandao. Hakikisha intaneti yako na ujaribu tena.'
        : isFr
          ? 'Erreur réseau. Vérifiez votre connexion Internet et réessayez.'
          : 'Network error. Please check your internet connection and try again.',
    };
  }

  if (code === 'auth/user-token-expired' || code === 'auth/requires-recent-login') {
    return {
      code,
      message: isSw
        ? 'Tafadhali ingia tena kwenye akaunti yako.'
        : isFr
          ? 'Veuillez vous reconnecter à votre compte.'
          : 'Please sign in again to your account.',
    };
  }

  return {
    code: code || undefined,
    message: getFriendlyErrorMessage(error, { language: lang, context: 'auth' }),
  };
}
