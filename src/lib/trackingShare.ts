export function buildPublicTrackingUrl(trackingCode: string): string {
  const cleanCode = trackingCode.trim().toUpperCase();
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/track/${encodeURIComponent(cleanCode)}`;
  }
  return `/track/${encodeURIComponent(cleanCode)}`;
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
