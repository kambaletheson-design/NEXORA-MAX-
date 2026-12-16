import { useEffect, useState } from 'react';
import { Pencil, ShieldCheck, Store } from 'lucide-react';
import heroWomanImg from '../../assets/images/hero_african_businesswoman_1797426616234.jpg';

export interface ProfileWelcomeCardProps {
  displayName: string;
  businessName?: string;
  tagline?: string;
  photoUrl?: string;
  preferInitialsFallback?: boolean;
  greetingText: string;
  defaultTaglineText: string;
  securityBadgeText: string;
  editProfileLabel?: string;
  onEditProfile?: () => void;
  ariaLabel?: string;
}

function getProfileInitials(name: string): string {
  const parts = (name || 'U').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function ProfileWelcomeCard({
  displayName,
  businessName,
  tagline,
  photoUrl,
  preferInitialsFallback = false,
  greetingText,
  defaultTaglineText,
  securityBadgeText,
  editProfileLabel,
  onEditProfile,
  ariaLabel,
}: ProfileWelcomeCardProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [photoUrl]);

  const trimmedPhotoUrl = photoUrl?.trim() || '';
  const showInitialsOnly = preferInitialsFallback && (!trimmedPhotoUrl || imgFailed);
  const resolvedPhotoSrc = !imgFailed && trimmedPhotoUrl ? trimmedPhotoUrl : heroWomanImg;
  const resolvedTagline = tagline?.trim() || defaultTaglineText;
  const resolvedBusinessName = businessName?.trim() || '';

  return (
    <section
      aria-label={ariaLabel || greetingText}
      className="relative overflow-hidden rounded-[22px] bg-gradient-to-br from-[#1D4ED8] via-[#2563EB] to-[#0EA5E9] p-4 sm:p-6 text-white shadow-[0_12px_30px_rgba(29,78,216,0.28)]"
    >
      {/* Faint Chart & Growth Arrow Background Graphic on Right */}
      <svg
        aria-hidden="true"
        viewBox="0 0 180 120"
        fill="none"
        className="pointer-events-none absolute -end-2 -bottom-2 w-44 h-32 opacity-20"
      >
        <rect x="20" y="76" width="18" height="44" rx="4" fill="white" />
        <rect x="50" y="56" width="18" height="64" rx="4" fill="white" />
        <rect x="80" y="64" width="18" height="56" rx="4" fill="white" />
        <rect x="110" y="34" width="18" height="86" rx="4" fill="white" />
        <rect x="140" y="18" width="18" height="102" rx="4" fill="white" />
        <path
          d="M16 68 L58 44 L92 52 L148 12 M132 10 L150 10 L148 28"
          stroke="white"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      <div className="relative flex items-center gap-3.5 sm:gap-5 min-w-0">
        <div className="shrink-0">
          {showInitialsOnly ? (
            <div
              aria-label={displayName}
              className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-white/15 backdrop-blur-xs text-white font-display font-extrabold text-xl sm:text-2xl flex items-center justify-center ring-[3px] ring-white/85 shadow-md select-none"
            >
              {getProfileInitials(displayName)}
            </div>
          ) : (
            <img
              src={resolvedPhotoSrc}
              alt={displayName}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-16 h-16 sm:w-20 sm:h-20 rounded-full object-cover object-top ring-[3px] ring-white/85 shadow-md bg-blue-900"
            />
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <h1 className="text-[19px] sm:text-2xl font-display font-extrabold text-white leading-tight tracking-tight break-words">
              {greetingText}
            </h1>
            {onEditProfile && (
              <button
                type="button"
                onClick={onEditProfile}
                aria-label={editProfileLabel || 'Edit profile'}
                title={editProfileLabel || 'Edit profile'}
                className="shrink-0 inline-flex items-center gap-1.5 px-2.5 min-h-[34px] rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-[11px] font-semibold backdrop-blur-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {editProfileLabel && (
                  <span className="hidden sm:inline">{editProfileLabel}</span>
                )}
              </button>
            )}
          </div>

          {resolvedBusinessName && (
            <div className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-white/95 min-w-0 max-w-full">
              <Store className="w-3.5 h-3.5 shrink-0 text-blue-100" aria-hidden="true" />
              <span className="truncate">{resolvedBusinessName}</span>
            </div>
          )}

          <p className="text-xs sm:text-sm font-medium text-blue-50/95 leading-snug max-w-md break-words">
            {resolvedTagline}
          </p>

          <div className="pt-1">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#16A34A] text-white text-[11px] font-bold shadow-xs">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{securityBadgeText}</span>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
