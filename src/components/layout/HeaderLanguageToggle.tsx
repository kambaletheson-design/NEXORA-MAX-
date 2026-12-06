import type { SupportedLanguage } from '../../types/domain';

const PRIMARY_LANGS: Array<{ code: SupportedLanguage; label: string }> = [
  { code: 'sw', label: 'SW' },
  { code: 'en', label: 'EN' },
  { code: 'fr', label: 'FR' },
];

interface HeaderLanguageToggleProps {
  language: string;
  onSelect: (lang: SupportedLanguage) => void;
  ariaLabel: string;
  fullWidth?: boolean;
  className?: string;
}

export function HeaderLanguageToggle({
  language,
  onSelect,
  ariaLabel,
  fullWidth = false,
  className = '',
}: HeaderLanguageToggleProps) {
  const baseLang = (language || 'sw').split('-')[0].toLowerCase();

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex items-center p-0.5 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/90 dark:bg-slate-800/70 shrink-0 ${
        fullWidth ? 'w-full grid grid-cols-3' : ''
      } ${className}`}
    >
      {PRIMARY_LANGS.map((opt) => {
        const active = baseLang === opt.code;
        return (
          <button
            key={opt.code}
            type="button"
            onClick={() => onSelect(opt.code)}
            aria-pressed={active}
            className={`px-2.5 h-8 sm:h-9 rounded-[10px] text-[11px] font-display font-bold tracking-wide transition-colors whitespace-nowrap flex items-center justify-center ${
              active
                ? 'bg-[#101B35] text-white dark:bg-[#079B87] dark:text-white shadow-2xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#101B35] dark:hover:text-white'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
