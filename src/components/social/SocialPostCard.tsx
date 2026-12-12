import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BadgeCheck,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Eye,
  Flag,
  Heart,
  ImageOff,
  Lock,
  MessageCircle,
  MoreHorizontal,
  Package,
  Pencil,
  Share2,
  ShieldBan,
  ShoppingBag,
  Trash2,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { formatMoneyCompact, isSafeHttpUrl } from '../../../shared/nexoraSocialEngine';
import type { SocialPost, SocialProductItem } from '../../types/domain';
import { SocialVideoPlayer } from './SocialVideoPlayer';

interface SocialPostCardProps {
  post: SocialPost;
  currentUid?: string;
  isLiked: boolean;
  isSaved: boolean;
  isFollowing: boolean;
  onToggleLike: (post: SocialPost) => void;
  onToggleSave: (post: SocialPost) => void;
  onToggleFollow: (post: SocialPost) => void;
  onOpenComments: (post: SocialPost) => void;
  onSharePost: (post: SocialPost) => void;
  onOpenProfile: (businessId: string) => void;
  onViewProduct: (post: SocialPost, product: SocialProductItem) => void;
  onInquireProduct: (post: SocialPost, product?: SocialProductItem) => void;
  onReportPost: (post: SocialPost) => void;
  onBlockOwner: (post: SocialPost) => void;
  onEditPost?: (post: SocialPost) => void;
  onDeletePost: (post: SocialPost) => void;
  onFirstVideoPlay: (postId: string) => void;
  formatDateTime: (val: unknown) => string;
}

function getInitials(name: string): string {
  const clean = name.trim();
  if (!clean) return 'NX';
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

export function SocialPostCard({
  post,
  currentUid,
  isLiked,
  isSaved,
  isFollowing,
  onToggleLike,
  onToggleSave,
  onToggleFollow,
  onOpenComments,
  onSharePost,
  onOpenProfile,
  onViewProduct,
  onInquireProduct,
  onReportPost,
  onBlockOwner,
  onEditPost,
  onDeletePost,
  onFirstVideoPlay,
  formatDateTime,
}: SocialPostCardProps) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [expandedDesc, setExpandedDesc] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const [photoErrors, setPhotoErrors] = useState<Set<number>>(new Set());
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [failedProductImages, setFailedProductImages] = useState<Set<string>>(new Set());

  const isOwn = Boolean(currentUid && post.ownerId === currentUid);
  const safeLogo = !logoError && isSafeHttpUrl(post.businessLogoUrl) ? post.businessLogoUrl!.trim() : '';
  const photoUrls = (
    Array.isArray(post.mediaUrls) && post.mediaUrls.length > 0
      ? post.mediaUrls
      : post.mediaUrl
        ? [post.mediaUrl]
        : []
  )
    .filter((u): u is string => isSafeHttpUrl(u))
    .map((u) => u.trim());
  const clampedIdx = Math.min(activePhotoIdx, Math.max(0, photoUrls.length - 1));
  const safeMedia = !photoErrors.has(clampedIdx) ? photoUrls[clampedIdx] || '' : '';

  return (
    <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      {/* Author Header */}
      <div className="p-4 flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onOpenProfile(post.businessId)}
            className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center shrink-0 text-xs font-bold text-slate-700 dark:text-slate-200 hover:opacity-90 transition-opacity"
            aria-label={post.businessName}
          >
            {safeLogo ? (
              <img
                src={safeLogo}
                alt={post.businessName}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <span>{getInitials(post.businessName)}</span>
            )}
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => onOpenProfile(post.businessId)}
                className="font-display font-bold text-sm text-slate-900 dark:text-slate-100 hover:text-teal-700 dark:hover:text-teal-400 truncate text-start"
              >
                {post.businessName}
              </button>
              {post.businessVerified && (
                <BadgeCheck
                  className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0"
                  aria-label={t('social.verifiedBadge')}
                />
              )}
              {post.visibility === 'followers' && (
                <Lock
                  className="w-3.5 h-3.5 text-slate-400 shrink-0"
                  aria-label={t('social.composer.visFollowers')}
                />
              )}
            </div>

            {/* Unboxed Clean Typography Metadata */}
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              <span>{post.category}</span>
              {' · '}
              <span>
                {post.location}, {post.country}
              </span>
              {' · '}
              <span className="font-mono-tabular">{formatDateTime(post.createdAt)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isOwn && (
            <button
              type="button"
              onClick={() => onToggleFollow(post)}
              className={`inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                isFollowing
                  ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                  : 'bg-slate-900 dark:bg-teal-600 text-white hover:bg-slate-800 dark:hover:bg-teal-700'
              }`}
            >
              {isFollowing ? (
                <>
                  <UserCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('social.followingBtn')}</span>
                </>
              ) : (
                <>
                  <UserPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('social.followBtn')}</span>
                </>
              )}
            </button>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Post options"
              className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {menuOpen && (
              <div
                onMouseLeave={() => setMenuOpen(false)}
                className="absolute end-0 top-full mt-1 w-48 z-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg py-1"
              >
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenProfile(post.businessId);
                  }}
                  className="w-full px-3.5 py-2 text-start text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('social.viewProfileBtn')}
                </button>
                {!isOwn && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onReportPost(post);
                      }}
                      className="w-full px-3.5 py-2 text-start text-xs font-medium text-amber-700 dark:text-amber-400 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      <span>{t('social.reportBtn')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onBlockOwner(post);
                      }}
                      className="w-full px-3.5 py-2 text-start text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2"
                    >
                      <ShieldBan className="w-3.5 h-3.5" />
                      <span>{t('social.blockBtn')}</span>
                    </button>
                  </>
                )}
                {isOwn && (
                  <>
                    {onEditPost && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onEditPost(post);
                        }}
                        className="w-full px-3.5 py-2 text-start text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit post</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onDeletePost(post);
                      }}
                      className="w-full px-3.5 py-2 text-start text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t('social.deleteBtn')}</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Caption & Description */}
      <div className="px-4 pb-3 space-y-1.5">
        <h3 className="text-sm sm:text-base font-display font-semibold text-slate-900 dark:text-slate-100 leading-snug">
          {post.caption}
        </h3>
        {post.description && (
          <div>
            <p
              className={`text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line ${
                expandedDesc ? '' : 'line-clamp-3'
              }`}
            >
              {post.description}
            </p>
            {post.description.length > 160 && (
              <button
                type="button"
                onClick={() => setExpandedDesc((v) => !v)}
                className="text-xs font-semibold text-teal-700 dark:text-teal-400 mt-0.5 hover:underline"
              >
                {expandedDesc ? 'Show less' : 'Read more'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Media Area: Short Video OR Optimized Photo */}
      {post.type === 'video' && (
        <div className="px-4 pb-3">
          <SocialVideoPlayer
            src={post.mediaUrl}
            posterUrl={post.posterUrl}
            durationSec={post.videoDurationSec}
            caption={post.caption}
            onFirstPlay={() => onFirstVideoPlay(post.id)}
          />
        </div>
      )}

      {post.type === 'photo' && (
        <div className="px-4 pb-3">
          {safeMedia ? (
            <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 aspect-[4/3] max-h-[420px] w-full">
              <img
                src={safeMedia}
                alt={`${post.caption}${photoUrls.length > 1 ? ` (${clampedIdx + 1}/${photoUrls.length})` : ''}`}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() =>
                  setPhotoErrors((prev) => new Set(prev).add(clampedIdx))
                }
                className="w-full h-full object-cover"
              />
              {photoUrls.length > 1 && (
                <>
                  <span className="absolute top-2.5 end-2.5 px-2 py-0.5 rounded-full bg-slate-950/70 text-white text-[11px] font-mono-tabular font-semibold">
                    {clampedIdx + 1} / {photoUrls.length}
                  </span>
                  <button
                    type="button"
                    aria-label="Previous photo"
                    onClick={() =>
                      setActivePhotoIdx((i) => (i - 1 + photoUrls.length) % photoUrls.length)
                    }
                    className="absolute start-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-slate-950/60 text-white flex items-center justify-center hover:bg-slate-950/85"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next photo"
                    onClick={() => setActivePhotoIdx((i) => (i + 1) % photoUrls.length)}
                    className="absolute end-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-slate-950/60 text-white flex items-center justify-center hover:bg-slate-950/85"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <div className="absolute bottom-2.5 inset-x-0 flex items-center justify-center gap-1.5">
                    {photoUrls.map((u, idx) => (
                      <button
                        key={`${u}_${idx}`}
                        type="button"
                        aria-label={`View photo ${idx + 1}`}
                        onClick={() => setActivePhotoIdx(idx)}
                        className={`h-1.5 rounded-full transition-all ${
                          idx === clampedIdx ? 'w-5 bg-white' : 'w-1.5 bg-white/55'
                        }`}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 aspect-[4/3] max-h-[280px] w-full flex flex-col items-center justify-center text-slate-400">
              <ImageOff className="w-6 h-6 mb-1.5" />
              <span className="text-xs">Image unavailable</span>
            </div>
          )}
        </div>
      )}

      {/* Embedded Product Catalogue / Items */}
      {Array.isArray(post.products) && post.products.length > 0 && (
        <div className="px-4 pb-3 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <ShoppingBag className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
              <span>Featured Products ({post.products.length})</span>
            </span>
          </div>

          <div
            className={`grid gap-2.5 ${
              post.products.length === 1 ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
            }`}
          >
            {post.products.map((item) => {
              const itemImgFailed = failedProductImages.has(item.id);
              const itemImg =
                !itemImgFailed && isSafeHttpUrl(item.imageUrl) ? item.imageUrl!.trim() : '';

              return (
                <div
                  key={item.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 flex gap-3 items-start"
                >
                  <button
                    type="button"
                    onClick={() => onViewProduct(post, item)}
                    className="w-16 h-16 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden shrink-0 flex items-center justify-center"
                    aria-label={item.name}
                  >
                    {itemImg ? (
                      <img
                        src={itemImg}
                        alt={item.name}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedProductImages((prev) => new Set(prev).add(item.id))
                        }
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Package className="w-5 h-5 text-slate-400" />
                    )}
                  </button>

                  <div className="flex-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => onViewProduct(post, item)}
                      className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-teal-700 dark:hover:text-teal-400 truncate block w-full text-start"
                    >
                      {item.name}
                    </button>

                    <div className="text-xs sm:text-sm font-display font-bold font-mono-tabular text-teal-700 dark:text-teal-400 mt-0.5">
                      {formatMoneyCompact(item.price, item.currency)}
                    </div>

                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      <span>{item.availableQty} available</span>
                      {' · '}
                      <span>{item.location || post.location}</span>
                    </div>

                    <div className="flex items-center gap-2 mt-2">
                      <button
                        type="button"
                        onClick={() => onViewProduct(post, item)}
                        className="px-2.5 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        {t('social.viewProductBtn')}
                      </button>
                      {!isOwn && (
                        <button
                          type="button"
                          onClick={() => onInquireProduct(post, item)}
                          className="px-2.5 min-h-[34px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-[11px] font-semibold hover:bg-slate-800 dark:hover:bg-teal-700 whitespace-nowrap"
                        >
                          {t('social.inquireBtn')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Action Bar */}
      <div className="px-3 py-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-1 flex-wrap">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onToggleLike(post)}
            aria-pressed={isLiked}
            className={`inline-flex items-center gap-1.5 px-2.5 min-h-[40px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              isLiked
                ? 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Heart className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
            <span className="font-mono-tabular">{post.likesCount || 0}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenComments(post)}
            className="inline-flex items-center gap-1.5 px-2.5 min-h-[40px] rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <MessageCircle className="w-4 h-4" />
            <span className="font-mono-tabular">{post.commentsCount || 0}</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleSave(post)}
            aria-pressed={isSaved}
            className={`inline-flex items-center gap-1.5 px-2.5 min-h-[40px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              isSaved
                ? 'text-teal-700 dark:text-teal-400 bg-teal-50 dark:bg-teal-950/40'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Bookmark className={`w-4 h-4 ${isSaved ? 'fill-current' : ''}`} />
            <span className="hidden sm:inline">
              {isSaved ? t('social.savedBtn') : t('social.saveBtn')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onSharePost(post)}
            className="inline-flex items-center gap-1.5 px-2.5 min-h-[40px] rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Share2 className="w-4 h-4" />
            <span className="font-mono-tabular">{post.sharesCount || 0}</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {post.type === 'video' && (
            <span className="inline-flex items-center gap-1 text-[11px] font-mono-tabular text-slate-400 px-1.5">
              <Eye className="w-3.5 h-3.5" />
              {post.viewsCount || 0}
            </span>
          )}
          {!isOwn && (!post.products || post.products.length === 0) && (
            <button
              type="button"
              onClick={() => onInquireProduct(post)}
              className="px-3 min-h-[36px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-teal-700 whitespace-nowrap"
            >
              {t('social.inquireBtn')}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
