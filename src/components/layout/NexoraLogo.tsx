interface NexoraLogoMarkProps {
  className?: string;
}

/**
 * Crisp geometric NEXORA emblem derived from /public/icon.svg.
 * Uses fixed viewBox scaling so it never stretches or overlaps adjacent text.
 */
export function NexoraLogoMark({ className = 'w-8 h-8' }: NexoraLogoMarkProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 block ${className}`}
    >
      <rect width="64" height="64" rx="16" fill="#101B35" />
      <rect
        x="3.5"
        y="3.5"
        width="57"
        height="57"
        rx="13"
        stroke="#079B87"
        strokeOpacity="0.55"
        strokeWidth="2"
      />
      <path
        d="M18.5 46V18H25.25L38.75 35.75V18H45.5V46H38.75L25.25 28.25V46H18.5Z"
        fill="#079B87"
      />
      <circle cx="45.5" cy="18" r="3" fill="#F8FAFC" />
    </svg>
  );
}

interface NexoraBrandLockupProps {
  compact?: boolean;
}

export function NexoraBrandLockup({ compact = false }: NexoraBrandLockupProps) {
  return (
    <span className="inline-flex items-center gap-1.5 min-[360px]:gap-2 sm:gap-2.5 min-w-0 shrink-0">
      <NexoraLogoMark
        className={
          compact
            ? 'w-7 h-7 sm:w-8 sm:h-8'
            : 'w-6 h-6 min-[360px]:w-7 min-[360px]:h-7 sm:w-9 sm:h-9'
        }
      />
      <span
        className={`font-display font-bold tracking-tight whitespace-nowrap leading-none select-none ${
          compact
            ? 'text-sm'
            : 'text-[12px] min-[360px]:text-[13px] sm:text-[15px] lg:text-base'
        }`}
      >
        <span className="text-[#101B35] dark:text-white">NEXORA</span>{' '}
        <span className="text-[#079B87] dark:text-teal-400">MAX</span>
      </span>
    </span>
  );
}
