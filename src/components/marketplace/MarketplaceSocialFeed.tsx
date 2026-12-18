import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  BadgeCheck,
  Bookmark,
  Film,
  MapPin,
  Plus,
  Search,
  Sparkles,
  Store,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useSocialUpload } from '../../contexts/SocialUploadContext';
import {
  buildSocialShareUrl,
  filterSocialBusinesses,
  filterSocialPosts,
  isSafeHttpUrl,
  SOCIAL_CATEGORIES,
} from '../../../shared/nexoraSocialEngine';
import {
  blockSocialBusinessOwner,
  deleteSocialPost,
  extractSocialErrorMessage,
  fetchSocialBusinessProfile,
  fetchSocialBusinessProfiles,
  fetchSocialPostsFeed,
  fetchUserSocialBlocks,
  fetchUserSocialEngagement,
  incrementPostShare,
  incrementPostView,
  toggleSocialFollow,
  toggleSocialLike,
  toggleSocialSave,
} from '../../services/nexoraSocialService';
import type {
  SocialBusinessProfile,
  SocialPost,
  SocialPostType,
  SocialProductItem,
} from '../../types/domain';
import { SocialPostCard } from '../social/SocialPostCard';
import { SocialComposerModal } from '../social/SocialComposerModal';
import { SocialUploadBanner } from '../social/SocialUploadBanner';
import { OfflineSocialQueueTray } from '../social/OfflineSocialQueueTray';
import {
  CommentsDrawer,
  InquiryModal,
  ProductDetailModal,
  ReportModal,
} from '../social/SocialProductInquiryModals';
import { SocialBusinessProfileModal } from '../social/SocialBusinessProfileModal';
import { ConfirmDialog } from '../ui/ConfirmDialog';

export type MarketplaceSocialMode = 'feed' | 'videos' | 'saved' | 'sellers';

interface MarketplaceSocialFeedProps {
  mode: MarketplaceSocialMode;
  standalone?: boolean;
  onOpenComposerRef?: (opener: (initialType?: SocialPostType) => void) => void;
  onCountsChange?: (counts: { posts: number; videos: number; sellers: number; saved: number }) => void;
}

export function MarketplaceSocialFeed({
  mode,
  standalone = false,
  onOpenComposerRef,
  onCountsChange,
}: MarketplaceSocialFeedProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, profile, activeBusiness, products: inventoryProducts, isAdmin, fmtDateTime } =
    useAuth();
  const { lastPublishedPost, clearLastPublishedPost } = useSocialUpload();

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [toast, setToast] = useState('');

  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [businesses, setBusinesses] = useState<SocialBusinessProfile[]>([]);
  const [likedPostIds, setLikedPostIds] = useState<Set<string>>(new Set());
  const [savedPostIds, setSavedPostIds] = useState<Set<string>>(new Set());
  const [followedBusinessIds, setFollowedBusinessIds] = useState<Set<string>>(new Set());
  const [blockedOwnerIds, setBlockedOwnerIds] = useState<Set<string>>(new Set());

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [locationFilter, setLocationFilter] = useState('');
  const [feedScope, setFeedScope] = useState<'all' | 'following'>('all');
  const [feedLimit, setFeedLimit] = useState(30);

  const [composerOpen, setComposerOpen] = useState(false);
  const [composerInitialType, setComposerInitialType] = useState<SocialPostType>('photo');
  const [editingPost, setEditingPost] = useState<SocialPost | null>(null);
  const [commentsPost, setCommentsPost] = useState<SocialPost | null>(null);
  const [reportTargetPost, setReportTargetPost] = useState<SocialPost | null>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<SocialPost | null>(null);
  const [viewingBusinessModal, setViewingBusinessModal] = useState<{
    businessId: string;
    initialEditMode?: boolean;
  } | null>(null);
  const [viewingProductModal, setViewingProductModal] = useState<{
    post: SocialPost;
    product: SocialProductItem;
  } | null>(null);
  const [inquiryTarget, setInquiryTarget] = useState<{
    post?: SocialPost;
    product?: SocialProductItem;
    businessId: string;
    recipientOwnerId: string;
    businessName: string;
    currency: SocialPost['products'][number]['currency'];
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 3500);
  }, []);

  const openComposer = useCallback(
    (initialType: SocialPostType = 'photo') => {
      if (!user) {
        navigate('/auth');
        return;
      }
      if (!activeBusiness) {
        navigate('/onboarding');
        return;
      }
      setEditingPost(null);
      setComposerInitialType(initialType);
      setComposerOpen(true);
    },
    [user, activeBusiness, navigate],
  );

  useEffect(() => {
    onOpenComposerRef?.(openComposer);
  }, [onOpenComposerRef, openComposer]);

  const loadFeed = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const [engagementRes, blockRes, bizRes] = await Promise.all([
        fetchUserSocialEngagement(user.uid),
        fetchUserSocialBlocks(user.uid),
        fetchSocialBusinessProfiles(60),
      ]);
      const feedRes = await fetchSocialPostsFeed({
        uid: user.uid,
        limitCount: feedLimit,
        followedBusinessIds: Array.from(engagementRes.followedBusinessIds),
      });
      setPosts(feedRes);
      setBusinesses(bizRes);
      setLikedPostIds(engagementRes.likedPostIds);
      setSavedPostIds(engagementRes.savedPostIds);
      setFollowedBusinessIds(engagementRes.followedBusinessIds);
      setBlockedOwnerIds(new Set(blockRes.map((b) => b.blockedOwnerUid)));
    } catch (err) {
      setErrorMsg(extractSocialErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user, feedLimit]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  // Append newly published background uploads directly into feed
  useEffect(() => {
    if (!lastPublishedPost) return;
    setPosts((prev) => [lastPublishedPost, ...prev.filter((p) => p.id !== lastPublishedPost.id)]);
    showToast('Published to Marketplace.');
    clearLastPublishedPost();
  }, [lastPublishedPost, clearLastPublishedPost, showToast]);

  const ownSocialProfile = useMemo(
    () => (activeBusiness ? businesses.find((b) => b.businessId === activeBusiness.id) || null : null),
    [businesses, activeBusiness],
  );

  const visiblePosts = useMemo(() => {
    const mappedTab =
      mode === 'videos'
        ? 'videos'
        : mode === 'saved'
          ? 'saved'
          : feedScope === 'following'
            ? 'following'
            : 'discover';
    return filterSocialPosts(posts, {
      feedTab: mappedTab,
      searchQuery,
      category: categoryFilter,
      locationFilter,
      followedBusinessIds,
      savedPostIds,
      blockedOwnerIds,
      currentUid: user?.uid,
    });
  }, [
    posts,
    mode,
    feedScope,
    searchQuery,
    categoryFilter,
    locationFilter,
    followedBusinessIds,
    savedPostIds,
    blockedOwnerIds,
    user?.uid,
  ]);

  const visibleSellers = useMemo(
    () =>
      filterSocialBusinesses(
        businesses,
        searchQuery,
        categoryFilter,
        locationFilter,
        blockedOwnerIds,
      ),
    [businesses, searchQuery, categoryFilter, locationFilter, blockedOwnerIds],
  );

  useEffect(() => {
    const activePosts = posts.filter((p) => p.moderationStatus === 'active');
    onCountsChange?.({
      posts: activePosts.length,
      videos: activePosts.filter((p) => p.type === 'video').length,
      sellers: businesses.length,
      saved: activePosts.filter((p) => savedPostIds.has(p.id)).length,
    });
  }, [posts, businesses, savedPostIds, onCountsChange]);

  const handleToggleLike = async (post: SocialPost) => {
    if (!user) return navigate('/auth');
    const currentlyLiked = likedPostIds.has(post.id);
    setLikedPostIds((prev) => {
      const next = new Set(prev);
      if (currentlyLiked) next.delete(post.id);
      else next.add(post.id);
      return next;
    });
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id
          ? { ...p, likesCount: Math.max(0, (p.likesCount || 0) + (currentlyLiked ? -1 : 1)) }
          : p,
      ),
    );
    try {
      await toggleSocialLike(post.id, user.uid, currentlyLiked, {
        recipientUid: post.ownerId,
        actorName: profile?.displayName || activeBusiness?.name || user.email || 'Member',
        businessId: post.businessId,
        postPreview: post.caption,
      });
    } catch (err) {
      showToast(extractSocialErrorMessage(err));
      void loadFeed();
    }
  };

  const handleToggleSave = async (post: SocialPost) => {
    if (!user) return navigate('/auth');
    const currentlySaved = savedPostIds.has(post.id);
    setSavedPostIds((prev) => {
      const next = new Set(prev);
      if (currentlySaved) next.delete(post.id);
      else next.add(post.id);
      return next;
    });
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id
          ? { ...p, savesCount: Math.max(0, (p.savesCount || 0) + (currentlySaved ? -1 : 1)) }
          : p,
      ),
    );
    try {
      await toggleSocialSave(post.id, user.uid, currentlySaved);
    } catch (err) {
      showToast(extractSocialErrorMessage(err));
      void loadFeed();
    }
  };

  const handleToggleFollow = async (target: { id: string; name: string; ownerId: string }) => {
    if (!user) return navigate('/auth');
    const currentlyFollowing = followedBusinessIds.has(target.id);
    setFollowedBusinessIds((prev) => {
      const next = new Set(prev);
      if (currentlyFollowing) next.delete(target.id);
      else next.add(target.id);
      return next;
    });
    setBusinesses((prev) =>
      prev.map((b) =>
        b.businessId === target.id
          ? {
              ...b,
              followerCount: Math.max(0, (b.followerCount || 0) + (currentlyFollowing ? -1 : 1)),
            }
          : b,
      ),
    );
    try {
      await toggleSocialFollow({
        businessId: target.id,
        businessName: target.name,
        businessOwnerId: target.ownerId,
        followerUid: user.uid,
        followerName: profile?.displayName || activeBusiness?.name || user.email || 'Member',
        currentlyFollowing,
      });
    } catch (err) {
      showToast(extractSocialErrorMessage(err));
      void loadFeed();
    }
  };

  const handleSharePost = async (post: SocialPost) => {
    const shareUrl = buildSocialShareUrl(window.location.origin, { postId: post.id });
    try {
      if (navigator.share) {
        await navigator.share({
          title: post.caption,
          text: `${post.businessName}: ${post.caption}`,
          url: shareUrl,
        });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        showToast('Link copied to clipboard.');
      }
      await incrementPostShare(post.id);
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, sharesCount: (p.sharesCount || 0) + 1 } : p)),
      );
    } catch {
      // User cancelled share sheet
    }
  };

  const handleOpenProfile = async (businessId: string) => {
    setViewingBusinessModal({ businessId });
    if (!businesses.some((b) => b.businessId === businessId)) {
      const fetched = await fetchSocialBusinessProfile(businessId);
      if (fetched) {
        setBusinesses((prev) => [fetched, ...prev.filter((b) => b.businessId !== fetched.businessId)]);
      }
    }
  };

  const handleBlockOwner = async (post: SocialPost) => {
    if (!user) return;
    try {
      await blockSocialBusinessOwner({
        blockerUid: user.uid,
        blockedOwnerUid: post.ownerId,
        blockedBusinessName: post.businessName,
      });
      setBlockedOwnerIds((prev) => new Set(prev).add(post.ownerId));
      showToast(`Hidden posts from ${post.businessName}.`);
    } catch (err) {
      showToast(extractSocialErrorMessage(err));
    }
  };

  const handleDeletePost = async () => {
    if (!confirmDeleteTarget) return;
    const id = confirmDeleteTarget.id;
    try {
      await deleteSocialPost(id);
      setPosts((prev) => prev.filter((p) => p.id !== id));
      showToast('Post deleted.');
    } catch (err) {
      showToast(extractSocialErrorMessage(err));
    } finally {
      setConfirmDeleteTarget(null);
    }
  };

  const openBusinessModalProfile = viewingBusinessModal
    ? businesses.find((b) => b.businessId === viewingBusinessModal.businessId) || null
    : null;
  const openBusinessFallbackName = viewingBusinessModal
    ? posts.find((p) => p.businessId === viewingBusinessModal.businessId)?.businessName
    : undefined;

  if (!user) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
        <Store className="w-10 h-10 text-teal-600 mx-auto" />
        <h3 className="text-base font-display font-bold text-slate-900 dark:text-white">
          Sign in to explore the Business Social Marketplace
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Browse product photos and videos, follow verified sellers, comment, save items, and publish your own catalogue.
        </p>
        <button
          type="button"
          onClick={() => navigate('/auth')}
          className="px-5 min-h-[42px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90"
        >
          {t('auth.signIn', 'Sign In')}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Visible Upload Progress & Offline Pending Queue (especially important on standalone /marketplace) */}
      {standalone && <SocialUploadBanner />}
      <OfflineSocialQueueTray />

      {toast && (
        <div className="fixed bottom-20 start-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold shadow-xl">
          {toast}
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Search, Category & Location Discovery Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                mode === 'sellers'
                  ? 'Search sellers or categories...'
                  : 'Search products, videos, captions, or sellers...'
              }
              className="w-full ps-9 pe-3 min-h-[40px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950"
            />
          </div>
          <div className="relative sm:w-44">
            <MapPin className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              placeholder="City or country"
              className="w-full ps-8 pe-3 min-h-[40px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openComposer('photo')}
              className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Photo Post</span>
            </button>
            <button
              type="button"
              onClick={() => openComposer('video')}
              className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Film className="w-3.5 h-3.5 text-teal-600" />
              <span>Video</span>
            </button>
          </div>
        </div>

        {/* Category & Following Filter Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {mode === 'feed' && (
            <>
              <button
                type="button"
                onClick={() => setFeedScope('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  feedScope === 'all'
                    ? 'bg-slate-900 dark:bg-teal-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {t('social.tabs.discover')}
              </button>
              <button
                type="button"
                onClick={() => setFeedScope('following')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  feedScope === 'following'
                    ? 'bg-slate-900 dark:bg-teal-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {t('social.followingFilter')}
              </button>
              <span className="h-4 w-px bg-slate-200 dark:bg-slate-700 shrink-0 mx-0.5" />
            </>
          )}
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
              categoryFilter === 'all'
                ? 'bg-teal-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {t('common.all')}
          </button>
          {SOCIAL_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                categoryFilter === cat
                  ? 'bg-teal-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[0, 1].map((idx) => (
            <div
              key={idx}
              className="h-64 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse"
            />
          ))}
        </div>
      ) : mode === 'sellers' ? (
        visibleSellers.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500">
            No sellers match your filters yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleSellers.map((seller) => {
              const isOwn = seller.ownerId === user.uid;
              const isFollowing = followedBusinessIds.has(seller.businessId);
              const safeLogo = isSafeHttpUrl(seller.logoUrl) ? seller.logoUrl : '';
              return (
                <div
                  key={seller.businessId}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col gap-3"
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => void handleOpenProfile(seller.businessId)}
                      className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0 flex items-center justify-center text-xs font-bold"
                    >
                      {safeLogo ? (
                        <img
                          src={safeLogo}
                          alt={seller.businessName}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        seller.businessName.slice(0, 2).toUpperCase()
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => void handleOpenProfile(seller.businessId)}
                        className="font-display font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1 text-start truncate max-w-full hover:text-teal-600"
                      >
                        <span className="truncate">{seller.businessName}</span>
                        {seller.verified && <BadgeCheck className="w-4 h-4 text-teal-600 shrink-0" />}
                      </button>
                      <div className="text-xs text-slate-500 truncate">
                        {seller.category} · {seller.location}, {seller.country}
                      </div>
                    </div>
                  </div>
                  {seller.bio && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                      {seller.bio}
                    </p>
                  )}
                  <div className="flex items-center justify-between pt-1 mt-auto border-t border-slate-100 dark:border-slate-800 text-xs">
                    <span className="text-slate-500 font-mono-tabular">
                      {seller.followerCount || 0} followers · {seller.postCount || 0} posts
                    </span>
                    {!isOwn && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleToggleFollow({
                            id: seller.businessId,
                            name: seller.businessName,
                            ownerId: seller.ownerId,
                          })
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold ${
                          isFollowing
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                            : 'bg-slate-900 dark:bg-teal-600 text-white'
                        }`}
                      >
                        {isFollowing ? (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            Following
                          </>
                        ) : (
                          <>
                            <UserPlus className="w-3.5 h-3.5" />
                            Follow
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : visiblePosts.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          {mode === 'videos' ? (
            <Film className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
          ) : mode === 'saved' ? (
            <Bookmark className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
          ) : (
            <Sparkles className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
          )}
          <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            {mode === 'videos'
              ? 'No product videos yet'
              : mode === 'saved'
                ? 'No saved posts yet'
                : 'No marketplace posts match your filters'}
          </div>
          {mode !== 'saved' && (
            <button
              type="button"
              onClick={() => openComposer(mode === 'videos' ? 'video' : 'photo')}
              className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90"
            >
              <Plus className="w-4 h-4" />
              <span>{mode === 'videos' ? 'Post First Video' : 'Publish First Post'}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className={mode === 'videos' ? 'grid grid-cols-1 lg:grid-cols-2 gap-4' : 'max-w-3xl mx-auto space-y-4'}>
            {visiblePosts.map((post) => (
              <SocialPostCard
                key={post.id}
                post={post}
                currentUid={user.uid}
                isLiked={likedPostIds.has(post.id)}
                isSaved={savedPostIds.has(post.id)}
                isFollowing={followedBusinessIds.has(post.businessId)}
                onToggleLike={(p) => void handleToggleLike(p)}
                onToggleSave={(p) => void handleToggleSave(p)}
                onToggleFollow={(p) =>
                  void handleToggleFollow({
                    id: p.businessId,
                    name: p.businessName,
                    ownerId: p.ownerId,
                  })
                }
                onOpenComments={(p) => setCommentsPost(p)}
                onSharePost={(p) => void handleSharePost(p)}
                onOpenProfile={(id) => void handleOpenProfile(id)}
                onViewProduct={(p, prod) => setViewingProductModal({ post: p, product: prod })}
                onInquireProduct={(p, prod) =>
                  setInquiryTarget({
                    post: p,
                    product: prod,
                    businessId: p.businessId,
                    recipientOwnerId: p.ownerId,
                    businessName: p.businessName,
                    currency: prod?.currency || activeBusiness?.currency || 'USD',
                  })
                }
                onReportPost={(p) => setReportTargetPost(p)}
                onBlockOwner={(p) => void handleBlockOwner(p)}
                onEditPost={(p) => {
                  setEditingPost(p);
                  setComposerOpen(true);
                }}
                onDeletePost={(p) => setConfirmDeleteTarget(p)}
                onFirstVideoPlay={(postId) => void incrementPostView(postId)}
                formatDateTime={fmtDateTime}
              />
            ))}
          </div>

          {posts.length >= feedLimit && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setFeedLimit((prev) => prev + 25)}
                className="px-5 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {t('social.loadMoreBtn')}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Composer / Edit Modal */}
      {composerOpen && activeBusiness && (
        <SocialComposerModal
          uid={user.uid}
          business={activeBusiness}
          socialProfile={ownSocialProfile}
          inventoryProducts={inventoryProducts}
          editingPost={editingPost}
          initialPostType={composerInitialType}
          onClose={() => {
            setComposerOpen(false);
            setEditingPost(null);
          }}
          onPublished={(created) => {
            setPosts((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
            showToast('Published to Marketplace.');
          }}
          onUpdated={(updated) => {
            setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
            showToast('Post updated.');
          }}
          onQueuedOffline={() => {
            showToast(t('offline.socialQueuedToast', 'Saved offline — will upload automatically when back online.'));
          }}
          onBackgroundUploadStarted={() => {
            showToast('Uploading — track progress in the Upload Manager above.');
          }}
        />
      )}

      {/* Seller Profile Modal */}
      {viewingBusinessModal && (
        <SocialBusinessProfileModal
          profile={openBusinessModalProfile}
          fallbackBusinessName={openBusinessFallbackName}
          businessId={viewingBusinessModal.businessId}
          posts={posts}
          currentUid={user.uid}
          activeBusiness={activeBusiness}
          isAdmin={isAdmin}
          isFollowing={followedBusinessIds.has(viewingBusinessModal.businessId)}
          initialEditMode={viewingBusinessModal.initialEditMode}
          onClose={() => setViewingBusinessModal(null)}
          onProfileSaved={(saved) => {
            setBusinesses((prev) => [
              saved,
              ...prev.filter((b) => b.businessId !== saved.businessId),
            ]);
            showToast('Seller profile updated.');
          }}
          onToggleFollow={(biz) => void handleToggleFollow(biz)}
          onInquireBusiness={(prof) => {
            setViewingBusinessModal(null);
            setInquiryTarget({
              businessId: prof.businessId,
              recipientOwnerId: prof.ownerId,
              businessName: prof.businessName,
              currency: prof.currency,
            });
          }}
          onViewProduct={(post, prod) => {
            setViewingBusinessModal(null);
            setViewingProductModal({ post, product: prod });
          }}
        />
      )}

      {/* Product Detail Modal */}
      {viewingProductModal && (
        <ProductDetailModal
          post={viewingProductModal.post}
          product={viewingProductModal.product}
          currentUid={user.uid}
          onClose={() => setViewingProductModal(null)}
          onOpenProfile={(id) => void handleOpenProfile(id)}
          onInquire={() => {
            const { post, product } = viewingProductModal;
            setInquiryTarget({
              post,
              product,
              businessId: post.businessId,
              recipientOwnerId: post.ownerId,
              businessName: post.businessName,
              currency: product.currency,
            });
          }}
        />
      )}

      {/* Inquiry Modal */}
      {inquiryTarget && (
        <InquiryModal
          target={inquiryTarget}
          senderUid={user.uid}
          senderName={profile?.displayName || activeBusiness?.name || user.email || 'Buyer'}
          defaultLocation={activeBusiness?.country || ''}
          onClose={() => setInquiryTarget(null)}
          onSent={() => showToast('Inquiry sent to seller.')}
        />
      )}

      {/* Comments Drawer */}
      {commentsPost && (
        <CommentsDrawer
          post={commentsPost}
          currentUid={user.uid}
          authorName={profile?.displayName || activeBusiness?.name || user.email || 'Member'}
          authorBusinessName={activeBusiness?.name}
          onClose={() => setCommentsPost(null)}
          onCommentCountDelta={(postId, delta) => {
            setPosts((prev) =>
              prev.map((p) =>
                p.id === postId
                  ? { ...p, commentsCount: Math.max(0, (p.commentsCount || 0) + delta) }
                  : p,
              ),
            );
          }}
          formatDateTime={fmtDateTime}
        />
      )}

      {/* Report Modal */}
      {reportTargetPost && (
        <ReportModal
          post={reportTargetPost}
          reporterUid={user.uid}
          reporterName={profile?.displayName || activeBusiness?.name || user.email || 'Member'}
          onClose={() => setReportTargetPost(null)}
          onSubmitted={() => showToast('Report submitted for review.')}
        />
      )}

      {/* Delete Confirm */}
      <ConfirmDialog
        open={Boolean(confirmDeleteTarget)}
        title="Delete post?"
        description="This removes your post from the Marketplace feed."
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={() => void handleDeletePost()}
        onCancel={() => setConfirmDeleteTarget(null)}
      />
    </div>
  );
}
