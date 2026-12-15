import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  CheckCircle2,
  Lock,
  MessageSquareHeart,
  Send,
  Star,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ModuleHeader } from '../components/ui/ModuleChrome';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import {
  FEEDBACK_FEATURE_KEYS,
  fetchMyUserFeedback,
  submitUserFeedback,
  type FeedbackCategory,
  type FeedbackFeatureKey,
  type UserFeedbackRecord,
} from '../services/feedbackService';

const CATEGORIES: FeedbackCategory[] = ['general', 'bug', 'improvement', 'praise'];

export function FeedbackPage({ standalone = false }: { standalone?: boolean }) {
  const { t } = useTranslation();
  const location = useLocation();
  const { user, activeBusiness, language, fmtDate } = useAuth();

  const [category, setCategory] = useState<FeedbackCategory>('general');
  const [rating, setRating] = useState<number>(5);
  const [selectedFeatures, setSelectedFeatures] = useState<Set<FeedbackFeatureKey>>(new Set());
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [history, setHistory] = useState<UserFeedbackRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  const loadHistory = useCallback(async () => {
    if (!user?.uid) {
      setLoadingHistory(false);
      return;
    }
    setLoadingHistory(true);
    try {
      const rows = await fetchMyUserFeedback(user.uid);
      setHistory(rows);
    } catch {
      // Keep submission form fully usable even if index/history read is pending
    } finally {
      setLoadingHistory(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const toggleFeature = (key: FeedbackFeatureKey) => {
    setSelectedFeatures((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || submitting) return;
    setErrorMsg('');
    setSubmitted(false);

    const trimmed = message.trim();
    if (!trimmed) {
      setErrorMsg(t('feedback.messageRequired'));
      return;
    }

    setSubmitting(true);
    try {
      const created = await submitUserFeedback({
        userId: user.uid,
        businessId: activeBusiness?.id,
        category,
        rating,
        mostHelpfulFeatures: Array.from(selectedFeatures),
        message: trimmed,
        language,
        appRoute: location.pathname,
      });
      setHistory((prev) => [created, ...prev]);
      setMessage('');
      setSelectedFeatures(new Set());
      setRating(5);
      setCategory('general');
      setSubmitted(true);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err, { language }));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={standalone ? 'max-w-3xl mx-auto px-4 py-6 sm:py-8 space-y-6' : 'max-w-3xl space-y-6'}>
      {standalone && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <Link
            to="/hub"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#101B35] dark:text-white hover:text-[#079B87]"
          >
            <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
            <span>{t('serviceHub.backToHubBtn')}</span>
          </Link>
        </div>
      )}

      <ModuleHeader
        module="settings"
        icon={MessageSquareHeart}
        title={t('feedback.title')}
        subtitle={t('feedback.subtitle')}
      />

      {/* Privacy Notice */}
      <div className="flex items-start gap-3 px-4 py-3 rounded-xl border border-teal-200/80 dark:border-teal-900/60 bg-teal-50/60 dark:bg-teal-950/30 text-xs sm:text-sm text-teal-950 dark:text-teal-200">
        <Lock className="w-4 h-4 text-[#079B87] shrink-0 mt-0.5" />
        <p className="leading-relaxed">{t('feedback.privacyNote')}</p>
      </div>

      {/* Feedback Form */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5"
      >
        {submitted && (
          <div className="flex items-center gap-2.5 p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs sm:text-sm text-emerald-900 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{t('feedback.successMessage')}</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs sm:text-sm text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        )}

        {/* Experience Rating */}
        <div className="space-y-2">
          <label className="block text-sm font-semibold text-[#101B35] dark:text-white">
            {t('feedback.ratingLabel')}
          </label>
          <div className="flex items-center gap-2 flex-wrap" role="radiogroup" aria-label={t('feedback.ratingLabel')}>
            {[1, 2, 3, 4, 5].map((star) => {
              const active = star <= rating;
              return (
                <button
                  key={star}
                  type="button"
                  role="radio"
                  aria-checked={rating === star}
                  aria-label={`${star} / 5`}
                  onClick={() => setRating(star)}
                  className={`w-11 h-11 rounded-xl border flex items-center justify-center transition-colors ${
                    active
                      ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-amber-500'
                      : 'border-slate-200 dark:border-slate-700 text-slate-300 dark:text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <Star className={`w-5 h-5 ${active ? 'fill-current' : ''}`} />
                </button>
              );
            })}
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 font-mono tabular-nums ms-1">
              {rating}/5
            </span>
          </div>
        </div>

        {/* Category */}
        <div className="space-y-2">
          <label className="block text-sm font-semibold text-[#101B35] dark:text-white">
            {t('feedback.categoryLabel')}
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {CATEGORIES.map((cat) => {
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
                    active
                      ? 'border-[#079B87] bg-[#079B87]/10 text-[#079B87]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {t(`feedback.categories.${cat}`)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Most Helpful Features */}
        <div className="space-y-2">
          <label className="block text-sm font-semibold text-[#101B35] dark:text-white">
            {t('feedback.helpfulFeaturesLabel')}
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {FEEDBACK_FEATURE_KEYS.map((feat) => {
              const active = selectedFeatures.has(feat);
              return (
                <button
                  key={feat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleFeature(feat)}
                  className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium text-start transition-colors ${
                    active
                      ? 'border-[#079B87] bg-[#079B87]/10 text-[#079B87] font-semibold'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {t(`feedback.features.${feat}`)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Message */}
        <div className="space-y-2">
          <label
            htmlFor="nexora-feedback-message"
            className="block text-sm font-semibold text-[#101B35] dark:text-white"
          >
            {t('feedback.messageLabel')}
          </label>
          <textarea
            id="nexora-feedback-message"
            rows={4}
            maxLength={2000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={t('feedback.messagePlaceholder')}
            className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-[#101B35] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#079B87]"
          />
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>{t('feedback.privateHint')}</span>
            <span className="font-mono tabular-nums">{message.length}/2000</span>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting || !message.trim()}
            className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-xl bg-[#101B35] dark:bg-[#079B87] text-white text-sm font-semibold hover:opacity-90 disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            <span>{submitting ? t('feedback.submittingBtn') : t('feedback.submitBtn')}</span>
          </button>
        </div>
      </form>

      {/* Own Submitted Feedback */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-bold text-[#101B35] dark:text-white">
            {t('feedback.historyTitle')}
          </h2>
        </div>
        {loadingHistory ? (
          <div className="p-6 text-center text-xs text-slate-500">{t('common.loading')}</div>
        ) : history.length === 0 ? (
          <div className="p-6 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            {t('feedback.emptyHistory')}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {history.map((item) => {
              const dateLabel =
                item.createdAt && typeof item.createdAt === 'object' && 'toDate' in item.createdAt
                  ? fmtDate((item.createdAt as { toDate: () => Date }).toDate().toISOString())
                  : t('feedback.justNow');
              return (
                <div key={item.id} className="p-4 sm:px-5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[#101B35] dark:text-white">
                        {t(`feedback.categories.${item.category}`)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400 font-semibold">
                        {item.rating}/5 ★
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{dateLabel}</span>
                    </div>
                    <span className="font-semibold text-[#079B87] capitalize">
                      {t(`feedback.statuses.${item.status}`)}
                    </span>
                  </div>
                  <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {item.message}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
