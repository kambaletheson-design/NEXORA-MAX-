import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Check,
  Copy,
  History,
  ImagePlus,
  MessageSquarePlus,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { buildBusinessAiSnapshot, computeBusinessAnalytics } from '../../lib/analytics';
import {
  compressAiChatImage,
  getDefaultImagePrompt,
  loadAiMessageFeedbackMap,
  normalizeAiLanguage,
  requestNexoraAiChat,
  saveAiMessageFeedback,
} from '../../lib/aiClient';
import type {
  AiMessageFeedback,
  AiUserImageAttachment,
  AiVisualAttachment,
} from '../../../shared/aiVisualTypes';
import {
  buildChatSessionTitle,
  createChatSessionId,
  formatChatTimestamp,
  groupAiChatsBySession,
  loadAiChatsFromFirestore,
  loadLocalAiChats,
  loadVoiceEnabledPreference,
  saveVoiceEnabledPreference,
  syncAiChatsToFirestore,
  type AiChatHistoryMessage,
} from '../../services/aiChatHistoryService';
import { AiFormattedMessage } from './AiFormattedMessage';
import { AiImageLightbox, AiVisualGallery, AiVisualNotice } from './AiVisualGallery';
import {
  SpeechPlaybackBar,
  VoiceMicButton,
  VoiceReadAloudToggle,
  speakBusinessText,
  stopSpeakingBusinessText,
  useSpeechPlayback,
} from './VoiceAssistantControls';

interface FloatingMessage {
  id: string;
  sessionId: string;
  sessionTitle: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  isError?: boolean;
  retryPrompt?: string;
  visuals?: AiVisualAttachment[];
  visualNotice?: string;
  userImagePreviewUrl?: string;
  userImageName?: string;
  isStreaming?: boolean;
}

function getFloatingCopy(language?: string | null) {
  const lang = normalizeAiLanguage(language);
  if (lang === 'sw') {
    return {
      newChat: 'Chat Mpya',
      savedChats: 'Mazungumzo Yaliyohifadhiwa',
      noSavedChats: 'Bado hakuna mazungumzo yaliyohifadhiwa.',
      history: 'Historia ya Chat',
      close: 'Funga',
      welcomeTitle: 'Ninasaidia vipi leo?',
      welcomePrefix: 'Majibu yanatokana moja kwa moja na mauzo, stoo, wateja na madeni ya',
      placeholder: 'Uliza au ongea kuhusu biashara...',
      send: 'Tuma ujumbe',
      stop: 'Acha',
      thinking: 'Inafikiri...',
      retry: 'Jaribu tena',
      listen: 'Sikiliza',
      readAloud: 'Soma kwa sauti',
      stopSpeech: 'Acha kusoma',
      copy: 'Nakili',
      copied: 'Imenakiliwa',
      regenerate: 'Tengeneza upya',
      helpful: 'Jibu zuri',
      notHelpful: 'Boresha jibu',
      attachImage: 'Ambatisha picha',
      removeImage: 'Ondoa picha',
      imageError: 'Imeshindikana kusoma picha hii. Chagua JPG, PNG, WebP au GIF.',
      genericError: 'Samahani, imeshindikana kuwasiliana na NEXORA AI. Tafadhali jaribu tena.',
      starters: [
        'Mauzo ya leo yakoje?',
        'Bidhaa zipi zinakaribia kuisha stoo?',
        'Nani anadaiwa zaidi?',
      ],
    };
  }
  if (lang === 'fr') {
    return {
      newChat: 'Nouveau',
      savedChats: 'Discussions enregistrées',
      noSavedChats: 'Aucune discussion enregistrée pour le moment.',
      history: 'Historique',
      close: 'Fermer',
      welcomeTitle: 'Comment puis-je vous aider ?',
      welcomePrefix: 'Les réponses s’appuient directement sur les ventes, stocks, clients et dettes de',
      placeholder: 'Posez une question ou parlez...',
      send: 'Envoyer',
      stop: 'Arrêter',
      thinking: 'Réflexion...',
      retry: 'Réessayer',
      listen: 'Écouter',
      readAloud: 'Lire à voix haute',
      stopSpeech: 'Arrêter la lecture',
      copy: 'Copier',
      copied: 'Copié',
      regenerate: 'Régénérer',
      helpful: 'Utile',
      notHelpful: 'À améliorer',
      attachImage: 'Joindre une image',
      removeImage: 'Retirer l’image',
      imageError: 'Impossible de lire cette image. Choisissez JPG, PNG, WebP ou GIF.',
      genericError: 'Désolé, impossible de joindre NEXORA IA. Veuillez réessayer.',
      starters: [
        'Comment sont les ventes aujourd’hui ?',
        'Quels produits sont presque en rupture ?',
        'Qui a la dette la plus élevée ?',
      ],
    };
  }
  return {
    newChat: 'New Chat',
    savedChats: 'Saved Chats',
    noSavedChats: 'No saved conversations yet.',
    history: 'Chat History',
    close: 'Close',
    welcomeTitle: 'How can I help today?',
    welcomePrefix: 'Answers are grounded directly in live sales, inventory, customers, and debts for',
    placeholder: 'Ask or speak about your business...',
    send: 'Send message',
    stop: 'Stop',
    thinking: 'Thinking...',
    retry: 'Try again',
    listen: 'Listen',
    readAloud: 'Read aloud',
    stopSpeech: 'Stop reading',
    copy: 'Copy',
    copied: 'Copied',
    regenerate: 'Regenerate',
    helpful: 'Helpful',
    notHelpful: 'Not helpful',
    attachImage: 'Attach image',
    removeImage: 'Remove image',
    imageError: 'Could not read that image. Choose JPG, PNG, WebP, or GIF.',
    genericError: 'Sorry, could not reach NEXORA AI. Please try again.',
    starters: [
      'How are today’s sales?',
      'Which products are running low?',
      'Who owes the most right now?',
    ],
  };
}

export function FloatingAiChat() {
  const {
    user,
    activeBusiness,
    language,
    todayBizDate,
    products,
    sales,
    expenses,
    incomes,
    purchases,
    debts,
    customers,
    shipments,
    vehicles,
    farms,
    crops,
    harvests,
    marketplaceOrders,
    verifiedWorkspace,
    weeklyReports,
    smartAlertEvaluation,
  } = useAuth();

  const location = useLocation();
  const isHomeDashboard =
    (location.pathname === '/dashboard' || location.pathname === '/') &&
    new URLSearchParams(location.search).get('view') !== 'analytics';

  const [open, setOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [allStoredMessages, setAllStoredMessages] = useState<AiChatHistoryMessage[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>(() => createChatSessionId());
  const [messages, setMessages] = useState<FloatingMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [streamActive, setStreamActive] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(() => loadVoiceEnabledPreference());
  const speech = useSpeechPlayback();
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [attachedImage, setAttachedImage] = useState<AiUserImageAttachment | null>(null);
  const [feedbackMap, setFeedbackMap] = useState<Record<string, AiMessageFeedback>>({});
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [previewUserImage, setPreviewUserImage] = useState<{ url: string; alt: string } | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const hydratedRef = useRef(false);
  const copy = useMemo(() => getFloatingCopy(language), [language]);

  // Load saved chat history per user (localStorage instant + Firestore merge)
  useEffect(() => {
    if (!user?.uid) {
      setAllStoredMessages([]);
      setMessages([]);
      hydratedRef.current = false;
      return;
    }

    const local = loadLocalAiChats(user.uid);
    if (local.length > 0) {
      setAllStoredMessages(local);
      if (!hydratedRef.current) {
        const sessions = groupAiChatsBySession(local);
        if (sessions.length > 0) {
          const latest = sessions[0];
          setActiveSessionId(latest.sessionId);
          setMessages(
            latest.messages.map((m) => ({
              id: m.id,
              sessionId: m.sessionId,
              sessionTitle: m.sessionTitle,
              role: m.role === 'user' ? 'user' : 'assistant',
              text: m.text,
              timestamp: m.timestamp,
            })),
          );
        }
        hydratedRef.current = true;
      }
    }

    let cancelled = false;
    void loadAiChatsFromFirestore(user.uid).then((merged) => {
      if (cancelled) return;
      setAllStoredMessages(merged);
      if (!hydratedRef.current && merged.length > 0) {
        const sessions = groupAiChatsBySession(merged);
        if (sessions.length > 0) {
          const latest = sessions[0];
          setActiveSessionId(latest.sessionId);
          setMessages(
            latest.messages.map((m) => ({
              id: m.id,
              sessionId: m.sessionId,
              sessionTitle: m.sessionTitle,
              role: m.role === 'user' ? 'user' : 'assistant',
              text: m.text,
              timestamp: m.timestamp,
            })),
          );
        }
        hydratedRef.current = true;
      }
    });

    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  useEffect(() => {
    if (!open) {
      stopSpeakingBusinessText();
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 260);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(focusTimer);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [open, messages, loading]);

  useEffect(() => {
    setFeedbackMap(loadAiMessageFeedbackMap(user?.uid));
  }, [user?.uid]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      stopSpeakingBusinessText();
    };
  }, []);

  const sessions = useMemo(
    () => groupAiChatsBySession(allStoredMessages),
    [allStoredMessages],
  );

  const analytics = useMemo(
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

  const buildContextSnapshot = () => {
    if (!activeBusiness) return {};
    return buildBusinessAiSnapshot(activeBusiness, analytics, '30d', {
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
      weeklyReports,
      smartAlertEvaluation,
      todayDate: todayBizDate,
    });
  };

  const handleToggleVoice = () => {
    const next = !voiceEnabled;
    setVoiceEnabled(next);
    saveVoiceEnabledPreference(next);
    if (!next) {
      stopSpeakingBusinessText();
    }
  };

  const handleToggleSpeakMsg = (msg: FloatingMessage) => {
    const isActiveForMsg =
      speech.activeId === msg.id &&
      (speech.status === 'loading' || speech.status === 'playing');
    if (isActiveForMsg) {
      stopSpeakingBusinessText();
      return;
    }
    speakBusinessText(msg.text, language || 'sw', undefined, { id: msg.id });
  };

  const handleStartNewChat = () => {
    if (loading) return;
    stopSpeakingBusinessText();
    setActiveSessionId(createChatSessionId());
    setMessages([]);
    setInput('');
    setAttachedImage(null);
    setHistoryOpen(false);
    setVoiceNotice(null);
  };

  const handleStopStream = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStreamActive(false);
    setLoading(false);
    setMessages((prev) =>
      prev.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m)),
    );
  };

  const handleCopyMessage = async (msg: FloatingMessage) => {
    try {
      await navigator.clipboard.writeText(msg.text);
      setCopiedMsgId(msg.id);
      window.setTimeout(() => {
        setCopiedMsgId((prev) => (prev === msg.id ? null : prev));
      }, 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleFeedback = (messageId: string, feedback: AiMessageFeedback) => {
    if (!user?.uid) return;
    setFeedbackMap((prev) => {
      const next = { ...prev };
      if (feedback === null) delete next[messageId];
      else next[messageId] = feedback;
      return next;
    });
    saveAiMessageFeedback(user.uid, messageId, feedback);
  };

  const handleSelectImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressAiChatImage(file);
      setAttachedImage(compressed);
      setVoiceNotice(null);
    } catch {
      setVoiceNotice(copy.imageError);
    }
  };

  const handleSelectSession = (sessionId: string) => {
    if (loading) return;
    const found = sessions.find((s) => s.sessionId === sessionId);
    if (!found) return;
    stopSpeakingBusinessText();
    setActiveSessionId(found.sessionId);
    setAttachedImage(null);
    setMessages(
      found.messages.map((m) => ({
        id: m.id,
        sessionId: m.sessionId,
        sessionTitle: m.sessionTitle,
        role: m.role === 'user' ? 'user' : 'assistant',
        text: m.text,
        timestamp: m.timestamp,
      })),
    );
    setHistoryOpen(false);
  };

  const handleSend = async (promptText?: string, isRetry = false) => {
    const pendingImage = promptText ? null : attachedImage;
    const rawText = (promptText ?? input).trim();
    const text = rawText || (pendingImage ? getDefaultImagePrompt(language) : '');
    if (!text || loading || !user) return;

    const cleanHistory = messages.filter((m) => !m.isError);
    const currentSessionTitle =
      cleanHistory.find((m) => m.role === 'user')?.sessionTitle ||
      buildChatSessionTitle(text);
    const userTimestamp = new Date().toISOString();
    const userMsgId = `u_${Date.now()}`;

    let nextHistory = cleanHistory;
    if (!isRetry || cleanHistory[cleanHistory.length - 1]?.text !== text) {
      nextHistory = [
        ...cleanHistory,
        {
          id: userMsgId,
          sessionId: activeSessionId,
          sessionTitle: currentSessionTitle,
          role: 'user',
          text,
          timestamp: userTimestamp,
          userImagePreviewUrl: pendingImage?.previewUrl,
          userImageName: pendingImage?.name,
        },
      ];
      setMessages(nextHistory);
    } else {
      setMessages(cleanHistory);
    }

    if (!promptText) {
      setInput('');
      setAttachedImage(null);
    }
    setVoiceNotice(null);
    setLoading(true);
    setStreamActive(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const streamMsgId = `a_${Date.now()}`;
    let streamStarted = false;

    try {
      const result = await requestNexoraAiChat({
        user,
        businessId: activeBusiness?.id,
        message: text,
        language: language || 'sw',
        history: cleanHistory.slice(-10).map((m) => ({ role: m.role, text: m.text })),
        image: pendingImage,
        includeVisuals: !pendingImage,
        signal: controller.signal,
        businessContext: buildContextSnapshot(),
        onStreamDelta: (partialText) => {
          streamStarted = true;
          const nowIso = new Date().toISOString();
          setMessages((prev) => {
            const exists = prev.some((m) => m.id === streamMsgId);
            if (exists) {
              return prev.map((m) =>
                m.id === streamMsgId ? { ...m, text: partialText, isStreaming: true } : m,
              );
            }
            return [
              ...prev,
              {
                id: streamMsgId,
                sessionId: activeSessionId,
                sessionTitle: currentSessionTitle,
                role: 'assistant',
                text: partialText,
                timestamp: nowIso,
                isStreaming: true,
              },
            ];
          });
        },
      });

      if (result.ok) {
        const aiTimestamp = new Date().toISOString();
        setMessages((prev) => {
          const exists = prev.some((m) => m.id === streamMsgId);
          if (exists) {
            return prev.map((m) =>
              m.id === streamMsgId
                ? {
                    ...m,
                    text: result.reply,
                    visuals: result.visuals,
                    visualNotice: result.visualNotice,
                    timestamp: aiTimestamp,
                    isStreaming: false,
                  }
                : m,
            );
          }
          return [
            ...prev,
            {
              id: streamMsgId,
              sessionId: activeSessionId,
              sessionTitle: currentSessionTitle,
              role: 'assistant',
              text: result.reply,
              visuals: result.visuals,
              visualNotice: result.visualNotice,
              timestamp: aiTimestamp,
              isStreaming: false,
            },
          ];
        });

        // Persist user + AI exchange in both Firestore aiChats/{userId} & localStorage backup
        const newUserRecord: AiChatHistoryMessage = {
          id: userMsgId,
          sessionId: activeSessionId,
          sessionTitle: currentSessionTitle,
          role: 'user',
          text,
          timestamp: userTimestamp,
        };
        const newAiRecord: AiChatHistoryMessage = {
          id: streamMsgId,
          sessionId: activeSessionId,
          sessionTitle: currentSessionTitle,
          role: 'ai',
          text: result.reply,
          timestamp: aiTimestamp,
        };
        setAllStoredMessages((prev) => {
          const base = prev.some((m) => m.id === newUserRecord.id)
            ? [...prev, newAiRecord]
            : [...prev, newUserRecord, newAiRecord];
          void syncAiChatsToFirestore({
            userId: user.uid,
            businessId: activeBusiness?.id || null,
            messages: base,
          });
          return base;
        });

        // Auto-speak reply when voice is ON
        if (voiceEnabled && result.reply) {
          speakBusinessText(result.reply, language || 'sw', undefined, { id: streamMsgId });
        }
      } else if (result.aborted) {
        setMessages((prev) =>
          prev.map((m) => (m.id === streamMsgId ? { ...m, isStreaming: false } : m)),
        );
      } else {
        setMessages((prev) => {
          const base = streamStarted
            ? prev.filter((m) => m.id !== streamMsgId)
            : prev;
          return [
            ...base,
            {
              id: `e_${Date.now()}`,
              sessionId: activeSessionId,
              sessionTitle: currentSessionTitle,
              role: 'assistant',
              text: result.errorMessage,
              timestamp: new Date().toISOString(),
              isError: true,
              retryPrompt: text,
            },
          ];
        });
      }
    } catch {
      setMessages((prev) => {
        const base = streamStarted
          ? prev.filter((m) => m.id !== streamMsgId)
          : prev;
        return [
          ...base,
          {
            id: `e_${Date.now()}`,
            sessionId: activeSessionId,
            sessionTitle: currentSessionTitle,
            role: 'assistant',
            text: copy.genericError,
            timestamp: new Date().toISOString(),
            isError: true,
            retryPrompt: text,
          },
        ];
      });
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setStreamActive(false);
      setLoading(false);
    }
  };

  if (!user || !activeBusiness) return null;

  return (
    <>
      {/* Floating Circular AI Button (positioned higher on Home dashboard to avoid overlapping Uliza Sasa) */}
      <div
        className={`no-print fixed ${
          isHomeDashboard
            ? 'bottom-[calc(4rem+112px+env(safe-area-inset-bottom,0px))] lg:bottom-24'
            : 'bottom-[calc(4rem+16px+env(safe-area-inset-bottom,0px))] lg:bottom-6'
        } end-4 sm:end-6 z-40 flex flex-col items-center gap-1 pointer-events-none`}
      >
        <div className="relative pointer-events-auto">
          <span
            aria-hidden="true"
            className="absolute -inset-1 rounded-full bg-gradient-to-br from-[#0F766E] to-[#2563EB] opacity-30 animate-pulse motion-reduce:hidden"
          />

          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Fungua NEXORA AI - Msaidizi Wako"
            aria-expanded={open}
            aria-haspopup="dialog"
            className="relative w-[60px] h-[60px] rounded-full bg-gradient-to-br from-[#0F766E] to-[#2563EB] text-white shadow-[0_10px_28px_rgba(15,118,110,0.4)] hover:shadow-[0_14px_34px_rgba(37,99,235,0.42)] flex items-center justify-center active:scale-95 transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#2563EB]"
          >
            <Sparkles className="w-7 h-7 text-white" aria-hidden="true" />
          </button>

          <span
            aria-hidden="true"
            title="AI Online"
            className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-400 ring-2 ring-white dark:ring-slate-950 shadow-xs"
          />
        </div>

        <span
          aria-hidden="true"
          className="px-2.5 py-0.5 rounded-full bg-[#101B35] text-white text-[10px] font-bold tracking-wider leading-none shadow-sm border border-white/15"
        >
          AI
        </span>
      </div>

      {/* Bottom Sheet / Chat Panel */}
      <AnimatePresence>
        {open && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="NEXORA AI - Msaidizi Wako"
            className="no-print fixed inset-0 z-50 flex items-end justify-center sm:justify-end"
          >
            <motion.button
              type="button"
              aria-label="Funga NEXORA AI"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setOpen(false)}
              className="absolute inset-0 bg-slate-950/45 backdrop-blur-[2px] cursor-default"
            />

            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 32, stiffness: 320 }}
              className="relative z-10 w-full sm:max-w-[440px] sm:me-6 h-[88vh] max-h-[88dvh] bg-white dark:bg-slate-900 rounded-t-[24px] shadow-[0_-12px_40px_rgba(16,27,53,0.24)] border-t border-slate-200/80 dark:border-slate-700/80 flex flex-col overflow-hidden"
            >
              {/* Drag Handle */}
              <div className="pt-2 pb-1 flex justify-center shrink-0">
                <span className="w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
              </div>

              {/* Header */}
              <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative w-9 h-9 rounded-2xl bg-gradient-to-br from-[#0F766E] to-[#2563EB] text-white flex items-center justify-center shadow-sm shrink-0">
                    <Sparkles className="w-4.5 h-4.5" aria-hidden="true" />
                    <span
                      aria-hidden="true"
                      className="absolute -bottom-0.5 -end-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-white dark:ring-slate-900"
                    />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-[13px] sm:text-sm font-display font-bold text-[#101B35] dark:text-white leading-tight truncate">
                      NEXORA AI
                    </h2>
                    <div className="flex items-center gap-1 mt-0.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                      <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        Online
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <VoiceReadAloudToggle
                    enabled={voiceEnabled}
                    language={language || 'sw'}
                    onToggle={handleToggleVoice}
                    alwaysShowLabel
                  />
                  <button
                    type="button"
                    onClick={() => setHistoryOpen((prev) => !prev)}
                    aria-label={copy.history}
                    title={copy.history}
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                      historyOpen
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <History className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleStartNewChat}
                    aria-label={copy.newChat}
                    title={copy.newChat}
                    className="inline-flex items-center gap-1 px-2.5 h-9 rounded-full bg-[#079B87] hover:bg-[#068271] text-white text-[11px] font-bold transition-colors shrink-0"
                  >
                    <MessageSquarePlus className="w-3.5 h-3.5" />
                    <span className="hidden min-[390px]:inline">{copy.newChat}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label={copy.close}
                    className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors shrink-0"
                  >
                    <X className="w-4.5 h-4.5" />
                  </button>
                </div>
              </div>

              {/* Saved Chats List Drawer (Top Strip when toggled) */}
              {historyOpen && (
                <div className="px-3.5 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 max-h-56 overflow-y-auto shrink-0 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {copy.savedChats} ({sessions.length})
                    </span>
                    <button
                      type="button"
                      onClick={handleStartNewChat}
                      className="text-[11px] font-bold text-[#079B87] hover:underline"
                    >
                      + {copy.newChat}
                    </button>
                  </div>
                  {sessions.length === 0 ? (
                    <p className="text-xs text-slate-500 py-2">
                      {copy.noSavedChats}
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {sessions.map((sess) => {
                        const isActive = sess.sessionId === activeSessionId;
                        return (
                          <button
                            key={sess.sessionId}
                            type="button"
                            onClick={() => handleSelectSession(sess.sessionId)}
                            className={`w-full text-start px-3 py-2 rounded-xl border transition-colors ${
                              isActive
                                ? 'bg-white dark:bg-slate-800 border-[#2563EB] shadow-2xs'
                                : 'bg-white/80 dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-slate-300'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[#101B35] dark:text-white truncate">
                                {sess.title}
                              </span>
                              <span className="text-[10px] font-mono-tabular text-slate-400 shrink-0">
                                {formatChatTimestamp(sess.lastTimestamp)}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {sess.preview}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Chat Body */}
              <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5 bg-slate-50/50 dark:bg-slate-950/30">
                {messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-2 space-y-5">
                    <div className="space-y-2 max-w-xs">
                      <div className="w-12 h-12 mx-auto rounded-2xl bg-gradient-to-br from-[#0F766E]/15 to-[#2563EB]/15 border border-teal-200/80 dark:border-teal-800/60 text-[#0F766E] dark:text-teal-300 flex items-center justify-center">
                        <Sparkles className="w-6 h-6" aria-hidden="true" />
                      </div>
                      <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                        {copy.welcomeTitle}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        {copy.welcomePrefix}{' '}
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {activeBusiness.name}
                        </span>
                        .
                      </p>
                    </div>

                    <div className="w-full max-w-sm space-y-2">
                      {copy.starters.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => void handleSend(prompt)}
                          className="w-full px-4 py-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/90 dark:border-slate-700 hover:border-[#0F766E] dark:hover:border-teal-500 text-start text-xs sm:text-sm font-medium text-[#101B35] dark:text-slate-100 shadow-[0_2px_8px_rgba(16,27,53,0.04)] active:scale-[0.99] transition-all flex items-center justify-between gap-2"
                        >
                          <span>{prompt}</span>
                          <Sparkles className="w-3.5 h-3.5 text-[#0F766E] dark:text-teal-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <>
                    {messages.map((msg, idx) => {
                      const isSpeechSelected =
                        speech.activeId === msg.id && speech.status !== 'idle';
                      const isSpeaking =
                        speech.activeId === msg.id &&
                        (speech.status === 'loading' || speech.status === 'playing');
                      const isLong = msg.role === 'assistant' && !msg.isError && msg.text.length > 180;
                      const formattedTime = formatChatTimestamp(msg.timestamp);
                      const feedback = feedbackMap[msg.id] ?? null;
                      const prevUserPrompt =
                        msg.role === 'assistant'
                          ? [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user')?.text
                          : undefined;

                      if (msg.role === 'user') {
                        return (
                          <div key={msg.id} className="flex flex-col items-end gap-1">
                            {msg.userImagePreviewUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewUserImage({
                                    url: msg.userImagePreviewUrl!,
                                    alt: msg.userImageName || msg.text,
                                  })
                                }
                                className="max-w-[75%] overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 shadow-xs"
                              >
                                <img
                                  src={msg.userImagePreviewUrl}
                                  alt={msg.userImageName || msg.text}
                                  className="max-h-40 w-auto object-cover"
                                />
                              </button>
                            )}
                            <div className="max-w-[84%] rounded-2xl rounded-br-md bg-gradient-to-br from-[#0F766E] to-[#2563EB] text-white px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed shadow-xs">
                              {msg.text}
                            </div>
                            {formattedTime && (
                              <span className="text-[10px] font-mono-tabular text-slate-400 px-1">
                                {formattedTime}
                              </span>
                            )}
                          </div>
                        );
                      }

                      if (msg.isError) {
                        return (
                          <div key={msg.id} className="flex justify-start">
                            <div className="max-w-[88%] rounded-2xl rounded-bl-md bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/70 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 space-y-2">
                              <div className="flex items-start gap-2">
                                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                                <span>{msg.text}</span>
                              </div>
                              {msg.retryPrompt && (
                                <button
                                  type="button"
                                  onClick={() => void handleSend(msg.retryPrompt, true)}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-rose-200 dark:border-rose-800 text-[11px] font-semibold text-rose-700 dark:text-rose-300"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>{copy.retry}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div key={msg.id} className="flex flex-col items-start gap-1">
                          <div className="max-w-[92%] rounded-2xl rounded-bl-md bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 px-3.5 py-2.5 text-xs sm:text-sm text-slate-800 dark:text-slate-100 shadow-[0_2px_8px_rgba(16,27,53,0.04)] space-y-2">
                            <AiFormattedMessage text={msg.text} isStreaming={msg.isStreaming} />

                            {msg.visuals && msg.visuals.length > 0 && (
                              <AiVisualGallery visuals={msg.visuals} language={language || 'sw'} />
                            )}

                            {msg.visualNotice && (
                              <AiVisualNotice notice={msg.visualNotice} />
                            )}

                            {!msg.isStreaming && isSpeechSelected && (
                              <SpeechPlaybackBar
                                speech={speech}
                                language={language || 'sw'}
                                compact
                                onPlayFromStart={() =>
                                  speakBusinessText(msg.text, language || 'sw', undefined, {
                                    id: msg.id,
                                  })
                                }
                              />
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-700/70">
                              <div className="flex items-center gap-0.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => handleToggleSpeakMsg(msg)}
                                  aria-label={isSpeaking ? copy.stopSpeech : copy.readAloud}
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                                    isSpeaking
                                      ? 'bg-[#079B87]/15 text-[#079B87] dark:text-teal-300'
                                      : 'text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700'
                                  }`}
                                >
                                  {isSpeaking ? (
                                    <Square className="w-3 h-3 fill-current" />
                                  ) : (
                                    <Volume2 className="w-3.5 h-3.5" />
                                  )}
                                  <span>
                                    {isSpeaking ? copy.stop : isLong ? copy.readAloud : copy.listen}
                                  </span>
                                </button>
                                {!msg.isStreaming && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => void handleCopyMessage(msg)}
                                      aria-label={copiedMsgId === msg.id ? copy.copied : copy.copy}
                                      title={copiedMsgId === msg.id ? copy.copied : copy.copy}
                                      className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700 transition-colors"
                                    >
                                      {copiedMsgId === msg.id ? (
                                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                                      ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                    {prevUserPrompt && (
                                      <button
                                        type="button"
                                        disabled={loading}
                                        onClick={() => void handleSend(prevUserPrompt, true)}
                                        aria-label={copy.regenerate}
                                        title={copy.regenerate}
                                        className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700 disabled:opacity-40 transition-colors"
                                      >
                                        <RefreshCw className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleFeedback(msg.id, feedback === 'up' ? null : 'up')
                                      }
                                      aria-label={copy.helpful}
                                      title={copy.helpful}
                                      className={`p-1.5 rounded-lg transition-colors ${
                                        feedback === 'up'
                                          ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40'
                                          : 'text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700'
                                      }`}
                                    >
                                      <ThumbsUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleFeedback(msg.id, feedback === 'down' ? null : 'down')
                                      }
                                      aria-label={copy.notHelpful}
                                      title={copy.notHelpful}
                                      className={`p-1.5 rounded-lg transition-colors ${
                                        feedback === 'down'
                                          ? 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40'
                                          : 'text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700'
                                      }`}
                                    >
                                      <ThumbsDown className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                              {formattedTime && (
                                <span className="text-[10px] font-mono-tabular text-slate-400">
                                  {formattedTime}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {loading && !messages.some((m) => m.isStreaming) && (
                      <div className="flex justify-start">
                        <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-md bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 px-3.5 py-2.5 text-xs text-slate-500 dark:text-slate-300">
                          <span className="flex gap-1" aria-hidden="true">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] animate-bounce [animation-delay:-0.2s]" />
                            <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] animate-bounce [animation-delay:-0.1s]" />
                            <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce" />
                          </span>
                          <span>{copy.thinking}</span>
                        </div>
                      </div>
                    )}
                    <div ref={endRef} />
                  </>
                )}
              </div>

              {/* Voice Status / Error Strip */}
              {(voiceNotice || interimTranscript) && (
                <div className="px-3.5 py-1.5 border-t border-slate-100 dark:border-slate-800 bg-teal-50/70 dark:bg-teal-950/30 flex items-center justify-between gap-2 text-[11px] shrink-0">
                  <span className="truncate font-medium text-teal-900 dark:text-teal-200">
                    {interimTranscript || voiceNotice}
                  </span>
                  {voiceNotice && !interimTranscript && (
                    <button
                      type="button"
                      onClick={() => setVoiceNotice(null)}
                      aria-label="Funga ujumbe"
                      className="p-0.5 text-teal-800 dark:text-teal-300 shrink-0"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )}

              {/* Attached Image Preview Strip */}
              {attachedImage && (
                <div className="px-3.5 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center gap-2.5 shrink-0">
                  <div className="relative w-12 h-12 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0">
                    <img
                      src={attachedImage.previewUrl}
                      alt={attachedImage.name || copy.attachImage}
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => setAttachedImage(null)}
                      aria-label={copy.removeImage}
                      className="absolute top-0.5 end-0.5 w-5 h-5 rounded-full bg-slate-900/80 text-white flex items-center justify-center"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                    {attachedImage.name || copy.attachImage}
                  </span>
                </div>
              )}

              {/* Input Bar with Image Upload, Mic & Stop */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSend();
                }}
                className="px-3 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-1.5 shrink-0"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => void handleSelectImageFile(e)}
                />
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => fileInputRef.current?.click()}
                  aria-label={copy.attachImage}
                  title={copy.attachImage}
                  className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center disabled:opacity-45 shrink-0 transition-colors"
                >
                  <ImagePlus className="w-4 h-4" />
                </button>
                <VoiceMicButton
                  compact
                  language={language || 'sw'}
                  disabled={loading}
                  onTranscript={(spoken, isFinal) => {
                    setVoiceNotice(null);
                    if (isFinal && spoken.trim()) {
                      setInterimTranscript('');
                      if (attachedImage) {
                        setInput((prev) => (prev ? `${prev} ${spoken.trim()}` : spoken.trim()));
                      } else {
                        void handleSend(spoken.trim());
                      }
                    } else {
                      setInterimTranscript(spoken);
                    }
                  }}
                  onStatusChange={(status) => {
                    if (!status.listening) setInterimTranscript('');
                    if (status.error) setVoiceNotice(status.error);
                  }}
                />
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={loading}
                  placeholder={copy.placeholder}
                  className="flex-1 min-w-0 h-10 px-3.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40 focus:border-[#0F766E] disabled:opacity-60"
                />
                {streamActive ? (
                  <button
                    type="button"
                    onClick={handleStopStream}
                    aria-label={copy.stop}
                    title={copy.stop}
                    className="w-10 h-10 rounded-full bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 flex items-center justify-center shadow-sm active:scale-95 transition-all shrink-0"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={(!input.trim() && !attachedImage) || loading}
                    aria-label={copy.send}
                    className="w-10 h-10 rounded-full bg-gradient-to-br from-[#0F766E] to-[#2563EB] text-white flex items-center justify-center shadow-sm active:scale-95 transition-all disabled:opacity-45 shrink-0"
                  >
                    <Send className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {previewUserImage && (
        <AiImageLightbox
          src={previewUserImage.url}
          alt={previewUserImage.alt}
          title={previewUserImage.alt}
          language={language || 'sw'}
          onClose={() => setPreviewUserImage(null)}
        />
      )}
    </>
  );
}
