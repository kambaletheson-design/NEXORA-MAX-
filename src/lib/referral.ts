export const CANONICAL_APP_ORIGIN = 'https://nexora-max-ebon.vercel.app';
export const PENDING_REFERRAL_STORAGE_KEY = 'nexora_pending_referral_uid';

const VALID_REF_UID_RE = /^[a-zA-Z0-9_-]{6,128}$/;

export function getDisplayReferralCode(uid: string): string {
  const cleaned = uid.trim().replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const suffix = cleaned.slice(0, 6) || 'MEMBER';
  return `NXR-${suffix}`;
}

export function buildReferralLink(uid: string): string {
  const cleanUid = uid.trim();
  return `${CANONICAL_APP_ORIGIN}/?ref=${encodeURIComponent(cleanUid)}`;
}

export function parseReferralUidFromSearch(search: string): string | null {
  if (!search) return null;
  try {
    const queryStr = search.startsWith('?') ? search.slice(1) : search;
    const params = new URLSearchParams(queryStr);
    const raw = (params.get('ref') || '').trim();
    if (!raw || !VALID_REF_UID_RE.test(raw)) return null;
    return raw;
  } catch {
    return null;
  }
}

export function capturePendingReferralFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const parsed = parseReferralUidFromSearch(window.location.search);
  if (!parsed) return null;
  try {
    window.localStorage.setItem(PENDING_REFERRAL_STORAGE_KEY, parsed);
  } catch {
    // ignore storage quota / privacy mode failures
  }
  return parsed;
}

export function getPendingReferralUid(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = (window.localStorage.getItem(PENDING_REFERRAL_STORAGE_KEY) || '').trim();
    if (!raw || !VALID_REF_UID_RE.test(raw)) return null;
    return raw;
  } catch {
    return null;
  }
}

export function clearPendingReferralUid(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PENDING_REFERRAL_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function buildReferralShareMessage(params: {
  uid: string;
  businessName?: string;
  language?: string;
}): string {
  const link = buildReferralLink(params.uid);
  const code = getDisplayReferralCode(params.uid);
  const baseLang = (params.language || 'en').trim().toLowerCase().split(/[-_]/)[0];
  const bizSuffix = params.businessName?.trim()
    ? ` (${params.businessName.trim()})`
    : '';

  if (baseLang === 'sw') {
    return `Karibu NEXORA MAX${bizSuffix}! Dhibiti mauzo, stoo, madeni, na ufuatiliaji wa mizigo kwa urahisi. Jisajili kupitia link yangu:\n${link}\nNamba ya mwaliko: ${code}`;
  }
  if (baseLang === 'fr') {
    return `Bienvenue sur NEXORA MAX${bizSuffix} ! Gérez vos ventes, votre stock, vos dettes et le suivi en direct des colis. Rejoignez-nous avec mon lien :\n${link}\nCode : ${code}`;
  }
  return `Karibu NEXORA MAX${bizSuffix}! Manage sales, inventory, debts & live shipment tracking effortlessly. Join using my invite link:\n${link}\nReferral Code: ${code}`;
}

export function buildWhatsAppShareHref(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}
