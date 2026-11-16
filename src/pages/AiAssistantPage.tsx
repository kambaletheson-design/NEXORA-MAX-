import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Bot, Loader2, Send, Trash2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { buildBusinessAiSnapshot, computeBusinessAnalytics } from '../lib/analytics';
import { deleteAiReport, saveAiReport } from '../services/firestoreService';
import type { AiReportType, DateRangePreset } from '../types/domain';

export function AiAssistantPage() {
  const { t } = useTranslation();
  const {
    user,
    activeBusiness,
    fmtMoney,
    fmtNum,
    fmtDateTime,
    products,
    sales,
    incomes,
    purchases,
    expenses,
    farms,
    crops,
    harvests,
    vehicles,
    shipments,
    marketplaceOrders,
    aiReports,
    language,
  } = useAuth();
  const [searchParams] = useSearchParams();
  const focusSection = searchParams.get('section');
  const [range, setRange] = useState<DateRangePreset>('30d');
  const [customPrompt, setCustomPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (focusSection === 'reports') {
      const el = document.getElementById('ai-saved-reports');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }, [focusSection]);

  const analytics = useMemo(
    () =>
      computeBusinessAnalytics(
        products,
        sales,
        expenses,
        range,
        incomes,
        purchases,
        activeBusiness?.timezone || 'UTC',
      ),
    [products, sales, expenses, range, incomes, purchases, activeBusiness?.timezone],
  );

  if (!activeBusiness || !user) return null;

  const handleDeleteReport = async (reportId: string) => {
    if (deletingId) return;
    setError(null);
    setDeletingId(reportId);
    try {
      await deleteAiReport(reportId);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setDeletingId(null);
    }
  };

  const runAiAnalysis = async (reportType: AiReportType, promptLabel: string) => {
    setError(null);
    setLoading(true);
    try {
      const idToken = await user.getIdToken();
      const businessContext = buildBusinessAiSnapshot(activeBusiness, analytics, range, {
        farms,
        crops,
        harvests,
        vehicles,
        shipments,
        orders: marketplaceOrders,
      });

      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          reportType,
          language,
          prompt: promptLabel,
          businessContext,
        }),
      });

      const payload = (await res.json().catch(() => null)) as {
        summary?: string;
        model?: string;
        error?: string;
      } | null;

      if (!res.ok || !payload?.summary) {
        throw new Error(payload?.error || t('common.errorOccurred'));
      }

      await saveAiReport({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        reportType,
        prompt: promptLabel,
        summary: payload.summary,
        model: payload.model || 'gemini-2.5-flash',
      });

      if (reportType === 'custom_query') {
        setCustomPrompt('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setLoading(false);
    }
  };

  const quickButtons: Array<{ type: AiReportType; label: string; prompt: string }> = [
    {
      type: 'daily_brief',
      label: t('ai.dailyBrief'),
      prompt: t('ai.dailyBrief'),
    },
    {
      type: 'financial_analysis',
      label: t('ai.financialAnalysis'),
      prompt: t('ai.financialAnalysis'),
    },
    {
      type: 'sales_predictions',
      label: t('ai.salesPredictions'),
      prompt: t('ai.salesPredictions'),
    },
    {
      type: 'stock_predictions',
      label: t('ai.stockPredictions'),
      prompt: t('ai.stockPredictions'),
    },
    {
      type: 'expense_audit',
      label: t('ai.expenseAudit'),
      prompt: t('ai.expenseAudit'),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">{t('ai.title')}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{t('ai.subtitle')}</p>
        </div>

        <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
          {(['7d', '30d', '90d', 'all'] as DateRangePreset[]).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setRange(preset)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                range === preset
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              {t(`dashboard.ranges.${preset}`)}
            </button>
          ))}
        </div>
      </div>

      {/* Live Grounding Snapshot Summary */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
        <div className="text-xs text-slate-500 dark:text-slate-400 mb-3">
          {activeBusiness.name} · {activeBusiness.currency} · {t(`dashboard.ranges.${range}`)}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
          <div>
            <div className="text-xs text-slate-500">{t('dashboard.kpis.revenue')}</div>
            <div className="font-mono-tabular font-semibold mt-0.5">
              {fmtMoney(analytics.revenue)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">{t('dashboard.kpis.expenses')}</div>
            <div className="font-mono-tabular font-semibold mt-0.5">
              {fmtMoney(analytics.expensesTotal)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">{t('dashboard.kpis.netProfit')}</div>
            <div className="font-mono-tabular font-semibold mt-0.5">
              {fmtMoney(analytics.netProfit)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">{t('dashboard.lowStockTitle')}</div>
            <div className="font-mono-tabular font-semibold mt-0.5">
              {fmtNum(analytics.lowStockProducts.length)} / {fmtNum(analytics.activeProductCount)}
            </div>
          </div>
        </div>
      </div>

      {/* Quick Actions & Custom Prompt */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
        <div>
          <h2 className="text-sm font-display font-semibold mb-3">{t('ai.quickActions')}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {quickButtons.map((btn) => (
              <button
                key={btn.type}
                type="button"
                disabled={loading}
                onClick={() => void runAiAnalysis(btn.type, btn.prompt)}
                className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium transition-colors disabled:opacity-50"
              >
                <Bot className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                <span>{btn.label}</span>
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!customPrompt.trim()) return;
            void runAiAnalysis('custom_query', customPrompt.trim());
          }}
          className="flex flex-col sm:flex-row gap-3 pt-2 border-t border-slate-200 dark:border-slate-800"
        >
          <input
            type="text"
            value={customPrompt}
            onChange={(e) => setCustomPrompt(e.target.value)}
            maxLength={500}
            placeholder={t('ai.askPlaceholder')}
            className="flex-1 px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
          <button
            type="submit"
            disabled={loading || !customPrompt.trim()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-teal-700 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>{loading ? t('ai.generating') : t('ai.askButton')}</span>
          </button>
        </form>

        {error && (
          <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Saved Reports History */}
      <div id="ai-saved-reports" className="space-y-4 scroll-mt-20">
        <h2 className="text-base font-display font-semibold">{t('ai.savedReports')}</h2>
        {aiReports.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            {t('ai.emptyReports')}
          </div>
        ) : (
          <div className="space-y-4">
            {aiReports.map((rep) => (
              <article
                key={rep.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-3"
              >
                <div className="flex items-start justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {rep.reportType.replace('_', ' ')} · {rep.model} · {fmtDateTime(rep.createdAt)}
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {rep.prompt}
                    </h3>
                  </div>
                  <button
                    type="button"
                    disabled={deletingId === rep.id}
                    onClick={() => void handleDeleteReport(rep.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 disabled:opacity-50"
                    title={t('common.delete')}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <div className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                  {rep.summary}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
