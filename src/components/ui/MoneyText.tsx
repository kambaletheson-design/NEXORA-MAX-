import type { ReactNode } from 'react';

interface MoneyTextProps {
  value: string;
  className?: string;
  size?: 'kpi' | 'card' | 'inline';
  children?: ReactNode;
}

/**
 * Responsive unclipped monetary display component.
 * Automatically adapts font scale for large currency strings
 * (e.g., "TZS 1,010,000", "TZS 450,300,000", "TZS 2,500,000,000", and larger)
 * and never uses CSS truncation or cuts off trailing digits on mobile cards.
 */
export function MoneyText({ value, className = '', size = 'kpi', children }: MoneyTextProps) {
  const len = value.length;

  let sizeClasses = '';
  if (size === 'kpi') {
    if (len >= 22) {
      sizeClasses = 'text-[13px] sm:text-[15px] xl:text-base';
    } else if (len >= 18) {
      sizeClasses = 'text-[14px] sm:text-base xl:text-lg';
    } else if (len >= 15) {
      sizeClasses = 'text-[15px] sm:text-lg xl:text-xl';
    } else if (len >= 11) {
      sizeClasses = 'text-base sm:text-xl xl:text-[22px]';
    } else {
      sizeClasses = 'text-xl sm:text-2xl';
    }
  } else if (size === 'card') {
    if (len >= 20) {
      sizeClasses = 'text-[12px] sm:text-sm';
    } else if (len >= 17) {
      sizeClasses = 'text-[13px] sm:text-[15px]';
    } else if (len >= 14) {
      sizeClasses = 'text-sm sm:text-base';
    } else if (len >= 11) {
      sizeClasses = 'text-[15px] sm:text-lg';
    } else {
      sizeClasses = 'text-lg sm:text-xl';
    }
  } else {
    sizeClasses =
      len >= 19
        ? 'text-[11px] sm:text-xs'
        : len >= 15
          ? 'text-xs sm:text-[13px]'
          : 'text-sm';
  }

  return (
    <span
      className={`font-display font-bold tracking-tight font-mono-tabular tabular-nums break-words [overflow-wrap:anywhere] whitespace-normal leading-tight max-w-full block ${sizeClasses} ${className}`}
    >
      {children ?? value}
    </span>
  );
}
