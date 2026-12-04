import { extractTrackingCodeFromInput, isValidTrackingCodeFormat } from './nexoraTrackEngine';

/**
 * Resolves the post-selection destination for "BIASHARA YANGU":
 * - Users with at least one existing/accessible business go directly to `/dashboard`
 * - First-time users with zero businesses go to `/onboarding`
 */
export function resolveBiasharaYanguRoute(businessesCount: number): '/dashboard' | '/onboarding' {
  return businessesCount > 0 ? '/dashboard' : '/onboarding';
}

/**
 * Resolves the workspace businessId used when registering a shipment from the Driver / Transporter portal.
 * Transporters without a registered business record use their isolated personal workspace `transporter_{uid}`.
 */
export function resolveStandaloneBusinessId(
  activeBusinessId: string | null | undefined,
  uid: string,
): string {
  const cleanActive = (activeBusinessId || '').trim();
  if (cleanActive) return cleanActive;
  const cleanUid = (uid || '').trim();
  if (!cleanUid) {
    throw new Error('Authenticated user ID is required to create a transporter workspace.');
  }
  return `transporter_${cleanUid}`;
}

export function isTransporterWorkspaceId(
  businessId: string | null | undefined,
  uid: string,
): boolean {
  const cleanUid = (uid || '').trim();
  if (!cleanUid || !businessId) return false;
  return businessId.trim() === `transporter_${cleanUid}`;
}

/**
 * Extracts and validates a tracking code and returns the `/track/:code` route or `null` if invalid.
 */
export function buildTrackRoute(rawCode: string): string | null {
  const cleaned = extractTrackingCodeFromInput(rawCode);
  if (!cleaned || !isValidTrackingCodeFormat(cleaned)) {
    return null;
  }
  return `/track/${encodeURIComponent(cleaned)}`;
}
