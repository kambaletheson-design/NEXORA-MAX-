import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Coins, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CURRENCY_OPTIONS, type SupportedCurrency } from '../../types/domain';
import { searchCurrencies, type CurrencyRegion } from '../../../shared/currencyEngine';

interface CurrencySelectorProps {
  value: SupportedCurrency;
  onChange: (currency: SupportedCurrency) => void | Promise<void>;
  disabled?: boolean;
  compact?: boolean;
  align?: 'start' | 'end';
  ariaLabel?: string;
  searchPlaceholder?: string;
  showRegionFilter?: boolean;
  dataTestId?: string;
}

export function CurrencySelector({
  value,
  onChange,
  disabled = false,
  compact = false,
  align = 'start',
  ariaLabel = 'Currency',
  searchPlaceholder = 'Search...',
  showRegionFilter = true,
  dataTestId,
}: CurrencySelectorProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState<CurrencyRegion | 'all'>('all');
  const [saving, setSaving] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedOption = useMemo(
    () => CURRENCY_OPTIONS.find((c) => c.code === value) || CURRENCY_OPTIONS[0],
    [value],
  );

  const filteredOptions = useMemo(
    () => searchCurrencies(query, undefined, region),
    [query, region],
  );

  useEffect(() => {
    if (!open) {
      setQuery('');
      setRegion('all');
      return;
    }
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 10);

    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const handleSelect = async (code: SupportedCurrency) => {
    if (saving) return;
    setOpen(false);
    if (code === value) return;
    setSaving(true);
    try {
      await onChange(code);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        disabled={disabled || saving}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        data-testid={dataTestId || (compact ? 'header-currency-trigger' : 'settings-currency-trigger')}
        className={
          compact
            ? 'inline-flex items-center gap-1.5 px-2.5 h-9 sm:h-10 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/60 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E4B8E] disabled:opacity-50 whitespace-nowrap shrink-0'
            : 'w-full flex items-center justify-between gap-2 px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E4B8E] disabled:opacity-50 text-start'
        }
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <Coins className="w-3.5 h-3.5 text-[#1E4B8E] dark:text-sky-400 shrink-0" />
          <span className={compact ? 'font-mono tabular-nums' : 'truncate'}>
            {compact ? selectedOption.code : `${selectedOption.code} (${selectedOption.symbol}) – ${selectedOption.label.replace(/^[A-Z]{3}\s*–\s*/, '')}`}
          </span>
        </span>
        <ChevronDown
          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className={`absolute top-full mt-1.5 z-50 w-80 max-w-[calc(100vw-2rem)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden ${
            align === 'end' ? 'end-0' : 'start-0'
          }`}
        >
          <div className="p-2 border-b border-slate-100 dark:border-slate-800 space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full ps-8 pe-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#1E4B8E]"
              />
            </div>

            {showRegionFilter && (
              <div className="flex items-center gap-1">
                {(['all', 'africa', 'international'] as const).map((tab) => {
                  const active = region === tab;
                  const label =
                    tab === 'all'
                      ? t('currency.regionAll', 'All')
                      : tab === 'africa'
                        ? t('currency.regionAfrica', 'Africa')
                        : t('currency.regionInternational', 'Global');
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setRegion(tab)}
                      className={`flex-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                        active
                          ? 'bg-[#0F1E3A] dark:bg-[#1E4B8E] text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="max-h-72 overflow-y-auto py-1">
            {filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-xs text-slate-500 text-center">
                {t('common.noData', 'No matching currencies')}
              </div>
            ) : (
              filteredOptions.map((cur) => {
                const isSelected = cur.code === value;
                return (
                  <button
                    key={cur.code}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => void handleSelect(cur.code as SupportedCurrency)}
                    className={`w-full min-h-[44px] px-3 py-2 text-start text-xs flex items-center justify-between gap-2 transition-colors ${
                      isSelected
                        ? 'bg-sky-50 dark:bg-sky-950/40 text-[#1E4B8E] dark:text-sky-300 font-semibold'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-10 shrink-0 font-mono tabular-nums font-bold text-[#0F1E3A] dark:text-white">
                        {cur.code}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-medium">{cur.name}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {cur.countryHint} · {cur.symbol}
                        </div>
                      </div>
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-[#1E4B8E] dark:text-sky-400 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
