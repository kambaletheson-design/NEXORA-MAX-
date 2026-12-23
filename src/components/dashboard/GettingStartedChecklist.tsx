import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  Package,
  Radar,
  ShoppingCart,
  Wallet,
  X,
} from 'lucide-react';

interface GettingStartedChecklistProps {
  businessId: string;
  productsCount: number;
  salesCount: number;
  expensesCount: number;
}

export function GettingStartedChecklist({
  businessId,
  productsCount,
  salesCount,
  expensesCount,
}: GettingStartedChecklistProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const storageKey = `nexora_getting_started_dismissed_${businessId}`;

  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    try {
      setDismissed(window.localStorage.getItem(storageKey) === '1');
    } catch {
      setDismissed(false);
    }
  }, [storageKey]);

  const needsSetup = productsCount === 0 || salesCount === 0 || expensesCount === 0;
  if (dismissed || !needsSetup) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(storageKey, '1');
    } catch {
      // Ignore storage errors on restricted browsers
    }
  };

  const steps = [
    {
      id: 'business',
      done: true,
      label: t('gettingStarted.stepBusiness'),
      action: () => navigate('/settings'),
      icon: CheckCircle2,
    },
    {
      id: 'product',
      done: productsCount > 0,
      label: t('gettingStarted.stepProduct'),
      action: () => navigate('/inventory'),
      icon: Package,
    },
    {
      id: 'sale',
      done: salesCount > 0,
      label: t('gettingStarted.stepSale'),
      action: () => navigate('/sales?new=1'),
      icon: ShoppingCart,
    },
    {
      id: 'expense',
      done: expensesCount > 0,
      label: t('gettingStarted.stepExpense'),
      action: () => navigate('/expenses'),
      icon: Wallet,
    },
    {
      id: 'radar',
      done: false,
      label: t('gettingStarted.stepRadar'),
      action: () => navigate('/growth-radar'),
      icon: Radar,
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;
  const pct = Math.round((completedCount / steps.length) * 100);

  return (
    <section
      aria-label={t('gettingStarted.title')}
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3.5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 className="text-sm sm:text-base font-display font-bold text-[#101B35] dark:text-white">
            {t('gettingStarted.title')}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {t('gettingStarted.subtitle', { done: completedCount, total: steps.length })}
          </p>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label={t('gettingStarted.skip')}
          className="min-h-[44px] min-w-[44px] -mt-2 -me-2 inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Slim Progress Bar */}
      <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
        <div
          className="h-full rounded-full bg-[#079B87] transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {steps.map((step) => {
          const Icon = step.icon;
          return (
            <button
              key={step.id}
              type="button"
              onClick={step.action}
              className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-start flex items-center justify-between gap-2.5 transition-colors ${
                step.done
                  ? 'border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 hover:border-[#079B87]/60 text-[#101B35] dark:text-slate-100'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {step.done ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <Circle className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
                )}
                <span className={`text-xs font-semibold truncate ${step.done ? 'line-through opacity-80' : ''}`}>
                  {step.label}
                </span>
              </span>
              {!step.done ? (
                <Icon className="w-3.5 h-3.5 text-[#079B87] shrink-0" aria-hidden="true" />
              ) : (
                <ArrowRight className="w-3.5 h-3.5 opacity-40 shrink-0 rtl:rotate-180" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleDismiss}
          className="min-h-[40px] px-3 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-[#101B35] dark:hover:text-white transition-colors"
        >
          {t('gettingStarted.skip')}
        </button>
      </div>
    </section>
  );
}
