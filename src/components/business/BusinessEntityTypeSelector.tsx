import { Building2, Check, Store } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { BusinessEntityType } from '../../types/domain';

interface BusinessEntityTypeSelectorProps {
  value: BusinessEntityType;
  onChange: (next: BusinessEntityType) => void;
  disabled?: boolean;
  compact?: boolean;
}

export function BusinessEntityTypeSelector({
  value,
  onChange,
  disabled = false,
  compact = false,
}: BusinessEntityTypeSelectorProps) {
  const { t } = useTranslation();

  const options: Array<{
    type: BusinessEntityType;
    title: string;
    desc: string;
    icon: typeof Store;
  }> = [
    {
      type: 'individual',
      title: t('company.individualTitle'),
      desc: t('company.individualDesc'),
      icon: Store,
    },
    {
      type: 'company',
      title: t('company.companyTitle'),
      desc: t('company.companyDesc'),
      icon: Building2,
    },
  ];

  return (
    <div className="space-y-2">
      <div>
        <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
          {t('company.businessTypeTitle')}
        </div>
        {!compact && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {t('company.businessTypeSubtitle')}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {options.map((opt) => {
          const Icon = opt.icon;
          const selected = value === opt.type;
          return (
            <button
              key={opt.type}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              onClick={() => onChange(opt.type)}
              className={`relative text-start rounded-xl border p-3.5 transition-all disabled:opacity-60 ${
                selected
                  ? 'border-[#079B87] bg-teal-50/70 dark:bg-teal-950/35 ring-1 ring-[#079B87]/40'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-600'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                      selected
                        ? 'bg-[#079B87] text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <span className="text-xs font-bold text-[#101B35] dark:text-white">
                    {opt.title}
                  </span>
                </div>
                {selected && (
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#079B87] text-white shrink-0">
                    <Check className="w-3 h-3" />
                  </span>
                )}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                {opt.desc}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
