import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  Copy,
  Loader2,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { GrowthRadarSnapshot } from '../../../shared/growthRadarEngine';
import { requestGrowthRadarAdvisor, type AiChatHistoryItem } from '../../lib/aiClient';
import { AiFormattedMessage } from '../ai/AiFormattedMessage';
import { useAuth } from '../../contexts/AuthContext';
import { logGrowthRadarAction } from '../../services/firestoreService';

interface AdvisorMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  model?: string;
}

interface GrowthRadarAdvisorPanelProps {
  snapshot: GrowthRadarSnapshot;
  user: User | null;
}

export function GrowthRadarAdvisorPanel({ snapshot, user }: GrowthRadarAdvisorPanelProps) {
  const { t } = useTranslation();
  const { activeBusiness, language } = useAuth();

  const [messages, setMessages] = useState<AdvisorMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const quickPrompts = [
    t('growthRadar.advisor.promptTopRisk'),
    t('growthRadar.advisor.promptIncreaseSales'),
    t('growthRadar.advisor.promptStockPlan'),
    t('growthRadar.advisor.promptDebtPlan'),
  ];

  const sendQuestion = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || !user || loading) return;

    const userMsg: AdvisorMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: question,
    };
    const nextHistory: AiChatHistoryItem[] = [...messages, userMsg].map((m) => ({
      role: m.role,
      text: m.text,
    }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setError(null);
    setLoading(true);

    const res = await requestGrowthRadarAdvisor({
      user,
      businessId: snapshot.businessId,
      question,
      language,
      mode: 'advisor',
      history: nextHistory.slice(0, -1),
      radarContext: snapshot.aiAdvisorContext,
    });

    if (res.ok) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          model: res.model,
        },
      ]);
      if (activeBusiness) {
        void logGrowthRadarAction({
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          action: 'GROWTH_RADAR_AI_ADVISOR_QUERIED',
          entityId: 'advisor_chat',
          details: `Asked Growth Radar AI Advisor (${language})`,
        });
      }
    } else {
      setError(res.errorMessage || t('growthRadar.advisor.errorFallback'));
    }
    setLoading(false);
  };

  const handleCopy = async (msg: AdvisorMessage) => {
    try {
      await navigator.clipboard.writeText(msg.text);
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-4 py-3 flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
        <ShieldCheck className="w-4 h-4 text-[#079B87] dark:text-teal-300 shrink-0 mt-0.5" />
        <p>{t('growthRadar.advisor.safetyNote')}</p>
      </div>

      {/* Quick prompts */}
      <div className="flex flex-wrap gap-2">
        {quickPrompts.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={loading || !user}
            onClick={() => void sendQuestion(prompt)}
            className="text-start px-3.5 py-2 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-[#079B87] dark:hover:border-teal-500 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors disabled:opacity-50"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Conversation */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 min-h-[240px]">
        {messages.length === 0 && !loading ? (
          <div className="py-10 text-center space-y-2">
            <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-[#079B87] dark:text-teal-300 flex items-center justify-center mx-auto">
              <Sparkles className="w-5 h-5" />
            </div>
            <p className="text-sm font-display font-bold text-[#101B35] dark:text-white">
              {t('growthRadar.advisor.emptyTitle')}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {t('growthRadar.advisor.emptySubtitle')}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[92%] sm:max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                    msg.role === 'user'
                      ? 'bg-[#101B35] dark:bg-teal-700 text-white'
                      : 'bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <AiFormattedMessage text={msg.text} isUser={msg.role === 'user'} />
                </div>
                {msg.role === 'assistant' && (
                  <button
                    type="button"
                    onClick={() => void handleCopy(msg)}
                    className="mt-1 inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-500 hover:text-[#101B35] dark:hover:text-white"
                  >
                    {copiedId === msg.id ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        <span>{t('growthRadar.advisor.copied')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>{t('growthRadar.advisor.copy')}</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            ))}
            {loading && (
              <div className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-600 dark:text-slate-300">
                <Loader2 className="w-4 h-4 animate-spin text-[#079B87]" />
                <span>{t('growthRadar.advisor.thinking')}</span>
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}
      </div>

      {/* Input form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendQuestion(input);
        }}
        className="flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={loading || !user}
          placeholder={t('growthRadar.advisor.inputPlaceholder')}
          className="flex-1 min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 text-sm text-[#101B35] dark:text-white placeholder:text-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40"
        />
        <button
          type="submit"
          disabled={loading || !input.trim() || !user}
          aria-label={t('growthRadar.advisor.send')}
          className="inline-flex items-center justify-center gap-2 px-4 min-h-[46px] min-w-[46px] rounded-xl bg-[#079B87] hover:bg-[#068271] disabled:opacity-50 text-white text-sm font-semibold transition-colors shrink-0"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">{t('growthRadar.advisor.send')}</span>
        </button>
      </form>
    </div>
  );
}
