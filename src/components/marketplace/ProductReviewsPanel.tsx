import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle2,
  Flag,
  Loader2,
  MessageSquareReply,
  Star,
  Trash2,
} from 'lucide-react';
import {
  computeGenuineReviewStats,
  evaluateProductReviewEligibility,
} from '../../../shared/marketplaceTrustEngine';
import {
  deleteProductReview,
  fetchProductReviews,
  findCompletedOrderForListing,
  respondToProductReview,
  submitProductReview,
} from '../../services/marketplaceTrustService';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import type { MarketplaceListing, ProductReview } from '../../types/domain';
import type { TrustReportTarget } from './TrustReportModal';

interface ProductReviewsPanelProps {
  listing: MarketplaceListing;
  currentUid?: string;
  currentUserName?: string;
  isAdmin?: boolean;
  onReportReview: (target: TrustReportTarget) => void;
}

export function ProductReviewsPanel({
  listing,
  currentUid,
  currentUserName,
  isAdmin = false,
  onReportReview,
}: ProductReviewsPanelProps) {
  const { t } = useTranslation();
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [completedOrderId, setCompletedOrderId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [list, orderId] = await Promise.all([
        fetchProductReviews(listing.id, isAdmin),
        currentUid && currentUid !== listing.ownerId
          ? findCompletedOrderForListing(currentUid, listing.id)
          : Promise.resolve(null),
      ]);
      setReviews(list);
      setCompletedOrderId(orderId);
      const mine = currentUid ? list.find((r) => r.reviewerUid === currentUid) : undefined;
      if (mine) {
        setRating(mine.rating);
        setComment(mine.comment);
      }
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [listing.id, listing.ownerId, currentUid, isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = useMemo(() => computeGenuineReviewStats(reviews), [reviews]);
  const myExisting = useMemo(
    () => (currentUid ? reviews.find((r) => r.reviewerUid === currentUid) : undefined),
    [reviews, currentUid],
  );
  const eligibility = useMemo(
    () =>
      evaluateProductReviewEligibility({
        buyerUid: currentUid,
        sellerOwnerId: listing.ownerId,
        existingReviewId: myExisting?.id,
        completedOrderId,
      }),
    [currentUid, listing.ownerId, myExisting?.id, completedOrderId],
  );
  const isSellerOwner = Boolean(currentUid && currentUid === listing.ownerId);

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUid || !eligibility.canReview) return;
    setSubmitting(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await submitProductReview({
        listing,
        reviewerUid: currentUid,
        reviewerName: currentUserName || 'Buyer',
        rating,
        comment,
        completedOrderId,
        isEdit: Boolean(myExisting),
      });
      setStatusMsg(
        myExisting
          ? t('trust.reviewUpdated', { defaultValue: 'Your review has been updated.' })
          : t('trust.reviewSubmitted', { defaultValue: 'Thank you — your review is live.' }),
      );
      await load();
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveReply = async (reviewId: string) => {
    if (!replyDraft.trim()) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      await respondToProductReview({ reviewId, sellerResponse: replyDraft.trim() });
      setReplyingId(null);
      setReplyDraft('');
      await load();
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    setErrorMsg('');
    try {
      await deleteProductReview(reviewId);
      setReviews((prev) => prev.filter((r) => r.id !== reviewId));
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    }
  };

  return (
    <section className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
          {t('trust.productReviewsTitle', { defaultValue: 'Genuine Product Reviews' })}
        </h3>
        {stats.reviewCount > 0 && (
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 font-mono-tabular">
            <span className="inline-flex items-center gap-1 font-bold text-amber-600 dark:text-amber-400">
              <Star className="w-3.5 h-3.5 fill-current" />
              {stats.avgRating.toFixed(1)}
            </span>
            <span>
              ({stats.reviewCount} {t('trust.reviewsCount', { defaultValue: 'reviews' })})
            </span>
            {stats.verifiedPurchaseCount > 0 && (
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                <CheckCircle2 className="w-3 h-3" />
                {stats.verifiedPurchaseCount}{' '}
                {t('trust.verifiedPurchasesLabel', { defaultValue: 'verified' })}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Distribution bars (only shown when real reviews exist) */}
      {stats.reviewCount > 0 && (
        <div className="grid grid-cols-5 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
          {([5, 4, 3, 2, 1] as const).map((star) => {
            const count = stats.distribution[star];
            const pct = stats.reviewCount > 0 ? Math.round((count / stats.reviewCount) * 100) : 0;
            return (
              <div key={star} className="space-y-1 text-center">
                <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 font-mono-tabular">
                  {star}★
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                  <div className="h-full bg-amber-500 rounded-full" style={{ width: `${pct}%` }} />
                </div>
                <div className="text-[10px] text-slate-500 font-mono-tabular">{count}</div>
              </div>
            );
          })}
        </div>
      )}

      {errorMsg && (
        <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      {/* Buyer review submission form */}
      {eligibility.canReview && (
        <form
          onSubmit={(e) => void handleSubmitReview(e)}
          className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#101B35] dark:text-white">
              {myExisting
                ? t('trust.editYourReview', { defaultValue: 'Update your review' })
                : t('trust.writeReview', { defaultValue: 'Write a review' })}
            </span>
            {eligibility.verifiedPurchase && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {t('trust.verifiedPurchaseBadge', { defaultValue: 'Verified Purchase' })}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                onClick={() => setRating(star)}
                aria-label={`${star} stars`}
                className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-700"
              >
                <Star
                  className={`w-5 h-5 ${
                    star <= rating
                      ? 'text-amber-500 fill-amber-500'
                      : 'text-slate-300 dark:text-slate-600'
                  }`}
                />
              </button>
            ))}
          </div>

          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={1000}
            rows={2}
            placeholder={t('trust.reviewPlaceholder', {
              defaultValue: 'Share honest feedback about product quality, accuracy, or delivery.',
            })}
            className="w-full p-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[38px] px-4 rounded-lg bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {myExisting
                ? t('trust.updateReviewBtn', { defaultValue: 'Update Review' })
                : t('trust.postReviewBtn', { defaultValue: 'Post Review' })}
            </button>
          </div>
        </form>
      )}

      {/* Existing Reviews List */}
      {loading ? (
        <div className="py-4 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          {t('common.loading', { defaultValue: 'Loading...' })}
        </div>
      ) : reviews.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {t('trust.noProductReviewsYet', {
            defaultValue: 'No reviews yet for this product. Only real buyer reviews are displayed.',
          })}
        </p>
      ) : (
        <div className="space-y-3">
          {reviews.map((rev) => (
            <article
              key={rev.id}
              className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold text-[#101B35] dark:text-white">
                    {rev.reviewerName}
                  </span>
                  <span className="inline-flex items-center gap-0.5 text-amber-500 font-mono-tabular font-semibold">
                    {Array.from({ length: rev.rating }).map((_, idx) => (
                      <Star key={idx} className="w-3 h-3 fill-current" />
                    ))}
                  </span>
                  {rev.verifiedPurchase && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                      <CheckCircle2 className="w-3 h-3" />
                      {t('trust.verifiedPurchaseBadge', { defaultValue: 'Verified Purchase' })}
                    </span>
                  )}
                  {rev.moderationStatus === 'hidden' && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/40 text-rose-600 text-[10px] font-semibold">
                      hidden
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  {isSellerOwner && (
                    <button
                      type="button"
                      onClick={() => {
                        setReplyingId(rev.id);
                        setReplyDraft(rev.sellerResponse || '');
                      }}
                      className="min-h-[30px] px-2 rounded text-[11px] font-semibold text-[#079B87] hover:bg-teal-50 dark:hover:bg-teal-950/30 inline-flex items-center gap-1"
                    >
                      <MessageSquareReply className="w-3.5 h-3.5" />
                      {rev.sellerResponse
                        ? t('trust.editReplyBtn', { defaultValue: 'Edit reply' })
                        : t('trust.replyBtn', { defaultValue: 'Reply' })}
                    </button>
                  )}
                  {currentUid && currentUid !== rev.reviewerUid && (
                    <button
                      type="button"
                      aria-label="Report review"
                      onClick={() =>
                        onReportReview({
                          targetType: 'review',
                          targetId: rev.id,
                          targetOwnerId: rev.reviewerUid,
                          targetPreview: `${rev.reviewerName}: ${rev.comment.slice(0, 80)}`,
                          defaultCategory: 'fake_review',
                        })
                      }
                      className="p-1.5 rounded text-slate-400 hover:text-rose-600"
                    >
                      <Flag className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {(isAdmin || currentUid === rev.reviewerUid) && (
                    <button
                      type="button"
                      aria-label="Delete review"
                      onClick={() => void handleDeleteReview(rev.id)}
                      className="p-1.5 rounded text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {rev.comment && (
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {rev.comment}
                </p>
              )}

              {rev.sellerResponse && replyingId !== rev.id && (
                <div className="ms-3 ps-3 border-s-2 border-[#079B87]/50 text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
                  <div className="text-[11px] font-bold text-[#079B87]">
                    {t('trust.sellerResponseLabel', { defaultValue: 'Seller response' })}
                  </div>
                  <p className="whitespace-pre-wrap">{rev.sellerResponse}</p>
                </div>
              )}

              {replyingId === rev.id && (
                <div className="ms-3 space-y-2 pt-1">
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    placeholder={t('trust.sellerResponsePlaceholder', {
                      defaultValue: 'Write a calm, professional response to this buyer...',
                    })}
                    className="w-full p-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setReplyingId(null)}
                      className="px-3 py-1.5 text-[11px] rounded-lg border border-slate-200 dark:border-slate-700"
                    >
                      {t('common.cancel', { defaultValue: 'Cancel' })}
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleSaveReply(rev.id)}
                      className="px-3 py-1.5 text-[11px] rounded-lg bg-[#079B87] text-white font-semibold disabled:opacity-50"
                    >
                      {t('common.save', { defaultValue: 'Save' })}
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
