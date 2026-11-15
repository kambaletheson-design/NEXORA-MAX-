import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Ban,
  CheckCircle2,
  Edit3,
  Flag,
  Heart,
  MessageCircle,
  MessageSquare,
  MoreHorizontal,
  Reply,
  Share2,
  Trash2,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import type {
  CommunityComment,
  CommunityPost,
} from '../../types/domain';

interface CommunityPostCardProps {
  post: CommunityPost;
  comments: CommunityComment[];
  currentUid: string;
  isAdmin: boolean;
  isLiked: boolean;
  isFollowing?: boolean;
  blockedUids: Set<string>;
  fmtDateTime: (val: unknown) => string;
  onToggleLike: (post: CommunityPost) => Promise<void>;
  onToggleFollow?: (authorUid: string, authorName: string, isFollowing: boolean) => Promise<void>;
  onViewProfile?: (uid: string) => void;
  onShare: (post: CommunityPost) => Promise<void>;
  onEdit: (post: CommunityPost) => void;
  onDelete: (post: CommunityPost) => Promise<void>;
  onAddComment: (post: CommunityPost, content: string, parentComment?: CommunityComment) => Promise<void>;
  onDeleteComment: (comment: CommunityComment, post: CommunityPost) => Promise<void>;
  onMarkBestAnswer: (post: CommunityPost, comment: CommunityComment) => Promise<void>;
  onReport: (target: {
    targetType: 'post' | 'comment' | 'user';
    targetId: string;
    targetAuthorUid?: string;
    targetPreview: string;
  }) => void;
  onBlockUser: (targetUid: string, targetName: string) => Promise<void>;
  onMessageAuthor: (authorUid: string) => Promise<void>;
  onSelectGroup?: (groupId: string) => void;
}

export function CommunityPostCard({
  post,
  comments,
  currentUid,
  isAdmin,
  isLiked,
  isFollowing = false,
  blockedUids,
  fmtDateTime,
  onToggleLike,
  onToggleFollow,
  onViewProfile,
  onShare,
  onEdit,
  onDelete,
  onAddComment,
  onDeleteComment,
  onMarkBestAnswer,
  onReport,
  onBlockUser,
  onMessageAuthor,
  onSelectGroup,
}: CommunityPostCardProps) {
  const { t } = useTranslation();
  const [commentsExpanded, setCommentsExpanded] = useState(post.postType === 'qa');
  const [commentText, setCommentText] = useState('');
  const [replyingTo, setReplyingTo] = useState<CommunityComment | null>(null);
  const [replyText, setReplyText] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [submittingComment, setSubmittingComment] = useState(false);
  const [busyLike, setBusyLike] = useState(false);
  const [busyFollow, setBusyFollow] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const isAuthor = post.authorUid === currentUid;
  const canModify = isAuthor || isAdmin;

  const visibleComments = comments.filter((c) => !blockedUids.has(c.authorUid));
  const topLevelComments = visibleComments.filter((c) => !c.parentCommentId);
  const repliesByParent = new Map<string, CommunityComment[]>();
  visibleComments.forEach((c) => {
    if (c.parentCommentId) {
      const list = repliesByParent.get(c.parentCommentId) || [];
      list.push(c);
      repliesByParent.set(c.parentCommentId, list);
    }
  });

  const handleLikeClick = async () => {
    if (busyLike) return;
    setBusyLike(true);
    try {
      await onToggleLike(post);
    } finally {
      setBusyLike(false);
    }
  };

  const handleSubmitTopComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim() || submittingComment) return;
    setSubmittingComment(true);
    try {
      await onAddComment(post, commentText);
      setCommentText('');
      setCommentsExpanded(true);
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleSubmitReply = async (e: React.FormEvent, parent: CommunityComment) => {
    e.preventDefault();
    if (!replyText.trim() || submittingComment) return;
    setSubmittingComment(true);
    try {
      await onAddComment(post, replyText, parent);
      setReplyText('');
      setReplyingTo(null);
    } finally {
      setSubmittingComment(false);
    }
  };

  return (
    <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          onClick={() => onViewProfile?.(post.authorUid)}
          className="flex items-start gap-3 min-w-0 text-start group"
        >
          <div className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-teal-600 text-white flex items-center justify-center font-display font-bold text-sm shrink-0">
            {post.authorName.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 group-hover:text-teal-700 dark:group-hover:text-teal-400 transition-colors truncate">
                {post.authorName}
              </span>
              {post.authorBusinessName && (
                <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  · {post.authorBusinessName}
                </span>
              )}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5">
              <span>{t(`roles.${post.authorRole}`)}</span>
              <span>·</span>
              <span>{post.country}</span>
              <span>·</span>
              <span className="font-mono-tabular">{fmtDateTime(post.createdAt)}</span>
            </div>
          </div>
        </button>

        {/* Actions Menu */}
        <div className="relative flex items-center gap-1.5 shrink-0">
          {!isAuthor && onToggleFollow && (
            <button
              type="button"
              disabled={busyFollow}
              onClick={async () => {
                setBusyFollow(true);
                try {
                  await onToggleFollow(post.authorUid, post.authorName, isFollowing);
                } finally {
                  setBusyFollow(false);
                }
              }}
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 min-h-[36px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                isFollowing
                  ? 'border-teal-600/40 bg-teal-50 dark:bg-teal-950/30 text-teal-700 dark:text-teal-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {isFollowing ? <UserCheck className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
              {isFollowing ? t('community.network.following') : t('community.network.follow')}
            </button>
          )}
          {!isAuthor && (
            <button
              type="button"
              onClick={() => void onMessageAuthor(post.authorUid)}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <MessageSquare className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
              {t('community.feed.messageAuthor')}
            </button>
          )}
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label={t('common.actions')}
            className="min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>

          {menuOpen && (
            <div className="absolute end-0 top-full mt-1 w-48 z-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg py-1">
              {!isAuthor && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void onMessageAuthor(post.authorUid);
                  }}
                  className="sm:hidden w-full px-3 py-2.5 text-start text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-teal-600" />
                  {t('community.feed.messageAuthor')}
                </button>
              )}
              {isAuthor && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onEdit(post);
                  }}
                  className="w-full px-3 py-2.5 text-start text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  {t('common.edit')}
                </button>
              )}
              {canModify && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void onDelete(post);
                  }}
                  className="w-full px-3 py-2.5 text-start text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center gap-2"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {t('common.delete')}
                </button>
              )}
              {!isAuthor && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onReport({
                        targetType: 'post',
                        targetId: post.id,
                        targetAuthorUid: post.authorUid,
                        targetPreview: `${post.title}: ${post.content.slice(0, 140)}`,
                      });
                    }}
                    className="w-full px-3 py-2.5 text-start text-xs font-medium text-amber-700 dark:text-amber-400 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    {t('community.feed.report')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      void onBlockUser(post.authorUid, post.authorName);
                    }}
                    className="w-full px-3 py-2.5 text-start text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center gap-2"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    {t('community.feed.blockUser')}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Unboxed Typographic Metadata Line (Zero-Pill Discipline) */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium">
        <span className="text-teal-700 dark:text-teal-400">
          {t(`community.categories.${post.category}`)}
        </span>
        <span className="text-slate-300 dark:text-slate-700">·</span>
        <span
          className={
            post.postType === 'partnership'
              ? 'text-indigo-700 dark:text-indigo-400'
              : post.postType === 'qa'
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-slate-600 dark:text-slate-400'
          }
        >
          {t(`community.postTypes.${post.postType}`)}
        </span>
        {post.isResolved && (
          <>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {t('community.feed.resolvedQa')}
            </span>
          </>
        )}
        {post.groupName && post.groupId && (
          <>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <button
              type="button"
              onClick={() => onSelectGroup?.(post.groupId!)}
              className="text-slate-700 dark:text-slate-300 underline decoration-slate-300 dark:decoration-slate-600 hover:text-teal-700 dark:hover:text-teal-400"
            >
              {post.groupName}
            </button>
          </>
        )}
      </div>

      {/* Post Body */}
      <div className="space-y-2.5">
        <h3 className="text-base sm:text-lg font-display font-bold text-slate-900 dark:text-slate-100 leading-snug">
          {post.title}
        </h3>
        <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
          {post.content}
        </p>

        {post.partnershipNeed && (
          <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {t('community.feed.partnershipLabel')}:{' '}
            </span>
            <span className="text-slate-700 dark:text-slate-300">{post.partnershipNeed}</span>
          </div>
        )}

        {post.imageUrl && !imgFailed && (
          <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950">
            <img
              src={post.imageUrl}
              alt={post.title}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full max-h-[420px] object-cover"
              loading="lazy"
            />
          </div>
        )}
      </div>

      {/* Engagement Actions Bar */}
      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 sm:gap-2">
          <button
            type="button"
            disabled={busyLike}
            onClick={() => void handleLikeClick()}
            className={`inline-flex items-center gap-1.5 px-3 min-h-[44px] sm:min-h-[38px] rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              isLiked
                ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Heart className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
            <span>{isLiked ? t('community.feed.liked') : t('community.feed.like')}</span>
            <span className="font-mono-tabular">({post.likesCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setCommentsExpanded((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 min-h-[44px] sm:min-h-[38px] rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <MessageCircle className="w-4 h-4" />
            <span>{t('community.feed.comment')}</span>
            <span className="font-mono-tabular">({post.commentsCount})</span>
          </button>

          <button
            type="button"
            onClick={() => void onShare(post)}
            className="inline-flex items-center gap-1.5 px-3 min-h-[44px] sm:min-h-[38px] rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Share2 className="w-4 h-4" />
            <span>{t('community.feed.share')}</span>
            <span className="font-mono-tabular">({post.sharesCount})</span>
          </button>
        </div>
      </div>

      {/* Comments & Replies Drawer */}
      {commentsExpanded && (
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <form onSubmit={(e) => void handleSubmitTopComment(e)} className="flex gap-2">
            <input
              type="text"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder={t('community.feed.writeComment')}
              className="flex-1 px-3.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            <button
              type="submit"
              disabled={!commentText.trim() || submittingComment}
              className="px-4 min-h-[44px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap shrink-0"
            >
              {t('community.feed.sendComment')}
            </button>
          </form>

          {topLevelComments.length > 0 && (
            <div className="space-y-3">
              {topLevelComments.map((comment) => {
                const replies = repliesByParent.get(comment.id) || [];
                const canDeleteComment = comment.authorUid === currentUid || isAdmin;
                const canMarkBest =
                  post.postType === 'qa' &&
                  isAuthor &&
                  !post.isResolved &&
                  !comment.isAcceptedAnswer;

                return (
                  <div
                    key={comment.id}
                    className={`rounded-xl p-3 space-y-2 border ${
                      comment.isAcceptedAnswer
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/60'
                        : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200/80 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {comment.authorName}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            · {t(`roles.${comment.authorRole}`)} ·{' '}
                            <span className="font-mono-tabular">{fmtDateTime(comment.createdAt)}</span>
                          </span>
                          {comment.isAcceptedAnswer && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                              · <CheckCircle2 className="w-3.5 h-3.5" /> {t('community.feed.bestAnswer')}
                            </span>
                          )}
                        </div>
                        <p className="text-sm text-slate-700 dark:text-slate-300 mt-1 whitespace-pre-line">
                          {comment.content}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setReplyingTo(replyingTo?.id === comment.id ? null : comment);
                          setReplyText('');
                        }}
                        className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 font-medium py-1"
                      >
                        <Reply className="w-3.5 h-3.5" />
                        {t('community.feed.reply')}
                      </button>

                      {canMarkBest && (
                        <button
                          type="button"
                          onClick={() => void onMarkBestAnswer(post, comment)}
                          className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline font-semibold py-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {t('community.feed.markBestAnswer')}
                        </button>
                      )}

                      {comment.authorUid !== currentUid && (
                        <button
                          type="button"
                          onClick={() =>
                            onReport({
                              targetType: 'comment',
                              targetId: comment.id,
                              targetAuthorUid: comment.authorUid,
                              targetPreview: comment.content.slice(0, 180),
                            })
                          }
                          className="text-amber-700 dark:text-amber-400 hover:underline font-medium py-1"
                        >
                          {t('community.feed.report')}
                        </button>
                      )}

                      {canDeleteComment && (
                        <button
                          type="button"
                          onClick={() => void onDeleteComment(comment, post)}
                          className="text-red-600 dark:text-red-400 hover:underline font-medium py-1"
                        >
                          {t('common.delete')}
                        </button>
                      )}
                    </div>

                    {replyingTo?.id === comment.id && (
                      <form
                        onSubmit={(e) => void handleSubmitReply(e, comment)}
                        className="flex gap-2 pt-1"
                      >
                        <input
                          type="text"
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          placeholder={t('community.feed.writeReply')}
                          className="flex-1 px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                        <button
                          type="submit"
                          disabled={!replyText.trim() || submittingComment}
                          className="px-3 min-h-[40px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
                        >
                          {t('community.feed.reply')}
                        </button>
                      </form>
                    )}

                    {/* Nested Replies */}
                    {replies.length > 0 && (
                      <div className="ps-4 pt-2 border-s border-slate-200 dark:border-slate-700 space-y-2">
                        {replies.map((reply) => (
                          <div key={reply.id} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <div>
                                <span className="font-semibold text-slate-900 dark:text-slate-100">
                                  {reply.authorName}
                                </span>{' '}
                                <span className="text-slate-500 dark:text-slate-400 font-mono-tabular">
                                  · {fmtDateTime(reply.createdAt)}
                                </span>
                              </div>
                              {(reply.authorUid === currentUid || isAdmin) && (
                                <button
                                  type="button"
                                  onClick={() => void onDeleteComment(reply, post)}
                                  className="text-red-600 dark:text-red-400 hover:underline"
                                >
                                  {t('common.delete')}
                                </button>
                              )}
                            </div>
                            <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line">
                              {reply.content}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
