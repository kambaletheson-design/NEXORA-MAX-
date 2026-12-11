import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Bot, ShieldAlert, TrendingUp } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { computeBusinessAnalytics } from '../../lib/analytics';
import { computeBusinessIntelligence } from '../../../shared/businessIntelligence';
import type { SecurityAlertRecord, StockMovementRecord } from '../../types/domain';

export type NexoraAiStripContext = 'sales' | 'expenses' | 'inventory' | 'reports' | 'guard';

interface Props {
  context: NexoraAiStripContext;
  securityAlerts?: SecurityAlertRecord[];
  stockMovements?: StockMovementRecord[];
}

export function NexoraAiInsightStrip({
  context,
  securityAlerts = [],
  stockMovements = [],
}: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    activeBusiness,
    products,
    sales,
    incomes,
    purchases,
    expenses,
    language,
    fmtMoney,
  } = useAuth();

  const analytics = useMemo(
    () =>
      computeBusinessAnalytics(
        products,
        sales,
        expenses,
        '30d',
        incomes,
        purchases,
        activeBusiness?.timezone || 'UTC',
      ),
    [products, sales, expenses, incomes, purchases, activeBusiness?.timezone],
  );

  const intelligence = useMemo(
    () =>
      computeBusinessIntelligence({
        products,
        sales: analytics.filteredSales,
        expenses: analytics.filteredExpenses,
        stockMovements,
        securityAlerts,
        lookbackDays: 30,
        language,
      }),
    [products, analytics.filteredSales, analytics.filteredExpenses, stockMovements, securityAlerts, language],
  );

  const content = useMemo(() => {
    if (context === 'sales') {
      const f = intelligence.forecast;
      return {
        badge: t('nexoraBi.strips.salesBadge'),
        tag: t('nexoraBi.estimateBadge'),
        headline:
          f.actualTotalSales === 0
            ? t('nexoraBi.strips.salesEmptyHeadline')
            : t('nexoraBi.strips.salesForecastHeadline', {
                dailyAvg: fmtMoney(f.actualDailyAverage),
                low: fmtMoney(f.estimatedNext30DaysLow),
                high: fmtMoney(f.estimatedNext30DaysHigh),
              }),
        detail: f.uncertaintyNote,
      };
    }

    if (context === 'expenses') {
      const rev = analytics.revenue;
      const exp = analytics.expensesTotal;
      const ratio = rev > 0 ? Math.round((exp / rev) * 100) : 0;
      const highRatio = rev > 0 && exp > rev * 0.65;
      return {
        badge: t('nexoraBi.strips.expenseBadge'),
        tag: t('nexoraBi.actualBadge'),
        headline:
          exp === 0
            ? t('nexoraBi.strips.expenseEmptyHeadline')
            : highRatio
              ? t('nexoraBi.strips.expenseHighHeadline', {
                  expenses: fmtMoney(exp),
                  ratio,
                  revenue: fmtMoney(rev),
                })
              : rev > 0
                ? t('nexoraBi.strips.expenseNormalWithRatioHeadline', {
                    expenses: fmtMoney(exp),
                    ratio,
                  })
                : t('nexoraBi.strips.expenseNormalHeadline', {
                    expenses: fmtMoney(exp),
                  }),
        detail: t('nexoraBi.strips.expenseDetail'),
      };
    }

    if (context === 'inventory') {
      const restock = intelligence.inventory.restockQueue;
      const top = restock[0];
      return {
        badge: t('nexoraBi.strips.inventoryBadge'),
        tag: t('nexoraBi.estimateBadge'),
        headline:
          restock.length === 0
            ? t('nexoraBi.strips.inventoryHealthyHeadline', {
                count: intelligence.inventory.fastMoving.length,
              })
            : t('nexoraBi.strips.inventoryRestockHeadline', {
                count: restock.length,
                name: top.name,
                stock: top.currentStock,
                qty: top.recommendedRestockQty,
              }),
        detail: t('nexoraBi.strips.inventoryDetail'),
      };
    }

    if (context === 'guard') {
      const f = intelligence.fraudSummary;
      return {
        badge: t('nexoraBi.strips.guardBadge'),
        tag: t('nexoraBi.strips.guardReviewTag'),
        headline:
          f.openAlerts === 0
            ? t('nexoraBi.strips.guardClearHeadline')
            : t('nexoraBi.strips.guardAlertsHeadline', {
                openAlerts: f.openAlerts,
                stockDiscrepancies: f.stockDiscrepancies,
                suspiciousTransactions: f.suspiciousTransactions,
              }),
        detail: t('nexoraBi.strips.guardDetail'),
      };
    }

    // reports
    const topRec = intelligence.advisor[0];
    return {
      badge: t('nexoraBi.strips.reportsBadge'),
      tag: t('nexoraBi.strips.reportsTag'),
      headline: topRec
        ? `${topRec.title} — ${topRec.rationale}`
        : t('nexoraBi.strips.reportsHeadline', {
            revenue: fmtMoney(analytics.revenue),
            profit: fmtMoney(analytics.netProfit),
          }),
      detail: intelligence.forecast.uncertaintyNote,
    };
  }, [context, intelligence, analytics, t, fmtMoney]);

  if (!activeBusiness) return null;

  const Icon = context === 'guard' ? ShieldAlert : context === 'sales' ? TrendingUp : Bot;

  return (
    <div className="relative overflow-hidden bg-white dark:bg-slate-900 border border-cyan-200/80 dark:border-cyan-900/60 rounded-xl shadow-[0_1px_2px_rgba(16,27,53,0.03)]">
      <div aria-hidden="true" className="h-0.5 w-full bg-gradient-to-r from-[#06B6D4] to-[#079B87]" />
      <div className="p-4 bg-gradient-to-r from-cyan-50/45 via-white to-teal-50/35 dark:from-cyan-950/20 dark:via-slate-900 dark:to-teal-950/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-cyan-50 dark:bg-cyan-950/60 border border-cyan-200 dark:border-cyan-800 text-cyan-800 dark:text-cyan-300 flex items-center justify-center shrink-0 mt-0.5">
            <Icon className="w-4 h-4" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-mono font-bold tracking-wider text-cyan-800 dark:text-cyan-300">
                {content.badge}
              </span>
              <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-[#079B87] dark:text-teal-300">
                {content.tag}
              </span>
            </div>
            <div className="text-xs font-semibold text-[#101B35] dark:text-slate-100">
              {content.headline}
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              {content.detail}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => navigate('/ai')}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[36px] rounded-lg border border-cyan-200 dark:border-cyan-800 bg-white dark:bg-slate-800 text-xs font-semibold text-cyan-900 dark:text-cyan-300 hover:bg-cyan-50 dark:hover:bg-cyan-950/50 transition-colors whitespace-nowrap shrink-0"
        >
          <span>{t('nexoraBi.askNexoraAiBtn')}</span>
          <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
        </button>
      </div>
    </div>
  );
}
