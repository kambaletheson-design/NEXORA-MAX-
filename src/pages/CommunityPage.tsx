import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Bell,
  Bot,
  Clock,
  Flame,
  Globe,
  Handshake,
  HelpCircle,
  MessageSquare,
  Plus,
  Search,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useAiAvailability } from '../lib/aiConfig';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  COMMUNITY_CATEGORIES,
  GLOBAL_COUNTRIES,
  type CommunityBlock,
  type CommunityCategory,
  type CommunityComment,
  type CommunityConversation,
  type CommunityFollow,
  type CommunityGroup,
  type CommunityGroupMember,
  type CommunityLike,
  type CommunityNotification,
  type CommunityPost,
  type CommunityPostType,
  type CommunityProfile,
  type CommunityReport,
  type CommunityReportReason,
  type CommunityReportStatus,
  type CommunitySuspension,
} from '../types/domain';
import {
  adminDeleteGroup,
  adminSuspendUser,
  adminUnsuspendUser,
  adminUpdateReportStatus,
  blockCommunityUser,
  checkIsAdminUser,
  createCommunityComment,
  createCommunityGroup,
  createCommunityPost,
  deleteCommunityComment,
  deleteCommunityPost,
  extractCommunityErrorMessage,
  followBusinessOwner,
  getOrCreateConversation,
  markAllNotificationsRead,
  markNotificationRead,
  markQaBestAnswer,
  sendPrivateMessage,
  shareCommunityPost,
  submitContentReport,
  toggleCommunityPostLike,
  toggleGroupMembership,
  unblockCommunityUser,
  unfollowBusinessOwner,
  updateCommunityPost,
  upsertCommunityProfile,
} from '../services/communityService';
import { CommunityPostCard } from '../components/community/CommunityPostCard';
import { CommunityGroupsTab } from '../components/community/CommunityGroupsTab';
import { CommunityNetworkTab } from '../components/community/CommunityNetworkTab';
import { CommunityMessagesTab } from '../components/community/CommunityMessagesTab';
import { CommunityNotificationsTab } from '../components/community/CommunityNotificationsTab';
import { CommunityAiTab } from '../components/community/CommunityAiTab';
import { CommunityModerationTab } from '../components/community/CommunityModerationTab';
import { CommunityProfileModal } from '../components/community/CommunityProfileModal';
import { PostComposerModal, ReportContentModal } from '../components/community/CommunityModals';
import { getModuleTheme } from '../lib/moduleTheme';
import { ModuleHeader } from '../components/ui/ModuleChrome';

type CommunityTab =
  | 'feed'
  | 'qa'
  | 'partnerships'
  | 'groups'
  | 'network'
  | 'messages'
  | 'notifications'
  | 'ai'
  | 'moderation';

function tsMillis(val: unknown): number {
  return (val as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
}

export function CommunityPage() {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, emailVerified, profile, activeBusiness, language, fmtDateTime } = useAuth();
  const aiStatus = useAiAvailability();
  const socialTheme = getModuleTheme('social');

  const initialTabParam = searchParams.get('tab') as CommunityTab | null;
  const [activeTab, setActiveTab] = useState<CommunityTab>(initialTabParam || 'feed');
  const [feedSort, setFeedSort] = useState<'newest' | 'trending'>('newest');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'All' | CommunityCategory>('All');
  const [selectedCountry, setSelectedCountry] = useState<string>('ALL');
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);

  const [isAdmin, setIsAdmin] = useState(false);
  const [postsLoaded, setPostsLoaded] = useState(false);
  const [profiles, setProfiles] = useState<CommunityProfile[]>([]);
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [likes, setLikes] = useState<CommunityLike[]>([]);
  const [comments, setComments] = useState<CommunityComment[]>([]);
  const [groups, setGroups] = useState<CommunityGroup[]>([]);
  const [groupMembers, setGroupMembers] = useState<CommunityGroupMember[]>([]);
  const [follows, setFollows] = useState<CommunityFollow[]>([]);
  const [conversations, setConversations] = useState<CommunityConversation[]>([]);
  const [notifications, setNotifications] = useState<CommunityNotification[]>([]);
  const [blocks, setBlocks] = useState<CommunityBlock[]>([]);
  const [reports, setReports] = useState<CommunityReport[]>([]);
  const [suspensions, setSuspensions] = useState<CommunitySuspension[]>([]);
  const [mySuspension, setMySuspension] = useState<CommunitySuspension | null>(null);

  const [viewingProfileUid, setViewingProfileUid] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingPost, setEditingPost] = useState<CommunityPost | null>(null);
  const [composerDraft, setComposerDraft] = useState<{
    title?: string;
    content?: string;
    postType?: CommunityPostType;
    category?: CommunityCategory;
  } | null>(null);
  const [reportTarget, setReportTarget] = useState<{
    targetType: 'post' | 'comment' | 'user';
    targetId: string;
    targetAuthorUid?: string;
    targetPreview: string;
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<
    | { kind: 'post'; post: CommunityPost }
    | { kind: 'comment'; comment: CommunityComment; post: CommunityPost }
    | null
  >(null);
  const [toast, setToast] = useState('');
  const [errorBanner, setErrorBanner] = useState('');
  const lastPostTimestampRef = useRef<number>(0);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast('');
      toastTimerRef.current = null;
    }, 3500);
  };

  const runSafe = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setErrorBanner('');
    try {
      return await fn();
    } catch (err) {
      setErrorBanner(extractCommunityErrorMessage(err, t('common.errorOccurred')));
      return undefined;
    }
  };

  // Sync tab query param cleanly
  useEffect(() => {
    const tabParam = searchParams.get('tab') as CommunityTab | null;
    if (tabParam === 'ai' && aiStatus === 'unavailable') {
      setActiveTab('feed');
      setSearchParams({ tab: 'feed' }, { replace: true });
      return;
    }
    if (tabParam && tabParam !== activeTab) {
      setActiveTab(tabParam);
    }
  }, [searchParams, aiStatus]);

  useEffect(() => {
    if (aiStatus === 'unavailable' && activeTab === 'ai') {
      setActiveTab('feed');
      setSearchParams({ tab: 'feed' }, { replace: true });
    }
  }, [aiStatus, activeTab, setSearchParams]);

  const switchTab = (tab: CommunityTab) => {
    if (tab === 'ai' && aiStatus !== 'available') {
      setActiveTab('feed');
      setSearchParams({ tab: 'feed' });
      return;
    }
    setActiveTab(tab);
    setSearchParams({ tab });
  };

  // Verify admin status + ensure current user's public CommunityProfile exists
  useEffect(() => {
    if (!user || !emailVerified || !profile) return;
    let mounted = true;
    void checkIsAdminUser(user.uid, user.email).then((res) => {
      if (mounted) setIsAdmin(res);
    });
    void upsertCommunityProfile({
      uid: user.uid,
      displayName: profile.displayName,
      role: profile.role,
      country: activeBusiness?.country || 'Tanzania',
      businessName: activeBusiness?.name,
    });
    return () => {
      mounted = false;
    };
  }, [user?.uid, emailVerified, profile?.displayName, profile?.role, activeBusiness?.country, activeBusiness?.name]);

  // Real-time Firestore subscriptions for Community collections
  useEffect(() => {
    if (!user || !emailVerified) return;
    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        query(collection(db, 'community_profiles'), limit(100)),
        (snap) => {
          setProfiles(
            snap.docs
              .map((d) => d.data() as CommunityProfile)
              .sort((a, b) => a.displayName.localeCompare(b.displayName)),
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'community_profiles'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'community_posts'), limit(80)),
        (snap) => {
          setPosts(
            snap.docs
              .map((d) => d.data() as CommunityPost)
              .sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt) || b.id.localeCompare(a.id)),
          );
          setPostsLoaded(true);
        },
        (err) => {
          setPostsLoaded(true);
          handleFirestoreError(err, OperationType.LIST, 'community_posts');
        },
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'community_likes'), where('userId', '==', user.uid), limit(250)),
        (snap) => {
          setLikes(snap.docs.map((d) => d.data() as CommunityLike));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'community_likes'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'community_comments'), limit(150)),
        (snap) => {
          setComments(
            snap.docs
              .map((d) => d.data() as CommunityComment)
              .sort((a, b) => tsMillis(a.createdAt) - tsMillis(b.createdAt) || a.id.localeCompare(b.id)),
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'community_comments'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'community_groups'), limit(60)),
        (snap) => {
          setGroups(
            snap.docs
              .map((d) => d.data() as CommunityGroup)
              .sort((a, b) => b.membersCount - a.membersCount || a.name.localeCompare(b.name)),
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'community_groups'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'community_group_members'), where('userId', '==', user.uid), limit(60)),
        (snap) => {
          setGroupMembers(snap.docs.map((d) => d.data() as CommunityGroupMember));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'community_group_members'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'community_conversations'),
          where('participants', 'array-contains', user.uid),
          limit(50),
        ),
        (snap) => {
          setConversations(
            snap.docs
              .map((d) => d.data() as CommunityConversation)
              .sort((a, b) => tsMillis(b.updatedAt) - tsMillis(a.updatedAt)),
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'community_conversations'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'community_notifications'), where('recipientUid', '==', user.uid), limit(80)),
        (snap) => {
          setNotifications(
            snap.docs
              .map((d) => d.data() as CommunityNotification)
              .sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt)),
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'community_notifications'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'community_blocks'), where('blockerUid', '==', user.uid), limit(100)),
        (snap) => {
          setBlocks(snap.docs.map((d) => d.data() as CommunityBlock));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'community_blocks'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'community_follows'), limit(150)),
        (snap) => {
          setFollows(snap.docs.map((d) => d.data() as CommunityFollow));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'community_follows'),
      ),
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'community_suspensions', user.uid),
        (snap) => {
          setMySuspension(snap.exists() ? (snap.data() as CommunitySuspension) : null);
        },
        () => setMySuspension(null),
      ),
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [user?.uid, emailVerified]);

  // Admin moderation reports & suspensions listeners
  useEffect(() => {
    if (!user || !emailVerified || !isAdmin) {
      setReports([]);
      setSuspensions([]);
      return;
    }
    const unsubReports = onSnapshot(
      query(collection(db, 'community_reports'), limit(120)),
      (snap) => {
        setReports(
          snap.docs
            .map((d) => d.data() as CommunityReport)
            .sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt)),
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'community_reports'),
    );
    const unsubSuspensions = onSnapshot(
      query(collection(db, 'community_suspensions'), limit(120)),
      (snap) => {
        setSuspensions(
          snap.docs
            .map((d) => d.data() as CommunitySuspension)
            .sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt)),
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'community_suspensions'),
    );
    return () => {
      unsubReports();
      unsubSuspensions();
    };
  }, [user?.uid, emailVerified, isAdmin]);

  const myProfile = useMemo(
    () => profiles.find((p) => p.uid === user?.uid) || null,
    [profiles, user?.uid],
  );
  const blockedUids = useMemo(() => new Set(blocks.map((b) => b.blockedUid)), [blocks]);
  const likedPostIds = useMemo(() => new Set(likes.map((l) => l.postId)), [likes]);
  const joinedGroupIds = useMemo(() => new Set(groupMembers.map((m) => m.groupId)), [groupMembers]);

  const followingUids = useMemo(
    () => new Set(follows.filter((f) => f.followerUid === user?.uid).map((f) => f.followingUid)),
    [follows, user?.uid],
  );

  const { followersCountByUid, followingCountByUid } = useMemo(() => {
    const followersMap = new Map<string, number>();
    const followingMap = new Map<string, number>();
    follows.forEach((f) => {
      followersMap.set(f.followingUid, (followersMap.get(f.followingUid) || 0) + 1);
      followingMap.set(f.followerUid, (followingMap.get(f.followerUid) || 0) + 1);
    });
    return { followersCountByUid: followersMap, followingCountByUid: followingMap };
  }, [follows]);

  const unreadNotifications = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications],
  );
  const openReportsCount = useMemo(
    () => reports.filter((r) => r.status === 'open').length,
    [reports],
  );

  const commentsByPost = useMemo(() => {
    const map = new Map<string, CommunityComment[]>();
    comments.forEach((c) => {
      const list = map.get(c.postId) || [];
      list.push(c);
      map.set(c.postId, list);
    });
    return map;
  }, [comments]);

  const normalizedSearch = searchQuery.trim().toLowerCase();

  const filteredPosts = useMemo(() => {
    const matching = posts.filter((post) => {
      if (blockedUids.has(post.authorUid)) return false;
      if (activeTab === 'qa' && post.postType !== 'qa') return false;
      if (activeTab === 'partnerships' && post.postType !== 'partnership') return false;
      if (selectedCategory !== 'All' && post.category !== selectedCategory) return false;
      if (selectedCountry !== 'ALL' && post.country !== selectedCountry) return false;
      if (selectedGroupId && post.groupId !== selectedGroupId) return false;
      if (normalizedSearch) {
        const hay = `${post.title} ${post.content} ${post.authorName} ${post.authorBusinessName || ''} ${post.category} ${post.country} ${post.groupName || ''} ${post.partnershipNeed || ''}`.toLowerCase();
        if (!hay.includes(normalizedSearch)) return false;
      }
      return true;
    });

    if (feedSort === 'trending') {
      return [...matching].sort((a, b) => {
        const scoreA = a.likesCount * 3 + a.commentsCount * 4 + a.sharesCount * 2;
        const scoreB = b.likesCount * 3 + b.commentsCount * 4 + b.sharesCount * 2;
        if (scoreB !== scoreA) return scoreB - scoreA;
        return tsMillis(b.createdAt) - tsMillis(a.createdAt) || b.id.localeCompare(a.id);
      });
    }
    return matching;
  }, [
    posts,
    blockedUids,
    activeTab,
    feedSort,
    selectedCategory,
    selectedCountry,
    selectedGroupId,
    normalizedSearch,
  ]);

  const filteredGroups = useMemo(() => {
    return groups.filter((g) => {
      if (selectedCategory !== 'All' && g.category !== selectedCategory) return false;
      if (selectedCountry !== 'ALL' && g.country !== selectedCountry) return false;
      if (normalizedSearch) {
        const hay = `${g.name} ${g.description} ${g.category} ${g.country}`.toLowerCase();
        if (!hay.includes(normalizedSearch)) return false;
      }
      return true;
    });
  }, [groups, selectedCategory, selectedCountry, normalizedSearch]);

  const filteredMembers = useMemo(() => {
    return profiles.filter((p) => {
      if (blockedUids.has(p.uid)) return false;
      if (selectedCountry !== 'ALL' && p.country !== selectedCountry) return false;
      if (normalizedSearch) {
        const hay = `${p.displayName} ${p.businessName || ''} ${p.expertise || ''} ${p.bio || ''} ${p.country} ${p.role}`.toLowerCase();
        if (!hay.includes(normalizedSearch)) return false;
      }
      return true;
    });
  }, [profiles, blockedUids, selectedCountry, normalizedSearch]);

  const visibleConversations = useMemo(
    () =>
      conversations.filter((conv) => {
        const otherUid = conv.participants.find((id) => id !== user?.uid);
        return !otherUid || !blockedUids.has(otherUid);
      }),
    [conversations, blockedUids, user?.uid],
  );

  const viewingProfile = useMemo(() => {
    if (!viewingProfileUid) return null;
    const found = profiles.find((p) => p.uid === viewingProfileUid);
    if (found) return found;
    const fallbackPost = posts.find((p) => p.authorUid === viewingProfileUid);
    if (!fallbackPost) return null;
    return {
      uid: fallbackPost.authorUid,
      displayName: fallbackPost.authorName,
      role: fallbackPost.authorRole,
      country: fallbackPost.country,
      businessName: fallbackPost.authorBusinessName,
    } satisfies CommunityProfile;
  }, [viewingProfileUid, profiles, posts]);

  if (!user || !profile) return null;

  const currentCommunityProfile: CommunityProfile = myProfile || {
    uid: user.uid,
    displayName: profile.displayName,
    role: profile.role,
    country: activeBusiness?.country || 'Tanzania',
    businessName: activeBusiness?.name,
  };

  const handleOpenMessage = async (targetUid: string) => {
    if (mySuspension) {
      setErrorBanner(t('community.feed.suspendedBanner'));
      return;
    }
    const target = profiles.find((p) => p.uid === targetUid);
    if (!target) {
      setErrorBanner(t('common.errorOccurred'));
      return;
    }
    await runSafe(async () => {
      const convId = await getOrCreateConversation(currentCommunityProfile, target);
      setActiveConversationId(convId);
      switchTab('messages');
    });
  };

  const handleToggleFollow = async (
    targetUid: string,
    targetName: string,
    isFollowing: boolean,
  ) => {
    if (mySuspension) {
      setErrorBanner(t('community.feed.suspendedBanner'));
      return;
    }
    await runSafe(async () => {
      if (isFollowing) {
        await unfollowBusinessOwner(user.uid, targetUid);
      } else {
        await followBusinessOwner(
          { uid: user.uid, displayName: profile.displayName },
          { uid: targetUid, displayName: targetName },
        );
      }
    });
  };

  const handleSavePost = async (payload: {
    title: string;
    content: string;
    category: CommunityCategory;
    postType: CommunityPostType;
    country: string;
    groupId?: string;
    groupName?: string;
    imageUrl?: string;
    partnershipNeed?: string;
  }) => {
    if (mySuspension) {
      throw new Error(t('community.feed.suspendedBanner'));
    }
    try {
      if (editingPost) {
        await updateCommunityPost(editingPost.id, payload);
        setEditingPost(null);
      } else {
        const now = Date.now();
        if (now - lastPostTimestampRef.current < 10_000) {
          throw new Error(t('community.feed.cooldownError'));
        }
        const selectedGroup = payload.groupId
          ? groups.find((g) => g.id === payload.groupId)
          : undefined;
        await createCommunityPost({
          ...payload,
          groupOwnerUid: selectedGroup?.createdBy,
          authorUid: user.uid,
          authorName: profile.displayName,
          authorRole: profile.role,
          authorBusinessName: activeBusiness?.name,
        });
        lastPostTimestampRef.current = now;
      }
      showToast(t('common.savedSuccess'));
    } catch (err) {
      throw new Error(extractCommunityErrorMessage(err, t('common.errorOccurred')));
    }
  };

  const handleSharePost = async (post: CommunityPost) => {
    await runSafe(async () => {
      await shareCommunityPost(post);
      const shareUrl = `${window.location.origin}/community?tab=feed`;
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(`${post.title} — ${shareUrl}`).catch(() => {});
      }
      showToast(t('community.feed.sharedToast'));
    });
  };

  const handleBlockUser = async (targetUid: string, targetName: string) => {
    await runSafe(async () => {
      await blockCommunityUser(user.uid, targetUid, targetName);
      showToast(t('community.feed.blockedConfirm'));
    });
  };

  const handleSubmitReport = async (reason: CommunityReportReason, details: string) => {
    if (!reportTarget) return;
    await runSafe(async () => {
      await submitContentReport({
        reporterUid: user.uid,
        reporterName: profile.displayName,
        targetType: reportTarget.targetType,
        targetId: reportTarget.targetId,
        targetAuthorUid: reportTarget.targetAuthorUid,
        targetPreview: reportTarget.targetPreview,
        reason,
        details,
      });
      showToast(t('community.reportModal.submitted'));
    });
  };

  const handleDeleteFlaggedTarget = async (report: CommunityReport) => {
    await runSafe(async () => {
      if (report.targetType === 'post') {
        try {
          await deleteDoc(doc(db, 'community_posts', report.targetId));
        } catch {
          // Post may already be removed
        }
        await adminUpdateReportStatus(report.id, 'resolved', 'Post removed by administrator.');
      } else if (report.targetType === 'comment') {
        try {
          await deleteDoc(doc(db, 'community_comments', report.targetId));
        } catch {
          // Comment may already be removed
        }
        await adminUpdateReportStatus(report.id, 'resolved', 'Comment removed by administrator.');
      }
      showToast(t('common.savedSuccess'));
    });
  };

  const selectedGroupObj = groups.find((g) => g.id === selectedGroupId) || null;
  const isFeedLikeTab = activeTab === 'feed' || activeTab === 'qa' || activeTab === 'partnerships';

  const navTabs: Array<{
    id: CommunityTab;
    label: string;
    badge?: number;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'feed', label: t('community.tabs.feed'), icon: MessageSquare },
    { id: 'qa', label: t('community.tabs.qa'), icon: HelpCircle },
    { id: 'partnerships', label: t('community.tabs.partnerships'), icon: Handshake },
    { id: 'groups', label: t('community.tabs.groups'), icon: Users },
    { id: 'network', label: t('community.tabs.network'), icon: Globe },
    { id: 'messages', label: t('community.tabs.messages'), icon: MessageSquare },
    {
      id: 'notifications',
      label: t('community.tabs.notifications'),
      badge: unreadNotifications,
      icon: Bell,
    },
    ...(aiStatus === 'available'
      ? [{ id: 'ai' as CommunityTab, label: t('community.tabs.ai'), icon: Bot }]
      : []),
    ...(isAdmin
      ? [
          {
            id: 'moderation' as CommunityTab,
            label: t('community.tabs.moderation'),
            badge: openReportsCount,
            icon: ShieldAlert,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <ModuleHeader
        module="social"
        icon={Users}
        title={t('community.title')}
        subtitle={t('community.subtitle')}
        actions={
          <button
            type="button"
            disabled={Boolean(mySuspension)}
            onClick={() => {
              setEditingPost(null);
              setComposerDraft(
                activeTab === 'qa'
                  ? { postType: 'qa' }
                  : activeTab === 'partnerships'
                    ? { postType: 'partnership' }
                    : null,
              );
              setComposerOpen(true);
            }}
            className={`inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl text-xs font-semibold disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 ${socialTheme.primaryBtn}`}
          >
            <Plus className="w-4 h-4" />
            {t('community.composer.newPost')}
          </button>
        }
      />

      {mySuspension && (
        <div className="px-4 py-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">{t('community.feed.suspendedBanner')}</p>
            <p className="opacity-85 mt-0.5">{mySuspension.reason}</p>
          </div>
        </div>
      )}

      {errorBanner && (
        <div className="px-4 py-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs font-medium text-red-800 dark:text-red-200 flex items-center justify-between gap-2">
          <span>{errorBanner}</span>
          <button type="button" onClick={() => setErrorBanner('')} className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {toast && (
        <div className="px-4 py-3 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-xs font-medium text-teal-800 dark:text-teal-200 flex items-center justify-between gap-2">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Search + Country Filter Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
        <div className="sm:col-span-8 relative">
          <Search className="w-4 h-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('community.feed.searchPlaceholder')}
            className="w-full ps-10 pe-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>
        <div className="sm:col-span-4">
          <select
            aria-label={t('community.composer.country')}
            value={selectedCountry}
            onChange={(e) => setSelectedCountry(e.target.value)}
            className="w-full px-3.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-teal-600"
          >
            <option value="ALL">{t('community.feed.allCountries')}</option>
            {GLOBAL_COUNTRIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Scrollable Mobile-First Tab Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {navTabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => switchTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? socialTheme.activeTab
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{tab.label}</span>
              {typeof tab.badge === 'number' && tab.badge > 0 && (
                <span
                  className={`font-mono-tabular px-1.5 py-0.5 rounded-md text-[11px] ${
                    active
                      ? 'bg-white/20 text-white'
                      : 'bg-[#079B87] text-white'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Category Filter Strip on Feed / Q&A / Partnerships / Groups */}
      {(isFeedLikeTab || activeTab === 'groups') && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {(['All', ...COMMUNITY_CATEGORIES] as const).map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 min-h-[38px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#079B87] text-white border-[#079B87]'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {t(`community.categories.${cat}`)}
              </button>
            );
          })}
        </div>
      )}

      {/* Active Group Filter Banner */}
      {selectedGroupObj && isFeedLikeTab && (
        <div className="px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <span className="text-slate-500">{t('community.feed.filterGroupActive')}: </span>
            <strong className="text-slate-900 dark:text-slate-100">{selectedGroupObj.name}</strong>
          </div>
          <button
            type="button"
            onClick={() => setSelectedGroupId(null)}
            className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
          >
            {t('community.feed.clearGroupFilter')}
          </button>
        </div>
      )}

      {/* Unified Cross-Entity Search Preview when searching from Feed */}
      {normalizedSearch && isFeedLikeTab && (filteredGroups.length > 0 || filteredMembers.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredGroups.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                {t('community.tabs.groups')} ({filteredGroups.length})
              </div>
              <div className="space-y-1.5">
                {filteredGroups.slice(0, 3).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => {
                      setSelectedGroupId(g.id);
                      switchTab('feed');
                    }}
                    className="w-full text-start px-2.5 py-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {g.name}
                    </span>
                    <span className="text-slate-500 font-mono-tabular shrink-0">
                      {g.membersCount} {t('community.groups.members')}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {filteredMembers.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                {t('community.tabs.network')} ({filteredMembers.length})
              </div>
              <div className="space-y-1.5">
                {filteredMembers.slice(0, 3).map((m) => (
                  <div
                    key={m.uid}
                    className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate block">
                        {m.displayName}
                      </span>
                      <span className="text-slate-500 truncate block">
                        {m.country} {m.businessName ? `· ${m.businessName}` : ''}
                      </span>
                    </div>
                    {m.uid !== user.uid && (
                      <button
                        type="button"
                        onClick={() => void handleOpenMessage(m.uid)}
                        className={`px-2.5 py-1 rounded-lg font-semibold shrink-0 transition-colors ${socialTheme.primaryBtn}`}
                      >
                        {t('community.feed.messageAuthor')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main Content Area */}
      {isFeedLikeTab && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-8 space-y-4">
            {/* Feed Sort Switcher (Newest vs Trending) */}
            <div className="flex items-center justify-between gap-3">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400 font-mono-tabular">
                {postsLoaded ? `${filteredPosts.length} ${t('community.tabs.feed')}` : t('community.feed.loading')}
              </div>
              <div className="inline-flex items-center gap-1 p-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => setFeedSort('newest')}
                  className={`inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg border text-xs font-semibold transition-colors ${
                    feedSort === 'newest'
                      ? socialTheme.activeTab
                      : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  {t('community.feed.sortNewest')}
                </button>
                <button
                  type="button"
                  onClick={() => setFeedSort('trending')}
                  className={`inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg border text-xs font-semibold transition-colors ${
                    feedSort === 'trending'
                      ? socialTheme.activeTab
                      : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5" />
                  {t('community.feed.sortTrending')}
                </button>
              </div>
            </div>

            {!postsLoaded ? (
              <div className="space-y-4" aria-label={t('community.feed.loading')}>
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 animate-pulse"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-slate-200 dark:bg-slate-800" />
                      <div className="space-y-1.5 flex-1">
                        <div className="h-3.5 w-36 rounded bg-slate-200 dark:bg-slate-800" />
                        <div className="h-3 w-52 rounded bg-slate-100 dark:bg-slate-800/70" />
                      </div>
                    </div>
                    <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
                    <div className="h-12 w-full rounded bg-slate-100 dark:bg-slate-800/70" />
                  </div>
                ))}
              </div>
            ) : filteredPosts.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t('community.feed.emptyTitle')}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t('community.feed.emptyHint')}
                </p>
                <button
                  type="button"
                  disabled={Boolean(mySuspension)}
                  onClick={() => {
                    setEditingPost(null);
                    setComposerOpen(true);
                  }}
                  className={`inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl text-xs font-semibold disabled:opacity-40 transition-colors ${socialTheme.primaryBtn}`}
                >
                  <Plus className="w-4 h-4" />
                  {t('community.composer.newPost')}
                </button>
              </div>
            ) : (
              filteredPosts.map((post) => (
                <CommunityPostCard
                  key={post.id}
                  post={post}
                  comments={commentsByPost.get(post.id) || []}
                  currentUid={user.uid}
                  isAdmin={isAdmin}
                  isLiked={likedPostIds.has(post.id)}
                  isFollowing={followingUids.has(post.authorUid)}
                  blockedUids={blockedUids}
                  fmtDateTime={fmtDateTime}
                  onToggleLike={async (p) => {
                    await runSafe(() =>
                      toggleCommunityPostLike(
                        p,
                        user.uid,
                        likedPostIds.has(p.id),
                        profile.displayName,
                      ),
                    );
                  }}
                  onToggleFollow={handleToggleFollow}
                  onViewProfile={(uid) => setViewingProfileUid(uid)}
                  onShare={handleSharePost}
                  onEdit={(p) => {
                    setEditingPost(p);
                    setComposerOpen(true);
                  }}
                  onDelete={async (p) => setConfirmDelete({ kind: 'post', post: p })}
                  onAddComment={async (p, text, parent) => {
                    await runSafe(() =>
                      createCommunityComment({
                        post: p,
                        parentComment: parent,
                        authorUid: user.uid,
                        authorName: profile.displayName,
                        authorRole: profile.role,
                        content: text,
                      }),
                    );
                  }}
                  onDeleteComment={async (c, p) =>
                    setConfirmDelete({ kind: 'comment', comment: c, post: p })
                  }
                  onMarkBestAnswer={async (p, c) => {
                    await runSafe(async () => {
                      await markQaBestAnswer(p, c, user.uid, profile.displayName);
                      showToast(t('common.savedSuccess'));
                    });
                  }}
                  onReport={setReportTarget}
                  onBlockUser={handleBlockUser}
                  onMessageAuthor={handleOpenMessage}
                  onSelectGroup={(gid) => setSelectedGroupId(gid)}
                />
              ))
            )}
          </div>

          {/* Desktop Sidebar Highlights */}
          <aside className="lg:col-span-4 space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-sm text-[#101B35] dark:text-slate-100">
                  {t('community.tabs.groups')}
                </h3>
                <button
                  type="button"
                  onClick={() => switchTab('groups')}
                  className="text-xs font-semibold text-[#0284C7] dark:text-sky-400 hover:underline"
                >
                  {t('common.all')}
                </button>
              </div>
              {groups.length === 0 ? (
                <p className="text-xs text-slate-500">{t('community.groups.empty')}</p>
              ) : (
                <div className="space-y-2">
                  {groups.slice(0, 5).map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setSelectedGroupId(g.id)}
                      className="w-full text-start p-2.5 rounded-xl border border-slate-100 dark:border-slate-800 hover:bg-sky-50/50 dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {g.name}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 flex items-center justify-between">
                        <span>
                          {t(`community.categories.${g.category}`)} · {g.country}
                        </span>
                        <span className="font-mono-tabular">
                          {g.membersCount}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {aiStatus === 'available' && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Bot className="w-4 h-4 text-[#0891B2] dark:text-cyan-400" />
                  <h3 className="font-display font-bold text-sm text-[#101B35] dark:text-slate-100">
                    {t('community.ai.title')}
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t('community.ai.subtitle')}
                </p>
                <button
                  type="button"
                  onClick={() => switchTab('ai')}
                  className="w-full min-h-[42px] rounded-xl bg-gradient-to-r from-[#0891B2] to-[#079B87] hover:from-cyan-700 hover:to-[#067F6F] text-white text-xs font-semibold transition-colors"
                >
                  {t('community.tabs.ai')}
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      {activeTab === 'groups' && (
        <CommunityGroupsTab
          groups={filteredGroups}
          joinedGroupIds={joinedGroupIds}
          defaultCountry={activeBusiness?.country || 'Tanzania'}
          onCreateGroup={async (params) => {
            await runSafe(async () => {
              await createCommunityGroup({
                ...params,
                createdBy: user.uid,
                creatorName: profile.displayName,
                creatorRole: profile.role,
              });
              showToast(t('common.savedSuccess'));
            });
          }}
          onToggleJoin={async (group, isMember) => {
            await runSafe(() =>
              toggleGroupMembership(
                group,
                { uid: user.uid, displayName: profile.displayName, role: profile.role },
                isMember,
              ),
            );
          }}
          onOpenGroupFeed={(groupId) => {
            setSelectedGroupId(groupId);
            switchTab('feed');
          }}
        />
      )}

      {activeTab === 'network' && (
        <CommunityNetworkTab
          profiles={filteredMembers}
          myProfile={myProfile}
          currentUid={user.uid}
          blocks={blocks}
          followingUids={followingUids}
          followersCountByUid={followersCountByUid}
          followingCountByUid={followingCountByUid}
          selectedCountry={selectedCountry}
          onSelectCountry={setSelectedCountry}
          onSaveMyProfile={async (patch) => {
            await runSafe(async () => {
              await upsertCommunityProfile({
                uid: user.uid,
                displayName: profile.displayName,
                role: profile.role,
                ...patch,
              });
              showToast(t('common.savedSuccess'));
            });
          }}
          onToggleFollow={(member, isFollowing) =>
            handleToggleFollow(member.uid, member.displayName, isFollowing)
          }
          onViewProfile={(uid) => setViewingProfileUid(uid)}
          onStartMessage={(member) => handleOpenMessage(member.uid)}
          onBlockUser={handleBlockUser}
          onUnblockUser={async (blockedUid) => {
            await runSafe(async () => {
              await unblockCommunityUser(user.uid, blockedUid);
              showToast(t('common.savedSuccess'));
            });
          }}
          onReportUser={(member) =>
            setReportTarget({
              targetType: 'user',
              targetId: member.uid,
              targetAuthorUid: member.uid,
              targetPreview: `${member.displayName} (${member.country})`,
            })
          }
        />
      )}

      {activeTab === 'messages' && (
        <CommunityMessagesTab
          conversations={visibleConversations}
          activeConversationId={activeConversationId}
          currentUid={user.uid}
          fmtDateTime={fmtDateTime}
          onSelectConversation={setActiveConversationId}
          onSendMessage={async (conversation, text) => {
            await runSafe(() =>
              sendPrivateMessage({
                conversation,
                senderUid: user.uid,
                senderName: profile.displayName,
                text,
              }),
            );
          }}
        />
      )}

      {activeTab === 'notifications' && (
        <CommunityNotificationsTab
          notifications={notifications}
          fmtDateTime={fmtDateTime}
          onMarkRead={(id) => markNotificationRead(id)}
          onMarkAllRead={() => markAllNotificationsRead(notifications)}
          onOpenNotification={async (notif) => {
            if (!notif.isRead) {
              await markNotificationRead(notif.id);
            }
            if (notif.type === 'message') {
              setActiveConversationId(notif.entityId);
              switchTab('messages');
            } else if (notif.type === 'follow') {
              setViewingProfileUid(notif.entityId);
            } else if (notif.type === 'group_activity') {
              setSelectedGroupId(notif.entityId);
              switchTab('feed');
            } else {
              setSelectedGroupId(null);
              switchTab('feed');
            }
          }}
        />
      )}

      {activeTab === 'ai' && aiStatus === 'available' && (
        <CommunityAiTab
          posts={posts.filter((p) => !blockedUids.has(p.authorUid))}
          language={language}
          defaultCountry={activeBusiness?.country || 'Tanzania'}
          onUseDraftInComposer={(draft) => {
            setEditingPost(null);
            setComposerDraft(draft);
            setComposerOpen(true);
          }}
        />
      )}

      {activeTab === 'moderation' && isAdmin && (
        <CommunityModerationTab
          reports={reports}
          posts={posts}
          comments={comments}
          groups={groups}
          profiles={profiles}
          suspensions={suspensions}
          currentUid={user.uid}
          fmtDateTime={fmtDateTime}
          onUpdateStatus={async (id, status: CommunityReportStatus, notes) => {
            await runSafe(async () => {
              await adminUpdateReportStatus(id, status, notes);
              showToast(t('common.savedSuccess'));
            });
          }}
          onDeleteFlaggedTarget={handleDeleteFlaggedTarget}
          onDeletePost={async (post) => {
            await runSafe(async () => {
              await deleteCommunityPost(post.id);
              showToast(t('common.savedSuccess'));
            });
          }}
          onDeleteComment={async (comment, post) => {
            await runSafe(async () => {
              await deleteCommunityComment(comment, post);
              showToast(t('common.savedSuccess'));
            });
          }}
          onDeleteGroup={async (group) => {
            await runSafe(async () => {
              await adminDeleteGroup(group.id);
              showToast(t('common.savedSuccess'));
            });
          }}
          onSuspendUser={async (uid, displayName, reason) => {
            await runSafe(async () => {
              await adminSuspendUser(uid, displayName, reason, user.uid);
              showToast(t('common.savedSuccess'));
            });
          }}
          onUnsuspendUser={async (uid) => {
            await runSafe(async () => {
              await adminUnsuspendUser(uid);
              showToast(t('common.savedSuccess'));
            });
          }}
        />
      )}

      {/* Business Profile Modal */}
      <CommunityProfileModal
        profile={viewingProfile}
        currentUid={user.uid}
        isFollowing={viewingProfile ? followingUids.has(viewingProfile.uid) : false}
        followersCount={viewingProfile ? followersCountByUid.get(viewingProfile.uid) || 0 : 0}
        followingCount={viewingProfile ? followingCountByUid.get(viewingProfile.uid) || 0 : 0}
        recentPosts={viewingProfile ? posts.filter((p) => p.authorUid === viewingProfile.uid) : []}
        fmtDateTime={fmtDateTime}
        onClose={() => setViewingProfileUid(null)}
        onToggleFollow={(prof, isFollowing) =>
          handleToggleFollow(prof.uid, prof.displayName, isFollowing)
        }
        onStartMessage={handleOpenMessage}
        onBlockUser={handleBlockUser}
        onReportUser={(prof) =>
          setReportTarget({
            targetType: 'user',
            targetId: prof.uid,
            targetAuthorUid: prof.uid,
            targetPreview: `${prof.displayName} (${prof.country})`,
          })
        }
      />

      {/* Composer & Report Modals */}
      <PostComposerModal
        open={composerOpen}
        uid={user.uid}
        defaultCountry={activeBusiness?.country || 'Tanzania'}
        groups={groups}
        editingPost={editingPost}
        initialDraft={composerDraft}
        onClose={() => {
          setComposerOpen(false);
          setEditingPost(null);
          setComposerDraft(null);
        }}
        onSave={handleSavePost}
      />

      <ReportContentModal
        target={reportTarget}
        onClose={() => setReportTarget(null)}
        onSubmit={handleSubmitReport}
      />

      {/* In-App Delete Confirmation Modal (replaces window.confirm) */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
            <div className={`h-1 w-full ${socialTheme.topBarClass}`} />
            <div className="p-5 space-y-4">
            <p className="text-sm font-semibold text-[#101B35] dark:text-slate-100">
              {confirmDelete.kind === 'post'
                ? t('community.feed.deletePostConfirm')
                : t('community.feed.deleteCommentConfirm')}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = confirmDelete;
                  setConfirmDelete(null);
                  await runSafe(async () => {
                    if (target.kind === 'post') {
                      await deleteCommunityPost(target.post.id);
                    } else {
                      await deleteCommunityComment(target.comment, target.post);
                    }
                    showToast(t('common.savedSuccess'));
                  });
                }}
                className="px-4 min-h-[42px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
              >
                {t('common.delete')}
              </button>
            </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
