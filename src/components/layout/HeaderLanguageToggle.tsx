import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Globe, Search } from 'lucide-react';
import {
  LANGUAGE_OPTIONS,
  normalizeSupportedLanguage,
  type SupportedLanguage,
} from '../../types/domain';

interface HeaderLanguageToggleProps {
  language: string;
  onSelect: (lang: SupportedLanguage) => void;
  ariaLabel: string;
  fullWidth?: boolean;
  darkSurface?: boolean;
  className?: string;
}

export function HeaderLanguageToggle({
  language,
  onSelect,
  ariaLabel,
  fullWidth = false,
  darkSurface = false,
  className = '',
}: HeaderLanguageToggleProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const activeCode = normalizeSupportedLanguage(language, 'sw');
  const activeOption =
    LANGUAGE_OPTIONS.find((opt) => opt.code === activeCode) || LANGUAGE_OPTIONS[0];

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return LANGUAGE_OPTIONS;
    return LANGUAGE_OPTIONS.filter(
      (opt) =>
        opt.nativeName.toLowerCase().includes(q) ||
        opt.englishName.toLowerCase().includes(q) ||
        opt.code.toLowerCase().includes(q),
    );
  }, [query]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleChoose = (code: SupportedLanguage) => {
    onSelect(code);
    setOpen(false);
  };

  return (
    <div
      ref={containerRef}
      className={`relative inline-flex ${fullWidth ? 'w-full' : 'shrink-0'} ${className}`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        data-testid="header-language-trigger"
        className={`inline-flex items-center justify-between gap-1.5 rounded-xl border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87] ${
          fullWidth ? 'w-full min-h-[42px] px-3' : 'h-9 sm:h-10 px-2.5 sm:px-3'
        } ${
          darkSurface
            ? 'border-white/15 bg-white/8 hover:bg-white/15 text-white'
            : 'border-slate-200/90 dark:border-slate-700/80 bg-slate-50/90 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-[#101B35] dark:text-slate-100'
        }`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <Globe
            className={`w-3.5 h-3.5 shrink-0 ${
              darkSurface ? 'text-teal-300' : 'text-[#079B87] dark:text-teal-400'
            }`}
          />
          <span
            className={`text-xs font-display font-semibold truncate ${
              fullWidth ? '' : 'hidden min-[420px]:inline max-w-[104px]'
            }`}
          >
            {activeOption.nativeName}
          </span>
          {!fullWidth && (
            <span className="min-[420px]:hidden text-[11px] font-display font-bold uppercase tracking-wide">
              {activeOption.code.toUpperCase()}
            </span>
          )}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform ${
            darkSurface ? 'text-slate-300' : 'text-slate-400'
          } ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          className={`absolute top-full mt-1.5 z-50 rounded-2xl border shadow-xl overflow-hidden ${
            fullWidth
              ? 'start-0 end-0 w-full'
              : 'end-0 w-64 max-w-[calc(100vw-1rem)]'
          } bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100`}
        >
          <div className="p-2 border-b border-slate-100 dark:border-slate-800">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('common.search')}
                aria-label={ariaLabel}
                className="w-full ps-8 pe-2.5 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87]/40 focus:border-[#079B87]"
              />
            </div>
          </div>

          <ul
            role="listbox"
            aria-label={ariaLabel}
            className="max-h-72 overflow-y-auto py-1 divide-y divide-slate-100/70 dark:divide-slate-800/70"
          >
            {filteredOptions.length === 0 ? (
              <li className="px-3 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                {t('common.noData')}
              </li>
            ) : (
              filteredOptions.map((opt) => {
                const active = opt.code === activeCode;
                return (
                  <li key={opt.code} role="option" aria-selected={active}>
                    <button
                      type="button"
                      onClick={() => handleChoose(opt.code)}
                      className={`w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-start transition-colors ${
                        active
                          ? 'bg-teal-50/90 dark:bg-teal-950/50 text-[#079B87] dark:text-teal-300 font-semibold'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{opt.nativeName}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {opt.englishName} · {opt.code.toUpperCase()}
                        </div>
                      </div>
                      {active && (
                        <Check className="w-4 h-4 text-[#079B87] dark:text-teal-400 shrink-0" />
                      )}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
