import { useEffect, useMemo, useRef, useState } from 'react';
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
  Send,
  ShieldAlert,
  Trash2,
  TrendingUp,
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
  getDefaultImagePrompt,
  loadAiMessageFeedbackMap,
  normalizeAiLanguage,
  requestNexoraAiAnalyze,
  requestNexoraAiChat,
  saveAiMessageFeedback,
} from '../lib/aiClient';
import type {
  AiMessageFeedback,
  AiUserImageAttachment,
  AiVisualAttachment,
} from '../../shared/aiVisualTypes';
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
  buildChatSessionTitle,
  createChatSessionId,
  loadAiChatsFromFirestore,
  loadVoiceEnabledPreference,
  saveVoiceEnabledPreference,
  syncAiChatsToFirestore,
  type AiChatHistoryMessage,
} from '../services/aiChatHistoryService';
import {
  subscribeSecurityAlerts,
  subscribeStockMovements,
} from '../services/securityService';
import { AiChatWorkspace } from '../components/ai/AiChatWorkspace';
import { AiFormattedMessage } from '../components/ai/AiFormattedMessage';
import { BusinessBrainDashboard } from '../components/ai/BusinessBrainDashboard';
import { AiSmartScannerModal } from '../components/inventory/AiSmartScannerModal';
import {
  speakBusinessText,
  stopSpeakingBusinessText,
} from '../components/ai/VoiceAssistantControls';
import { computeBusinessBrainSnapshot } from '../../shared/businessBrainEngine';
import {
  buildAiCompanyScopeContext,
  isCompanyWorkspace,
} from '../../shared/companyEngine';
import {
  subscribeBusinessBranches,
  subscribeCompanyDepartments,
} from '../services/companyService';
import type {
  AiConversation,
  AiReportType,
  CompanyBranch,
  CompanyDepartment,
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
  timestamp?: string;
  isError?: boolean;
  retryPrompt?: string;
  visuals?: AiVisualAttachment[];
  visualNotice?: string;
  userImagePreviewUrl?: string;
  userImageName?: string;
  isStreaming?: boolean;
}

export function AiAssistantPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    businesses,
    activeBusiness,
    activeBusinessRole,
    activeBusinessPermissions,
    activeMembership,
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
  const [searchParams, setSearchParams] = useSearchParams();
  const focusSection = searchParams.get('section');
  const aiStatus = useAiAvailability();

  const [scannerOpen, setScannerOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<BiTab>(
    focusSection === 'reports'
      ? 'reports'
      : searchParams.get('tab') === 'chat'
        ? 'chat'
        : 'brain',
  );

  const selectTab = (next: BiTab) => {
    setActiveTab(next);
    const params = new URLSearchParams(searchParams);
    params.set('tab', next);
    setSearchParams(params, { replace: true });
  };
  const [range, setRange] = useState<DateRangePreset>('30d');
  const [envMode, setEnvMode] = useState<'production' | 'sandbox'>('production');
  const [customPrompt, setCustomPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Live security & stock movement subscriptions for Fraud AI & Smart Inventory
  const [securityAlerts, setSecurityAlerts] = useState<SecurityAlertRecord[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovementRecord[]>([]);
  const [companyBranches, setCompanyBranches] = useState<CompanyBranch[]>([]);
  const [companyDepartments, setCompanyDepartments] = useState<CompanyDepartment[]>([]);

  useEffect(() => {
    if (!activeBusiness?.id || !isCompanyWorkspace(activeBusiness)) {
      setCompanyBranches([]);
      setCompanyDepartments([]);
      return;
    }
    const unsubBranches = subscribeBusinessBranches(activeBusiness.id, setCompanyBranches);
    const unsubDepts = subscribeCompanyDepartments(activeBusiness.id, setCompanyDepartments);
    return () => {
      unsubBranches();
      unsubDepts();
    };
  }, [activeBusiness?.id, activeBusiness?.businessEntityType]);

  // Interactive AI Chat state backed by Firestore ai_conversations (owner-private)
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [chatSavingState, setChatSavingState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [chatSaveError, setChatSaveError] = useState<string | null>(null);
  const [voiceReadAloud, setVoiceReadAloud] = useState<boolean>(() => loadVoiceEnabledPreference());
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [localSessionId, setLocalSessionId] = useState<string>(() => createChatSessionId());
  const [storedAiChats, setStoredAiChats] = useState<AiChatHistoryMessage[]>([]);
  const [attachedImage, setAttachedImage] = useState<AiUserImageAttachment | null>(null);
  const [feedbackMap, setFeedbackMap] = useState<Record<string, AiMessageFeedback>>({});
  const [streamActive, setStreamActive] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const [queuedPrompt, setQueuedPrompt] = useState<string | null>(null);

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
    if (!user?.uid) {
      setStoredAiChats([]);
      return;
    }
    let cancelled = false;
    void loadAiChatsFromFirestore(user.uid).then((list) => {
      if (!cancelled) setStoredAiChats(list);
    });
    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  useEffect(() => {
    setFeedbackMap(loadAiMessageFeedbackMap(user?.uid));
  }, [user?.uid]);

  useEffect(() => {
    setActiveConversationId(null);
    setChatMessages([]);
    setAttachedImage(null);
    setChatSavingState('idle');
    setChatSaveError(null);
  }, [activeBusiness?.id]);

  useEffect(() => {
    const q = (searchParams.get('q') || '').trim();
    if (focusSection === 'reports') {
      setActiveTab('reports');
    } else if (searchParams.get('tab') === 'chat' || q) {
      setActiveTab('chat');
    }
    if (q) {
      setQueuedPrompt(q);
      setChatInput(q);
      const next = new URLSearchParams(searchParams);
      next.delete('q');
      if (!next.get('tab')) next.set('tab', 'chat');
      setSearchParams(next, { replace: true });
    }
  }, [focusSection, searchParams, setSearchParams]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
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
    const baseSnapshot = buildBusinessAiSnapshot(activeBusiness, analytics, range, {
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
    const companyScope = buildAiCompanyScopeContext({
      business: activeBusiness,
      role: activeBusinessRole,
      membership: activeMembership,
      permissions: activeBusinessPermissions,
      branches: companyBranches,
      departments: companyDepartments,
    });
    return {
      ...baseSnapshot,
      companyScope,
    };
  };

  const handleSelectConversation = async (conv: AiConversation) => {
    if (chatLoading) return;
    stopSpeakingBusinessText();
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
          timestamp: m.createdAtIso,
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
    stopSpeakingBusinessText();
    setActiveConversationId(null);
    setLocalSessionId(createChatSessionId());
    setChatMessages([]);
    setAttachedImage(null);
    setChatSavingState('idle');
    setChatSaveError(null);
  };

  const handleStopChat = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStreamActive(false);
    setChatLoading(false);
    setChatMessages((prev) =>
      prev.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m)),
    );
  };

  const handleFeedback = (messageId: string, feedback: AiMessageFeedback) => {
    setFeedbackMap((prev) => {
      const next = { ...prev };
      if (feedback === null) delete next[messageId];
      else next[messageId] = feedback;
      return next;
    });
    saveAiMessageFeedback(user.uid, messageId, feedback);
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
    const pendingImage = promptText ? null : attachedImage;
    const rawText = (promptText ?? chatInput).trim();
    const text = rawText || (pendingImage ? getDefaultImagePrompt(aiLang) : '');
    if (!text || chatLoading) return;

    const cleanHistory = chatMessages.filter((m) => !m.isError);
    const userMsgId = `u-${Date.now()}`;
    const userTimestamp = new Date().toISOString();
    let nextHistory = cleanHistory;
    if (!isRetry || cleanHistory[cleanHistory.length - 1]?.text !== text) {
      const userMsg: ChatMessage = {
        id: userMsgId,
        role: 'user',
        text,
        timestamp: userTimestamp,
        userImagePreviewUrl: pendingImage?.previewUrl,
        userImageName: pendingImage?.name,
      };
      nextHistory = [...cleanHistory, userMsg];
      setChatMessages(nextHistory);
    } else {
      setChatMessages(cleanHistory);
    }

    if (!promptText) {
      setChatInput('');
      setAttachedImage(null);
    }
    setChatLoading(true);
    setStreamActive(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const streamMsgId = `a-${Date.now()}`;
    let streamStarted = false;
    const handleStreamDelta = (partialText: string) => {
      if (!partialText) return;
      if (!streamStarted) {
        streamStarted = true;
        setChatMessages((prev) => [
          ...prev,
          {
            id: streamMsgId,
            role: 'assistant',
            text: partialText,
            timestamp: new Date().toISOString(),
            isStreaming: true,
          },
        ]);
      } else {
        setChatMessages((prev) =>
          prev.map((m) =>
            m.id === streamMsgId ? { ...m, text: partialText, isStreaming: true } : m,
          ),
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
            fallbackTimezone: activeBusiness.timezone,
            history: nextHistory.slice(-10).map((m) => ({ role: m.role, text: m.text })),
            image: pendingImage,
            includeVisuals: !pendingImage,
            signal: controller.signal,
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
            image: pendingImage,
            includeVisuals: !pendingImage,
            signal: controller.signal,
            onStreamDelta: handleStreamDelta,
          });

      if (result.ok) {
        const aiTimestamp = new Date().toISOString();
        if (streamStarted) {
          setChatMessages((prev) =>
            prev.map((m) =>
              m.id === streamMsgId
                ? {
                    ...m,
                    text: result.reply,
                    note: result.isEstimateNote,
                    visuals: result.visuals,
                    visualNotice: result.visualNotice,
                    timestamp: aiTimestamp,
                    isStreaming: false,
                  }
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
              visuals: result.visuals,
              visualNotice: result.visualNotice,
              timestamp: aiTimestamp,
              isStreaming: false,
            },
          ]);
        }

        if (voiceReadAloud && result.reply) {
          speakBusinessText(result.reply, language || 'sw', undefined, { id: streamMsgId });
        }

        // Also mirror into aiChats/{userId} + localStorage["nexora_ai_chats"] backup
        const sessionId = activeConversationId || localSessionId;
        const firstUserText = nextHistory.find((m) => m.role === 'user')?.text || text;
        const sessionTitle = buildChatSessionTitle(firstUserText);
        const mirroredUser: AiChatHistoryMessage = {
          id: userMsgId,
          sessionId,
          sessionTitle,
          role: 'user',
          text,
          timestamp: userTimestamp,
        };
        const mirroredAi: AiChatHistoryMessage = {
          id: streamMsgId,
          sessionId,
          sessionTitle,
          role: 'ai',
          text: result.reply,
          timestamp: aiTimestamp,
        };
        const nextMirror = storedAiChats.some((m) => m.id === mirroredUser.id)
          ? [...storedAiChats, mirroredAi]
          : [...storedAiChats, mirroredUser, mirroredAi];
        setStoredAiChats(nextMirror);
        void syncAiChatsToFirestore({
          userId: user.uid,
          businessId: activeBusiness?.id || null,
          messages: nextMirror,
        });

        // Persist the confirmed user + assistant exchange to Firestore ai_conversations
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
      } else if (result.aborted) {
        setChatMessages((prev) =>
          prev.map((m) => (m.id === streamMsgId ? { ...m, isStreaming: false } : m)),
        );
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
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setStreamActive(false);
      setChatLoading(false);
    }
  };

  useEffect(() => {
    if (!queuedPrompt || activeTab !== 'chat' || chatLoading || aiStatus !== 'available') return;
    const promptToSend = queuedPrompt;
    setQueuedPrompt(null);
    void handleSendChat(promptToSend);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedPrompt, activeTab, chatLoading, aiStatus, activeBusiness?.id]);

  const globalStarterQuestions = [
    t('nexoraBi.starterGlobal.q1'),
    t('nexoraBi.starterGlobal.q2'),
    t('nexoraBi.starterGlobal.q3'),
    t('nexoraBi.starterGlobal.q4'),
  ];

  if (!activeBusiness) {
    return (
      <div className="max-w-5xl mx-auto px-3 sm:px-4 py-4 sm:py-6 space-y-4">
        <div className="bg-[#101B35] text-white rounded-2xl p-4 sm:p-6 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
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

        <AiChatWorkspace
          title="MY BUSINESS BRAIN"
          subtitle={t('nexoraBi.chatWelcome')}
          language={language}
          starterQuestions={globalStarterQuestions}
          messages={chatMessages}
          input={chatInput}
          onInputChange={setChatInput}
          loading={chatLoading}
          isStreaming={streamActive}
          thinkingLabel={t('nexoraBi.chatThinking')}
          placeholder={t('nexoraBi.chatPlaceholder')}
          sendLabel={t('nexoraBi.chatSend')}
          newChatLabel={t('nexoraBi.newChat')}
          retryLabel={t('nexoraBi.retry')}
          voiceReadAloud={voiceReadAloud}
          onToggleVoiceReadAloud={() => {
            const next = !voiceReadAloud;
            setVoiceReadAloud(next);
            saveVoiceEnabledPreference(next);
            if (!next) stopSpeakingBusinessText();
          }}
          voiceNotice={voiceNotice}
          onDismissVoiceNotice={() => setVoiceNotice(null)}
          onVoiceError={(msg) => setVoiceNotice(msg)}
          attachedImage={attachedImage}
          onAttachImage={setAttachedImage}
          feedbackMap={feedbackMap}
          onFeedback={handleFeedback}
          onStop={handleStopChat}
          conversations={conversations}
          activeConversationId={activeConversationId}
          loadingConversations={loadingConversations}
          savingState={chatSavingState}
          saveErrorText={chatSaveError}
          onSelectConversation={(conv) => void handleSelectConversation(conv)}
          onNewConversation={handleNewConversation}
          onRenameConversation={handleRenameConversation}
          onDeleteConversation={handleDeleteConversation}
          onSend={(promptText, isRetry) => void handleSendChat(promptText, isRetry)}
          formatDateTime={fmtDateTime}
        />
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
              onClick={() => selectTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40 ${
                active
                  ? 'bg-[#101B35] dark:bg-[#079B87] text-white border-transparent shadow-xs'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-[#079B87]/60 hover:bg-slate-50 dark:hover:bg-slate-800'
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
            selectTab('chat');
            void handleSendChat(prompt);
          }}
          onOpenScanner={() => setScannerOpen(true)}
        />
      )}

      {/* TAB 1: INTERACTIVE AI BUSINESS ASSISTANT CHAT */}
      {activeTab === 'chat' && (
        <AiChatWorkspace
          title="MY BUSINESS BRAIN"
          subtitle={t('nexoraBi.chatWelcome')}
          language={language}
          timezone={activeBusiness.timezone}
          businessName={activeBusiness.name}
          currency={activeBusiness.currency}
          starterQuestions={starterQuestions}
          messages={chatMessages}
          input={chatInput}
          onInputChange={setChatInput}
          loading={chatLoading}
          isStreaming={streamActive}
          thinkingLabel={t('nexoraBi.chatThinking')}
          placeholder={t('nexoraBi.chatPlaceholder')}
          sendLabel={t('nexoraBi.chatSend')}
          newChatLabel={t('nexoraBi.newChat')}
          retryLabel={t('nexoraBi.retry')}
          approvalNotice={t('nexoraBi.approvalNotice')}
          voiceReadAloud={voiceReadAloud}
          onToggleVoiceReadAloud={() => {
            const next = !voiceReadAloud;
            setVoiceReadAloud(next);
            saveVoiceEnabledPreference(next);
            if (!next) stopSpeakingBusinessText();
          }}
          voiceNotice={voiceNotice}
          onDismissVoiceNotice={() => setVoiceNotice(null)}
          onVoiceError={(msg) => setVoiceNotice(msg)}
          attachedImage={attachedImage}
          onAttachImage={setAttachedImage}
          feedbackMap={feedbackMap}
          onFeedback={handleFeedback}
          onStop={handleStopChat}
          conversations={conversations}
          activeConversationId={activeConversationId}
          loadingConversations={loadingConversations}
          savingState={chatSavingState}
          saveErrorText={chatSaveError}
          onSelectConversation={(conv) => void handleSelectConversation(conv)}
          onNewConversation={handleNewConversation}
          onRenameConversation={handleRenameConversation}
          onDeleteConversation={handleDeleteConversation}
          onSend={(promptText, isRetry) => void handleSendChat(promptText, isRetry)}
          formatDateTime={fmtDateTime}
        />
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
                    <AiFormattedMessage text={rep.summary} />
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <AiSmartScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onOpenBusinessBrainChat={(prompt, contextText) => {
          setScannerOpen(false);
          selectTab('chat');
          void handleSendChat(`${prompt}\n\n${contextText}`);
        }}
      />
    </div>
  );
}
