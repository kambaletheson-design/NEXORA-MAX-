import { useEffect, useState, type InputHTMLAttributes } from 'react';
import {
  formatLiveNumericText,
  MAX_FINANCIAL_AMOUNT,
  numberToEditableFormatted,
  parseFormattedMoneyInput,
} from '../../../shared/inventoryHelpers';

interface CurrencyInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> {
  value: number | '' | null | undefined;
  onValueChange: (val: number | '') => void;
  currencyPrefix?: string;
  allowDecimals?: boolean;
  allowZero?: boolean;
  maxAmount?: number;
  hasError?: boolean;
}

/**
 * Mobile-first large-currency & quantity input with automatic thousands-separator
 * formatting while typing (supports 1,000,000 through 1,000,000,000,000+),
 * numeric decimal keyboard (`inputMode="decimal"`), and >=48px touch targets.
 */
export function CurrencyInput({
  value,
  onValueChange,
  currencyPrefix,
  allowDecimals = true,
  allowZero = true,
  maxAmount = MAX_FINANCIAL_AMOUNT,
  hasError = false,
  className = '',
  placeholder,
  disabled,
  ...rest
}: CurrencyInputProps) {
  const formatPropValue = (v: number | '' | null | undefined): string => {
    if (v === '' || v === null || v === undefined) return '';
    if (v === 0) return allowZero ? '0' : '';
    return numberToEditableFormatted(v, allowDecimals);
  };

  const [displayText, setDisplayText] = useState<string>(() => formatPropValue(value));

  useEffect(() => {
    const currentParsed = displayText === '' ? '' : parseFormattedMoneyInput(displayText);
    const incoming = value === null || value === undefined ? '' : value;
    if (incoming === '' && displayText !== '') {
      setDisplayText('');
    } else if (typeof incoming === 'number') {
      const normalizedCurrent = currentParsed === '' ? NaN : currentParsed;
      if (normalizedCurrent !== incoming) {
        setDisplayText(formatPropValue(incoming));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, allowDecimals, allowZero]);

  const handleChange = (rawInput: string) => {
    if (!rawInput.trim()) {
      setDisplayText('');
      onValueChange('');
      return;
    }

    const formatted = formatLiveNumericText(rawInput, allowDecimals, 2);
    if (!formatted) {
      setDisplayText('');
      onValueChange('');
      return;
    }

    const parsed = parseFormattedMoneyInput(formatted);
    if (parsed > maxAmount) {
      const clamped = formatLiveNumericText(String(maxAmount), allowDecimals, 2);
      setDisplayText(clamped);
      onValueChange(maxAmount);
      return;
    }

    setDisplayText(formatted);
    onValueChange(parsed);
  };

  return (
    <div
      className={`flex items-center w-full min-h-[48px] rounded-lg border bg-white dark:bg-slate-900 transition-colors focus-within:ring-2 ${
        hasError
          ? 'border-red-500 focus-within:ring-red-500'
          : 'border-slate-300 dark:border-slate-700 focus-within:ring-teal-600'
      } ${disabled ? 'opacity-60 bg-slate-50 dark:bg-slate-800/50' : ''}`}
    >
      {currencyPrefix ? (
        <span className="px-3 py-2 text-xs font-semibold tracking-wide text-slate-500 dark:text-slate-400 border-e border-slate-200 dark:border-slate-700 select-none shrink-0 bg-slate-50/70 dark:bg-slate-800/40 rounded-s-lg self-stretch flex items-center">
          {currencyPrefix}
        </span>
      ) : null}
      <input
        {...rest}
        type="text"
        inputMode={allowDecimals ? 'decimal' : 'numeric'}
        autoComplete="off"
        disabled={disabled}
        value={displayText}
        placeholder={placeholder}
        onChange={(e) => handleChange(e.target.value)}
        className={`w-full min-w-0 min-h-[46px] px-3 py-2 bg-transparent text-sm sm:text-base font-mono-tabular text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none ${className}`}
      />
    </div>
  );
}
