import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  Brain,
  Check,
  Copy,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Share2,
  Square,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  X,
} from 'lucide-react';
import type { AiConversation } from '../../types/domain';
import type {
  AiMessageFeedback,
  AiUserImageAttachment,
  AiVisualAttachment,
} from '../../../shared/aiVisualTypes';
import { AiConversationHistoryPanel } from './AiConversationHistoryPanel';
import { AiChatComposer } from './AiChatComposer';
import { AiFormattedMessage } from './AiFormattedMessage';
import { AiImageLightbox, AiVisualGallery, AiVisualNotice } from './AiVisualGallery';
import { formatChatTimestamp } from '../../services/aiChatHistoryService';
import {
  SpeechPlaybackBar,
  VoiceReadAloudToggle,
  speakBusinessText,
  stopSpeakingBusinessText,
  useSpeechPlayback,
} from './VoiceAssistantControls';
import {
  detectClientLocalTime,
  getTimeBasedGreeting,
} from '../../../shared/aiTimeGreeting';

export interface AiChatMessageItem {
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

interface AiChatWorkspaceProps {
  title: string;
  subtitle: string;
  language: string;
  timezone?: string;
  businessName?: string;
  currency?: string;
  starterQuestions: string[];
  messages: AiChatMessageItem[];
  input: string;
  onInputChange: (next: string) => void;
  loading: boolean;
  isStreaming?: boolean;
  thinkingLabel: string;
  placeholder: string;
  sendLabel: string;
  newChatLabel: string;
  retryLabel: string;
  approvalNotice?: string;
  voiceReadAloud: boolean;
  onToggleVoiceReadAloud: () => void;
  voiceNotice: string | null;
  onDismissVoiceNotice: () => void;
  onVoiceError: (msg: string) => void;
  attachedImage?: AiUserImageAttachment | null;
  onAttachImage?: (image: AiUserImageAttachment | null) => void;
  feedbackMap?: Record<string, AiMessageFeedback>;
  onFeedback?: (messageId: string, feedback: AiMessageFeedback) => void;
  onStop?: () => void;
  conversations: AiConversation[];
  activeConversationId: string | null;
  loadingConversations: boolean;
  savingState: 'idle' | 'saving' | 'saved' | 'error';
  saveErrorText?: string | null;
  onSelectConversation: (conv: AiConversation) => void;
  onNewConversation: () => void;
  onRenameConversation: (conversationId: string, title: string) => Promise<void>;
  onDeleteConversation: (conversationId: string) => Promise<void>;
  onSend: (promptText?: string, isRetry?: boolean) => void;
  formatDateTime: (val: unknown) => string;
}

function getActionLabels(language: string) {
  const base = (language || 'en').trim().toLowerCase().split(/[-_]/)[0];
  if (base === 'sw') {
    return {
      listen: 'Sikiliza',
      readAloud: 'Soma kwa sauti',
      stop: 'Acha',
      copy: 'Nakili',
      copied: 'Imenakiliwa',
      regenerate: 'Tengeneza upya',
      share: 'Shiriki',
      shared: 'Imeshirikiwa',
      helpful: 'Jibu zuri',
      notHelpful: 'Boresha jibu',
      history: 'Historia',
      close: 'Funga',
      jumpLatest: 'Shuka chini',
      uploadedImage: 'Picha iliyoambatanishwa',
    };
  }
  if (base === 'fr') {
    return {
      listen: 'Écouter',
      readAloud: 'Lire à voix haute',
      stop: 'Arrêter',
      copy: 'Copier',
      copied: 'Copié',
      regenerate: 'Régénérer',
      share: 'Partager',
      shared: 'Partagé',
      helpful: 'Utile',
      notHelpful: 'Pas utile',
      history: 'Historique',
      close: 'Fermer',
      jumpLatest: 'Dernier message',
      uploadedImage: 'Image jointe',
    };
  }
  return {
    listen: 'Listen',
    readAloud: 'Read aloud',
    stop: 'Stop',
    copy: 'Copy',
    copied: 'Copied',
    regenerate: 'Regenerate',
    share: 'Share',
    shared: 'Shared',
    helpful: 'Helpful',
    notHelpful: 'Not helpful',
    history: 'History',
    close: 'Close',
    jumpLatest: 'Jump to latest',
    uploadedImage: 'Attached image',
  };
}

export function AiChatWorkspace({
  title,
  subtitle,
  language,
  timezone,
  businessName,
  currency,
  starterQuestions,
  messages,
  input,
  onInputChange,
  loading,
  isStreaming = false,
  thinkingLabel,
  placeholder,
  sendLabel,
  newChatLabel,
  retryLabel,
  approvalNotice,
  voiceReadAloud,
  onToggleVoiceReadAloud,
  voiceNotice,
  onDismissVoiceNotice,
  onVoiceError,
  attachedImage = null,
  onAttachImage,
  feedbackMap = {},
  onFeedback,
  onStop,
  conversations,
  activeConversationId,
  loadingConversations,
  savingState,
  saveErrorText,
  onSelectConversation,
  onNewConversation,
  onRenameConversation,
  onDeleteConversation,
  onSend,
  formatDateTime,
}: AiChatWorkspaceProps) {
  const labels = getActionLabels(language);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const speech = useSpeechPlayback();
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [sharedMsgId, setSharedMsgId] = useState<string | null>(null);
  const [showJumpButton, setShowJumpButton] = useState(false);
  const [previewUserImage, setPreviewUserImage] = useState<{ src: string; title: string } | null>(
    null,
  );
  const [timePeriod, setTimePeriod] = useState(() => detectClientLocalTime(timezone).period);

  useEffect(() => {
    const syncPeriod = () => setTimePeriod(detectClientLocalTime(timezone).period);
    syncPeriod();
    const interval = window.setInterval(syncPeriod, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncPeriod();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [timezone]);

  const liveGreeting = getTimeBasedGreeting(language, timePeriod, 0);

  const scrollToLatest = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = endRef.current;
    if (el) {
      el.scrollIntoView({ behavior, block: 'end' });
    } else if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({
        top: scrollContainerRef.current.scrollHeight,
        behavior,
      });
    }
  }, []);

  const lastMsgText = messages[messages.length - 1]?.text || '';
  useEffect(() => {
    if (messages.length === 0 && !loading) return;
    const container = scrollContainerRef.current;
    if (!container) {
      scrollToLatest('smooth');
      return;
    }
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    if (distanceFromBottom < 260 || loading) {
      scrollToLatest(loading ? 'auto' : 'smooth');
    }
  }, [messages.length, lastMsgText, loading, scrollToLatest]);

  useEffect(() => {
    stopSpeakingBusinessText();
  }, [activeConversationId]);

  useEffect(() => {
    return () => stopSpeakingBusinessText();
  }, []);

  const handleScroll = () => {
    const c = scrollContainerRef.current;
    if (!c) return;
    const gap = c.scrollHeight - c.scrollTop - c.clientHeight;
    setShowJumpButton(gap > 200 && messages.length > 0);
  };

  const handleToggleSpeak = (msg: AiChatMessageItem) => {
    const isActiveForMsg =
      speech.activeId === msg.id &&
      (speech.status === 'loading' || speech.status === 'playing');
    if (isActiveForMsg) {
      stopSpeakingBusinessText();
      return;
    }
    speakBusinessText(msg.text, language, undefined, { id: msg.id });
  };

  const handleCopy = async (msg: AiChatMessageItem) => {
    try {
      await navigator.clipboard.writeText(msg.text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = msg.text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(ta);
      }
    }
    setCopiedMsgId(msg.id);
    setTimeout(() => setCopiedMsgId((prev) => (prev === msg.id ? null : prev)), 2000);
  };

  const handleShare = async (msg: AiChatMessageItem) => {
    const shareTitle = businessName ? `${title} · ${businessName}` : title;
    const nav = navigator as Navigator & {
      share?: (data: { title?: string; text?: string }) => Promise<void>;
    };
    if (typeof nav.share === 'function') {
      try {
        await nav.share({ title: shareTitle, text: msg.text });
        setSharedMsgId(msg.id);
        setTimeout(() => setSharedMsgId((prev) => (prev === msg.id ? null : prev)), 2000);
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    await handleCopy(msg);
    setSharedMsgId(msg.id);
    setTimeout(() => setSharedMsgId((prev) => (prev === msg.id ? null : prev)), 2000);
  };

  const findPreviousUserPrompt = (assistantIndex: number): string | null => {
    for (let i = assistantIndex - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'user' && messages[i]?.text.trim()) {
        return messages[i].text.trim();
      }
    }
    return null;
  };

  const showTypingIndicator =
    loading && !messages.some((m) => m.role === 'assistant' && m.isStreaming);

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden max-w-full flex flex-col lg:flex-row lg:h-[calc(100dvh-13rem)] lg:min-h-[580px] lg:max-h-[820px]">
      {/* Desktop Conversation History Sidebar */}
      <div className="hidden lg:flex lg:w-72 shrink-0 border-e border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
        <AiConversationHistoryPanel
          conversations={conversations}
          activeConversationId={activeConversationId}
          loadingList={loadingConversations}
          savingState={savingState}
          saveErrorText={saveErrorText}
          disabled={loading}
          onSelectConversation={onSelectConversation}
          onNewConversation={onNewConversation}
          onRenameConversation={onRenameConversation}
          onDeleteConversation={onDeleteConversation}
          formatDateTime={formatDateTime}
        />
      </div>

      {/* Mobile Conversation History Drawer */}
      {historyDrawerOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-[#101B35]/50 backdrop-blur-xs"
            onClick={() => setHistoryDrawerOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-[86vw] max-w-xs h-full bg-white dark:bg-slate-900 shadow-2xl flex flex-col p-3 gap-2">
            <div className="flex items-center justify-between px-1 pb-1 border-b border-slate-200 dark:border-slate-800">
              <span className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                {labels.history}
              </span>
              <button
                type="button"
                onClick={() => setHistoryDrawerOpen(false)}
                aria-label={labels.close}
                className="w-10 h-10 rounded-lg inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 flex">
              <AiConversationHistoryPanel
                conversations={conversations}
                activeConversationId={activeConversationId}
                loadingList={loadingConversations}
                savingState={savingState}
                saveErrorText={saveErrorText}
                disabled={loading}
                onSelectConversation={(conv) => {
                  onSelectConversation(conv);
                  setHistoryDrawerOpen(false);
                }}
                onNewConversation={() => {
                  onNewConversation();
                  setHistoryDrawerOpen(false);
                }}
                onRenameConversation={onRenameConversation}
                onDeleteConversation={onDeleteConversation}
                formatDateTime={formatDateTime}
              />
            </div>
          </div>
        </div>
      )}

      {/* Main Conversational Column */}
      <div className="flex-1 min-w-0 flex flex-col relative">
        {/* Compact Chat Header */}
        <div className="px-3.5 sm:px-5 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setHistoryDrawerOpen(true)}
              aria-label={labels.history}
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
            >
              <History className="w-4 h-4" />
            </button>
            <div className="w-9 h-9 rounded-xl bg-[#101B35] text-white flex items-center justify-center shrink-0">
              <Brain className="w-4 h-4 text-[#2DD4BF]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white truncate">
                {title}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {businessName ? `${businessName}${currency ? ` · ${currency}` : ''}` : subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <VoiceReadAloudToggle
              enabled={voiceReadAloud}
              language={language}
              onToggle={onToggleVoiceReadAloud}
              alwaysShowLabel
            />
            <button
              type="button"
              disabled={loading}
              onClick={onNewConversation}
              title={newChatLabel}
              aria-label={newChatLabel}
              className="inline-flex items-center justify-center gap-1.5 min-w-[40px] min-h-[40px] sm:min-h-[38px] px-2.5 sm:px-3.5 rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">{newChatLabel}</span>
            </button>
          </div>
        </div>

        {/* Scrollable Message Thread */}
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain bg-slate-50/50 dark:bg-slate-950/35 px-3.5 sm:px-6 pt-4 sm:pt-6 pb-32 lg:pb-6"
        >
          <div className="max-w-3xl mx-auto space-y-5">
            {messages.length === 0 ? (
              <div className="py-6 sm:py-12 space-y-6">
                <div className="text-center space-y-2.5 max-w-lg mx-auto">
                  <div className="w-12 h-12 rounded-2xl bg-[#101B35] text-white inline-flex items-center justify-center mx-auto shadow-sm">
                    <Brain className="w-6 h-6 text-[#2DD4BF]" />
                  </div>
                  <p className="text-sm font-semibold text-[#079B87] dark:text-teal-400">
                    {liveGreeting}
                  </p>
                  <h3 className="text-lg sm:text-xl font-display font-bold tracking-tight text-[#101B35] dark:text-white text-balance">
                    {title}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {subtitle}
                  </p>
                  {approvalNotice && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {approvalNotice}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {starterQuestions.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={loading}
                      onClick={() => onSend(q)}
                      className="min-h-[52px] px-4 py-3 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-start text-[13px] font-medium text-[#101B35] dark:text-slate-100 hover:border-[#079B87] hover:bg-teal-50/40 dark:hover:bg-teal-950/20 transition-colors leading-snug"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg, idx) => {
                const isUser = msg.role === 'user';
                const regenPrompt = !isUser ? findPreviousUserPrompt(idx) : null;
                const isSpeechSelected =
                  speech.activeId === msg.id && speech.status !== 'idle';
                const isSpeaking =
                  speech.activeId === msg.id &&
                  (speech.status === 'loading' || speech.status === 'playing');
                const isCopied = copiedMsgId === msg.id;
                const isShared = sharedMsgId === msg.id;
                const currentFeedback = feedbackMap[msg.id] ?? null;

                if (isUser) {
                  const userTime = formatChatTimestamp(msg.timestamp);
                  return (
                    <div key={msg.id} className="flex flex-col items-end gap-1.5">
                      <div className="max-w-[86%] sm:max-w-[74%] px-4 py-3 rounded-2xl rounded-br-md bg-[#101B35] dark:bg-[#079B87] text-white shadow-xs space-y-2.5">
                        {msg.userImagePreviewUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewUserImage({
                                src: msg.userImagePreviewUrl as string,
                                title: msg.userImageName || labels.uploadedImage,
                              })
                            }
                            className="block rounded-xl overflow-hidden border border-white/20 max-w-[240px] focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                          >
                            <img
                              src={msg.userImagePreviewUrl}
                              alt={msg.userImageName || labels.uploadedImage}
                              className="w-full max-h-52 object-cover"
                            />
                          </button>
                        )}
                        <AiFormattedMessage text={msg.text} isUser />
                      </div>
                      {userTime && (
                        <span className="text-[11px] font-mono tabular-nums text-slate-400 px-1">
                          {userTime}
                        </span>
                      )}
                    </div>
                  );
                }

                if (msg.isError) {
                  return (
                    <div
                      key={msg.id}
                      role="alert"
                      className="rounded-2xl border border-amber-300/90 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/35 p-4 flex items-start gap-3"
                    >
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1 space-y-2.5">
                        <p className="text-[14px] leading-relaxed text-amber-950 dark:text-amber-100 break-words">
                          {msg.text}
                        </p>
                        {msg.retryPrompt && (
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => onSend(msg.retryPrompt, true)}
                            className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{retryLabel}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                }

                const aiTime = formatChatTimestamp(msg.timestamp);
                const isLongAnswer = msg.text.length > 180;

                return (
                  <article
                    key={msg.id}
                    className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-6 h-6 rounded-lg bg-[#079B87]/12 text-[#079B87] dark:text-teal-400 inline-flex items-center justify-center shrink-0">
                          <Brain className="w-3.5 h-3.5" />
                        </span>
                        <span className="font-semibold text-[#101B35] dark:text-slate-100 truncate">
                          {title}
                        </span>
                      </div>
                      {aiTime && (
                        <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                          {aiTime}
                        </span>
                      )}
                    </div>

                    <AiFormattedMessage text={msg.text} isStreaming={msg.isStreaming} />

                    {msg.visuals && msg.visuals.length > 0 && (
                      <AiVisualGallery visuals={msg.visuals} language={language} />
                    )}

                    {msg.visualNotice && (
                      <AiVisualNotice notice={msg.visualNotice} />
                    )}

                    {msg.note && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800 leading-relaxed">
                        {msg.note}
                      </p>
                    )}

                    {/* Response Action Toolbar */}
                    {!msg.isStreaming && isSpeechSelected && (
                      <div className="pt-1.5">
                        <SpeechPlaybackBar
                          speech={speech}
                          language={language}
                          onPlayFromStart={() =>
                            speakBusinessText(msg.text, language, undefined, { id: msg.id })
                          }
                        />
                      </div>
                    )}
                    {!msg.isStreaming && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleToggleSpeak(msg)}
                            className={`inline-flex items-center gap-1.5 px-2.5 min-h-[40px] sm:min-h-[36px] rounded-lg text-xs font-medium transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40 ${
                              isSpeaking
                                ? 'bg-[#079B87]/12 text-[#079B87] dark:text-teal-300'
                                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            {isSpeaking ? (
                              <Square className="w-3.5 h-3.5 fill-current" />
                            ) : (
                              <Volume2 className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isSpeaking
                                ? labels.stop
                                : isLongAnswer
                                  ? labels.readAloud
                                  : labels.listen}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleCopy(msg)}
                            className="inline-flex items-center gap-1.5 px-2.5 min-h-[40px] sm:min-h-[36px] rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40"
                          >
                            {isCopied ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>{isCopied ? labels.copied : labels.copy}</span>
                          </button>

                          {regenPrompt && (
                            <button
                              type="button"
                              disabled={loading}
                              onClick={() => onSend(regenPrompt, true)}
                              className="inline-flex items-center gap-1.5 px-2.5 min-h-[40px] sm:min-h-[36px] rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-45 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>{labels.regenerate}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleShare(msg)}
                            className="inline-flex items-center gap-1.5 px-2.5 min-h-[40px] sm:min-h-[36px] rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40"
                          >
                            {isShared ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Share2 className="w-3.5 h-3.5" />
                            )}
                            <span>{isShared ? labels.shared : labels.share}</span>
                          </button>
                        </div>

                        {onFeedback && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label={labels.helpful}
                              aria-pressed={currentFeedback === 'up'}
                              title={labels.helpful}
                              onClick={() =>
                                onFeedback(msg.id, currentFeedback === 'up' ? null : 'up')
                              }
                              className={`w-9 h-9 sm:w-8 sm:h-8 rounded-lg inline-flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40 ${
                                currentFeedback === 'up'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400'
                                  : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              <ThumbsUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={labels.notHelpful}
                              aria-pressed={currentFeedback === 'down'}
                              title={labels.notHelpful}
                              onClick={() =>
                                onFeedback(msg.id, currentFeedback === 'down' ? null : 'down')
                              }
                              className={`w-9 h-9 sm:w-8 sm:h-8 rounded-lg inline-flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40 ${
                                currentFeedback === 'down'
                                  ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-400'
                                  : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              <ThumbsDown className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })
            )}

            {showTypingIndicator && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 flex items-center gap-3"
              >
                <div className="flex items-center gap-1 shrink-0" aria-hidden="true">
                  <span className="w-2 h-2 rounded-full bg-[#079B87] animate-bounce motion-reduce:animate-none [animation-delay:-0.25s]" />
                  <span className="w-2 h-2 rounded-full bg-[#079B87]/75 animate-bounce motion-reduce:animate-none [animation-delay:-0.12s]" />
                  <span className="w-2 h-2 rounded-full bg-[#101B35]/60 dark:bg-teal-300/70 animate-bounce motion-reduce:animate-none" />
                </div>
                <span className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 font-medium">
                  {thinkingLabel}
                </span>
              </div>
            )}

            <div ref={endRef} className="h-2 scroll-mb-32 lg:scroll-mb-6" />
          </div>
        </div>

        {/* Scroll-to-latest helper button */}
        {showJumpButton && (
          <button
            type="button"
            onClick={() => scrollToLatest('smooth')}
            aria-label={labels.jumpLatest}
            className="hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#101B35] text-white text-xs font-semibold shadow-md hover:bg-[#1a2b52] transition-colors absolute bottom-24 left-1/2 -translate-x-1/2 z-20"
          >
            <ArrowDown className="w-3.5 h-3.5" />
            <span>{labels.jumpLatest}</span>
          </button>
        )}

        {/* Multimodal Composer */}
        <AiChatComposer
          value={input}
          onChange={onInputChange}
          onSend={() => onSend()}
          onStop={onStop}
          language={language}
          placeholder={placeholder}
          sendLabel={sendLabel}
          disabled={loading}
          isStreaming={isStreaming}
          attachedImage={attachedImage}
          onAttachImage={onAttachImage}
          voiceNotice={voiceNotice}
          onDismissVoiceNotice={onDismissVoiceNotice}
          onVoiceError={onVoiceError}
          onFocusScroll={() => scrollToLatest('smooth')}
          onVoiceFinalSend={(spokenText) => onSend(spokenText)}
        />
      </div>

      {previewUserImage && (
        <AiImageLightbox
          src={previewUserImage.src}
          alt={previewUserImage.title}
          title={previewUserImage.title}
          language={language}
          onClose={() => setPreviewUserImage(null)}
        />
      )}
    </div>
  );
}
