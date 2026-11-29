import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DailyTrendPoint } from '../../lib/analytics';
import {
  formatCurrency,
  formatDateShort,
  type RegionalFormatOptions,
} from '../../lib/format';
import type { SupportedCurrency } from '../../types/domain';

interface RevenueTrendChartProps {
  data: DailyTrendPoint[];
  currency: SupportedCurrency;
  regionalFormat?: RegionalFormatOptions;
  emptyText: string;
}

export function RevenueTrendChart({
  data,
  currency,
  regionalFormat,
  emptyText,
}: RevenueTrendChartProps) {
  const { t } = useTranslation();
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="h-64 flex items-center justify-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg text-sm text-slate-500 dark:text-slate-400">
        {emptyText}
      </div>
    );
  }

  const visible = data.slice(-18);
  const maxVal = Math.max(
    1,
    ...visible.flatMap((d) => [d.revenue, d.expenses, Math.abs(d.netProfit)]),
  );

  const width = 760;
  const height = 240;
  const padLeft = 16;
  const padRight = 16;
  const padTop = 20;
  const padBottom = 34;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const slotW = chartW / visible.length;
  const barW = Math.min(20, Math.max(6, slotW * 0.28));

  const activePoint = hoveredIdx !== null ? visible[hoveredIdx] : visible[visible.length - 1];

  return (
    <div className="space-y-4">
      {/* Interactive Legend & Active Point Summary */}
      <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex items-center gap-5 text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#10B981]" />
            {t('dashboard.kpis.revenue')}
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#8B5CF6]" />
            {t('dashboard.kpis.expenses')}
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="w-3 h-0.5 bg-[#101B35] dark:bg-[#06B6D4]" />
            {t('dashboard.kpis.netProfit')}
          </span>
        </div>
        {activePoint && (
          <div className="flex flex-wrap items-center gap-4 font-mono-tabular text-slate-700 dark:text-slate-200">
            <span className="text-slate-500 dark:text-slate-400">
              {formatDateShort(activePoint.date, regionalFormat)}
            </span>
            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
              {formatCurrency(activePoint.revenue, currency, regionalFormat)}
            </span>
            <span className="text-violet-700 dark:text-violet-400 font-medium">
              {formatCurrency(activePoint.expenses, currency, regionalFormat)}
            </span>
            <span
              className={
                activePoint.netProfit >= 0
                  ? 'text-[#079B87] dark:text-teal-400 font-semibold'
                  : 'text-rose-600 dark:text-rose-400 font-semibold'
              }
            >
              {formatCurrency(activePoint.netProfit, currency, regionalFormat)}
            </span>
          </div>
        )}
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-60 min-w-[480px]"
          role="img"
          aria-label={t('dashboard.trendTitle')}
        >
          {/* Horizontal gridlines */}
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = padTop + chartH * (1 - ratio);
            return (
              <line
                key={ratio}
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeWidth={1}
              />
            );
          })}

          {/* Bars */}
          {visible.map((point, idx) => {
            const cx = padLeft + idx * slotW + slotW / 2;
            const revH = (point.revenue / maxVal) * chartH;
            const expH = (point.expenses / maxVal) * chartH;
            const isHovered = hoveredIdx === idx;

            return (
              <g
                key={point.date}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className="cursor-pointer"
              >
                <rect
                  x={cx - slotW / 2}
                  y={padTop}
                  width={slotW}
                  height={chartH}
                  fill="transparent"
                />
                {isHovered && (
                  <rect
                    x={cx - slotW / 2 + 2}
                    y={padTop}
                    width={slotW - 4}
                    height={chartH}
                    rx={4}
                    className="fill-slate-100/80 dark:fill-slate-800/50"
                  />
                )}
                {/* Revenue bar (Emerald Green) */}
                <rect
                  x={cx - barW - 1.5}
                  y={padTop + chartH - revH}
                  width={barW}
                  height={Math.max(2, revH)}
                  rx={3}
                  fill="#10B981"
                  className="transition-opacity"
                />
                {/* Expense bar (Finance Purple) */}
                <rect
                  x={cx + 1.5}
                  y={padTop + chartH - expH}
                  width={barW}
                  height={Math.max(2, expH)}
                  rx={3}
                  fill="#8B5CF6"
                  className="transition-opacity"
                />
                {/* Date label */}
                {(visible.length <= 10 || idx % 2 === 0 || idx === visible.length - 1) && (
                  <text
                    x={cx}
                    y={height - 10}
                    textAnchor="middle"
                    className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
                  >
                    {point.date.slice(5)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Net profit polyline */}
          {visible.length > 1 && (
            <polyline
              fill="none"
              strokeWidth={2.25}
              className="stroke-[#101B35] dark:stroke-[#06B6D4]"
              points={visible
                .map((point, idx) => {
                  const cx = padLeft + idx * slotW + slotW / 2;
                  const clamped = Math.max(0, point.netProfit);
                  const y = padTop + chartH - (clamped / maxVal) * chartH;
                  return `${cx},${y}`;
                })
                .join(' ')}
            />
          )}

          {/* Net profit vertices */}
          {visible.map((point, idx) => {
            const cx = padLeft + idx * slotW + slotW / 2;
            const clamped = Math.max(0, point.netProfit);
            const y = padTop + chartH - (clamped / maxVal) * chartH;
            return (
              <circle
                key={`dot-${point.date}`}
                cx={cx}
                cy={y}
                r={hoveredIdx === idx ? 4.5 : 3}
                className="fill-[#101B35] dark:fill-[#06B6D4]"
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}
