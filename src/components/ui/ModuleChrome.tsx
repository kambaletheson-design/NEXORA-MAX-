import type { ComponentType, ReactNode } from 'react';
import { getModuleTheme, type ModuleKey } from '../../lib/moduleTheme';
import { MoneyText } from './MoneyText';

interface ModuleHeaderProps {
  module: ModuleKey;
  icon: ComponentType<{ className?: string }>;
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/**
 * Consistent NEXORA MAX module header with recognizable module color identity,
 * crisp white readability, dark-navy typography, and responsive action wrapping.
 */
export function ModuleHeader({
  module,
  icon: Icon,
  title,
  subtitle,
  badge,
  actions,
  className = '',
}: ModuleHeaderProps) {
  const theme = getModuleTheme(module);

  return (
    <section
      className={`relative overflow-hidden rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-[0_1px_3px_rgba(16,27,53,0.04)] ${className}`}
    >
      <div aria-hidden="true" className={`h-1 w-full ${theme.topBarClass}`} />
      <div
        className={`p-4 sm:p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4 ${theme.headerGradient}`}
      >
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <div
            className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 shadow-xs ${theme.iconBoxClass}`}
          >
            <Icon className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight text-[#101B35] dark:text-white leading-snug">
                {title}
              </h1>
              {badge}
            </div>
            {subtitle && (
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {actions}
          </div>
        )}
      </div>
    </section>
  );
}

interface ModuleStatCardProps {
  module?: ModuleKey;
  label: string;
  value: string;
  isMoney?: boolean;
  subtext?: string;
  icon?: ComponentType<{ className?: string }>;
  onClick?: () => void;
  className?: string;
  valueClassName?: string;
}

/**
 * Clean white KPI card accented by its module color (or override module key for multi-color dashboards).
 * Automatically delegates large monetary values to MoneyText so trailing digits never clip.
 */
export function ModuleStatCard({
  module = 'dashboard',
  label,
  value,
  isMoney = false,
  subtext,
  icon: Icon,
  onClick,
  className = '',
  valueClassName = '',
}: ModuleStatCardProps) {
  const theme = getModuleTheme(module);
  const interactive = Boolean(onClick);
  const Tag = interactive ? 'button' : 'div';

  return (
    <Tag
      {...(interactive ? { type: 'button' as const, onClick } : {})}
      className={`group relative overflow-hidden text-start w-full p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-[0_2px_10px_rgba(16,27,53,0.04)] nx-card-hover ${theme.cardHoverBorder} ${
        interactive ? 'cursor-pointer focus:outline-none focus-visible:ring-2 ' + theme.focusRing : ''
      } ${className}`}
    >
      <div className="flex items-start justify-between gap-2.5">
        <span className="text-[11px] sm:text-xs font-semibold text-slate-500 dark:text-slate-400 leading-snug">
          {label}
        </span>
        {Icon && (
          <div
            className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105 ${theme.iconBoxClass}`}
          >
            <Icon className="w-4 h-4" />
          </div>
        )}
      </div>

      <div className="mt-2 min-w-0">
        {isMoney ? (
          <MoneyText
            value={value}
            className={`text-[#101B35] dark:text-white ${valueClassName}`}
          />
        ) : (
          <div
            className={`font-display text-lg sm:text-xl font-bold tracking-tight font-mono-tabular text-[#101B35] dark:text-white break-words ${valueClassName}`}
          >
            {value}
          </div>
        )}
      </div>

      {subtext && (
        <div className={`mt-1.5 text-[11px] font-medium whitespace-normal break-words leading-snug ${theme.accentText}`}>
          {subtext}
        </div>
      )}
    </Tag>
  );
}

export type SemanticBadgeTone =
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
  | 'indigo'
  | 'purple'
  | 'neutral';

const TONE_MAP: Record<SemanticBadgeTone, string> = {
  success:
    'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  warning:
    'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  danger:
    'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  info:
    'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
  indigo:
    'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800',
  purple:
    'bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800',
  neutral:
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

interface StatusBadgeProps {
  tone?: SemanticBadgeTone;
  children: ReactNode;
  className?: string;
}

export function StatusBadge({
  tone = 'neutral',
  children,
  className = '',
}: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold whitespace-nowrap ${TONE_MAP[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export interface DistributionBarItem {
  label: string;
  value: number;
  displayValue: string;
  hex?: string;
}

interface ModuleBarDistributionChartProps {
  module: ModuleKey;
  title: string;
  subtitle?: string;
  items: DistributionBarItem[];
  emptyText?: string;
  className?: string;
}

/**
 * Lightweight, responsive pure-CSS/SVG horizontal distribution chart matching the module's color identity.
 */
export function ModuleBarDistributionChart({
  module,
  title,
  subtitle,
  items,
  emptyText,
  className = '',
}: ModuleBarDistributionChartProps) {
  const theme = getModuleTheme(module);
  const maxVal = Math.max(1, ...items.map((i) => Math.abs(i.value)));

  return (
    <div
      className={`p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 ${className}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3.5">
        <h3 className="font-display text-sm font-bold text-[#101B35] dark:text-white">
          {title}
        </h3>
        {subtitle && (
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {subtitle}
          </span>
        )}
      </div>

      {items.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
          {emptyText || '—'}
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item, idx) => {
            const pct = Math.max(4, Math.min(100, (Math.abs(item.value) / maxVal) * 100));
            const barHex = item.hex || (idx % 2 === 0 ? theme.hex : theme.secondaryHex);
            return (
              <div key={`${item.label}-${idx}`} className="space-y-1">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                    {item.label}
                  </span>
                  <span className="font-mono-tabular font-semibold text-[#101B35] dark:text-slate-100 shrink-0">
                    {item.displayValue}
                  </span>
                </div>
                <div className="h-2 w-full rounded-md bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-md transition-all duration-300"
                    style={{ width: `${pct}%`, backgroundColor: barHex }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export interface SparkBarPoint {
  label: string;
  value: number;
}

interface ModuleSparkBarsProps {
  module: ModuleKey;
  title: string;
  totalLabel?: string;
  points: SparkBarPoint[];
  emptyText?: string;
  className?: string;
}

/**
 * Compact responsive SVG bar chart for 7-day / 6-period module velocity.
 */
export function ModuleSparkBars({
  module,
  title,
  totalLabel,
  points,
  emptyText,
  className = '',
}: ModuleSparkBarsProps) {
  const theme = getModuleTheme(module);
  const maxVal = Math.max(1, ...points.map((p) => Math.max(0, p.value)));
  const hasAny = points.some((p) => p.value > 0);

  return (
    <div
      className={`p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 className="font-display text-sm font-bold text-[#101B35] dark:text-white">
          {title}
        </h3>
        {totalLabel && (
          <span
            className={`px-2 py-0.5 rounded-lg border text-[11px] font-semibold font-mono-tabular ${theme.badgeClass}`}
          >
            {totalLabel}
          </span>
        )}
      </div>

      {!hasAny || points.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
          {emptyText || '—'}
        </div>
      ) : (
        <div className="pt-1">
          <div className="grid gap-1.5 items-end h-28" style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}>
            {points.map((pt, i) => {
              const heightPct = pt.value <= 0 ? 4 : Math.max(10, Math.round((pt.value / maxVal) * 100));
              const isPeak = pt.value === maxVal && pt.value > 0;
              return (
                <div key={`${pt.label}-${i}`} className="flex flex-col items-center justify-end h-full min-w-0 group">
                  <div className="w-full flex-1 flex items-end justify-center px-0.5">
                    <div
                      title={`${pt.label}: ${pt.value}`}
                      className="w-full max-w-[28px] rounded-t-md transition-all duration-200 group-hover:opacity-85"
                      style={{
                        height: `${heightPct}%`,
                        backgroundColor: isPeak ? theme.hex : `${theme.hex}99`,
                      }}
                    />
                  </div>
                  <span className="mt-1.5 text-[10px] font-medium text-slate-500 dark:text-slate-400 truncate max-w-full">
                    {pt.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
