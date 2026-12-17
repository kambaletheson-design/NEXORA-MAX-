export const CANONICAL_APP_ORIGIN = 'https://nexora-max-ebon.vercel.app';

export function buildPublicTrackingUrl(
  trackingCode: string,
  opts?: {
    token?: string;
    sharePath?: string;
    canonicalOrigin?: boolean;
  },
): string {
  const cleanCode = trackingCode.trim().toUpperCase();
  const origin = opts?.canonicalOrigin
    ? CANONICAL_APP_ORIGIN
    : typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : CANONICAL_APP_ORIGIN;

  if (opts?.sharePath && opts.sharePath.trim()) {
    const cleanPath = opts.sharePath.trim();
    if (cleanPath.startsWith('http://') || cleanPath.startsWith('https://')) {
      return cleanPath;
    }
    const normalizedPath = cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`;
    return origin ? `${origin}${normalizedPath}` : normalizedPath;
  }

  const basePath = `/track/${encodeURIComponent(cleanCode)}`;
  const query = opts?.token?.trim()
    ? `?token=${encodeURIComponent(opts.token.trim())}`
    : '';
  return origin ? `${origin}${basePath}${query}` : `${basePath}${query}`;
}

export function buildCustomerTrackingWhatsAppMessage(params: {
  trackingCode: string;
  trackingUrl: string;
  routeLabel?: string;
  language?: string;
}): string {
  const cleanCode = params.trackingCode.trim().toUpperCase();
  const baseLang = (params.language || 'en').trim().toLowerCase().split(/[-_]/)[0];
  const routeSegment = params.routeLabel?.trim() ? ` (${params.routeLabel.trim()})` : '';

  if (baseLang === 'sw') {
    return `Habari! Fuatilia mzigo wako ${cleanCode}${routeSegment} moja kwa moja kupitia NEXORA TRACK:\n${params.trackingUrl}`;
  }
  if (baseLang === 'fr') {
    return `Bonjour ! Suivez votre expédition ${cleanCode}${routeSegment} en direct via NEXORA TRACK :\n${params.trackingUrl}`;
  }
  return `Hello! Track your shipment ${cleanCode}${routeSegment} live on NEXORA TRACK:\n${params.trackingUrl}`;
}

export function buildCustomerTrackingWhatsAppHref(params: {
  trackingCode: string;
  trackingUrl: string;
  routeLabel?: string;
  language?: string;
  customerPhone?: string;
}): string {
  const message = buildCustomerTrackingWhatsAppMessage({
    trackingCode: params.trackingCode,
    trackingUrl: params.trackingUrl,
    routeLabel: params.routeLabel,
    language: params.language,
  });
  const digits = (params.customerPhone || '').replace(/[^\d]/g, '');
  const base = digits.length >= 7 ? `https://wa.me/${digits}` : 'https://wa.me/';
  return `${base}?text=${encodeURIComponent(message)}`;
}

export async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below when clipboard API is restricted in embedded frames
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', 'true');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    area.style.pointerEvents = 'none';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export async function shareTrackingDetails(params: {
  trackingCode: string;
  routeLabel?: string;
  language?: string;
}): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  const cleanCode = params.trackingCode.trim().toUpperCase();
  const url = buildPublicTrackingUrl(cleanCode);
  const baseLang = (params.language || 'en').trim().toLowerCase().split(/[-_]/)[0];
  const title = `NEXORA TRACK · ${cleanCode}`;
  const text =
    baseLang === 'sw'
      ? `Fuatilia mzigo wako (${cleanCode})${params.routeLabel ? ` — ${params.routeLabel}` : ''}: ${url}`
      : baseLang === 'fr'
        ? `Suivez votre expédition (${cleanCode})${params.routeLabel ? ` — ${params.routeLabel}` : ''} : ${url}`
        : `Track your shipment (${cleanCode})${params.routeLabel ? ` — ${params.routeLabel}` : ''}: ${url}`;

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text, url });
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to copying tracking message & link cleanly
    }
  }

  const copied = await copyTextSafe(text);
  return copied ? 'copied' : 'failed';
}
