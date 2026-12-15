import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CheckCircle2,
  CornerDownRight,
  Flag,
  MapPin,
  Package,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { formatMoneyCompact, isSafeHttpUrl } from '../../../shared/nexoraSocialEngine';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import {
  addPostComment,
  deletePostComment,
  fetchPostComments,
  sendSocialInquiry,
  submitSocialReport,
} from '../../services/nexoraSocialService';
import type {
  CommunityReportReason,
  SocialComment,
  SocialInquiry,
  SocialPost,
  SocialProductItem,
} from '../../types/domain';

interface ProductDetailModalProps {
  post: SocialPost;
  product: SocialProductItem;
  currentUid?: string;
  onClose: () => void;
  onInquire: () => void;
  onOpenProfile: (businessId: string) => void;
}

export function ProductDetailModal({
  post,
  product,
  currentUid,
  onClose,
  onInquire,
  onOpenProfile,
}: ProductDetailModalProps) {
  const { t } = useTranslation();
  const [imgError, setImgError] = useState(false);
  const safeImg = !imgError && isSafeHttpUrl(product.imageUrl) ? product.imageUrl!.trim() : '';
  const isOwn = Boolean(currentUid && post.ownerId === currentUid);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={product.name}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <h2 className="text-base font-display font-bold truncate text-slate-900 dark:text-slate-100">
            {product.name}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 aspect-[4/3] flex items-center justify-center">
            {safeImg ? (
              <img
                src={safeImg}
                alt={product.name}
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <Package className="w-10 h-10 text-slate-400" />
            )}
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="text-xl font-display font-bold font-mono-tabular text-teal-700 dark:text-teal-400">
              {formatMoneyCompact(product.price, product.currency)}
            </div>
            <div className="text-xs font-medium text-slate-600 dark:text-slate-300 font-mono-tabular">
              {product.availableQty} available in stock
            </div>
          </div>

          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
            <span>{product.category}</span>
            {' · '}
            <MapPin className="w-3.5 h-3.5 inline" />
            <span>
              {product.location || post.location}, {post.country}
            </span>
          </div>

          {product.description && (
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
              {product.description}
            </p>
          )}

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Listed by</div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {post.businessName}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenProfile(post.businessId);
              }}
              className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              {t('social.viewProfileBtn')}
            </button>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
          >
            {t('common.close')}
          </button>
          {!isOwn && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onInquire();
              }}
              className="px-5 min-h-[42px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-teal-700"
            >
              {t('social.inquireBtn')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface InquiryModalProps {
  target: {
    post?: SocialPost;
    product?: SocialProductItem;
    businessId: string;
    recipientOwnerId: string;
    businessName: string;
    currency: SocialPost['products'][number]['currency'];
  };
  senderUid: string;
  senderName: string;
  defaultLocation?: string;
  onClose: () => void;
  onSent: (inquiry: SocialInquiry) => void;
}

export function InquiryModal({
  target,
  senderUid,
  senderName,
  defaultLocation,
  onClose,
  onSent,
}: InquiryModalProps) {
  const { t } = useTranslation();
  const [requestedQty, setRequestedQty] = useState(1);
  const [senderLocation, setSenderLocation] = useState(defaultLocation || '');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [sentDone, setSentDone] = useState(false);

  const productName =
    target.product?.name || target.post?.caption.slice(0, 80) || target.businessName;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!message.trim()) {
      setErrorMsg('Please write a brief inquiry or order message.');
      return;
    }
    setSending(true);
    try {
      const created = await sendSocialInquiry({
        postId: target.post?.id,
        productId: target.product?.id,
        productName,
        requestedQty,
        unitPrice: target.product?.price,
        currency: target.product?.currency || target.currency,
        businessId: target.businessId,
        recipientOwnerId: target.recipientOwnerId,
        businessName: target.businessName,
        senderUid,
        senderName,
        senderLocation,
        message,
      });
      setSentDone(true);
      onSent(created);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('social.inquiryModal.title')}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-display font-bold text-slate-900 dark:text-slate-100">
              {t('social.inquiryModal.title')}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {t('social.inquiryModal.subtitle', { business: target.businessName })}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {sentDone ? (
          <div className="p-6 text-center space-y-3">
            <div className="w-11 h-11 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t('social.inquiryModal.sentSuccess')}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="px-5 min-h-[42px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold"
            >
              {t('common.close')}
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-3.5">
            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs">
              <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {productName}
              </div>
              {target.product && (
                <div className="text-teal-700 dark:text-teal-400 font-mono-tabular font-semibold mt-0.5">
                  {formatMoneyCompact(target.product.price, target.product.currency)}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {t('social.inquiryModal.qtyLabel')}
                </label>
                <input
                  type="number"
                  min={1}
                  max={100000}
                  value={requestedQty}
                  onChange={(e) => setRequestedQty(Math.max(1, Number(e.target.value || 1)))}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {t('social.inquiryModal.locationLabel')}
                </label>
                <input
                  type="text"
                  value={senderLocation}
                  onChange={(e) => setSenderLocation(e.target.value)}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('social.inquiryModal.messageLabel')} *
              </label>
              <textarea
                rows={3}
                maxLength={1500}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={t('social.inquiryModal.messagePlaceholder')}
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={sending}
                className="inline-flex items-center gap-1.5 px-5 min-h-[42px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{t('social.inquiryModal.submitBtn')}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

interface CommentsDrawerProps {
  post: SocialPost;
  currentUid: string;
  authorName: string;
  authorBusinessName?: string;
  onClose: () => void;
  onCommentCountDelta: (postId: string, delta: number) => void;
  formatDateTime: (val: unknown) => string;
}

export function CommentsDrawer({
  post,
  currentUid,
  authorName,
  authorBusinessName,
  onClose,
  onCommentCountDelta,
  formatDateTime,
}: CommentsDrawerProps) {
  const { t } = useTranslation();
  const [comments, setComments] = useState<SocialComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<SocialComment | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    void fetchPostComments(post.id, true)
      .then((list) => {
        if (active) setComments(list);
      })
      .catch((err) => {
        if (active) setErrorMsg(getFriendlyErrorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [post.id]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const created = await addPostComment({
        postId: post.id,
        parentCommentId: replyTo?.id,
        authorUid: currentUid,
        authorName,
        authorBusinessName,
        content: text,
        postOwnerId: post.ownerId,
        postBusinessId: post.businessId,
        parentCommentAuthorUid: replyTo?.authorUid,
      });
      setComments((prev) => [...prev, created]);
      onCommentCountDelta(post.id, 1);
      setText('');
      setReplyTo(null);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (comment: SocialComment) => {
    try {
      await deletePostComment(post.id, comment.id);
      setComments((prev) => prev.filter((c) => c.id !== comment.id));
      onCommentCountDelta(post.id, -1);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    }
  };

  const rootComments = comments.filter((c) => !c.parentCommentId);
  const repliesByParent = new Map<string, SocialComment[]>();
  for (const c of comments) {
    if (c.parentCommentId) {
      const existing = repliesByParent.get(c.parentCommentId) || [];
      existing.push(c);
      repliesByParent.set(c.parentCommentId, existing);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('social.commentsDrawer.title')}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[88vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-display font-bold text-slate-900 dark:text-slate-100">
              {t('social.commentsDrawer.title')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {post.caption}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {errorMsg && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {loading ? (
            <div className="py-10 text-center text-xs text-slate-500">{t('common.loading')}</div>
          ) : rootComments.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {t('social.commentsDrawer.empty')}
            </div>
          ) : (
            rootComments.map((c) => {
              const replies = repliesByParent.get(c.id) || [];
              return (
                <div key={c.id} className="space-y-2">
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {c.authorName}
                        </span>
                        {c.authorBusinessName && (
                          <span className="text-[11px] text-teal-700 dark:text-teal-400 ms-1.5">
                            · {c.authorBusinessName}
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] font-mono-tabular text-slate-400 shrink-0">
                        {formatDateTime(c.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 mt-1">
                      {c.content}
                    </p>
                    <div className="flex items-center gap-3 mt-1.5">
                      <button
                        type="button"
                        onClick={() => setReplyTo(c)}
                        className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline"
                      >
                        {t('social.replyBtn')}
                      </button>
                      {c.authorUid === currentUid && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(c)}
                          className="text-[11px] font-semibold text-rose-600 hover:underline inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                          {t('social.deleteBtn')}
                        </button>
                      )}
                    </div>
                  </div>

                  {replies.map((rep) => (
                    <div
                      key={rep.id}
                      className="ms-6 p-2.5 rounded-xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800 flex items-start gap-2"
                    >
                      <CornerDownRight className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-1" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {rep.authorName}
                          </span>
                          {rep.authorUid === currentUid && (
                            <button
                              type="button"
                              onClick={() => void handleDelete(rep)}
                              className="text-[11px] text-rose-600 hover:underline"
                            >
                              {t('social.deleteBtn')}
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                          {rep.content}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })
          )}
        </div>

        <form
          onSubmit={(e) => void handleSend(e)}
          className="p-3.5 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0"
        >
          {replyTo && (
            <div className="flex items-center justify-between text-xs text-teal-700 dark:text-teal-400 px-1">
              <span>{t('social.commentsDrawer.replyingTo', { name: replyTo.authorName })}</span>
              <button
                type="button"
                onClick={() => setReplyTo(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <div className="flex items-center gap-2">
            <input
              type="text"
              maxLength={1500}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t('social.commentsDrawer.placeholder')}
              className="flex-1 px-3.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs sm:text-sm"
            />
            <button
              type="submit"
              disabled={submitting || !text.trim()}
              className="px-4 min-h-[44px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold disabled:opacity-50"
            >
              {t('social.commentsDrawer.postComment')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface ReportModalProps {
  post: SocialPost;
  reporterUid: string;
  reporterName: string;
  onClose: () => void;
  onSubmitted: () => void;
}

export function ReportModal({
  post,
  reporterUid,
  reporterName,
  onClose,
  onSubmitted,
}: ReportModalProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState<CommunityReportReason>('spam');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg('');
    try {
      await submitSocialReport({
        reporterUid,
        reporterName,
        targetType: 'post',
        targetId: post.id,
        targetOwnerId: post.ownerId,
        targetPreview: `${post.businessName}: ${post.caption}`,
        reason,
        details,
      });
      onSubmitted();
      onClose();
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('social.moderation.reportTitle')}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-600" />
            <h2 className="text-base font-display font-bold">
              {t('social.moderation.reportTitle')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 text-xs text-rose-700">{errorMsg}</div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t('social.moderation.reasonLabel')}
            </label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value as CommunityReportReason)}
              className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium"
            >
              <option value="spam">{t('uiLabels.socialSpam')}</option>
              <option value="misleading">{t('uiLabels.socialMisleading')}</option>
              <option value="scam">{t('uiLabels.socialScam')}</option>
              <option value="harassment">{t('uiLabels.socialHarassment')}</option>
              <option value="other">{t('uiLabels.socialOther')}</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t('social.moderation.detailsLabel')}
            </label>
            <textarea
              rows={3}
              maxLength={600}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              <Flag className="w-3.5 h-3.5" />
              <span>{t('social.moderation.submitReport')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
