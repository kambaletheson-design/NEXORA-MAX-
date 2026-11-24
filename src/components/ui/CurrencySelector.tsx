import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Coins, Search } from 'lucide-react';
import { CURRENCY_OPTIONS, type SupportedCurrency } from '../../types/domain';

interface CurrencySelectorProps {
  value: SupportedCurrency;
  onChange: (currency: SupportedCurrency) => void | Promise<void>;
  disabled?: boolean;
  compact?: boolean;
  align?: 'start' | 'end';
  ariaLabel?: string;
  searchPlaceholder?: string;
}

export function CurrencySelector({
  value,
  onChange,
  disabled = false,
  compact = false,
  align = 'start',
  ariaLabel = 'Currency',
  searchPlaceholder = 'Search...',
}: CurrencySelectorProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedOption = useMemo(
    () => CURRENCY_OPTIONS.find((c) => c.code === value) || CURRENCY_OPTIONS[0],
    [value],
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return CURRENCY_OPTIONS;
    return CURRENCY_OPTIONS.filter(
      (opt) => opt.code.toLowerCase().includes(q) || opt.label.toLowerCase().includes(q),
    );
  }, [query]);

  useEffect(() => {
    if (!open) {
      setQuery('');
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
        data-testid={compact ? 'header-currency-trigger' : 'settings-currency-trigger'}
        className={
          compact
            ? 'inline-flex items-center gap-1.5 px-2.5 h-9 sm:h-10 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/60 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-50 whitespace-nowrap shrink-0'
            : 'w-full flex items-center justify-between gap-2 px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-50 text-start'
        }
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <Coins className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
          <span className={compact ? 'font-mono-tabular' : 'truncate'}>
            {compact ? selectedOption.code : selectedOption.label}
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
          className={`absolute top-full mt-1.5 z-50 w-72 max-w-[calc(100vw-2rem)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden ${
            align === 'end' ? 'end-0' : 'start-0'
          }`}
        >
          <div className="p-2 border-b border-slate-100 dark:border-slate-800">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full ps-8 pe-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto py-1">
            {filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-xs text-slate-500 text-center">—</div>
            ) : (
              filteredOptions.map((cur) => {
                const isSelected = cur.code === value;
                return (
                  <button
                    key={cur.code}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => void handleSelect(cur.code)}
                    className={`w-full min-h-[44px] px-3 py-2 text-start text-xs flex items-center justify-between gap-2 transition-colors ${
                      isSelected
                        ? 'bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 font-semibold'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="truncate">{cur.label}</span>
                    {isSelected && <Check className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />}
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
