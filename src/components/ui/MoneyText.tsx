import type { ReactNode } from 'react';

interface MoneyTextProps {
  value: string;
  className?: string;
  size?: 'kpi' | 'card' | 'inline';
  children?: ReactNode;
}

/**
 * Responsive unclipped monetary display component.
 * Automatically adapts font scale for long large-currency strings (e.g., "TZS 1,000,000,000")
 * and never uses CSS truncation or cuts off trailing digits on mobile cards.
 */
export function MoneyText({ value, className = '', size = 'kpi', children }: MoneyTextProps) {
  const len = value.length;

  let sizeClasses = '';
  if (size === 'kpi') {
    if (len >= 19) {
      sizeClasses = 'text-sm sm:text-base xl:text-lg';
    } else if (len >= 15) {
      sizeClasses = 'text-base sm:text-lg xl:text-xl';
    } else if (len >= 11) {
      sizeClasses = 'text-lg sm:text-xl xl:text-[22px]';
    } else {
      sizeClasses = 'text-xl sm:text-2xl';
    }
  } else if (size === 'card') {
    if (len >= 18) {
      sizeClasses = 'text-xs sm:text-sm';
    } else if (len >= 14) {
      sizeClasses = 'text-sm sm:text-base';
    } else {
      sizeClasses = 'text-base sm:text-lg';
    }
  } else {
    sizeClasses = len >= 16 ? 'text-xs sm:text-sm' : 'text-sm';
  }

  return (
    <span
      className={`font-display font-bold tracking-tight font-mono-tabular break-words whitespace-normal leading-tight max-w-full block ${sizeClasses} ${className}`}
    >
      {children ?? value}
    </span>
  );
}
