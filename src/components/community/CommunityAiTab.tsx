import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, Loader2, PenSquare, Sparkles } from 'lucide-react';
import {
  COMMUNITY_CATEGORIES,
  GLOBAL_COUNTRIES,
  type CommunityCategory,
  type CommunityPost,
  type CommunityPostType,
} from '../../types/domain';
import { callCommunityAi, type CommunityAiAction } from '../../services/communityService';

interface CommunityAiTabProps {
  posts: CommunityPost[];
  language: string;
  defaultCountry: string;
  onUseDraftInComposer: (draft: {
    title?: string;
    content?: string;
    postType?: CommunityPostType;
    category?: CommunityCategory;
  }) => void;
}

export function CommunityAiTab({
  posts,
  language,
  defaultCountry,
  onUseDraftInComposer,
}: CommunityAiTabProps) {
  const { t } = useTranslation();
  const [action, setAction] = useState<CommunityAiAction>('ask');
  const [category, setCategory] = useState<CommunityCategory>('Entrepreneurship');
  const [country, setCountry] = useState(defaultCountry || 'Tanzania');
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{
    reply: string;
    suggestedTitle?: string;
    suggestedContent?: string;
  } | null>(null);

  const actions: CommunityAiAction[] = [
    'ask',
    'growth_strategy',
    'solve_challenge',
    'business_ideas',
    'summarize_feed',
    'draft_post',
    'partnership_pitch',
  ];

  const handleRun = async (selectedAction?: CommunityAiAction) => {
    const activeAction = selectedAction || action;
    if (selectedAction) setAction(selectedAction);
    setLoading(true);
    setError('');
    try {
      const feedSnapshot = posts
        .slice(0, 12)
        .map(
          (p) =>
            `[${p.postType.toUpperCase()} | ${p.category} | ${p.country}] ${p.title} — ${p.content.slice(0, 220)}`,
        )
        .join('\n');

      const res = await callCommunityAi({
        action: activeAction,
        language,
        category,
        country,
        prompt: prompt.trim(),
        contextText: feedSnapshot,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-teal-600 text-white flex items-center justify-center shrink-0">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
              {t('community.ai.title')}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              {t('community.ai.subtitle')}
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {actions.map((act) => (
            <button
              key={act}
              type="button"
              onClick={() => setAction(act)}
              className={`px-3.5 min-h-[44px] rounded-xl border text-xs font-semibold text-start transition-colors ${
                action === act
                  ? 'bg-slate-900 dark:bg-teal-600 text-white border-transparent'
                  : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {t(`community.ai.actions.${act}`)}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t('community.composer.category')}
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as CommunityCategory)}
              className="w-full px-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            >
              {COMMUNITY_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(`community.categories.${c}`)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t('community.composer.country')}
            </label>
            <select
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="w-full px-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            >
              <option value="Global">Global</option>
              {GLOBAL_COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            {t('community.ai.promptLabel')}
          </label>
          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={t('community.ai.promptPlaceholder')}
            className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleRun()}
            className="inline-flex items-center gap-2 px-5 min-h-[44px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {loading ? t('community.ai.generating') : t('community.ai.generate')}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Output */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
        {!result ? (
          <p className="text-xs sm:text-sm text-slate-500 text-center py-6">
            {t('community.ai.emptyOutput')}
          </p>
        ) : (
          <>
            {result.suggestedTitle && (
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                {result.suggestedTitle}
              </h3>
            )}
            <div className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed">
              {result.reply}
            </div>
            {(action === 'draft_post' || action === 'partnership_pitch') && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    onUseDraftInComposer({
                      title: result.suggestedTitle || '',
                      content: result.suggestedContent || result.reply,
                      postType: action === 'partnership_pitch' ? 'partnership' : 'discussion',
                      category,
                    })
                  }
                  className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl bg-teal-700 text-white text-xs font-semibold hover:opacity-90"
                >
                  <PenSquare className="w-4 h-4" />
                  {t('community.ai.insertToComposer')}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
