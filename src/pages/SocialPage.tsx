import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  Bell,
  Bookmark,
  Building2,
  Check,
  CheckCircle2,
  Compass,
  Film,
  Flame,
  Inbox,
  MapPin,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useOffline } from '../contexts/OfflineContext';
import { useSocialUpload } from '../contexts/SocialUploadContext';
import { isLikelyNetworkFailure } from '../../shared/offlineSyncEngine';
import {
  buildSocialShareUrl,
  extractTrendingProducts,
  filterSocialBusinesses,
  filterSocialPosts,
  isStatusActive,
  SOCIAL_CATEGORIES,
  type TrendingProductEntry,
} from '../../shared/nexoraSocialEngine';
import {
  blockSocialBusinessOwner,
  deleteSocialNotification,
  deleteSocialPost,
  extractSocialErrorMessage,
  fetchMySocialInquiries,
  fetchSocialBusinessProfile,
  fetchSocialBusinessProfiles,
  fetchSocialPostById,
  fetchSocialPostsFeed,
  fetchSocialStatuses,
  fetchUserSocialBlocks,
  fetchUserSocialEngagement,
  incrementPostShare,
  incrementPostView,
  markAllSocialNotificationsRead,
  markSocialNotificationRead,
  subscribeSocialNotifications,
  toggleSocialFollow,
  toggleSocialLike,
  toggleSocialSave,
  unblockSocialBusinessOwner,
  updateSocialInquiryStatus,
} from '../services/nexoraSocialService';
import type {
  SocialBlock,
  SocialBusinessProfile,
  SocialInquiry,
  SocialInquiryStatus,
  SocialNotification,
  SocialPost,
  SocialProductItem,
  SocialStatus,
} from '../types/domain';
import { SocialStatusBar } from '../components/social/SocialStatusBar';
import { SocialPostCard } from '../components/social/SocialPostCard';
import { SocialComposerModal } from '../components/social/SocialComposerModal';
import {
  StatusComposerModal,
  StatusHistoryModal,
  StatusViewerModal,
} from '../components/social/SocialStatusModals';
import {
  CommentsDrawer,
  InquiryModal,
  ProductDetailModal,
  ReportModal,
} from '../components/social/SocialProductInquiryModals';
import { SocialBusinessProfileModal } from '../components/social/SocialBusinessProfileModal';
import {
  SocialDiscoveryPanel,
  SocialInquiriesPanel,
} from '../components/social/SocialDiscoveryPanel';
import { OfflineSocialQueueTray } from '../components/social/OfflineSocialQueueTray';
import { getModuleTheme } from '../lib/moduleTheme';
import { ModuleHeader } from '../components/ui/ModuleChrome';

type SocialFeedTab = 'discover' | 'following' | 'videos' | 'trending' | 'saved' | 'inquiries';

interface CachedSocialFeedPayload {
  cachedAtIso: string;
  posts: SocialPost[];
  statuses: SocialStatus[];
  businesses: SocialBusinessProfile[];
  likedPostIds: string[];
  savedPostIds: string[];
  followedBusinessIds: string[];
  blocks: SocialBlock[];
  inquiries: {
    incoming: SocialInquiry[];
    outgoing: SocialInquiry[];
  };
}

export function SocialPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, profile, activeBusiness, products: inventoryProducts, isAdmin, fmtDateTime, isOnline } =
    useAuth();
  const { queue } = useOffline();
  const { lastPublishedPost, clearLastPublishedPost } = useSocialUpload();
  const socialTheme = getModuleTheme('social');

  const [activeTab, setActiveTab] = useState<SocialFeedTab>('discover');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [locationFilter, setLocationFilter] = useState('');
  const [feedLimit, setFeedLimit] = useState(30);

  const [loading, setLoading] = useState(true);
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [statuses, setStatuses] = useState<SocialStatus[]>([]);
  const [businesses, setBusinesses] = useState<SocialBusinessProfile[]>([]);
  const [likedPostIds, setLikedPostIds] = useState<Set<string>>(new Set());
  const [savedPostIds, setSavedPostIds] = useState<Set<string>>(new Set());
  const [followedBusinessIds, setFollowedBusinessIds] = useState<Set<string>>(new Set());
  const [blocks, setBlocks] = useState<SocialBlock[]>([]);
  const [inquiries, setInquiries] = useState<{
    incoming: SocialInquiry[];
    outgoing: SocialInquiry[];
  }>({ incoming: [], outgoing: [] });

  // Modals & Drawers
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingPost, setEditingPost] = useState<SocialPost | null>(null);
  const [statusComposerOpen, setStatusComposerOpen] = useState(false);
  const [statusHistoryOpen, setStatusHistoryOpen] = useState(false);
  const [viewingStatus, setViewingStatus] = useState<SocialStatus | null>(null);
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
  const [commentsPost, setCommentsPost] = useState<SocialPost | null>(null);
  const [reportTargetPost, setReportTargetPost] = useState<SocialPost | null>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<SocialPost | null>(null);

  const [toast, setToast] = useState('');
  const [errorBanner, setErrorBanner] = useState('');
  const [usingCachedFeed, setUsingCachedFeed] = useState(false);
  const [feedCachedAtIso, setFeedCachedAtIso] = useState<string | null>(null);
  const [socialNotifications, setSocialNotifications] = useState<SocialNotification[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);

  useEffect(() => {
    if (!user?.uid) {
      setSocialNotifications([]);
      return;
    }
    const unsub = subscribeSocialNotifications(user.uid, setSocialNotifications);
    return () => unsub();
  }, [user?.uid]);

  const unreadNotifCount = socialNotifications.filter((n) => !n.isRead).length;

  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast('');
      toastTimerRef.current = null;
    }, 3500);
  }, []);

  const socialCacheKey =
    user?.uid && activeBusiness?.id
      ? `nexora_social_cache_v1_${user.uid}_${activeBusiness.id}`
      : '';

  const readCachedSocialFeed = useCallback((): CachedSocialFeedPayload | null => {
    if (!socialCacheKey || typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem(socialCacheKey);
      if (!raw) return null;
      return JSON.parse(raw) as CachedSocialFeedPayload;
    } catch {
      return null;
    }
  }, [socialCacheKey]);

  const applyCachedSocialFeed = useCallback((cached: CachedSocialFeedPayload) => {
    setPosts(cached.posts || []);
    setStatuses(cached.statuses || []);
    setBusinesses(cached.businesses || []);
    setLikedPostIds(new Set(cached.likedPostIds || []));
    setSavedPostIds(new Set(cached.savedPostIds || []));
    setFollowedBusinessIds(new Set(cached.followedBusinessIds || []));
    setBlocks(cached.blocks || []);
    setInquiries(cached.inquiries || { incoming: [], outgoing: [] });
    setUsingCachedFeed(true);
    setFeedCachedAtIso(cached.cachedAtIso || null);
  }, []);

  const loadSocialWorkspace = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setErrorBanner('');

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const cached = readCachedSocialFeed();
      if (cached) {
        applyCachedSocialFeed(cached);
      } else {
        setUsingCachedFeed(true);
      }
      setLoading(false);
      return;
    }

    try {
      const [
        engagement,
        feedPosts,
        activeStatuses,
        bizProfiles,
        blockList,
        myInquiries,
      ] = await Promise.all([
        fetchUserSocialEngagement(user.uid),
        fetchSocialPostsFeed({ uid: user.uid, limitCount: feedLimit }),
        fetchSocialStatuses({ uid: user.uid, limitCount: 50 }),
        fetchSocialBusinessProfiles(80),
        fetchUserSocialBlocks(user.uid),
        fetchMySocialInquiries(user.uid),
      ]);

      // Honor URL deep link ?post=<postId> if post wasn't in initial batch
      const sharedPostId = searchParams.get('post');
      let mergedPosts = feedPosts;
      if (sharedPostId && !feedPosts.some((p) => p.id === sharedPostId)) {
        const directPost = await fetchSocialPostById(sharedPostId);
        if (directPost) {
          mergedPosts = [directPost, ...feedPosts];
        }
      }

      setLikedPostIds(engagement.likedPostIds);
      setSavedPostIds(engagement.savedPostIds);
      setFollowedBusinessIds(engagement.followedBusinessIds);
      setPosts(mergedPosts);
      setStatuses(activeStatuses);
      setBusinesses(bizProfiles);
      setBlocks(blockList);
      setInquiries(myInquiries);
      setUsingCachedFeed(false);
      const nowIso = new Date().toISOString();
      setFeedCachedAtIso(nowIso);

      if (socialCacheKey && typeof window !== 'undefined') {
        try {
          const cachePayload: CachedSocialFeedPayload = {
            cachedAtIso: nowIso,
            posts: mergedPosts.slice(0, 25),
            statuses: activeStatuses.slice(0, 25),
            businesses: bizProfiles.slice(0, 40),
            likedPostIds: Array.from(engagement.likedPostIds),
            savedPostIds: Array.from(engagement.savedPostIds),
            followedBusinessIds: Array.from(engagement.followedBusinessIds),
            blocks: blockList,
            inquiries: {
              incoming: myInquiries.incoming.slice(0, 20),
              outgoing: myInquiries.outgoing.slice(0, 20),
            },
          };
          window.localStorage.setItem(socialCacheKey, JSON.stringify(cachePayload));
        } catch {
          // Ignore quota error for social feed cache
        }
      }
    } catch (err) {
      const cached = readCachedSocialFeed();
      if (cached && isLikelyNetworkFailure(err)) {
        applyCachedSocialFeed(cached);
      } else {
        setErrorBanner(extractSocialErrorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  }, [user, feedLimit, searchParams, socialCacheKey, readCachedSocialFeed, applyCachedSocialFeed]);

  useEffect(() => {
    void loadSocialWorkspace();
  }, [loadSocialWorkspace, isOnline]);

  // Reload feed when queued offline social posts finish uploading while page is open
  const queuedSocialCount = useMemo(
    () => queue.filter((q) => q.module === 'social').length,
    [queue],
  );
  useEffect(() => {
    if (isOnline && queuedSocialCount === 0 && usingCachedFeed) {
      void loadSocialWorkspace();
    }
  }, [isOnline, queuedSocialCount, usingCachedFeed, loadSocialWorkspace]);

  // Inject posts completed by background SocialUploadContext immediately without duplicate entries
  useEffect(() => {
    if (!lastPublishedPost) return;
    setPosts((prev) => {
      const withoutDup = prev.filter((p) => p.id !== lastPublishedPost.id);
      return [lastPublishedPost, ...withoutDup];
    });
    showToast('Published to NEXORA SOCIAL.');
    clearLastPublishedPost();
  }, [lastPublishedPost, clearLastPublishedPost, showToast]);

  // Honor ?biz=<businessId> query parameter once profiles are loaded
  useEffect(() => {
    const bizParam = searchParams.get('biz');
    if (bizParam && !viewingBusinessModal) {
      setViewingBusinessModal({ businessId: bizParam, initialEditMode: false });
    }
  }, [searchParams]);

  const blockedOwnerIds = useMemo(
    () => new Set(blocks.map((b) => b.blockedOwnerUid)),
    [blocks],
  );

  const businessProfileById = useMemo(() => {
    const map = new Map<string, SocialBusinessProfile>();
    for (const b of businesses) map.set(b.businessId, b);
    return map;
  }, [businesses]);

  const ownSocialProfile = activeBusiness
    ? businessProfileById.get(activeBusiness.id) || null
    : null;

  const visibleStatuses = useMemo(() => {
    return statuses.filter((st) => {
      if (!isStatusActive(st)) return false;
      if (blockedOwnerIds.has(st.ownerId)) return false;
      const isMine = Boolean(user && st.ownerId === user.uid);
      if (st.privacy === 'followers' && !isMine && !followedBusinessIds.has(st.businessId)) {
        return false;
      }
      return true;
    });
  }, [statuses, blockedOwnerIds, user, followedBusinessIds]);

  const filteredPosts = useMemo(() => {
    const mode =
      activeTab === 'following' || activeTab === 'saved' || activeTab === 'videos'
        ? activeTab
        : 'discover';
    return filterSocialPosts(posts, {
      feedTab: mode,
      searchQuery,
      category: selectedCategory,
      locationFilter,
      followedBusinessIds,
      savedPostIds,
      blockedOwnerIds,
      currentUid: user?.uid,
    });
  }, [
    posts,
    activeTab,
    searchQuery,
    selectedCategory,
    locationFilter,
    followedBusinessIds,
    savedPostIds,
    blockedOwnerIds,
    user?.uid,
  ]);

  const filteredBusinesses = useMemo(
    () =>
      filterSocialBusinesses(
        businesses,
        searchQuery,
        selectedCategory,
        locationFilter,
        blockedOwnerIds,
      ),
    [businesses, searchQuery, selectedCategory, locationFilter, blockedOwnerIds],
  );

  const trendingProducts = useMemo(
    () => extractTrendingProducts(filteredPosts, blockedOwnerIds, Date.now(), 12),
    [filteredPosts, blockedOwnerIds],
  );

  const postById = useMemo(() => {
    const map = new Map<string, SocialPost>();
    for (const p of posts) map.set(p.id, p);
    return map;
  }, [posts]);

  const handleToggleLike = async (post: SocialPost) => {
    if (!user) return;
    const currentlyLiked = likedPostIds.has(post.id);
    // Optimistic update backed immediately by Firestore atomic batch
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
        actorName: profile?.displayName || activeBusiness?.name || 'Member',
        businessId: post.businessId,
        postPreview: post.caption,
      });
    } catch (err) {
      setErrorBanner(extractSocialErrorMessage(err));
      void loadSocialWorkspace();
    }
  };

  const handleToggleSave = async (post: SocialPost) => {
    if (!user) return;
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
      setErrorBanner(extractSocialErrorMessage(err));
      void loadSocialWorkspace();
    }
  };

  const handleToggleFollow = async (target: {
    id: string;
    name: string;
    ownerId: string;
  }) => {
    if (!user || !profile) return;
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
        followerName: profile.displayName || 'Member',
        currentlyFollowing,
      });
    } catch (err) {
      setErrorBanner(extractSocialErrorMessage(err));
      void loadSocialWorkspace();
    }
  };

  const handleSharePost = async (post: SocialPost) => {
    const shareUrl = buildSocialShareUrl(window.location.origin, { postId: post.id });
    try {
      if (navigator.share) {
        await navigator.share({
          title: post.businessName,
          text: post.caption,
          url: shareUrl,
        });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
      }
      showToast(t('social.shareCopied'));
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, sharesCount: (p.sharesCount || 0) + 1 } : p)),
      );
      await incrementPostShare(post.id);
    } catch {
      // User cancelled native share or clipboard unavailable
    }
  };

  const handleBlockOwner = async (post: SocialPost) => {
    if (!user) return;
    try {
      const record = await blockSocialBusinessOwner({
        blockerUid: user.uid,
        blockedOwnerUid: post.ownerId,
        blockedBusinessName: post.businessName,
      });
      setBlocks((prev) => [...prev, record]);
      showToast(`Blocked ${post.businessName}`);
    } catch (err) {
      setErrorBanner(extractSocialErrorMessage(err));
    }
  };

  const handleUnblockOwner = async (blockedOwnerUid: string) => {
    if (!user) return;
    try {
      await unblockSocialBusinessOwner(user.uid, blockedOwnerUid);
      setBlocks((prev) => prev.filter((b) => b.blockedOwnerUid !== blockedOwnerUid));
    } catch (err) {
      setErrorBanner(extractSocialErrorMessage(err));
    }
  };

  const handleConfirmDeletePost = async () => {
    if (!confirmDeleteTarget) return;
    try {
      await deleteSocialPost(confirmDeleteTarget.id);
      setPosts((prev) => prev.filter((p) => p.id !== confirmDeleteTarget.id));
      setConfirmDeleteTarget(null);
      showToast('Post deleted.');
    } catch (err) {
      setErrorBanner(extractSocialErrorMessage(err));
    }
  };

  const handleOpenProfile = async (businessId: string, initialEditMode = false) => {
    if (!businessProfileById.has(businessId)) {
      try {
        const fetched = await fetchSocialBusinessProfile(businessId, true);
        if (fetched) {
          setBusinesses((prev) => [fetched, ...prev.filter((b) => b.businessId !== businessId)]);
        }
      } catch {
        // Fallback smoothly to modal using post metadata
      }
    }
    setViewingBusinessModal({ businessId, initialEditMode });
  };

  const handleTrendingProductSelect = (entry: TrendingProductEntry) => {
    const parentPost = postById.get(entry.postId);
    if (parentPost) {
      setViewingProductModal({ post: parentPost, product: entry.product });
    }
  };

  const handleUpdateInquiryStatus = async (inquiryId: string, status: SocialInquiryStatus) => {
    try {
      await updateSocialInquiryStatus(inquiryId, status);
      setInquiries((prev) => ({
        incoming: prev.incoming.map((i) => (i.id === inquiryId ? { ...i, status } : i)),
        outgoing: prev.outgoing.map((i) => (i.id === inquiryId ? { ...i, status } : i)),
      }));
    } catch (err) {
      setErrorBanner(extractSocialErrorMessage(err));
    }
  };

  const openBusinessModalProfile = viewingBusinessModal
    ? businessProfileById.get(viewingBusinessModal.businessId) || null
    : null;
  const openBusinessFallbackName = viewingBusinessModal
    ? posts.find((p) => p.businessId === viewingBusinessModal.businessId)?.businessName
    : undefined;

  const pendingIncomingCount = inquiries.incoming.filter((i) => i.status === 'pending').length;

  const tabs: Array<{
    id: SocialFeedTab;
    label: string;
    icon: typeof Compass;
    badge?: number;
  }> = [
    { id: 'discover', label: t('social.tabs.discover'), icon: Compass },
    { id: 'following', label: t('social.tabs.following'), icon: Users },
    { id: 'videos', label: t('social.tabs.videos'), icon: Film },
    { id: 'trending', label: t('social.tabs.trending'), icon: Flame },
    { id: 'saved', label: t('social.tabs.saved'), icon: Bookmark },
    {
      id: 'inquiries',
      label: t('social.tabs.inquiries'),
      icon: Inbox,
      badge: pendingIncomingCount > 0 ? pendingIncomingCount : undefined,
    },
  ];

  if (!user || !activeBusiness) return null;

  return (
    <div className="space-y-4 max-w-7xl mx-auto">
      {/* Module Header & Primary Commerce CTAs */}
      <ModuleHeader
        module="social"
        icon={Sparkles}
        title={t('social.brand')}
        subtitle={t('social.tagline')}
        actions={
          <>
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className={`inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${socialTheme.primaryBtn}`}
            >
              <Plus className="w-4 h-4" />
              <span>{t('social.publishBtn')}</span>
            </button>

            <button
              type="button"
              onClick={() => setStatusComposerOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap ${socialTheme.softBtn}`}
            >
              <Plus className="w-4 h-4" />
              <span>{t('social.addStatusBtn')}</span>
            </button>

            <button
              type="button"
              onClick={() => setNotifOpen((prev) => !prev)}
              aria-label={t('social.notifications.title')}
              className="relative inline-flex items-center justify-center w-[42px] h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifCount > 0 && (
                <span className="absolute -top-1 -end-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleOpenProfile(activeBusiness.id, true)}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Building2 className="w-4 h-4 text-[#079B87] dark:text-teal-400" />
              <span>{t('social.editProfileBtn')}</span>
            </button>
          </>
        }
      />

      {notifOpen && (
        <div
          role="region"
          aria-label={t('social.notifications.title')}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-lg p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#079B87]" />
              <h2 className="text-sm font-display font-bold text-slate-900 dark:text-slate-100">
                {t('social.notifications.title')}
              </h2>
              {unreadNotifCount > 0 && (
                <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  ({unreadNotifCount})
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {unreadNotifCount > 0 && (
                <button
                  type="button"
                  onClick={() => void markAllSocialNotificationsRead(socialNotifications)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Check className="w-3 h-3" />
                  <span>{t('social.notifications.markAllRead')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setNotifOpen(false)}
                aria-label={t('common.close')}
                className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {socialNotifications.length === 0 ? (
            <div className="py-5 text-center text-xs text-slate-500 dark:text-slate-400">
              {t('social.notifications.empty')}
            </div>
          ) : (
            <ul className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {socialNotifications.map((n) => (
                <li key={n.id} className="flex items-start gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (!n.isRead) void markSocialNotificationRead(n.id);
                      if (n.type === 'connect_request') {
                        setNotifOpen(false);
                        navigate('/messages?tab=invites&from=social');
                      } else if (n.type === 'connect_accepted') {
                        setNotifOpen(false);
                        navigate(
                          n.actorUid
                            ? `/messages?dm=${encodeURIComponent(n.actorUid)}&from=social`
                            : '/messages?from=social',
                        );
                      } else if (n.businessId && n.type === 'follow') {
                        setNotifOpen(false);
                        void handleOpenProfile(n.businessId);
                      } else if (n.postId) {
                        const targetPost = postById.get(n.postId);
                        if (targetPost) {
                          setNotifOpen(false);
                          setCommentsPost(targetPost);
                        } else if (n.businessId) {
                          setNotifOpen(false);
                          void handleOpenProfile(n.businessId);
                        }
                      } else if (n.businessId) {
                        setNotifOpen(false);
                        void handleOpenProfile(n.businessId);
                      }
                    }}
                    className={`flex-1 min-w-0 text-start px-3 py-2.5 rounded-lg flex items-start gap-2.5 transition-colors ${
                      n.isRead
                        ? 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        : 'bg-teal-50/60 dark:bg-teal-950/25 hover:bg-teal-50 dark:hover:bg-teal-950/40'
                    }`}
                  >
                    <span
                      className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                        n.isRead ? 'bg-slate-300 dark:bg-slate-700' : 'bg-[#079B87]'
                      }`}
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-xs text-slate-800 dark:text-slate-100">
                        <span className="font-semibold">{n.actorName}</span>{' '}
                        <span className="text-slate-600 dark:text-slate-300">
                          {t(`social.notifications.types.${n.type}`)}
                        </span>
                      </div>
                      {n.preview && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {n.preview}
                        </div>
                      )}
                      <div className="text-[10px] text-slate-400 font-mono-tabular">
                        {fmtDateTime(n.createdAtIso || n.createdAt)}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteSocialNotification(n.id)}
                    aria-label={t('common.delete')}
                    className="p-2 mt-1.5 text-slate-400 hover:text-rose-600 rounded-lg shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Inline Notifications & Error Feedback */}
      {toast && (
        <div
          role="status"
          className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs font-medium text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {toast}
          </span>
          <button type="button" onClick={() => setToast('')} className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {errorBanner}
          </span>
          <button type="button" onClick={() => setErrorBanner('')} className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Confirm Post Deletion Banner */}
      {confirmDeleteTarget && (
        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-800 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Delete "{confirmDeleteTarget.caption.slice(0, 60)}"?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDeleteTarget(null)}
              className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmDeletePost()}
              className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-rose-600 text-white text-xs font-semibold"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t('social.deleteBtn')}
            </button>
          </div>
        </div>
      )}

      {/* Cached Social Feed Banner when Offline */}
      {usingCachedFeed && (
        <div
          role="status"
          className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>{t('offline.socialCachedFeedBanner')}</span>
          </span>
          {feedCachedAtIso && (
            <span className="font-mono-tabular text-[11px]">
              {t('offline.cachedAsOf', { time: fmtDateTime(feedCachedAtIso) })}
            </span>
          )}
        </div>
      )}

      {/* Queued Offline Social Posts & Statuses Tray */}
      <OfflineSocialQueueTray />

      {/* Business Status Strip */}
      <SocialStatusBar
        statuses={visibleStatuses}
        currentBusinessId={activeBusiness.id}
        onAddStatus={() => setStatusComposerOpen(true)}
        onViewStatus={(st) => setViewingStatus(st)}
        onOpenHistory={() => setStatusHistoryOpen(true)}
      />

      {/* Search, Category & Location Filters + Navigation Tabs */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="md:col-span-6 relative">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('social.searchPlaceholder')}
              className="w-full ps-9 pe-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="md:col-span-3">
            <select
              aria-label={t('social.composer.categoryLabel')}
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-xs font-medium"
            >
              <option value="all">{t('social.allCategories')}</option>
              {SOCIAL_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 relative">
            <MapPin className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              placeholder={t('social.filterLocationPlaceholder')}
              className="w-full ps-9 pe-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
        </div>

        {/* Feed Mode Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 pt-1 border-t border-slate-100 dark:border-slate-800">
          {tabs.map((tb) => {
            const Icon = tb.icon;
            const active = activeTab === tb.id;
            return (
              <button
                key={tb.id}
                type="button"
                onClick={() => setActiveTab(tb.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? socialTheme.activeTab
                    : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tb.label}</span>
                {typeof tb.badge === 'number' && (
                  <span className="ms-1 px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-semibold font-mono-tabular">
                    {tb.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Main 2-Column Responsive Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 xl:col-span-8 space-y-4 min-w-0">
          {activeTab === 'inquiries' ? (
            <SocialInquiriesPanel
              incoming={inquiries.incoming}
              outgoing={inquiries.outgoing}
              onUpdateStatus={(id, status) => void handleUpdateInquiryStatus(id, status)}
              formatDateTime={fmtDateTime}
            />
          ) : activeTab === 'trending' ? (
            <SocialDiscoveryPanel
              trendingProducts={trendingProducts}
              businesses={filteredBusinesses}
              blockedRecords={blocks}
              onOpenBusiness={(id) => void handleOpenProfile(id)}
              onSelectTrendingProduct={handleTrendingProductSelect}
              onUnblockOwner={(uid) => void handleUnblockOwner(uid)}
            />
          ) : loading ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500">
              {t('social.loadingFeed')}
            </div>
          ) : filteredPosts.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
              <Sparkles className="w-7 h-7 text-[#0EA5E9] dark:text-sky-400 mx-auto" />
              <div className="text-base font-display font-bold text-[#101B35] dark:text-slate-100">
                {t('social.emptyFeedTitle')}
              </div>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {t('social.emptyFeedBody')}
              </p>
              <button
                type="button"
                onClick={() => setComposerOpen(true)}
                className={`inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl text-xs font-semibold transition-colors ${socialTheme.primaryBtn}`}
              >
                <Plus className="w-4 h-4" />
                {t('social.publishBtn')}
              </button>
            </div>
          ) : (
            <>
              <div className="space-y-4">
                {filteredPosts.map((post) => (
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
                        currency: prod?.currency || activeBusiness.currency,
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
            </>
          )}
        </div>

        {/* Sticky Desktop Discovery Rail */}
        <aside className="hidden lg:block lg:col-span-5 xl:col-span-4 sticky top-20">
          <SocialDiscoveryPanel
            trendingProducts={trendingProducts}
            businesses={filteredBusinesses}
            blockedRecords={blocks}
            onOpenBusiness={(id) => void handleOpenProfile(id)}
            onSelectTrendingProduct={handleTrendingProductSelect}
            onUnblockOwner={(uid) => void handleUnblockOwner(uid)}
          />
        </aside>
      </div>

      {/* Modals */}
      {composerOpen && (
        <SocialComposerModal
          uid={user.uid}
          business={activeBusiness}
          socialProfile={ownSocialProfile}
          inventoryProducts={inventoryProducts}
          editingPost={editingPost}
          onClose={() => {
            setComposerOpen(false);
            setEditingPost(null);
          }}
          onPublished={(created) => {
            setPosts((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
            showToast('Published to NEXORA SOCIAL.');
          }}
          onUpdated={(updated) => {
            setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
            showToast('Post updated.');
          }}
          onQueuedOffline={() => {
            showToast(t('offline.socialQueuedToast'));
          }}
          onBackgroundUploadStarted={() => {
            showToast('Uploading in background — you can continue using NEXORA MAX.');
          }}
        />
      )}

      {statusComposerOpen && (
        <StatusComposerModal
          uid={user.uid}
          business={activeBusiness}
          socialProfile={ownSocialProfile}
          onClose={() => setStatusComposerOpen(false)}
          onCreated={(created) => {
            setStatuses((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
            showToast('Business status published.');
          }}
          onQueuedOffline={() => {
            showToast(t('offline.socialStatusQueuedToast'));
          }}
        />
      )}

      {statusHistoryOpen && (
        <StatusHistoryModal
          uid={user.uid}
          onClose={() => setStatusHistoryOpen(false)}
          onViewStatus={(st) => setViewingStatus(st)}
          onDeleted={(statusId) => {
            setStatuses((prev) => prev.filter((s) => s.id !== statusId));
            showToast('Status deleted.');
          }}
          formatDateTime={fmtDateTime}
        />
      )}

      {viewingStatus && (
        <StatusViewerModal
          status={viewingStatus}
          currentUid={user.uid}
          onClose={() => setViewingStatus(null)}
          onDeleted={(statusId) => {
            setStatuses((prev) => prev.filter((s) => s.id !== statusId));
            showToast('Status deleted.');
          }}
          onViewedRecorded={(statusId) => {
            setStatuses((prev) =>
              prev.map((s) =>
                s.id === statusId ? { ...s, viewsCount: (s.viewsCount || 0) + 1 } : s,
              ),
            );
          }}
          onOpenProfile={(id) => void handleOpenProfile(id)}
          formatDateTime={fmtDateTime}
        />
      )}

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
          onClose={() => {
            setViewingBusinessModal(null);
            if (searchParams.get('biz')) {
              const next = new URLSearchParams(searchParams);
              next.delete('biz');
              setSearchParams(next, { replace: true });
            }
          }}
          onProfileSaved={(saved) => {
            setBusinesses((prev) => [
              saved,
              ...prev.filter((b) => b.businessId !== saved.businessId),
            ]);
            showToast('Social business profile updated.');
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

      {inquiryTarget && (
        <InquiryModal
          target={inquiryTarget}
          senderUid={user.uid}
          senderName={profile?.displayName || activeBusiness.name}
          defaultLocation={activeBusiness.country}
          onClose={() => setInquiryTarget(null)}
          onSent={(inq) => {
            setInquiries((prev) => ({
              ...prev,
              outgoing: [inq, ...prev.outgoing],
            }));
          }}
        />
      )}

      {commentsPost && (
        <CommentsDrawer
          post={commentsPost}
          currentUid={user.uid}
          authorName={profile?.displayName || activeBusiness.name}
          authorBusinessName={activeBusiness.name}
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

      {reportTargetPost && (
        <ReportModal
          post={reportTargetPost}
          reporterUid={user.uid}
          reporterName={profile?.displayName || activeBusiness.name}
          onClose={() => setReportTargetPost(null)}
          onSubmitted={() => showToast(t('social.moderation.reportSent'))}
        />
      )}
    </div>
  );
}
