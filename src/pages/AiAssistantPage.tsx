import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Bell,
  Bot,
  Boxes,
  FileBarChart2,
  Lightbulb,
  Loader2,
  MessageSquare,
  Send,
  ShieldAlert,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  ModuleBarDistributionChart,
  ModuleHeader,
  ModuleStatCard,
  StatusBadge,
} from '../components/ui/ModuleChrome';
import { markAiUnavailable, useAiAvailability } from '../lib/aiConfig';
import { buildBusinessAiSnapshot, computeBusinessAnalytics } from '../lib/analytics';
import { computeBusinessIntelligence } from '../../shared/businessIntelligence';
import { deleteAiReport, saveAiReport } from '../services/firestoreService';
import {
  subscribeSecurityAlerts,
  subscribeStockMovements,
} from '../services/securityService';
import type {
  AiReportType,
  DateRangePreset,
  SecurityAlertRecord,
  StockMovementRecord,
} from '../types/domain';

type BiTab = 'chat' | 'inventory' | 'forecast' | 'advisor' | 'reports';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  note?: string;
}

export function AiAssistantPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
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
    smartAlertEvaluation,
    language,
  } = useAuth();
  const [searchParams] = useSearchParams();
  const focusSection = searchParams.get('section');
  const aiStatus = useAiAvailability();

  const [activeTab, setActiveTab] = useState<BiTab>(
    focusSection === 'reports' ? 'reports' : 'chat',
  );
  const [range, setRange] = useState<DateRangePreset>('30d');
  const [envMode, setEnvMode] = useState<'production' | 'sandbox'>('production');
  const [customPrompt, setCustomPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Live security & stock movement subscriptions for Fraud AI & Smart Inventory
  const [securityAlerts, setSecurityAlerts] = useState<SecurityAlertRecord[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovementRecord[]>([]);

  // Interactive AI Chat state
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);

  useEffect(() => {
    if (focusSection === 'reports') {
      setActiveTab('reports');
    }
  }, [focusSection]);

  useEffect(() => {
    if (!user || !activeBusiness) return;
    const unsubAlerts = subscribeSecurityAlerts(
      activeBusiness.ownerId,
      activeBusiness.id,
      setSecurityAlerts,
    );
    const unsubMoves = subscribeStockMovements(
      activeBusiness.ownerId,
      activeBusiness.id,
      setStockMovements,
    );
    return () => {
      unsubAlerts();
      unsubMoves();
    };
  }, [user, activeBusiness]);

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

  const lookbackDays = range === '7d' ? 7 : range === '90d' ? 90 : 30;
  const intelligence = useMemo(
    () =>
      computeBusinessIntelligence({
        products,
        sales: analytics.filteredSales,
        expenses: analytics.filteredExpenses,
        stockMovements,
        securityAlerts,
        lookbackDays,
      }),
    [products, analytics.filteredSales, analytics.filteredExpenses, stockMovements, securityAlerts, lookbackDays],
  );

  if (!activeBusiness || !user) return null;

  const isSw = language === 'sw';

  const handleDeleteReport = async (reportId: string) => {
    if (deletingId) return;
    setDeletingId(reportId);
    try {
      await deleteAiReport(reportId);
    } catch {
      // Ignore delete error without red banner
    } finally {
      setDeletingId(null);
    }
  };

  const handleSendChat = async (promptText?: string) => {
    const text = (promptText ?? chatInput).trim();
    if (!text || chatLoading) return;
    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', text };
    const nextHistory = [...chatMessages, userMsg];
    setChatMessages(nextHistory);
    setChatInput('');
    setChatLoading(true);

    try {
      const idToken = await user.getIdToken();
      const baseContext = buildBusinessAiSnapshot(activeBusiness, analytics, range, {
        farms,
        crops,
        harvests,
        vehicles,
        shipments,
        orders: marketplaceOrders,
      });

      const smartAlertsSnapshot = smartAlertEvaluation
        ? {
            countsBySeverity: smartAlertEvaluation.countsBySeverity,
            topAlerts: smartAlertEvaluation.alerts.slice(0, 6).map((a) => ({
              category: a.category,
              severity: a.severity,
              title: a.title,
              message: a.message,
              metricValue: a.metricValue,
              dueDate: a.dueDate,
            })),
            debtPortfolio: {
              totalCustomerDebts: smartAlertEvaluation.debtPortfolio.totalCustomerDebts,
              openDebtsCount: smartAlertEvaluation.debtPortfolio.openDebtsCount,
              overdueAmount: smartAlertEvaluation.debtPortfolio.overdueAmount,
              overdueCount: smartAlertEvaluation.debtPortfolio.overdueCount,
              approachingAmount: smartAlertEvaluation.debtPortfolio.approachingAmount,
              paidDebtsAmount: smartAlertEvaluation.debtPortfolio.paidDebtsAmount,
              topDebtors: smartAlertEvaluation.debtPortfolio.debtors.slice(0, 5).map((d) => ({
                customerName: d.customerName,
                totalBalance: d.totalBalance,
                overdueBalance: d.overdueBalance,
                nextDueDate: d.nextDueDate,
              })),
            },
            obligationsSummary: {
              totalPayableAmount: smartAlertEvaluation.obligationsSummary.totalPayableAmount,
              overdueCount: smartAlertEvaluation.obligationsSummary.overdueCount,
              overdueAmount: smartAlertEvaluation.obligationsSummary.overdueAmount,
              upcomingCount: smartAlertEvaluation.obligationsSummary.upcomingCount,
              upcomingAmount: smartAlertEvaluation.obligationsSummary.upcomingAmount,
            },
            expiringProductsCount: smartAlertEvaluation.expiringProducts.length,
            expiringProducts: smartAlertEvaluation.expiringProducts.slice(0, 5),
            unifiedDebtMetrics: smartAlertEvaluation.unifiedDebtMetrics,
            debtReminders: (smartAlertEvaluation.debtReminders || []).slice(0, 6).map((r) => ({
              debtType: r.debtType,
              counterpartyName: r.counterpartyName,
              remainingBalance: r.remainingBalance,
              dueDate: r.dueDate,
              urgency: r.urgency,
              message: r.message,
            })),
            budgetStatus: smartAlertEvaluation.budgetStatus,
            salesComparison: smartAlertEvaluation.salesComparison,
          }
        : undefined;

      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          message: text,
          language: isSw ? 'sw' : 'en',
          history: nextHistory.slice(-6).map((m) => ({ role: m.role, text: m.text })),
          businessContext: {
            ...baseContext,
            smartAlertsSnapshot,
            intelligenceSummary: {
              restockCount: intelligence.inventory.restockQueue.length,
              forecastMid30d: intelligence.forecast.estimatedNext30DaysMid,
              openSecurityAlerts: intelligence.fraudSummary.openAlerts,
            },
          },
        }),
      });

      const payload = (await res.json().catch(() => null)) as {
        reply?: string;
        isEstimateNote?: string;
      } | null;

      setChatMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text:
            payload?.reply ||
            (isSw
              ? 'Samahani, sijaweza kukamilisha jibu kwa sasa. Tafadhali jaribu tena.'
              : 'Unable to complete the response right now. Please try again.'),
          note: payload?.isEstimateNote,
        },
      ]);
    } catch {
      setChatMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: isSw
            ? 'Hitilafu ya mtandao imetokea. Hakuna data ya biashara iliyobadilishwa.'
            : 'A network error occurred. No business records were modified.',
        },
      ]);
    } finally {
      setChatLoading(false);
    }
  };

  const runAiAnalysis = async (reportType: AiReportType, promptLabel: string) => {
    if (aiStatus !== 'available') return;
    setLoading(true);
    try {
      const idToken = await user.getIdToken();
      const baseContext = buildBusinessAiSnapshot(activeBusiness, analytics, range, {
        farms,
        crops,
        harvests,
        vehicles,
        shipments,
        orders: marketplaceOrders,
      });

      const businessContext = smartAlertEvaluation
        ? {
            ...baseContext,
            smartAlertsSnapshot: {
              countsBySeverity: smartAlertEvaluation.countsBySeverity,
              debtPortfolio: {
                totalCustomerDebts: smartAlertEvaluation.debtPortfolio.totalCustomerDebts,
                overdueAmount: smartAlertEvaluation.debtPortfolio.overdueAmount,
                paidDebtsAmount: smartAlertEvaluation.debtPortfolio.paidDebtsAmount,
              },
              obligationsSummary: {
                totalPayableAmount: smartAlertEvaluation.obligationsSummary.totalPayableAmount,
                overdueAmount: smartAlertEvaluation.obligationsSummary.overdueAmount,
              },
              expiringProductsCount: smartAlertEvaluation.expiringProducts.length,
              unifiedDebtMetrics: smartAlertEvaluation.unifiedDebtMetrics,
              debtReminders: (smartAlertEvaluation.debtReminders || []).slice(0, 6).map((r) => ({
                debtType: r.debtType,
                counterpartyName: r.counterpartyName,
                remainingBalance: r.remainingBalance,
                dueDate: r.dueDate,
                urgency: r.urgency,
                message: r.message,
              })),
              budgetStatus: smartAlertEvaluation.budgetStatus,
              salesComparison: smartAlertEvaluation.salesComparison,
            },
          }
        : baseContext;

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
        aiConfigured?: boolean;
      } | null;

      if (!res.ok || !payload?.summary) {
        if (res.status === 503 || res.status === 403 || payload?.aiConfigured === false) {
          markAiUnavailable();
        }
        return;
      }

      if (envMode === 'production') {
        await saveAiReport({
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          reportType,
          prompt: promptLabel,
          summary: payload.summary,
          model: payload.model || 'gemini-4-hydrogen',
        });
      }

      if (reportType === 'custom_query') {
        setCustomPrompt('');
      }
    } catch {
      // Fail gracefully without exposing red error UI
    } finally {
      setLoading(false);
    }
  };

  const quickButtons: Array<{ type: AiReportType; label: string; prompt: string }> = [
    { type: 'daily_brief', label: t('ai.dailyBrief'), prompt: t('ai.dailyBrief') },
    { type: 'financial_analysis', label: t('ai.financialAnalysis'), prompt: t('ai.financialAnalysis') },
    { type: 'sales_predictions', label: t('ai.salesPredictions'), prompt: t('ai.salesPredictions') },
    { type: 'stock_predictions', label: t('ai.stockPredictions'), prompt: t('ai.stockPredictions') },
    { type: 'expense_audit', label: t('ai.expenseAudit'), prompt: t('ai.expenseAudit') },
  ];

  const tabs: Array<{ id: BiTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'chat', label: t('nexoraBi.tabs.chat'), icon: MessageSquare },
    { id: 'inventory', label: t('nexoraBi.tabs.inventory'), icon: Boxes },
    { id: 'forecast', label: t('nexoraBi.tabs.forecast'), icon: TrendingUp },
    { id: 'advisor', label: t('nexoraBi.tabs.advisor'), icon: Lightbulb },
    { id: 'reports', label: t('nexoraBi.tabs.reports'), icon: FileBarChart2 },
  ];

  const starterQuestions = isSw
    ? [
        'Hali ya mauzo na faida yangu ikoje sasa?',
        'Ni bidhaa zipi ninapaswa kuongeza stoo haraka?',
        'Nawezaje kupunguza matumizi yasiyo ya lazima?',
      ]
    : [
        'How are my sales and profit performing?',
        'Which products should I restock first?',
        'How can I reduce unnecessary expenses?',
      ];

  return (
    <div className="space-y-6">
      <ModuleHeader
        module="ai"
        icon={Bot}
        title={t('ai.title')}
        subtitle={t('ai.subtitle')}
        badge={
          <StatusBadge tone={envMode === 'production' ? 'success' : 'warning'}>
            {envMode === 'production' ? 'LIVE' : 'SANDBOX'}
          </StatusBadge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg">
              {(['7d', '30d', '90d', 'all'] as DateRangePreset[]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setRange(preset)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                    range === preset
                      ? 'bg-[#0891B2] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t(`dashboard.ranges.${preset}`)}
                </button>
              ))}
            </div>
            <div className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setEnvMode('production')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  envMode === 'production'
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {isSw ? 'Uzalishaji (Live)' : 'Production (Live)'}
              </button>
              <button
                type="button"
                onClick={() => setEnvMode('sandbox')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  envMode === 'sandbox'
                    ? 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {isSw ? 'Majaribio (Sandbox)' : 'Sandbox (No Write)'}
              </button>
            </div>
            <button
              type="button"
              onClick={() => navigate('/notifications')}
              className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl border border-cyan-200 dark:border-cyan-800 bg-cyan-50/70 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-300 text-xs font-semibold hover:bg-cyan-100/70 dark:hover:bg-cyan-950/70 whitespace-nowrap"
            >
              <Bell className="w-3.5 h-3.5" />
              <span>{t('nexoraBi.openNotifBtn')}</span>
            </button>
          </div>
        }
      />

      {/* Environment Isolation Banner */}
      <div
        className={`px-4 py-2.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
          envMode === 'production'
            ? 'bg-cyan-50/60 dark:bg-cyan-950/20 border-cyan-200 dark:border-cyan-900 text-cyan-900 dark:text-cyan-200'
            : 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
        }`}
      >
        <span>
          {envMode === 'production'
            ? isSw
              ? 'Hali ya Uzalishaji: Imeunganishwa na data halisi ya Firebase ya biashara hii pekee.'
              : 'Production Mode: Connected to live business-isolated Firebase records.'
            : isSw
              ? 'Hali ya Majaribio (Sandbox): Hakuna data ya majaribio itakayoandikwa kwenye Firebase ya uzalishaji.'
              : 'Sandbox Mode: Read-only testing active — zero test data is written to production Firebase.'}
        </span>
        <span className="font-mono text-[11px] font-semibold uppercase">
          {envMode === 'production' ? 'PRODUCTION · LIVE' : 'SANDBOX · READ-ONLY'}
        </span>
      </div>

      {/* Live Grounding Snapshot Summary (Actual Data) */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {activeBusiness.name} · {activeBusiness.currency} · {t(`dashboard.ranges.${range}`)}
          </div>
          <StatusBadge tone="success">{t('nexoraBi.actualBadge')}</StatusBadge>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <ModuleStatCard
            module="ai"
            label={t('dashboard.kpis.revenue')}
            value={fmtMoney(analytics.revenue)}
            isMoney
            icon={TrendingUp}
          />
          <ModuleStatCard
            module="finance"
            label={t('dashboard.kpis.expenses')}
            value={fmtMoney(analytics.expensesTotal)}
            isMoney
            icon={FileBarChart2}
          />
          <ModuleStatCard
            module="sales"
            label={t('dashboard.kpis.netProfit')}
            value={fmtMoney(analytics.netProfit)}
            isMoney
            icon={Bot}
            valueClassName={
              analytics.netProfit >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }
          />
          <ModuleStatCard
            module={analytics.lowStockProducts.length > 0 ? 'tracking' : 'inventory'}
            label={t('dashboard.lowStockTitle')}
            value={`${fmtNum(analytics.lowStockProducts.length)} / ${fmtNum(analytics.activeProductCount)}`}
            icon={Boxes}
          />
        </div>
      </div>

      {/* NEXORA AI Tab Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-gradient-to-r from-[#0891B2] to-[#079B87] text-white border-transparent shadow-xs'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-cyan-50/40 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: INTERACTIVE AI BUSINESS ASSISTANT CHAT */}
      {activeTab === 'chat' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#06B6D4] to-[#079B87] text-white flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('nexoraBi.tabs.chat')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">{t('nexoraBi.chatWelcome')}</p>
              </div>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('nexoraBi.approvalNotice')}
            </span>
          </div>

          {chatMessages.length === 0 && (
            <div className="flex flex-wrap gap-2 py-2">
              {starterQuestions.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleSendChat(q)}
                  className="px-3 py-2 rounded-lg border border-cyan-200/80 dark:border-cyan-800/60 bg-cyan-50/50 dark:bg-cyan-950/25 text-xs font-medium text-cyan-900 dark:text-cyan-200 hover:bg-cyan-100/70 dark:hover:bg-cyan-950/50 text-left transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          )}

          <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
            {chatMessages.map((msg) => (
              <div
                key={msg.id}
                className={`p-3.5 rounded-xl text-xs leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-gradient-to-r from-[#0891B2] to-[#079B87] text-white ml-8 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-800/60 border border-cyan-200/60 dark:border-slate-700 text-slate-800 dark:text-slate-100 mr-8'
                }`}
              >
                <div>{msg.text}</div>
                {msg.note && (
                  <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-700 text-[11px] text-slate-500 dark:text-slate-400">
                    {msg.note}
                  </div>
                )}
              </div>
            ))}
            {chatLoading && (
              <div className="flex items-center gap-2 text-xs text-cyan-700 dark:text-cyan-400 px-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>{t('nexoraBi.chatThinking')}</span>
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendChat();
            }}
            className="flex flex-col sm:flex-row gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              maxLength={800}
              placeholder={t('nexoraBi.chatPlaceholder')}
              className="flex-1 px-3.5 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#06B6D4]/30 focus:border-[#06B6D4]"
            />
            <button
              type="submit"
              disabled={chatLoading || !chatInput.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[42px] rounded-xl bg-gradient-to-r from-[#0891B2] to-[#079B87] hover:from-cyan-700 hover:to-[#067F6F] text-white text-xs font-semibold shadow-xs disabled:opacity-50 whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{t('nexoraBi.chatSend')}</span>
            </button>
          </form>
        </div>
      )}

      {/* TAB 2: SMART INVENTORY INTELLIGENCE */}
      {activeTab === 'inventory' && (
        <div className="space-y-4">
          <div className="px-4 py-2.5 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/20 text-xs text-amber-900 dark:text-amber-200">
            {t('nexoraBi.approvalNotice')}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Restock Queue */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-display font-semibold">{t('nexoraBi.restockQueue')}</h2>
                <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-900">
                  {t('nexoraBi.estimateBadge')}
                </span>
              </div>
              {intelligence.inventory.restockQueue.length === 0 ? (
                <p className="text-xs text-slate-500">{t('nexoraBi.noItems')}</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {intelligence.inventory.restockQueue.slice(0, 8).map((item) => (
                    <div key={item.productId} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{item.name}</div>
                        <div className="text-slate-500 font-mono-tabular">
                          {item.sku} · Stock: {item.currentStock} / Min: {item.minStock}
                        </div>
                      </div>
                      <div className="text-right font-mono-tabular shrink-0">
                        <div className="font-semibold text-amber-700 dark:text-amber-400">
                          +{item.recommendedRestockQty} {t('nexoraBi.restockQty')}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {item.estimatedDaysToStockout !== null
                            ? `${item.estimatedDaysToStockout}d ${t('nexoraBi.daysLeft')}`
                            : '—'}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Fast & Slow Moving */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div>
                <h2 className="text-sm font-display font-semibold mb-2">{t('nexoraBi.fastMoving')}</h2>
                {intelligence.inventory.fastMoving.length === 0 ? (
                  <p className="text-xs text-slate-500">{t('nexoraBi.noItems')}</p>
                ) : (
                  <div className="space-y-2">
                    {intelligence.inventory.fastMoving.map((item) => (
                      <div key={item.productId} className="flex items-center justify-between text-xs">
                        <span className="font-medium">{item.name}</span>
                        <span className="font-mono-tabular text-emerald-700 dark:text-emerald-400 font-semibold">
                          {item.unitsSoldPeriod} sold ({item.avgDailySales}/d)
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                <h2 className="text-sm font-display font-semibold mb-2">{t('nexoraBi.slowMoving')}</h2>
                {intelligence.inventory.slowMoving.length === 0 ? (
                  <p className="text-xs text-slate-500">{t('nexoraBi.noItems')}</p>
                ) : (
                  <div className="space-y-2">
                    {intelligence.inventory.slowMoving.map((item) => (
                      <div key={item.productId} className="flex items-center justify-between text-xs">
                        <span className="font-medium">{item.name}</span>
                        <span className="font-mono-tabular text-slate-500">
                          {item.currentStock} in stock · {item.unitsSoldPeriod} sold
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: BUSINESS FORECASTING */}
      {activeTab === 'forecast' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
              {t('nexoraBi.forecastTitle')}
            </h2>
            <StatusBadge tone="warning">{t('nexoraBi.estimateBadge')}</StatusBadge>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <ModuleStatCard
              module="sales"
              label={`${t('nexoraBi.actualBadge')} · ${t('nexoraBi.actualDailyAvg')}`}
              value={fmtMoney(intelligence.forecast.actualDailyAverage)}
              isMoney
            />
            <ModuleStatCard
              module="ai"
              label={t('nexoraBi.estLow')}
              value={fmtMoney(intelligence.forecast.estimatedNext30DaysLow)}
              isMoney
            />
            <ModuleStatCard
              module="ai"
              label={t('nexoraBi.estMid')}
              value={fmtMoney(intelligence.forecast.estimatedNext30DaysMid)}
              isMoney
              valueClassName="text-[#0891B2] dark:text-cyan-400"
            />
            <ModuleStatCard
              module="dashboard"
              label={t('nexoraBi.estHigh')}
              value={fmtMoney(intelligence.forecast.estimatedNext30DaysHigh)}
              isMoney
            />
          </div>

          <ModuleBarDistributionChart
            module="ai"
            title={t('nexoraBi.forecastTitle')}
            subtitle="30d"
            items={[
              {
                label: t('nexoraBi.estLow'),
                value: intelligence.forecast.estimatedNext30DaysLow,
                displayValue: fmtMoney(intelligence.forecast.estimatedNext30DaysLow),
                hex: '#06B6D4',
              },
              {
                label: t('nexoraBi.estMid'),
                value: intelligence.forecast.estimatedNext30DaysMid,
                displayValue: fmtMoney(intelligence.forecast.estimatedNext30DaysMid),
                hex: '#079B87',
              },
              {
                label: t('nexoraBi.estHigh'),
                value: intelligence.forecast.estimatedNext30DaysHigh,
                displayValue: fmtMoney(intelligence.forecast.estimatedNext30DaysHigh),
                hex: '#101B35',
              },
            ]}
          />

          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-cyan-50/40 dark:bg-slate-800/50 border border-cyan-200/70 dark:border-slate-800 rounded-lg p-3.5">
            {isSw ? intelligence.forecast.uncertaintyNoteSw : intelligence.forecast.uncertaintyNoteEn}
          </p>
        </div>
      )}

      {/* TAB 4: AI ADVISOR & FRAUD INTELLIGENCE */}
      {activeTab === 'advisor' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
              {t('nexoraBi.advisorTitle')}
            </h2>
            {intelligence.advisor.length === 0 ? (
              <p className="text-xs text-slate-500">{t('nexoraBi.noItems')}</p>
            ) : (
              <div className="space-y-3">
                {intelligence.advisor.map((rec) => (
                  <div
                    key={rec.id}
                    className="p-3.5 rounded-lg border border-cyan-200/70 dark:border-slate-800 bg-cyan-50/30 dark:bg-slate-800/40 space-y-1.5"
                  >
                    <div className="text-xs font-semibold text-[#101B35] dark:text-slate-100">
                      {isSw ? rec.titleSw : rec.titleEn}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {isSw ? rec.rationaleSw : rec.rationaleEn}
                    </p>
                    <p className="text-xs font-medium text-[#0891B2] dark:text-cyan-400">
                      {isSw ? rec.actionSw : rec.actionEn}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600" />
                <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('nexoraBi.fraudTitle')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => navigate('/security')}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {t('nexoraBi.openGuardBtn')}
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t('guard.disclaimer')}</p>
            {intelligence.fraudSummary.recentFindings.length === 0 ? (
              <p className="text-xs text-emerald-700 dark:text-emerald-400 py-2">
                {isSw
                  ? 'Hakuna tahadhari za udanganyifu au kasoro zilizo wazi kwa sasa.'
                  : 'No open anomaly or fraud-review alerts right now.'}
              </p>
            ) : (
              <div className="space-y-2.5">
                {intelligence.fraudSummary.recentFindings.map((f) => (
                  <div
                    key={f.id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                  >
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{f.title}</div>
                    <div className="text-slate-600 dark:text-slate-300">{f.explanation}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: DAILY ANALYSIS & SAVED AI REPORTS (Existing Functionality Preserved) */}
      {activeTab === 'reports' && (
        <div className="space-y-5">
          {aiStatus === 'available' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
              <div>
                <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white mb-3">
                  {t('ai.quickActions')}
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  {quickButtons.map((btn) => (
                    <button
                      key={btn.type}
                      type="button"
                      disabled={loading}
                      onClick={() => void runAiAnalysis(btn.type, btn.prompt)}
                      className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-cyan-200/80 dark:border-cyan-800/60 bg-cyan-50/50 dark:bg-cyan-950/30 hover:bg-cyan-100/70 dark:hover:bg-cyan-950/50 text-xs font-semibold text-cyan-900 dark:text-cyan-200 transition-colors disabled:opacity-50"
                    >
                      <Bot className="w-4 h-4 text-[#0891B2] dark:text-cyan-400 shrink-0" />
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
                  placeholder={t('ai.placeholder')}
                  className="flex-1 px-3.5 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#06B6D4]/30 focus:border-[#06B6D4]"
                />
                <button
                  type="submit"
                  disabled={loading || !customPrompt.trim()}
                  className="inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl bg-gradient-to-r from-[#0891B2] to-[#079B87] hover:from-cyan-700 hover:to-[#067F6F] text-white text-xs font-semibold shadow-xs disabled:opacity-50"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>{loading ? t('ai.generating') : t('ai.ask')}</span>
                </button>
              </form>
            </div>
          )}

          <div
            id="ai-saved-reports"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4"
          >
            <h2 className="text-base font-display font-semibold">{t('ai.savedReports')}</h2>
            {aiReports.length === 0 ? (
              <p className="text-xs text-slate-500">{t('ai.empty')}</p>
            ) : (
              <div className="space-y-4">
                {aiReports.map((rep) => (
                  <article
                    key={rep.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {rep.prompt}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
                          {fmtDateTime(rep.createdAt)} · {rep.model}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={deletingId === rep.id}
                        onClick={() => void handleDeleteReport(rep.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                      {rep.summary}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
