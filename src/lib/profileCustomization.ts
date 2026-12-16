export const PROFILE_LIMITS = {
  DISPLAY_NAME_MIN: 2,
  DISPLAY_NAME_MAX: 100,
  BUSINESS_NAME_MAX: 120,
  TAGLINE_MAX: 160,
  PHOTO_URL_MAX: 1500,
} as const;

export function sanitizeProfileField(value: string | null | undefined, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

export function sanitizeProfilePhotoUrl(value: string | null | undefined): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().slice(0, PROFILE_LIMITS.PHOTO_URL_MAX);
  if (!trimmed) return '';
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  return '';
}

export interface ProfileWelcomeDisplayInput {
  profileDisplayName?: string | null;
  authDisplayName?: string | null;
  draftDisplayName?: string | null;
  profileBusinessName?: string | null;
  activeBusinessName?: string | null;
  draftBusinessName?: string | null;
  profileTagline?: string | null;
  draftTagline?: string | null;
  profilePhotoUrl?: string | null;
  authPhotoUrl?: string | null;
  draftPhotoUrl?: string | null;
  defaultDisplayName: string;
  defaultTagline: string;
}

export interface ResolvedProfileWelcomeDisplay {
  displayName: string;
  businessName: string;
  tagline: string;
  photoUrl: string;
  hasCustomTagline: boolean;
}

export function resolveProfileWelcomeDisplay(
  input: ProfileWelcomeDisplayInput,
): ResolvedProfileWelcomeDisplay {
  const displayName =
    sanitizeProfileField(input.draftDisplayName, PROFILE_LIMITS.DISPLAY_NAME_MAX) ||
    sanitizeProfileField(input.profileDisplayName, PROFILE_LIMITS.DISPLAY_NAME_MAX) ||
    sanitizeProfileField(input.authDisplayName, PROFILE_LIMITS.DISPLAY_NAME_MAX) ||
    sanitizeProfileField(input.defaultDisplayName, PROFILE_LIMITS.DISPLAY_NAME_MAX);

  const businessName =
    sanitizeProfileField(input.draftBusinessName, PROFILE_LIMITS.BUSINESS_NAME_MAX) ||
    sanitizeProfileField(input.activeBusinessName, PROFILE_LIMITS.BUSINESS_NAME_MAX) ||
    sanitizeProfileField(input.profileBusinessName, PROFILE_LIMITS.BUSINESS_NAME_MAX);

  const rawTagline =
    sanitizeProfileField(input.draftTagline, PROFILE_LIMITS.TAGLINE_MAX) ||
    sanitizeProfileField(input.profileTagline, PROFILE_LIMITS.TAGLINE_MAX);

  const photoUrl =
    sanitizeProfilePhotoUrl(input.draftPhotoUrl) ||
    sanitizeProfilePhotoUrl(input.profilePhotoUrl) ||
    sanitizeProfilePhotoUrl(input.authPhotoUrl);

  return {
    displayName,
    businessName,
    tagline: rawTagline || input.defaultTagline,
    photoUrl,
    hasCustomTagline: Boolean(rawTagline),
  };
}
