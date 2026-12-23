import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  GrowthRadarDailyPoint,
  GrowthRadarDataCompleteness,
  GrowthRadarExpenseCategory,
  GrowthRadarPeriodMetrics,
} from '../../../shared/growthRadarEngine';

interface TrendChartProps {
  points: GrowthRadarDailyPoint[];
  fmtMoney: (n: number) => string;
  fmtNum: (n: number) => string;
}

export function GrowthRadarTrendChart({ points, fmtMoney, fmtNum }: TrendChartProps) {
  const { t } = useTranslation();
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const hasData = points.some((p) => p.revenue > 0 || p.expenses > 0);
  const maxVal = Math.max(1, ...points.map((p) => Math.max(p.revenue, p.expenses)));
  const activePoint = selectedIdx !== null ? points[selectedIdx] ?? null : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
          {t('growthRadar.charts.trend14Title')}
        </h3>
        <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#079B87]" aria-hidden="true" />
            {t('growthRadar.charts.revenueLabel')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-slate-400 dark:bg-slate-500" aria-hidden="true" />
            {t('growthRadar.charts.expensesLabel')}
          </span>
        </div>
      </div>

      {!hasData ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 px-4 py-8 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
          {t('growthRadar.charts.noTrendData')}
        </div>
      ) : (
        <div className="space-y-3">
          {activePoint && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs">
              <span className="font-semibold text-[#101B35] dark:text-white">{activePoint.label}</span>
              <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
                <span className="text-[#079B87] dark:text-teal-300">
                  {t('growthRadar.charts.revenueLabel')}: {fmtMoney(activePoint.revenue)} ({fmtNum(activePoint.orders)})
                </span>
                <span className="text-slate-600 dark:text-slate-300">
                  {t('growthRadar.charts.expensesLabel')}: {fmtMoney(activePoint.expenses)}
                </span>
              </div>
            </div>
          )}

          <div className="overflow-x-auto pb-1">
            <div className="grid grid-cols-14 gap-1.5 sm:gap-2 min-w-[520px] items-end h-44 pt-4 px-1">
              {points.map((pt, idx) => {
                const revH = pt.revenue > 0 ? Math.max(6, Math.round((pt.revenue / maxVal) * 100)) : 2;
                const expH = pt.expenses > 0 ? Math.max(6, Math.round((pt.expenses / maxVal) * 100)) : 2;
                const isSelected = selectedIdx === idx;
                return (
                  <button
                    key={pt.date}
                    type="button"
                    onClick={() => setSelectedIdx(isSelected ? null : idx)}
                    onMouseEnter={() => setSelectedIdx(idx)}
                    aria-label={`${pt.label}: ${fmtMoney(pt.revenue)} sales, ${fmtMoney(pt.expenses)} expenses`}
                    className={`flex flex-col items-center justify-end h-full gap-1.5 rounded-lg p-1 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40 ${
                      isSelected ? 'bg-slate-100 dark:bg-slate-800/80' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="w-full flex-1 flex items-end justify-center gap-0.5 sm:gap-1">
                      <span
                        style={{ height: `${revH}%` }}
                        className={`w-1/2 max-w-[10px] rounded-t-sm transition-all ${
                          pt.revenue > 0 ? 'bg-[#079B87]' : 'bg-slate-200 dark:bg-slate-800'
                        }`}
                      />
                      <span
                        style={{ height: `${expH}%` }}
                        className={`w-1/2 max-w-[10px] rounded-t-sm transition-all ${
                          pt.expenses > 0 ? 'bg-slate-400 dark:bg-slate-500' : 'bg-slate-200/70 dark:bg-slate-800/70'
                        }`}
                      />
                    </div>
                    <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {pt.date.slice(8)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {t('growthRadar.charts.tapBarHint')}
          </p>
        </div>
      )}
    </div>
  );
}

interface PeriodComparisonChartProps {
  metrics: GrowthRadarPeriodMetrics;
  fmtMoney: (n: number) => string;
}

export function GrowthRadarPeriodComparisonBars({ metrics, fmtMoney }: PeriodComparisonChartProps) {
  const { t } = useTranslation();
  const maxVal = Math.max(
    1,
    metrics.currentRevenue,
    metrics.previousRevenue,
    metrics.currentExpenses,
    metrics.previousExpenses,
  );

  const rows = [
    {
      label: t('growthRadar.charts.revenueLabel'),
      current: metrics.currentRevenue,
      previous: metrics.previousRevenue,
      color: 'bg-[#079B87]',
      prevColor: 'bg-teal-200 dark:bg-teal-900',
    },
    {
      label: t('growthRadar.charts.expensesLabel'),
      current: metrics.currentExpenses,
      previous: metrics.previousExpenses,
      color: 'bg-[#101B35] dark:bg-slate-300',
      prevColor: 'bg-slate-300 dark:bg-slate-700',
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
          {t('growthRadar.charts.periodComparisonTitle')}
        </h3>
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {metrics.currentLabel} vs {metrics.previousLabel}
        </span>
      </div>
      <div className="space-y-4">
        {rows.map((row) => {
          const curPct = row.current > 0 ? Math.max(3, Math.round((row.current / maxVal) * 100)) : 0;
          const prevPct = row.previous > 0 ? Math.max(3, Math.round((row.previous / maxVal) * 100)) : 0;
          return (
            <div key={row.label} className="space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                <span>{row.label}</span>
                <span className="font-mono tabular-nums">
                  {fmtMoney(row.current)} / {fmtMoney(row.previous)}
                </span>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="w-20 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {metrics.currentLabel}
                  </span>
                  <div className="flex-1 h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className={`h-full rounded-full ${row.color} transition-all`} style={{ width: `${curPct}%` }} />
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-20 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {metrics.previousLabel}
                  </span>
                  <div className="flex-1 h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className={`h-full rounded-full ${row.prevColor} transition-all`} style={{ width: `${prevPct}%` }} />
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface ExpenseBreakdownProps {
  categories: GrowthRadarExpenseCategory[];
  fmtMoney: (n: number) => string;
}

export function GrowthRadarExpenseBreakdown({ categories, fmtMoney }: ExpenseBreakdownProps) {
  const { t } = useTranslation();

  if (categories.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 px-4 py-6 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
        {t('growthRadar.charts.noExpenseData')}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
        {t('growthRadar.charts.expenseBreakdownTitle')}
      </h3>
      <div className="space-y-3">
        {categories.map((cat) => (
          <div key={cat.category} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                {cat.category}
              </span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                {fmtMoney(cat.amount)} · {cat.sharePct}%
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#101B35] dark:bg-teal-400 transition-all"
                style={{ width: `${Math.max(4, Math.min(100, cat.sharePct))}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface CompletenessCardProps {
  completeness: GrowthRadarDataCompleteness;
  onNavigate: (path: string) => void;
}

export function GrowthRadarCompletenessPanel({ completeness, onNavigate }: CompletenessCardProps) {
  const { t } = useTranslation();

  const metrics = [
    {
      label: t('growthRadar.completeness.salesDays'),
      value: `${completeness.salesDaysLast30} / 30`,
      pct: Math.min(100, Math.round((completeness.salesDaysLast30 / 14) * 100)),
    },
    {
      label: t('growthRadar.completeness.productCosts'),
      value: completeness.productCostCoveragePct !== null ? `${completeness.productCostCoveragePct}%` : '—',
      pct: completeness.productCostCoveragePct ?? 0,
    },
    {
      label: t('growthRadar.completeness.debtDates'),
      value: completeness.debtsWithDueDatePct !== null ? `${completeness.debtsWithDueDatePct}%` : '—',
      pct: completeness.debtsWithDueDatePct ?? 0,
    },
    {
      label: t('growthRadar.completeness.customerLinks'),
      value: completeness.customersAttributedPct !== null ? `${completeness.customersAttributedPct}%` : '—',
      pct: completeness.customersAttributedPct ?? 0,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
          {t('growthRadar.completeness.title')}
        </h3>
        <span className="font-mono tabular-nums text-sm font-bold text-[#079B87] dark:text-teal-300">
          {completeness.overallPct}%
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {metrics.map((m) => (
          <div
            key={m.label}
            className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-3 space-y-2 bg-slate-50/50 dark:bg-slate-950/40"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-400">{m.label}</span>
              <span className="font-mono tabular-nums font-semibold text-[#101B35] dark:text-white">
                {m.value}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#079B87] transition-all"
                style={{ width: `${Math.max(0, Math.min(100, m.pct))}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      {completeness.gaps.length > 0 && (
        <div className="space-y-2 pt-1">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            {t('growthRadar.completeness.gapsHeading')}
          </p>
          <ul className="space-y-2">
            {completeness.gaps.map((gap) => (
              <li
                key={gap.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900/50 rounded-xl px-3 py-2.5"
              >
                <span>{gap.label}</span>
                <button
                  type="button"
                  onClick={() => onNavigate(gap.actionPath)}
                  className="self-start sm:self-center text-xs font-semibold text-[#079B87] dark:text-teal-300 hover:underline whitespace-nowrap min-h-[36px] flex items-center"
                >
                  {t('growthRadar.openModule')} →
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
