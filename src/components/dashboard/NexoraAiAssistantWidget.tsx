import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Bot, Loader2, RotateCcw, Send } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { normalizeAiLanguage, requestNexoraAiChat } from '../../lib/aiClient';
import { buildBusinessAiSnapshot, computeBusinessAnalytics } from '../../lib/analytics';
import { computeBusinessIntelligence } from '../../../shared/businessIntelligence';
import {
  detectClientLocalTime,
  getTimeBasedGreeting,
} from '../../../shared/aiTimeGreeting';
import {
  subscribeSecurityAlerts,
  subscribeStockMovements,
} from '../../services/securityService';
import type {
  DateRangePreset,
  SecurityAlertRecord,
  StockMovementRecord,
} from '../../types/domain';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  note?: string;
  isError?: boolean;
  retryPrompt?: string;
  retryRange?: DateRangePreset;
}

export function NexoraAiAssistantWidget() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    activeBusiness,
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
    debts,
    customers,
    verifiedWorkspace,
    weeklyReports,
    smartAlertEvaluation,
    todayBizDate,
    language,
  } = useAuth();

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [securityAlerts, setSecurityAlerts] = useState<SecurityAlertRecord[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovementRecord[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const sessionKey = activeBusiness ? `nexora_ai_session_${activeBusiness.id}` : '';

  // Load session conversation history scoped strictly to the active business
  useEffect(() => {
    if (!sessionKey) {
      setMessages([]);
      return;
    }
    try {
      const saved = sessionStorage.getItem(sessionKey);
      if (saved) {
        const parsed = JSON.parse(saved) as ChatMessage[];
        if (Array.isArray(parsed)) {
          setMessages(parsed);
          return;
        }
      }
    } catch {
      // Ignore storage parse error
    }
    setMessages([]);
  }, [sessionKey]);

  // Persist conversation context during the session
  useEffect(() => {
    if (!sessionKey) return;
    try {
      sessionStorage.setItem(sessionKey, JSON.stringify(messages.slice(-24)));
    } catch {
      // Ignore storage quota error
    }
  }, [sessionKey, messages]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading]);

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

  const analytics30d = useMemo(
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
        sales: analytics30d.filteredSales,
        expenses: analytics30d.filteredExpenses,
        stockMovements,
        securityAlerts,
        lookbackDays: 30,
        language,
      }),
    [products, analytics30d.filteredSales, analytics30d.filteredExpenses, stockMovements, securityAlerts, language],
  );

  if (!user || !activeBusiness) return null;

  const aiLang = normalizeAiLanguage(language);

  const sendMessage = async (
    promptText: string,
    reportRange: DateRangePreset = '30d',
    isRetry = false,
  ) => {
    const clean = promptText.trim();
    if (!clean || loading) return;

    const cleanHistory = messages.filter((m) => !m.isError);
    let nextHistory = cleanHistory;
    if (!isRetry || cleanHistory[cleanHistory.length - 1]?.text !== clean) {
      const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', text: clean };
      nextHistory = [...cleanHistory, userMsg];
      setMessages(nextHistory);
    } else {
      setMessages(cleanHistory);
    }

    if (!isRetry) {
      setInput('');
    }
    setLoading(true);
    const streamMsgId = `a-${Date.now()}`;
    let streamStarted = false;
    const handleStreamDelta = (partialText: string) => {
      if (!partialText) return;
      if (!streamStarted) {
        streamStarted = true;
        setMessages((prev) => [
          ...prev,
          { id: streamMsgId, role: 'assistant', text: partialText },
        ]);
      } else {
        setMessages((prev) =>
          prev.map((m) => (m.id === streamMsgId ? { ...m, text: partialText } : m)),
        );
      }
    };

    try {
      const rangeAnalytics = computeBusinessAnalytics(
        products,
        sales,
        expenses,
        reportRange,
        incomes,
        purchases,
        activeBusiness.timezone || 'UTC',
      );
      const businessContext = buildBusinessAiSnapshot(activeBusiness, rangeAnalytics, reportRange, {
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
        customers,
        debtPayments: verifiedWorkspace.debtPayments,
        stockMovements,
        weeklyReports,
        smartAlertEvaluation,
        todayDate: todayBizDate,
      });

      const result = await requestNexoraAiChat({
        user,
        businessId: activeBusiness.id,
        message: clean,
        language: aiLang,
        fallbackTimezone: activeBusiness.timezone,
        history: nextHistory.slice(-10).map((m) => ({ role: m.role, text: m.text })),
        onStreamDelta: handleStreamDelta,
        businessContext: {
          ...businessContext,
          reportPeriod: reportRange,
          intelligenceSummary: {
            restockCount: intelligence.inventory.restockQueue.length,
            topRestock: intelligence.inventory.restockQueue.slice(0, 3).map((i) => ({
              name: i.name,
              currentStock: i.currentStock,
              estimatedDaysToStockout: i.estimatedDaysToStockout,
              recommendedRestockQty: i.recommendedRestockQty,
            })),
            forecast30dLow: intelligence.forecast.estimatedNext30DaysLow,
            forecast30dMid: intelligence.forecast.estimatedNext30DaysMid,
            forecast30dHigh: intelligence.forecast.estimatedNext30DaysHigh,
            openSecurityAlerts: intelligence.fraudSummary.openAlerts,
            securityFindings: intelligence.fraudSummary.recentFindings.slice(0, 3),
          },
        },
      });

      if (result.ok) {
        if (streamStarted) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === streamMsgId
                ? { ...m, text: result.reply, note: result.isEstimateNote }
                : m,
            ),
          );
        } else {
          setMessages((prev) => [
            ...prev,
            {
              id: streamMsgId,
              role: 'assistant',
              text: result.reply,
              note: result.isEstimateNote,
            },
          ]);
        }
      } else {
        const errorBubble: ChatMessage = {
          id: streamMsgId,
          role: 'assistant',
          text: result.errorMessage,
          isError: true,
          retryPrompt: result.retryable ? clean : undefined,
          retryRange: result.retryable ? reportRange : undefined,
        };
        if (streamStarted) {
          setMessages((prev) =>
            prev.map((m) => (m.id === streamMsgId ? errorBubble : m)),
          );
        } else {
          setMessages((prev) => [...prev, errorBubble]);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  const quickReportPrompts: Array<{ label: string; prompt: string; range: DateRangePreset }> = [
    { label: t('nexoraBi.quickDailyLabel'), prompt: t('nexoraBi.quickDailyPrompt'), range: '7d' },
    { label: t('nexoraBi.quickWeeklyLabel'), prompt: t('nexoraBi.quickWeeklyPrompt'), range: '7d' },
    { label: t('nexoraBi.quickDebtLabel'), prompt: t('nexoraBi.quickDebtPrompt'), range: '30d' },
  ];

  return (
    <section className="relative overflow-hidden bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(16,27,53,0.03)]">
      <div aria-hidden="true" className="h-1 w-full bg-gradient-to-r from-[#06B6D4] to-[#079B87]" />
      <div className="p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-cyan-50 dark:bg-cyan-950/60 border border-cyan-200 dark:border-cyan-800 text-cyan-800 dark:text-cyan-300 flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4 shrink-0" />
            </div>
            <div>
              <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-slate-100">
                {t('nexoraBi.widgetTitle')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {messages.length === 0
                  ? `${getTimeBasedGreeting(language, detectClientLocalTime(activeBusiness.timezone).period, 0)} ${t('nexoraBi.widgetSubtitle')}`
                  : t('nexoraBi.widgetSubtitle')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => setMessages([])}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                title={t('nexoraBi.clearSessionChat')}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('/ai')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-200 dark:border-cyan-800 bg-cyan-50/70 dark:bg-cyan-950/40 text-xs font-semibold text-cyan-900 dark:text-cyan-300 hover:bg-cyan-100/70 dark:hover:bg-cyan-950/70 whitespace-nowrap transition-colors"
            >
              <span>{t('nexoraBi.openFullAi')}</span>
              <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
            </button>
          </div>
        </div>

        {/* Quick Daily / Weekly / Debt Report Triggers */}
        <div className="flex flex-wrap items-center gap-2">
          {quickReportPrompts.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={loading}
              onClick={() => void sendMessage(item.prompt, item.range)}
              className="px-3 py-1.5 rounded-lg border border-cyan-200/80 dark:border-cyan-800/70 bg-cyan-50/50 dark:bg-cyan-950/30 hover:bg-cyan-100/70 dark:hover:bg-cyan-950/60 text-xs font-semibold text-cyan-900 dark:text-cyan-200 disabled:opacity-50 transition-colors"
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Scrollable Multi-Turn Conversation Thread */}
        {messages.length > 0 && (
          <div
            ref={scrollRef}
            className="space-y-2.5 max-h-[380px] overflow-y-auto pe-1 pt-1 border-t border-slate-100 dark:border-slate-800"
          >
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`p-3 rounded-xl text-xs leading-relaxed whitespace-pre-wrap break-words ${
                  msg.role === 'user'
                    ? 'bg-[#101B35] dark:bg-[#0891B2] text-white ms-8'
                    : msg.isError
                      ? 'bg-amber-50/80 dark:bg-amber-950/30 border border-amber-300/80 dark:border-amber-800 text-amber-950 dark:text-amber-100 me-8'
                      : 'bg-cyan-50/40 dark:bg-slate-800/60 border border-cyan-200/70 dark:border-slate-700 text-slate-800 dark:text-slate-100 me-8'
                }`}
              >
                <div>{msg.text}</div>
                {msg.retryPrompt && (
                  <div className="mt-2">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void sendMessage(msg.retryPrompt || '', msg.retryRange || '30d', true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold disabled:opacity-50"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{t('nexoraBi.retry')}</span>
                    </button>
                  </div>
                )}
                {msg.note && (
                  <div className="mt-1.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-700 text-[11px] text-slate-500 dark:text-slate-400">
                    {msg.note}
                  </div>
                )}
              </div>
            ))}
            {loading && (
              <div className="flex items-center gap-2 text-xs text-cyan-700 dark:text-cyan-400 px-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>{t('nexoraBi.analyzingRecords')}</span>
              </div>
            )}
          </div>
        )}

        {/* Chat Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage(input);
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            maxLength={1500}
            placeholder={t('nexoraBi.widgetPlaceholder')}
            className="flex-1 px-3.5 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[40px] rounded-lg bg-gradient-to-r from-[#0891B2] to-[#079B87] text-white text-xs font-semibold hover:opacity-95 disabled:opacity-50 whitespace-nowrap transition-opacity"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{t('nexoraBi.askAiBtn')}</span>
          </button>
        </form>
      </div>
    </section>
  );
}
