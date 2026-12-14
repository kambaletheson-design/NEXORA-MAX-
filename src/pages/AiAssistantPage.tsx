import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  Bell,
  Bot,
  Boxes,
  Brain,
  Building2,
  FileBarChart2,
  Globe2,
  Lightbulb,
  Loader2,
  MessageSquare,
  RotateCcw,
  Send,
  ShieldAlert,
  Trash2,
  TrendingUp,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { HeaderLanguageToggle } from '../components/layout/HeaderLanguageToggle';
import {
  ModuleBarDistributionChart,
  ModuleHeader,
  ModuleStatCard,
  StatusBadge,
} from '../components/ui/ModuleChrome';
import { markAiUnavailable, useAiAvailability } from '../lib/aiConfig';
import {
  normalizeAiLanguage,
  requestNexoraAiAnalyze,
  requestNexoraAiChat,
} from '../lib/aiClient';
import { buildBusinessAiSnapshot, computeBusinessAnalytics } from '../lib/analytics';
import { computeBusinessIntelligence } from '../../shared/businessIntelligence';
import { deleteAiReport, saveAiReport } from '../services/firestoreService';
import {
  deleteAiConversation,
  loadAiConversationMessages,
  renameAiConversation,
  saveAiConversationExchange,
  subscribeAiConversations,
} from '../services/aiConversationService';
import {
  subscribeSecurityAlerts,
  subscribeStockMovements,
} from '../services/securityService';
import { AiConversationHistoryPanel } from '../components/ai/AiConversationHistoryPanel';
import { BusinessBrainDashboard } from '../components/ai/BusinessBrainDashboard';
import {
  VoiceMicButton,
  VoiceReadAloudToggle,
  speakBusinessText,
  stopSpeakingBusinessText,
} from '../components/ai/VoiceAssistantControls';
import { computeBusinessBrainSnapshot } from '../../shared/businessBrainEngine';
import type {
  AiConversation,
  AiReportType,
  DateRangePreset,
  SecurityAlertRecord,
  StockMovementRecord,
} from '../types/domain';

type BiTab = 'brain' | 'chat' | 'inventory' | 'forecast' | 'advisor' | 'reports';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  note?: string;
  isError?: boolean;
  retryPrompt?: string;
}

export function AiAssistantPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    businesses,
    activeBusiness,
    switchBusiness,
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
    debts,
    customers,
    verifiedWorkspace,
    weeklyReports,
    todayBizDate,
    aiReports,
    smartAlertEvaluation,
    language,
    changeLanguage,
  } = useAuth();
  const [searchParams] = useSearchParams();
  const focusSection = searchParams.get('section');
  const aiStatus = useAiAvailability();

  const [activeTab, setActiveTab] = useState<BiTab>(
    focusSection === 'reports'
      ? 'reports'
      : searchParams.get('tab') === 'chat'
        ? 'chat'
        : 'brain',
  );
  const [range, setRange] = useState<DateRangePreset>('30d');
  const [envMode, setEnvMode] = useState<'production' | 'sandbox'>('production');
  const [customPrompt, setCustomPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Live security & stock movement subscriptions for Fraud AI & Smart Inventory
  const [securityAlerts, setSecurityAlerts] = useState<SecurityAlertRecord[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovementRecord[]>([]);

  // Interactive AI Chat state backed by Firestore ai_conversations (owner-private)
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [chatSavingState, setChatSavingState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [chatSaveError, setChatSaveError] = useState<string | null>(null);
  const [voiceReadAloud, setVoiceReadAloud] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);

  const chatDraftKey = activeBusiness
    ? `nexora_ai_draft_${activeBusiness.id}`
    : user
      ? `nexora_ai_draft_global_${user.uid}`
      : '';

  useEffect(() => {
    if (!chatDraftKey) return;
    try {
      const savedDraft = sessionStorage.getItem(chatDraftKey);
      if (savedDraft) setChatInput(savedDraft);
    } catch {
      // Ignore draft restore errors
    }
  }, [chatDraftKey]);

  useEffect(() => {
    if (!chatDraftKey) return;
    try {
      if (chatInput) sessionStorage.setItem(chatDraftKey, chatInput);
      else sessionStorage.removeItem(chatDraftKey);
    } catch {
      // Ignore storage quota errors
    }
  }, [chatDraftKey, chatInput]);

  useEffect(() => {
    if (!user?.uid) {
      setConversations([]);
      setLoadingConversations(false);
      return;
    }
    setLoadingConversations(true);
    const unsub = subscribeAiConversations(
      user.uid,
      activeBusiness?.id || null,
      (list) => {
        setConversations(list);
        setLoadingConversations(false);
      },
      () => {
        setLoadingConversations(false);
      },
    );
    return () => unsub();
  }, [user?.uid, activeBusiness?.id]);

  useEffect(() => {
    setActiveConversationId(null);
    setChatMessages([]);
    setChatSavingState('idle');
    setChatSaveError(null);
  }, [activeBusiness?.id]);

  useEffect(() => {
    if (focusSection === 'reports') {
      setActiveTab('reports');
    } else if (searchParams.get('tab') === 'chat') {
      setActiveTab('chat');
    }
  }, [focusSection, searchParams]);

  useEffect(() => {
    return () => {
      stopSpeakingBusinessText();
    };
  }, []);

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

  const lookbackDays = range === 'week' || range === '7d' ? 7 : range === '90d' ? 90 : 30;
  const intelligence = useMemo(
    () =>
      computeBusinessIntelligence({
        products,
        sales: analytics.filteredSales,
        expenses: analytics.filteredExpenses,
        stockMovements,
        securityAlerts,
        lookbackDays,
        language,
      }),
    [products, analytics.filteredSales, analytics.filteredExpenses, stockMovements, securityAlerts, lookbackDays, language],
  );

  const brainSnapshot = useMemo(
    () =>
      activeBusiness
        ? computeBusinessBrainSnapshot({
            businessId: activeBusiness.id,
            businessName: activeBusiness.name,
            currency: activeBusiness.currency,
            timezone: activeBusiness.timezone || 'Africa/Dar_es_Salaam',
            todayDate: todayBizDate,
            dataSource: 'firestore_live',
            products,
            sales,
            expenses,
            incomes,
            purchases,
            debts,
            customers,
          })
        : null,
    [activeBusiness, todayBizDate, products, sales, expenses, incomes, purchases, debts, customers],
  );

  if (!user) return null;

  const aiLang = normalizeAiLanguage(language);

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

  const buildGroundedSnapshot = () => {
    if (!activeBusiness) return {};
    return buildBusinessAiSnapshot(activeBusiness, analytics, range, {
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
  };

  const handleSelectConversation = async (conv: AiConversation) => {
    if (chatLoading) return;
    setActiveConversationId(conv.id);
    setChatSavingState('idle');
    setChatSaveError(null);
    try {
      const rows = await loadAiConversationMessages(conv.id, user.uid);
      setChatMessages(
        rows.map((m) => ({
          id: m.id,
          role: m.role,
          text: m.text,
          note: m.note,
        })),
      );
    } catch {
      setChatMessages([]);
      setChatSavingState('error');
      setChatSaveError(t('aiHistory.loadFailed'));
    }
  };

  const handleNewConversation = () => {
    if (chatLoading) return;
    setActiveConversationId(null);
    setChatMessages([]);
    setChatSavingState('idle');
    setChatSaveError(null);
  };

  const handleRenameConversation = async (conversationId: string, newTitle: string) => {
    try {
      await renameAiConversation(conversationId, newTitle);
    } catch {
      setChatSavingState('error');
      setChatSaveError(t('aiHistory.saveFailed'));
    }
  };

  const handleDeleteConversation = async (conversationId: string) => {
    try {
      await deleteAiConversation(conversationId, user.uid);
      if (activeConversationId === conversationId) {
        setActiveConversationId(null);
        setChatMessages([]);
      }
      setChatSavingState('idle');
    } catch {
      setChatSavingState('error');
      setChatSaveError(t('aiHistory.saveFailed'));
    }
  };

  const handleSendChat = async (promptText?: string, isRetry = false) => {
    const text = (promptText ?? chatInput).trim();
    if (!text || chatLoading) return;

    const cleanHistory = chatMessages.filter((m) => !m.isError);
    let nextHistory = cleanHistory;
    if (!isRetry || cleanHistory[cleanHistory.length - 1]?.text !== text) {
      const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', text };
      nextHistory = [...cleanHistory, userMsg];
      setChatMessages(nextHistory);
    } else {
      setChatMessages(cleanHistory);
    }

    if (!promptText) {
      setChatInput('');
    }
    setChatLoading(true);
    const streamMsgId = `a-${Date.now()}`;
    let streamStarted = false;
    const handleStreamDelta = (partialText: string) => {
      if (!partialText) return;
      if (!streamStarted) {
        streamStarted = true;
        setChatMessages((prev) => [
          ...prev,
          { id: streamMsgId, role: 'assistant', text: partialText },
        ]);
      } else {
        setChatMessages((prev) =>
          prev.map((m) => (m.id === streamMsgId ? { ...m, text: partialText } : m)),
        );
      }
    };

    try {
      const result = activeBusiness
        ? await requestNexoraAiChat({
            user,
            businessId: activeBusiness.id,
            message: text,
            language: aiLang,
            history: nextHistory.slice(-10).map((m) => ({ role: m.role, text: m.text })),
            onStreamDelta: handleStreamDelta,
            businessContext: {
              ...buildGroundedSnapshot(),
              intelligenceSummary: {
                restockCount: intelligence.inventory.restockQueue.length,
                forecastMid30d: intelligence.forecast.estimatedNext30DaysMid,
                openSecurityAlerts: intelligence.fraudSummary.openAlerts,
              },
            },
          })
        : await requestNexoraAiChat({
            user,
            message: text,
            language: aiLang,
            history: nextHistory.slice(-10).map((m) => ({ role: m.role, text: m.text })),
            onStreamDelta: handleStreamDelta,
          });

      if (result.ok) {
        if (streamStarted) {
          setChatMessages((prev) =>
            prev.map((m) =>
              m.id === streamMsgId
                ? { ...m, text: result.reply, note: result.isEstimateNote }
                : m,
            ),
          );
        } else {
          setChatMessages((prev) => [
            ...prev,
            {
              id: streamMsgId,
              role: 'assistant',
              text: result.reply,
              note: result.isEstimateNote,
            },
          ]);
        }

        if (voiceReadAloud && result.reply) {
          speakBusinessText(result.reply, language);
        }

        // Persist the confirmed user + assistant exchange to Firestore
        setChatSavingState('saving');
        setChatSaveError(null);
        try {
          const saved = await saveAiConversationExchange({
            conversationId: activeConversationId,
            ownerId: user.uid,
            businessId: activeBusiness?.id || null,
            language: aiLang,
            userText: text,
            assistantText: result.reply,
            assistantNote: result.isEstimateNote,
          });
          setActiveConversationId(saved.conversationId);
          setChatSavingState('saved');
        } catch {
          setChatSavingState('error');
          setChatSaveError(t('aiHistory.saveFailed'));
        }
      } else {
        if (result.errorCode === 'AI_NOT_CONFIGURED') {
          markAiUnavailable();
        }
        const errorBubble: ChatMessage = {
          id: streamMsgId,
          role: 'assistant',
          text: result.errorMessage,
          isError: true,
          retryPrompt: result.retryable ? text : undefined,
        };
        if (streamStarted) {
          setChatMessages((prev) =>
            prev.map((m) => (m.id === streamMsgId ? errorBubble : m)),
          );
        } else {
          setChatMessages((prev) => [...prev, errorBubble]);
        }
      }
    } finally {
      setChatLoading(false);
    }
  };

  const globalStarterQuestions = [
    t('nexoraBi.starterGlobal.q1'),
    t('nexoraBi.starterGlobal.q2'),
    t('nexoraBi.starterGlobal.q3'),
    t('nexoraBi.starterGlobal.q4'),
  ];

  if (!activeBusiness) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-6 sm:py-8 space-y-5">
        <div className="bg-[#101B35] text-white rounded-2xl p-5 sm:p-6 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-[#079B87] text-white flex items-center justify-center shrink-0">
              <Globe2 className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg sm:text-xl font-display font-bold tracking-tight">
                {t('nexoraBi.globalTitle')}
              </h1>
              <p className="text-xs sm:text-sm text-slate-200 max-w-2xl">
                {t('nexoraBi.globalSubtitle')}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <HeaderLanguageToggle
              language={language}
              onSelect={(code) => void changeLanguage(code)}
              ariaLabel={t('common.language')}
              darkSurface
            />
            <button
              type="button"
              onClick={() => navigate('/hub')}
              className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
              <span>{t('nexoraBi.backToHub')}</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/onboarding')}
              className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold transition-colors"
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>{t('nexoraBi.connectBusinessCta')}</span>
            </button>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col lg:flex-row gap-4">
          <AiConversationHistoryPanel
            conversations={conversations}
            activeConversationId={activeConversationId}
            loadingList={loadingConversations}
            savingState={chatSavingState}
            saveErrorText={chatSaveError}
            disabled={chatLoading}
            onSelectConversation={(conv) => void handleSelectConversation(conv)}
            onNewConversation={handleNewConversation}
            onRenameConversation={handleRenameConversation}
            onDeleteConversation={handleDeleteConversation}
            formatDateTime={fmtDateTime}
          />
          <div className="flex-1 min-w-0 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[#079B87]/15 text-[#079B87] flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4" />
              </div>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                {t('nexoraBi.chatWelcome')}
              </p>
            </div>
            {chatMessages.length > 0 && (
              <button
                type="button"
                disabled={chatLoading}
                onClick={handleNewConversation}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t('nexoraBi.newChat')}</span>
              </button>
            )}
          </div>

          {chatMessages.length === 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 py-2">
              {globalStarterQuestions.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleSendChat(q)}
                  className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#079B87] hover:bg-teal-50/40 dark:hover:bg-teal-950/20 text-start transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          )}

          <div className="space-y-3 max-h-[540px] overflow-y-auto pe-1">
            {chatMessages.map((msg) => (
              <div
                key={msg.id}
                className={`p-3.5 rounded-xl text-sm leading-relaxed whitespace-pre-wrap break-words ${
                  msg.role === 'user'
                    ? 'bg-[#101B35] text-white ms-8 sm:ms-16 shadow-xs'
                    : msg.isError
                      ? 'bg-amber-50/80 dark:bg-amber-950/30 border border-amber-300/80 dark:border-amber-800 text-amber-950 dark:text-amber-100 me-8 sm:me-16'
                      : 'bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-slate-800 dark:text-slate-100 me-8 sm:me-16'
                }`}
              >
                <div>{msg.text}</div>
                {msg.retryPrompt && (
                  <div className="mt-2.5">
                    <button
                      type="button"
                      disabled={chatLoading}
                      onClick={() => void handleSendChat(msg.retryPrompt, true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{t('nexoraBi.retry')}</span>
                    </button>
                  </div>
                )}
              </div>
            ))}
            {chatLoading && (
              <div className="flex items-center gap-2 text-xs text-[#079B87] px-2">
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
            className="flex flex-col sm:flex-row gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              maxLength={1500}
              placeholder={t('nexoraBi.chatPlaceholder')}
              className="flex-1 px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]/30 focus:border-[#079B87]"
            />
            <button
              type="submit"
              disabled={chatLoading || !chatInput.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-5 min-h-[44px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-sm font-semibold shadow-xs disabled:opacity-50 whitespace-nowrap"
            >
              <Send className="w-4 h-4" />
              <span>{t('nexoraBi.chatSend')}</span>
            </button>
          </form>
          </div>
        </div>
      </div>
    );
  }

  const runAiAnalysis = async (reportType: AiReportType, promptLabel: string) => {
    if (aiStatus !== 'available' || !activeBusiness) return;
    setLoading(true);
    setAnalysisError(null);
    try {
      const businessContext = buildGroundedSnapshot();
      const result = await requestNexoraAiAnalyze({
        user,
        businessId: activeBusiness.id,
        reportType,
        language: aiLang,
        prompt: promptLabel,
        businessContext,
      });

      if (!result.ok) {
        if (result.errorCode === 'AI_NOT_CONFIGURED') {
          markAiUnavailable();
        }
        setAnalysisError(result.errorMessage);
        return;
      }

      if (envMode === 'production') {
        await saveAiReport({
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          reportType,
          prompt: promptLabel,
          summary: result.summary,
          model: result.model || 'gemini-4-hydrogen',
        });
      }

      if (reportType === 'custom_query') {
        setCustomPrompt('');
      }
    } catch {
      setAnalysisError(t('nexoraBi.reportSaveError'));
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
    { id: 'brain', label: 'My Business Brain', icon: Brain },
    { id: 'chat', label: t('nexoraBi.tabs.chat'), icon: MessageSquare },
    { id: 'inventory', label: t('nexoraBi.tabs.inventory'), icon: Boxes },
    { id: 'forecast', label: t('nexoraBi.tabs.forecast'), icon: TrendingUp },
    { id: 'advisor', label: t('nexoraBi.tabs.advisor'), icon: Lightbulb },
    { id: 'reports', label: t('nexoraBi.tabs.reports'), icon: FileBarChart2 },
  ];

  const starterQuestions = [
    t('nexoraBi.starterBiz.q1'),
    t('nexoraBi.starterBiz.q2'),
    t('nexoraBi.starterBiz.q3'),
    t('nexoraBi.starterBiz.q4'),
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
            {businesses.length > 1 && (
              <select
                aria-label="Switch business"
                value={activeBusiness.id}
                onChange={(e) => switchBusiness(e.target.value)}
                className="px-2.5 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100 max-w-[190px]"
              >
                {businesses.map((biz) => (
                  <option key={biz.id} value={biz.id}>
                    {biz.name}
                  </option>
                ))}
              </select>
            )}
            <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg">
              {(['week', '7d', '30d', '90d', 'all'] as DateRangePreset[]).map((preset) => (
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
                {t('nexoraBi.envProdLabel')}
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
                {t('nexoraBi.envSandboxLabel')}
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
          {envMode === 'production' ? t('nexoraBi.envProdBanner') : t('nexoraBi.envSandboxBanner')}
        </span>
        <span className="font-mono text-[11px] font-semibold uppercase">
          {envMode === 'production' ? 'PRODUCTION · LIVE' : 'SANDBOX · READ-ONLY'}
        </span>
      </div>

      {/* Live Grounding Snapshot Summary (Actual Data) */}
      {activeTab !== 'brain' && (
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
              label={
                brainSnapshot?.currentMonth.costReliability === 'missing'
                  ? `${t('dashboard.kpis.netProfit')} (cost needed)`
                  : brainSnapshot?.currentMonth.costReliability === 'partial'
                    ? `${t('dashboard.kpis.netProfit')} (Est.)`
                    : t('dashboard.kpis.netProfit')
              }
              value={
                brainSnapshot?.currentMonth.costReliability === 'missing'
                  ? '—'
                  : fmtMoney(analytics.netProfit)
              }
              isMoney={brainSnapshot?.currentMonth.costReliability !== 'missing'}
              icon={Bot}
              valueClassName={
                brainSnapshot?.currentMonth.costReliability === 'missing'
                  ? 'text-amber-700 dark:text-amber-400'
                  : analytics.netProfit >= 0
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
      )}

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

      {/* TAB 0: MY BUSINESS BRAIN EXECUTIVE DASHBOARD */}
      {activeTab === 'brain' && brainSnapshot && (
        <BusinessBrainDashboard
          user={user}
          businessId={activeBusiness.id}
          businessName={activeBusiness.name}
          currency={activeBusiness.currency}
          language={language}
          localSnapshot={brainSnapshot}
          fmtMoney={fmtMoney}
          fmtNum={fmtNum}
          onAskVoicePrompt={(prompt) => {
            setActiveTab('chat');
            void handleSendChat(prompt);
          }}
        />
      )}

      {/* TAB 1: INTERACTIVE AI BUSINESS ASSISTANT CHAT */}
      {activeTab === 'chat' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row gap-4">
          <AiConversationHistoryPanel
            conversations={conversations}
            activeConversationId={activeConversationId}
            loadingList={loadingConversations}
            savingState={chatSavingState}
            saveErrorText={chatSaveError}
            disabled={chatLoading}
            onSelectConversation={(conv) => void handleSelectConversation(conv)}
            onNewConversation={handleNewConversation}
            onRenameConversation={handleRenameConversation}
            onDeleteConversation={handleDeleteConversation}
            formatDateTime={fmtDateTime}
          />
          <div className="flex-1 min-w-0 space-y-4">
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
            <div className="flex flex-wrap items-center gap-2">
              <VoiceReadAloudToggle
                enabled={voiceReadAloud}
                language={language}
                onToggle={() => {
                  const next = !voiceReadAloud;
                  setVoiceReadAloud(next);
                  if (!next) stopSpeakingBusinessText();
                }}
              />
              {chatMessages.length > 0 && (
                <button
                  type="button"
                  disabled={chatLoading}
                  onClick={handleNewConversation}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{t('nexoraBi.newChat')}</span>
                </button>
              )}
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('nexoraBi.approvalNotice')}
              </span>
            </div>
          </div>

          {chatMessages.length === 0 && (
            <div className="flex flex-wrap gap-2 py-2">
              {starterQuestions.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleSendChat(q)}
                  className="px-3 py-2 rounded-lg border border-cyan-200/80 dark:border-cyan-800/60 bg-cyan-50/50 dark:bg-cyan-950/25 text-xs font-medium text-cyan-900 dark:text-cyan-200 hover:bg-cyan-100/70 dark:hover:bg-cyan-950/50 text-start transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          )}

          <div className="space-y-3 max-h-[540px] overflow-y-auto pe-1">
            {chatMessages.map((msg) => (
              <div
                key={msg.id}
                className={`p-3.5 rounded-xl text-xs leading-relaxed whitespace-pre-wrap break-words ${
                  msg.role === 'user'
                    ? 'bg-gradient-to-r from-[#0891B2] to-[#079B87] text-white ms-8 shadow-xs'
                    : msg.isError
                      ? 'bg-amber-50/80 dark:bg-amber-950/30 border border-amber-300/80 dark:border-amber-800 text-amber-950 dark:text-amber-100 me-8'
                      : 'bg-slate-50 dark:bg-slate-800/60 border border-cyan-200/60 dark:border-slate-700 text-slate-800 dark:text-slate-100 me-8'
                }`}
              >
                <div>{msg.text}</div>
                {msg.role === 'assistant' && !msg.isError && (
                  <div className="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => speakBusinessText(msg.text, language)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-700 dark:text-cyan-400 hover:underline"
                    >
                      <Volume2 className="w-3 h-3" />
                      <span>Listen</span>
                    </button>
                  </div>
                )}
                {msg.retryPrompt && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={chatLoading}
                      onClick={() => void handleSendChat(msg.retryPrompt, true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold disabled:opacity-50"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{t('nexoraBi.retry')}</span>
                    </button>
                  </div>
                )}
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

          {voiceNotice && (
            <div className="px-3 py-2 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-[11px] text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2">
              <span>{voiceNotice}</span>
              <button
                type="button"
                onClick={() => setVoiceNotice(null)}
                className="font-semibold underline shrink-0"
              >
                OK
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendChat();
            }}
            className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800"
          >
            <VoiceMicButton
              language={language}
              disabled={chatLoading}
              onTranscript={(spoken, isFinal) => {
                setVoiceNotice(null);
                if (isFinal && spoken.trim()) {
                  setChatInput((prev) => (prev ? `${prev} ${spoken.trim()}` : spoken.trim()));
                }
              }}
              onStatusChange={(status) => {
                if (status.error) setVoiceNotice(status.error);
              }}
            />
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              maxLength={1500}
              placeholder={t('nexoraBi.chatPlaceholder')}
              className="flex-1 min-w-0 px-3.5 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#06B6D4]/30 focus:border-[#06B6D4]"
            />
            <button
              type="submit"
              disabled={chatLoading || !chatInput.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[42px] rounded-xl bg-gradient-to-r from-[#0891B2] to-[#079B87] hover:from-cyan-700 hover:to-[#067F6F] text-white text-xs font-semibold shadow-xs disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{t('nexoraBi.chatSend')}</span>
            </button>
          </form>
          </div>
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
                          {t('nexoraBi.stockMetricLine', {
                            sku: item.sku,
                            current: item.currentStock,
                            min: item.minStock,
                          })}
                        </div>
                      </div>
                      <div className="text-end font-mono-tabular shrink-0">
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
                          {t('nexoraBi.soldPerDay', {
                            sold: item.unitsSoldPeriod,
                            rate: item.avgDailySales,
                          })}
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
                          {t('nexoraBi.inStockSold', {
                            stock: item.currentStock,
                            sold: item.unitsSoldPeriod,
                          })}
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
            {intelligence.forecast.uncertaintyNote}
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
                      {rec.title}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {rec.rationale}
                    </p>
                    <p className="text-xs font-medium text-[#0891B2] dark:text-cyan-400">
                      {rec.action}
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
                {t('nexoraBi.noFraudAlerts')}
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
              {analysisError && (
                <div className="p-3 rounded-lg border border-amber-300/80 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-950 dark:text-amber-100">
                  {analysisError}
                </div>
              )}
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
