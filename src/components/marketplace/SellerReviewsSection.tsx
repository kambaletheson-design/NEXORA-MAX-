import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Star, Trash2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  deleteSellerReview,
  fetchSellerReviews,
  submitSellerReview,
} from '../../services/marketplaceService';
import type { SellerReview } from '../../types/domain';

interface SellerReviewsSectionProps {
  businessId: string;
  businessOwnerId: string;
}

export function SellerReviewsSection({ businessId, businessOwnerId }: SellerReviewsSectionProps) {
  const { user, profile, isAdmin, fmtDateTime } = useAuth();
  const [reviews, setReviews] = useState<SellerReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const loadReviews = useCallback(async () => {
    setLoading(true);
    try {
      const items = await fetchSellerReviews(businessId);
      setReviews(items);
      const mine = user ? items.find((r) => r.reviewerUid === user.uid) : null;
      if (mine) {
        setRating(mine.rating);
        setComment(mine.comment);
      }
    } catch {
      setReviews([]);
    } finally {
      setLoading(false);
    }
  }, [businessId, user]);

  useEffect(() => {
    void loadReviews();
  }, [loadReviews]);

  const isOwnBusiness = Boolean(user && user.uid === businessOwnerId);
  const existingMine = useMemo(
    () => (user ? reviews.find((r) => r.reviewerUid === user.uid) || null : null),
    [reviews, user],
  );

  const avgRating = useMemo(() => {
    if (reviews.length === 0) return 0;
    return reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length;
  }, [reviews]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || isOwnBusiness) return;
    setErrorMsg('');
    setSuccessMsg('');
    setSaving(true);
    try {
      await submitSellerReview({
        businessId,
        businessOwnerId,
        reviewerUid: user.uid,
        reviewerName: profile?.displayName || user.displayName || 'Buyer',
        rating,
        comment,
        isUpdate: Boolean(existingMine),
      });
      setSuccessMsg(existingMine ? 'Your review was updated.' : 'Thank you — your review is published.');
      await loadReviews();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save review right now.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (reviewId: string) => {
    setErrorMsg('');
    try {
      await deleteSellerReview(reviewId);
      if (existingMine?.id === reviewId) {
        setComment('');
        setRating(5);
      }
      await loadReviews();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete review.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
        <div className="flex items-center gap-3">
          <div className="text-2xl font-bold text-[#101B35] dark:text-white font-mono-tabular">
            {reviews.length > 0 ? avgRating.toFixed(1) : '—'}
          </div>
          <div>
            <div className="flex items-center gap-0.5 text-amber-500">
              {[1, 2, 3, 4, 5].map((s) => (
                <Star
                  key={s}
                  className={`w-4 h-4 ${s <= Math.round(avgRating) ? 'fill-current' : 'text-slate-300 dark:text-slate-600'}`}
                />
              ))}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {reviews.length} {reviews.length === 1 ? 'review' : 'reviews'}
            </div>
          </div>
        </div>
      </div>

      {user && !isOwnBusiness && (
        <form
          onSubmit={handleSubmit}
          className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3"
        >
          <div className="text-xs font-bold text-[#101B35] dark:text-white">
            {existingMine ? 'Update your rating' : 'Rate this seller'}
          </div>
          <div className="flex items-center gap-1">
            {[1, 2, 3, 4, 5].map((s) => (
              <button
                key={s}
                type="button"
                aria-label={`Rate ${s} stars`}
                onClick={() => setRating(s)}
                className="w-10 h-10 rounded-lg flex items-center justify-center hover:bg-amber-50 dark:hover:bg-amber-950/30"
              >
                <Star
                  className={`w-5 h-5 ${s <= rating ? 'fill-amber-500 text-amber-500' : 'text-slate-300 dark:text-slate-600'}`}
                />
              </button>
            ))}
          </div>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={1000}
            rows={2}
            placeholder="Share product quality, communication, or reliability feedback..."
            className="w-full p-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          {errorMsg && <div className="text-xs text-rose-600">{errorMsg}</div>}
          {successMsg && <div className="text-xs text-emerald-600">{successMsg}</div>}
          <button
            type="submit"
            disabled={saving}
            className="min-h-[40px] px-4 rounded-lg bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {existingMine ? 'Update Review' : 'Submit Review'}
          </button>
        </form>
      )}

      {loading ? (
        <div className="py-6 flex items-center justify-center text-slate-400 text-xs gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading reviews...
        </div>
      ) : reviews.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
          No buyer reviews yet.
        </div>
      ) : (
        <div className="space-y-2.5">
          {reviews.map((rev) => {
            const canDelete = Boolean(user && (user.uid === rev.reviewerUid || isAdmin));
            return (
              <div
                key={rev.id}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#101B35] dark:text-white">
                      {rev.reviewerName}
                    </div>
                    <div className="flex items-center gap-1 mt-0.5">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Star
                          key={s}
                          className={`w-3 h-3 ${s <= rev.rating ? 'fill-amber-500 text-amber-500' : 'text-slate-300 dark:text-slate-600'}`}
                        />
                      ))}
                      <span className="text-[10px] text-slate-400 ms-1">
                        {fmtDateTime(rev.createdAt)}
                      </span>
                    </div>
                  </div>
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => void handleDelete(rev.id)}
                      aria-label="Delete review"
                      className="w-8 h-8 rounded text-slate-400 hover:text-rose-600 flex items-center justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {rev.comment && (
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {rev.comment}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
