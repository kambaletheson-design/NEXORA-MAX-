import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { buildBusinessAiSnapshot, computeBusinessAnalytics } from '../../lib/analytics';
import { requestNexoraAiChat } from '../../lib/aiClient';
import { AiFormattedMessage } from './AiFormattedMessage';

interface FloatingMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  isError?: boolean;
  retryPrompt?: string;
}

const STARTER_PROMPTS: readonly string[] = [
  'Mauzo ya leo yakoje?',
  'Bidhaa zipi zinakaribia kuisha stoo?',
  'Nani anadaiwa zaidi?',
];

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

  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<FloatingMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setMessages([]);
    setInput('');
  }, [activeBusiness?.id]);

  useEffect(() => {
    if (!open) return;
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

  const handleSend = async (promptText?: string, isRetry = false) => {
    const text = (promptText ?? input).trim();
    if (!text || loading || !user) return;

    const cleanHistory = messages.filter((m) => !m.isError);
    let nextHistory = cleanHistory;
    if (!isRetry || cleanHistory[cleanHistory.length - 1]?.text !== text) {
      nextHistory = [...cleanHistory, { id: `u-${Date.now()}`, role: 'user', text }];
      setMessages(nextHistory);
    } else {
      setMessages(cleanHistory);
    }

    if (!promptText) {
      setInput('');
    }
    setLoading(true);
    const streamMsgId = `a-${Date.now()}`;
    let streamStarted = false;

    try {
      const result = await requestNexoraAiChat({
        user,
        businessId: activeBusiness?.id,
        message: text,
        language: language || 'sw',
        history: cleanHistory.map((m) => ({ role: m.role, text: m.text })),
        businessContext: buildContextSnapshot(),
        onStreamDelta: (partialText) => {
          streamStarted = true;
          setMessages((prev) => {
            const exists = prev.some((m) => m.id === streamMsgId);
            if (exists) {
              return prev.map((m) => (m.id === streamMsgId ? { ...m, text: partialText } : m));
            }
            return [...prev, { id: streamMsgId, role: 'assistant', text: partialText }];
          });
        },
      });

      if (result.ok) {
        setMessages((prev) => {
          const exists = prev.some((m) => m.id === streamMsgId);
          if (exists) {
            return prev.map((m) => (m.id === streamMsgId ? { ...m, text: result.reply } : m));
          }
          return [...prev, { id: streamMsgId, role: 'assistant', text: result.reply }];
        });
      } else {
        setMessages((prev) => {
          const base = streamStarted ? prev.filter((m) => m.id !== streamMsgId) : prev;
          return [
            ...base,
            {
              id: `e-${Date.now()}`,
              role: 'assistant',
              text: result.errorMessage,
              isError: true,
              retryPrompt: text,
            },
          ];
        });
      }
    } catch {
      setMessages((prev) => {
        const base = streamStarted ? prev.filter((m) => m.id !== streamMsgId) : prev;
        return [
          ...base,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            text: 'Samahani, imeshindikana kuwasiliana na NEXORA AI. Tafadhali jaribu tena.',
            isError: true,
            retryPrompt: text,
          },
        ];
      });
    } finally {
      setLoading(false);
    }
  };

  if (!user || !activeBusiness) return null;

  return (
    <>
      {/* Floating Circular AI Button (16px above mobile h-16 bottom nav) */}
      <div className="no-print fixed bottom-[calc(4rem+16px+env(safe-area-inset-bottom,0px))] lg:bottom-6 end-4 sm:end-6 z-40 flex flex-col items-center gap-1 pointer-events-none">
        <div className="relative pointer-events-auto">
          {/* Subtle pulse glow ring */}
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

          {/* Green Online Dot at top-right */}
          <span
            aria-hidden="true"
            title="AI Online"
            className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-400 ring-2 ring-white dark:ring-slate-950 shadow-xs"
          />
        </div>

        {/* Small "AI" pill badge below button */}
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
            {/* Backdrop */}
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

            {/* Sliding Sheet: 85% height, rounded top corners 24px */}
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 32, stiffness: 320 }}
              className="relative z-10 w-full sm:max-w-[440px] sm:me-6 h-[85vh] max-h-[85dvh] bg-white dark:bg-slate-900 rounded-t-[24px] shadow-[0_-12px_40px_rgba(16,27,53,0.24)] border-t border-slate-200/80 dark:border-slate-700/80 flex flex-col overflow-hidden"
            >
              {/* Drag Handle */}
              <div className="pt-2.5 pb-1 flex justify-center shrink-0">
                <span className="w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
              </div>

              {/* Header */}
              <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative w-10 h-10 rounded-2xl bg-gradient-to-br from-[#0F766E] to-[#2563EB] text-white flex items-center justify-center shadow-sm shrink-0">
                    <Sparkles className="w-5 h-5" aria-hidden="true" />
                    <span
                      aria-hidden="true"
                      className="absolute -bottom-0.5 -end-0.5 w-3 h-3 rounded-full bg-emerald-400 ring-2 ring-white dark:ring-slate-900"
                    />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm sm:text-[15px] font-display font-bold text-[#101B35] dark:text-white leading-tight truncate">
                      NEXORA AI - Msaidizi Wako
                    </h2>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
                      <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                        Online
                      </span>
                      <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                        · {activeBusiness.name}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Funga"
                  className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Chat Body */}
              <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5 bg-slate-50/50 dark:bg-slate-950/30">
                {messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-2 space-y-5">
                    <div className="space-y-2 max-w-xs">
                      <div className="w-12 h-12 mx-auto rounded-2xl bg-gradient-to-br from-[#0F766E]/15 to-[#2563EB]/15 border border-teal-200/80 dark:border-teal-800/60 text-[#0F766E] dark:text-teal-300 flex items-center justify-center">
                        <Sparkles className="w-6 h-6" aria-hidden="true" />
                      </div>
                      <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                        Uliza kuhusu biashara yako
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        Majibu yanatokana moja kwa moja na mauzo, stoo na madeni ya{' '}
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {activeBusiness.name}
                        </span>
                        .
                      </p>
                    </div>

                    {/* 3 Quick Suggestion Chips */}
                    <div className="w-full max-w-sm space-y-2">
                      {STARTER_PROMPTS.map((prompt) => (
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
                    {messages.map((msg) =>
                      msg.role === 'user' ? (
                        <div key={msg.id} className="flex justify-end">
                          <div className="max-w-[82%] rounded-2xl rounded-br-md bg-gradient-to-br from-[#0F766E] to-[#2563EB] text-white px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed shadow-xs">
                            {msg.text}
                          </div>
                        </div>
                      ) : msg.isError ? (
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
                                <span>Jaribu tena</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div key={msg.id} className="flex justify-start">
                          <div className="max-w-[88%] rounded-2xl rounded-bl-md bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 px-3.5 py-2.5 text-xs sm:text-sm text-slate-800 dark:text-slate-100 shadow-[0_2px_8px_rgba(16,27,53,0.04)]">
                            <AiFormattedMessage text={msg.text} />
                          </div>
                        </div>
                      ),
                    )}

                    {loading && (
                      <div className="flex justify-start">
                        <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-md bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 px-3.5 py-2.5 text-xs text-slate-500 dark:text-slate-300">
                          <span className="flex gap-1" aria-hidden="true">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] animate-bounce [animation-delay:-0.2s]" />
                            <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] animate-bounce [animation-delay:-0.1s]" />
                            <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-bounce" />
                          </span>
                          <span>Inafikiri...</span>
                        </div>
                      </div>
                    )}
                    <div ref={endRef} />
                  </>
                )}
              </div>

              {/* Input Bar */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSend();
                }}
                className="px-3.5 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-2 shrink-0"
              >
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={loading}
                  placeholder="Uliza swali kuhusu biashara yako..."
                  className="flex-1 min-w-0 h-11 px-4 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40 focus:border-[#0F766E] disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={!input.trim() || loading}
                  aria-label="Tuma ujumbe"
                  className="w-11 h-11 rounded-full bg-gradient-to-br from-[#0F766E] to-[#2563EB] text-white flex items-center justify-center shadow-sm active:scale-95 transition-all disabled:opacity-45 shrink-0"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
