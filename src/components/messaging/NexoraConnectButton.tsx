import { forwardRef, type SVGProps } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

export interface NexoraConnectIconProps extends SVGProps<SVGSVGElement> {
  accentDot?: boolean;
  size?: number | string;
}

export const NexoraConnectIcon = forwardRef<SVGSVGElement, NexoraConnectIconProps>(
  function NexoraConnectIcon(
    { className = 'w-5 h-5', accentDot = true, size: _size, ...svgProps },
    ref,
  ) {
    return (
      <svg
        ref={ref}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className={className}
        {...svgProps}
      >
        {/* Modern SMS speech bubble */}
        <path
          d="M5 3.5H19C20.6569 3.5 22 4.84315 22 6.5V15.5C22 17.1569 20.6569 18.5 19 18.5H9.2L4.8 21.8C4.24 22.22 3.45 21.82 3.45 21.12V18.35C2.57 17.87 2 16.95 2 15.88V6.5C2 4.84315 3.34315 3.5 5 3.5Z"
          fill="currentColor"
        />
        {/* SMS message strokes */}
        <rect x="6.5" y="8" width="11" height="1.8" rx="0.9" fill="#FFFFFF" />
        <rect x="6.5" y="11.5" width="7.8" height="1.8" rx="0.9" fill="#FFFFFF" opacity="0.92" />
        {/* Signature NEXORA gold spark accent */}
        {accentDot && (
          <circle cx="17.2" cy="12.4" r="1.4" fill="#F59E0B" />
        )}
      </svg>
    );
  },
);

interface NexoraConnectButtonProps {
  to?: string;
  onClick?: () => void;
  unreadCount?: number;
  active?: boolean;
  compactOnMobile?: boolean;
  showLabelOnMobile?: boolean;
  ariaLabel?: string;
  className?: string;
}

export function NexoraConnectButton({
  to = '/messages',
  onClick,
  unreadCount = 0,
  active = false,
  compactOnMobile = false,
  showLabelOnMobile = false,
  ariaLabel,
  className = '',
}: NexoraConnectButtonProps) {
  const { t } = useTranslation();
  const label = t('nexoraConnect.brandTitle');
  const accessibleLabel =
    ariaLabel ||
    (unreadCount > 0
      ? `${label} (${unreadCount})`
      : label);

  const badgeLabel = unreadCount > 99 ? '99+' : String(unreadCount);

  const baseClasses = `relative inline-flex items-center justify-center gap-2 ${
    compactOnMobile && !showLabelOnMobile
      ? 'w-8 h-8 min-[360px]:w-9 min-[360px]:h-9 md:w-auto md:h-10 md:px-3'
      : 'h-9 sm:h-10 px-3 sm:px-3.5'
  } rounded-xl border transition-all shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87] active:scale-[0.98] ${
    active
      ? 'border-[#079B87] bg-[#101B35] text-white dark:bg-[#079B87] dark:text-white shadow-xs'
      : 'border-teal-200/90 dark:border-teal-800/80 bg-teal-50/80 dark:bg-teal-950/40 hover:bg-teal-100/80 dark:hover:bg-teal-900/50 text-[#101B35] dark:text-teal-100'
  } ${className}`;

  const innerContent = (
    <>
      <span
        className={`relative w-5 h-5 min-[360px]:w-6 min-[360px]:h-6 rounded-lg flex items-center justify-center shrink-0 ${
          active
            ? 'bg-white/15 text-teal-200 dark:text-white'
            : 'bg-[#101B35] dark:bg-[#079B87] text-[#079B87] dark:text-white'
        }`}
      >
        <NexoraConnectIcon className="w-3.5 h-3.5 min-[360px]:w-4 min-[360px]:h-4" />
      </span>

      <span
        className={`${
          showLabelOnMobile
            ? 'inline'
            : compactOnMobile
              ? 'hidden md:inline'
              : 'hidden sm:inline'
        } text-[11px] font-display font-bold tracking-tight whitespace-nowrap`}
      >
        {label}
      </span>

      {unreadCount > 0 && (
        <span
          aria-hidden="true"
          className={`${
            compactOnMobile && !showLabelOnMobile
              ? 'absolute -top-1 -end-1 md:static'
              : ''
          } min-w-[18px] h-[18px] px-1 rounded-full bg-[#079B87] text-white text-[10px] font-mono-tabular font-bold inline-flex items-center justify-center ring-2 ring-white dark:ring-slate-900`}
        >
          {badgeLabel}
        </span>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={accessibleLabel}
        title={label}
        className={baseClasses}
      >
        {innerContent}
      </button>
    );
  }

  return (
    <Link
      to={to}
      aria-label={accessibleLabel}
      title={label}
      className={baseClasses}
    >
      {innerContent}
    </Link>
  );
}
