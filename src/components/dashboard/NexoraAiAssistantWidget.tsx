import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Bot, Loader2, RotateCcw, Send } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { buildBusinessAiSnapshot, computeBusinessAnalytics } from '../../lib/analytics';
import { computeBusinessIntelligence } from '../../../shared/businessIntelligence';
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
}

export function NexoraAiAssistantWidget() {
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
      sessionStorage.setItem(sessionKey, JSON.stringify(messages.slice(-20)));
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
      }),
    [products, analytics30d.filteredSales, analytics30d.filteredExpenses, stockMovements, securityAlerts],
  );

  if (!user || !activeBusiness) return null;

  const isSw = language === 'sw';

  const sendMessage = async (promptText: string, reportRange: DateRangePreset = '30d') => {
    const clean = promptText.trim();
    if (!clean || loading) return;

    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', text: clean };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);

    try {
      const idToken = await user.getIdToken();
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
      });

      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          message: clean,
          language: isSw ? 'sw' : 'en',
          history: nextHistory.slice(-8).map((m) => ({ role: m.role, text: m.text })),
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
        }),
      });

      const payload = (await res.json().catch(() => null)) as {
        reply?: string;
        isEstimateNote?: string;
      } | null;

      setMessages((prev) => [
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
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: isSw
            ? 'Hitilafu ya mtandao imetokea. Hakuna rekodi ya biashara iliyobadilishwa.'
            : 'A network error occurred. No business records were modified.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const quickReportPrompts: Array<{ label: string; prompt: string; range: DateRangePreset }> = isSw
    ? [
        { label: 'Ripoti ya Leo', prompt: 'Tengeneza ripoti fupi ya biashara ya leo (mauzo, matumizi, faida, na stoo).', range: '7d' },
        { label: 'Ripoti ya Wiki (7d)', prompt: 'Chambua mauzo, matumizi, faida na uhaba wa stoo kwa siku 7 zilizopita.', range: '7d' },
        { label: 'Ripoti ya Mwezi (30d)', prompt: 'Tengeneza ripoti ya mwezi (siku 30) ikijumuisha utabiri na tahadhari za NEXORA GUARD.', range: '30d' },
      ]
    : [
        { label: 'Daily Report', prompt: 'Generate a concise daily business report (sales, expenses, profit, and stock).', range: '7d' },
        { label: 'Weekly Report (7d)', prompt: 'Analyze sales, expenses, profit, and stock shortages for the last 7 days.', range: '7d' },
        { label: 'Monthly Report (30d)', prompt: 'Generate a 30-day monthly business report including stock predictions and NEXORA GUARD alerts.', range: '30d' },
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
                {isSw ? 'Msaidizi wa Biashara — NEXORA AI' : 'NEXORA AI Business Assistant'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isSw
                  ? 'Uliza maswali kuhusu data yako halisi ya Firebase au tengeneza ripoti za siku, wiki na mwezi.'
                  : 'Ask questions about your live Firebase records or generate daily, weekly, and monthly reports.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => setMessages([])}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                title={isSw ? 'Anza mazungumzo mapya' : 'Clear session chat'}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('/ai')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-200 dark:border-cyan-800 bg-cyan-50/70 dark:bg-cyan-950/40 text-xs font-semibold text-cyan-900 dark:text-cyan-300 hover:bg-cyan-100/70 dark:hover:bg-cyan-950/70 whitespace-nowrap transition-colors"
            >
              <span>{isSw ? 'Fungua NEXORA AI' : 'Open Full NEXORA AI'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Quick Daily / Weekly / Monthly Report Triggers */}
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
            className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1 pt-1 border-t border-slate-100 dark:border-slate-800"
          >
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`p-3 rounded-xl text-xs leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-[#101B35] dark:bg-[#0891B2] text-white ml-8'
                    : 'bg-cyan-50/40 dark:bg-slate-800/60 border border-cyan-200/70 dark:border-slate-700 text-slate-800 dark:text-slate-100 mr-8'
                }`}
              >
                <div>{msg.text}</div>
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
                <span>{isSw ? 'NEXORA AI inachambua rekodi zako...' : 'NEXORA AI is analyzing your records...'}</span>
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
            maxLength={800}
            placeholder={
              isSw
                ? 'Uliza kuhusu mauzo, matumizi, stoo, utabiri, au tahadhari za NEXORA GUARD...'
                : 'Ask about sales, expenses, stock shortages, forecasts, or NEXORA GUARD alerts...'
            }
            className="flex-1 px-3.5 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[40px] rounded-lg bg-gradient-to-r from-[#0891B2] to-[#079B87] text-white text-xs font-semibold hover:opacity-95 disabled:opacity-50 whitespace-nowrap transition-opacity"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{isSw ? 'Tuma' : 'Ask AI'}</span>
          </button>
        </form>
      </div>
    </section>
  );
}
