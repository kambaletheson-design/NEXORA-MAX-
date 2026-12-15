import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BookmarkCheck,
  BookmarkPlus,
  Bot,
  Minus,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useAiAvailability } from '../../lib/aiConfig';
import { buildBusinessAiSnapshot, type BusinessAnalytics } from '../../lib/analytics';
import { buildGroundedDailySummaryBrief } from '../../../shared/dailyReportCalculator';
import { saveAiReport } from '../../services/firestoreService';
import type {
  DailyAiFocusArea,
  DailyAiOperationalSuggestion,
  DailyAiSummaryResult,
  DateRangePreset,
} from '../../types/domain';
import { FEATURE_FLAGS } from '../../config/featureFlags';

interface DailyAiSummaryCardProps {
  analytics: BusinessAnalytics;
  range: DateRangePreset;
}

const AREA_ROUTES: Record<DailyAiOperationalSuggestion['area'], string> = {
  inventory: '/inventory',
  sales: '/sales',
  cashflow: '/reports',
  expenses: '/expenses',
  logistics: FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? '/logistics' : '/track',
  agriculture: FEATURE_FLAGS.ENABLE_AGRICULTURE_MODULE ? '/agriculture' : '/inventory',
};

const FOCUS_AREAS: DailyAiFocusArea[] = ['all', 'cashflow', 'inventory', 'operations'];

function getCacheKey(
  businessId: string,
  todayDate: string,
  range: DateRangePreset,
  focusArea: DailyAiFocusArea,
  language: string,
): string {
  return `nexora_daily_brief_v1:${businessId}:${todayDate}:${range}:${focusArea}:${language}`;
}

function readCachedSummary(key: string): DailyAiSummaryResult | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DailyAiSummaryResult;
    if (!parsed || !parsed.headline || !Array.isArray(parsed.financialTrends)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedSummary(key: string, summary: DailyAiSummaryResult): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(summary));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function formatReportMarkdown(summary: DailyAiSummaryResult): string {
  const lines: string[] = [
    `# ${summary.headline}`,
    '',
    summary.executiveOverview,
    '',
    '## Financial Trends',
    ...summary.financialTrends.map(
      (trend) =>
        `- **${trend.title}** (${trend.metricSummary} · ${trend.direction}): ${trend.insight}`,
    ),
    '',
    '## Operational Suggestions',
    ...summary.operationalSuggestions.map(
      (item) =>
        `- **[${item.priority.toUpperCase()} · ${item.area}]** ${item.action} — *Impact:* ${item.expectedImpact}`,
    ),
  ];

  if (summary.watchouts.length > 0) {
    lines.push('', '## Watchouts', ...summary.watchouts.map((w) => `- ${w}`));
  }
  return lines.join('\n');
}

export function DailyAiSummaryCard({ analytics, range }: DailyAiSummaryCardProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    emailVerified,
    activeBusiness,
    fmtDateTime,
    todayBizDate,
    language,
    farms,
    crops,
    harvests,
    vehicles,
    shipments,
    marketplaceOrders,
    products,
    sales,
    expenses,
    incomes,
    purchases,
    debts,
    smartAlertEvaluation,
  } = useAuth();

  const aiStatus = useAiAvailability();
  const [focusArea, setFocusArea] = useState<DailyAiFocusArea>('all');
  const [summary, setSummary] = useState<DailyAiSummaryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedForKey, setSavedForKey] = useState<string | null>(null);
  const [hiddenOnUnavailable, setHiddenOnUnavailable] = useState(false);
  const autoTriggeredRef = useRef<Set<string>>(new Set());
  const requestSeqRef = useRef(0);

  const cacheKey = useMemo(() => {
    if (!activeBusiness) return '';
    return getCacheKey(activeBusiness.id, todayBizDate, range, focusArea, language);
  }, [activeBusiness, todayBizDate, range, focusArea, language]);

  const generateDailySummary = useCallback(
    async (targetFocus: DailyAiFocusArea = focusArea) => {
      if (!activeBusiness || !user || !emailVerified || aiStatus !== 'available') return;

      const reqId = ++requestSeqRef.current;
      const targetCacheKey = getCacheKey(
        activeBusiness.id,
        todayBizDate,
        range,
        targetFocus,
        language,
      );

      setLoading(true);

      try {
        const businessContext = buildBusinessAiSnapshot(activeBusiness, analytics, range, {
          farms,
          crops,
          harvests,
          vehicles,
          shipments,
          orders: marketplaceOrders,
          products,
          sales,
          expenses,
          incomes,
          purchases,
          debts,
          smartAlertEvaluation,
          todayDate: todayBizDate,
        });

        const sendDailySummary = async (token: string) => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 28_000);
          try {
            return await fetch('/api/ai/daily-summary', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                businessId: activeBusiness.id,
                language,
                todayDate: todayBizDate,
                focusArea: targetFocus,
                businessContext,
              }),
              signal: controller.signal,
            });
          } finally {
            clearTimeout(timer);
          }
        };

        let idToken = await user.getIdToken();
        let res = await sendDailySummary(idToken);
        if (res.status === 401) {
          idToken = await user.getIdToken(true);
          res = await sendDailySummary(idToken);
        }

        const payload = (await res.json().catch(() => null)) as
          | (Partial<DailyAiSummaryResult> & { error?: string; aiConfigured?: boolean })
          | null;

        if (reqId !== requestSeqRef.current) return;

        if (!res.ok || !payload?.headline) {
          const fallbackResult = buildGroundedDailySummaryBrief(
            businessContext,
            language,
            todayBizDate,
            targetFocus,
          ) as DailyAiSummaryResult;
          writeCachedSummary(targetCacheKey, fallbackResult);
          setHiddenOnUnavailable(false);
          setSummary(fallbackResult);
          setSavedForKey(null);
          return;
        }

        const result: DailyAiSummaryResult = {
          headline: payload.headline,
          executiveOverview: payload.executiveOverview || '',
          financialTrends: Array.isArray(payload.financialTrends) ? payload.financialTrends : [],
          operationalSuggestions: Array.isArray(payload.operationalSuggestions)
            ? payload.operationalSuggestions
            : [],
          watchouts: Array.isArray(payload.watchouts) ? payload.watchouts : [],
          model: payload.model || 'gemini-4-hydrogen',
          language: payload.language || language,
          todayDate: payload.todayDate || todayBizDate,
          focusArea: targetFocus,
          generatedAt: payload.generatedAt || new Date().toISOString(),
        };

        writeCachedSummary(targetCacheKey, result);
        setHiddenOnUnavailable(false);
        setSummary(result);
        setSavedForKey(null);
      } catch {
        if (reqId !== requestSeqRef.current) return;
        const businessContext = buildBusinessAiSnapshot(activeBusiness, analytics, range, {
          farms,
          crops,
          harvests,
          vehicles,
          shipments,
          orders: marketplaceOrders,
          products,
          sales,
          expenses,
          incomes,
          purchases,
          debts,
          smartAlertEvaluation,
          todayDate: todayBizDate,
        });
        const fallbackResult = buildGroundedDailySummaryBrief(
          businessContext,
          language,
          todayBizDate,
          targetFocus,
        ) as DailyAiSummaryResult;
        writeCachedSummary(targetCacheKey, fallbackResult);
        setHiddenOnUnavailable(false);
        setSummary(fallbackResult);
        setSavedForKey(null);
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [
      activeBusiness,
      aiStatus,
      analytics,
      crops,
      debts,
      emailVerified,
      expenses,
      farms,
      focusArea,
      harvests,
      incomes,
      language,
      marketplaceOrders,
      products,
      purchases,
      range,
      sales,
      shipments,
      smartAlertEvaluation,
      todayBizDate,
      user,
      vehicles,
    ],
  );

  // Restore cached daily summary or run initial daily generation once per day/business/language
  useEffect(() => {
    if (!activeBusiness || !user || !emailVerified || !cacheKey || aiStatus !== 'available') {
      return;
    }

    const cached = readCachedSummary(cacheKey);
    if (cached) {
      setSummary(cached);
      setHiddenOnUnavailable(false);
      return;
    }

    const dailyBootKey = `${activeBusiness.id}:${todayBizDate}:${language}`;
    if (focusArea === 'all' && !autoTriggeredRef.current.has(dailyBootKey)) {
      autoTriggeredRef.current.add(dailyBootKey);
      void generateDailySummary('all');
    } else {
      setSummary(null);
    }
  }, [
    activeBusiness,
    aiStatus,
    cacheKey,
    emailVerified,
    focusArea,
    generateDailySummary,
    language,
    todayBizDate,
    user,
  ]);

  if (!activeBusiness || !user || aiStatus !== 'available' || (hiddenOnUnavailable && !summary)) {
    return null;
  }

  const handleSaveToReports = async () => {
    if (!summary || saving || savedForKey === cacheKey) return;
    setSaving(true);
    try {
      await saveAiReport({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        reportType: 'daily_brief',
        prompt: `${t('dashboard.aiDaily.title')} · ${todayBizDate} (${t(`dashboard.ranges.${range}`)})`,
        summary: formatReportMarkdown(summary),
        model: summary.model || 'gemini-4-hydrogen',
      });
      setSavedForKey(cacheKey);
    } catch {
      // Ignore save error silently without displaying key error chrome
    } finally {
      setSaving(false);
    }
  };

  const handleFocusChange = (nextFocus: DailyAiFocusArea) => {
    if (nextFocus === focusArea) return;
    setFocusArea(nextFocus);
    const nextKey = getCacheKey(activeBusiness.id, todayBizDate, range, nextFocus, language);
    const cached = readCachedSummary(nextKey);
    if (!cached && !loading) {
      void generateDailySummary(nextFocus);
    }
  };

  const isSaved = savedForKey === cacheKey;

  return (
    <section
      aria-label={t('dashboard.aiDaily.title')}
      className="relative bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(16,27,53,0.03)]"
    >
      <div aria-hidden="true" className="h-1 w-full bg-gradient-to-r from-[#06B6D4] to-[#079B87]" />
      {/* Top Bar */}
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-br from-cyan-50/55 via-white to-teal-50/40 dark:from-cyan-950/20 dark:via-slate-900 dark:to-teal-950/15 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-cyan-50 dark:bg-cyan-950/60 border border-cyan-200 dark:border-cyan-800 text-cyan-800 dark:text-cyan-300 flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4 shrink-0" />
            </div>
            <h2 className="text-base font-display font-bold text-[#101B35] dark:text-slate-100 truncate">
              {t('dashboard.aiDaily.title')}
            </h2>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-mono-tabular">{todayBizDate}</span>
            <span aria-hidden="true">·</span>
            <span>{activeBusiness.currency}</span>
            <span aria-hidden="true">·</span>
            <span>{t(`dashboard.ranges.${range}`)}</span>
            {summary?.generatedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">
                  {t('dashboard.aiDaily.generatedAt')} {fmtDateTime(summary.generatedAt)}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Focus Filter Segmented Control */}
          <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg">
            {FOCUS_AREAS.map((area) => (
              <button
                key={area}
                type="button"
                disabled={loading}
                onClick={() => handleFocusChange(area)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                  focusArea === area
                    ? 'bg-white dark:bg-slate-900 text-[#101B35] dark:text-cyan-300 font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {t(`dashboard.aiDaily.focus.${area}`)}
              </button>
            ))}
          </div>

          {summary && (
            <button
              type="button"
              disabled={saving || isSaved}
              onClick={() => void handleSaveToReports()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {isSaved ? (
                <BookmarkCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <BookmarkPlus className="w-3.5 h-3.5" />
              )}
              <span>
                {isSaved ? t('dashboard.aiDaily.savedReport') : t('dashboard.aiDaily.saveReport')}
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={loading}
            onClick={() => void generateDailySummary(focusArea)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#0891B2] to-[#079B87] text-white text-xs font-semibold hover:opacity-95 transition-opacity whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>
              {loading
                ? t('dashboard.aiDaily.generating')
                : summary
                  ? t('dashboard.aiDaily.refresh')
                  : t('dashboard.aiDaily.generate')}
            </span>
          </button>
        </div>
      </div>

      {/* Loading Skeleton State */}
      {loading && !summary && (
        <div className="p-5 sm:p-6 space-y-5 animate-pulse">
          <div className="space-y-2">
            <div className="h-5 w-2/3 max-w-md bg-slate-200 dark:bg-slate-800 rounded" />
            <div className="h-4 w-full max-w-3xl bg-slate-100 dark:bg-slate-800/70 rounded" />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="space-y-3">
              <div className="h-4 w-36 bg-slate-200 dark:bg-slate-800 rounded" />
              <div className="h-16 bg-slate-100 dark:bg-slate-800/60 rounded-lg" />
              <div className="h-16 bg-slate-100 dark:bg-slate-800/60 rounded-lg" />
              <div className="h-16 bg-slate-100 dark:bg-slate-800/60 rounded-lg" />
            </div>
            <div className="space-y-3">
              <div className="h-4 w-44 bg-slate-200 dark:bg-slate-800 rounded" />
              <div className="h-16 bg-slate-100 dark:bg-slate-800/60 rounded-lg" />
              <div className="h-16 bg-slate-100 dark:bg-slate-800/60 rounded-lg" />
              <div className="h-16 bg-slate-100 dark:bg-slate-800/60 rounded-lg" />
            </div>
          </div>
        </div>
      )}

      {/* Empty State */}
      {!loading && !summary && (
        <div className="px-5 py-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {t('dashboard.aiDaily.subtitle')}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('dashboard.aiDaily.emptyPrompt')}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/ai')}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {t('dashboard.aiDaily.openAdvisor')}
            </button>
            <button
              type="button"
              onClick={() => void generateDailySummary(focusArea)}
              className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-teal-700 whitespace-nowrap"
            >
              {t('dashboard.aiDaily.generate')}
            </button>
          </div>
        </div>
      )}

      {/* Populated Daily Brief */}
      {summary && (
        <div>
          {/* Executive Overview Band */}
          <div className="px-5 py-4 bg-slate-50/70 dark:bg-slate-800/30 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm sm:text-base font-display font-semibold text-slate-900 dark:text-slate-100 text-balance">
              {summary.headline}
            </h3>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-4xl">
              {summary.executiveOverview}
            </p>
          </div>

          {/* 2-Column Trends & Operational Suggestions Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
            {/* Financial Trends */}
            <div className="lg:col-span-6 p-5">
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                  {t('dashboard.aiDaily.trendsHeading')}
                </h4>
                <button
                  type="button"
                  onClick={() => navigate('/reports')}
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline whitespace-nowrap"
                >
                  {t('nav.reports')}
                </button>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {summary.financialTrends.map((trend, idx) => {
                  const directionMeta =
                    trend.direction === 'up'
                      ? {
                          Icon: ArrowUpRight,
                          textClass: 'text-emerald-700 dark:text-emerald-400',
                          label: t('dashboard.aiDaily.direction.up'),
                        }
                      : trend.direction === 'down'
                        ? {
                            Icon: ArrowDownRight,
                            textClass: 'text-red-600 dark:text-red-400',
                            label: t('dashboard.aiDaily.direction.down'),
                          }
                        : trend.direction === 'attention'
                          ? {
                              Icon: AlertTriangle,
                              textClass: 'text-amber-700 dark:text-amber-400',
                              label: t('dashboard.aiDaily.direction.attention'),
                            }
                          : {
                              Icon: Minus,
                              textClass: 'text-slate-600 dark:text-slate-400',
                              label: t('dashboard.aiDaily.direction.stable'),
                            };
                  const DirIcon = directionMeta.Icon;

                  return (
                    <div key={`${trend.title}-${idx}`} className="py-3 first:pt-1 last:pb-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                          {trend.title}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap ${directionMeta.textClass}`}
                        >
                          <DirIcon className="w-3.5 h-3.5 shrink-0" />
                          <span>{directionMeta.label}</span>
                        </span>
                      </div>
                      {trend.metricSummary && (
                        <div className="mt-0.5 text-xs font-mono-tabular text-slate-700 dark:text-slate-300">
                          {trend.metricSummary}
                        </div>
                      )}
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        {trend.insight}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Operational Suggestions */}
            <div className="lg:col-span-6 p-5">
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                  {t('dashboard.aiDaily.suggestionsHeading')}
                </h4>
                <button
                  type="button"
                  onClick={() => navigate('/ai')}
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline whitespace-nowrap"
                >
                  {t('dashboard.aiDaily.openAdvisor')}
                </button>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {summary.operationalSuggestions.map((item, idx) => {
                  const priorityColor =
                    item.priority === 'high'
                      ? 'text-red-700 dark:text-red-400'
                      : item.priority === 'medium'
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-600 dark:text-slate-400';
                  const targetRoute = AREA_ROUTES[item.area] || '/';

                  return (
                    <div key={`${item.area}-${idx}`} className="py-3 first:pt-1 last:pb-0">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className={`font-medium ${priorityColor}`}>
                            {t(`dashboard.aiDaily.priority.${item.priority}`)}
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                            ·
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            {t(`dashboard.aiDaily.areas.${item.area}`)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate(targetRoute)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline whitespace-nowrap"
                        >
                          <span>{t('dashboard.aiDaily.openModule')}</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                      <p className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug">
                        {item.action}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        {item.expectedImpact}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Watchouts Footer Strip (only when present) */}
          {summary.watchouts.length > 0 && (
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-amber-50/40 dark:bg-amber-950/20 flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-4">
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 shrink-0 pt-0.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{t('dashboard.aiDaily.watchoutsHeading')}</span>
              </div>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-700 dark:text-slate-300">
                {summary.watchouts.map((note, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    {idx > 0 && (
                      <span
                        aria-hidden="true"
                        className="hidden sm:inline text-slate-400 dark:text-slate-600"
                      >
                        ·
                      </span>
                    )}
                    <span>{note}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
