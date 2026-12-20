import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  Check,
  CheckCheck,
  ChevronDown,
  Clock,
  Copy,
  Download,
  FileText,
  Film,
  Flag,
  Handshake,
  Image as ImageIcon,
  Info,
  Loader2,
  MessageCircle,
  Moon,
  Package,
  Paperclip,
  Phone,
  Plus,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  Sun,
  Trash2,
  UserCheck,
  UserPlus,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { FEATURE_FLAGS } from '../config/featureFlags';
import {
  extractTrackingCodeFromInput,
  isValidTrackingCodeFormat,
} from '../../shared/nexoraTrackEngine';
import { NexoraBrandLockup } from '../components/layout/NexoraLogo';
import { HeaderLanguageToggle } from '../components/layout/HeaderLanguageToggle';
import { NexoraConnectIcon } from '../components/messaging/NexoraConnectButton';
import {
  MessageComposer,
  type StagedChatAttachment,
} from '../components/messaging/MessageComposer';
import { DirectChatInfoDrawer } from '../components/messaging/DirectChatInfoDrawer';
import {
  CreateGroupModal,
  GroupInfoDrawer,
  InviteUsersModal,
} from '../components/messaging/GroupModals';
import { ShareBusinessRecordModal } from '../components/messaging/ShareBusinessRecordModal';
import {
  BlockConfirmModal,
  ReportAbuseModal,
} from '../components/messaging/ReportBlockModals';
import {
  buildDirectConversationId,
  filterDirectoryProfilesForSearch,
  formatChatDateDivider,
  formatChatDateKey,
  formatLastSeenLabel,
  formatMessagePreviewText,
  isBlockPairActive,
  isUserEffectivelyOnline,
  mergeChatMessagesWithPending,
  normalizeNexoraConnectSource,
  overlayOutboxOnDirectConversations,
  overlayOutboxOnGroupMemberships,
  parseShipmentRefFromSearchParams,
  resolveMessageDeliveryStatus,
  resolveNexoraConnectBackRoute,
  validateChatAttachmentFile,
} from '../../shared/messagingEngine';
import { isLikelyNetworkFailure } from '../../shared/offlineSyncEngine';
import { listMessagingOutboxForUser, type MessagingOutboxItem } from '../lib/offlineDb';
import {
  acceptGroupInvite,
  declineGroupInvite,
  discardSingleOutboxMessage,
  ensureDirectConversation,
  flushMessagingOutbox,
  markDirectConversationRead,
  markDirectMessagesDelivered,
  markGroupMessagesRead,
  outboxToPendingChatMessages,
  retrySingleOutboxMessage,
  sendDirectMessageOfflineFirst,
  sendGroupMessageOfflineFirst,
  softDeleteChatMessage,
  subscribeBusinessGroup,
  subscribeBusinessGroupMembers,
  subscribeConversationMessages,
  subscribeGroupMessages,
  subscribeGroupPendingInvites,
  unblockMessagingUser,
} from '../services/messagingService';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import {
  acceptConnectRequest,
  declineConnectRequest,
  removeConnectionOrCancelRequest,
  resolveConnectionRelationship,
  sendConnectRequest,
  subscribeMyConnectRequests,
} from '../services/connectService';
import {
  fetchSocialFollowingForUser,
  toggleSocialFollow,
} from '../services/nexoraSocialService';
import {
  fetchWhatsAppConversationMessagesApi,
  fetchWhatsAppConversationsApi,
  retryWhatsAppMessageApi,
  sendConnectWhatsAppMessageApi,
} from '../services/whatsappService';
import { uploadBlobToCloudinarySigned } from '../services/cloudinaryMediaService';
import {
  isWithinCustomerServiceWindow,
  normalizeWhatsAppPhone,
} from '../../shared/whatsappEngine';
import type {
  BusinessGroup,
  BusinessGroupMember,
  ChatMessage,
  ChatMessageType,
  ChatReplySnapshot,
  ChatSharedBusinessRef,
  ConnectRequestRecord,
  DirectConversation,
  DirectConversationParticipantSnapshot,
  GroupInvite,
  MessagingProfile,
  WhatsAppConversationRecord,
  WhatsAppMessageRecord,
} from '../types/domain';

type SidebarTab = 'chats' | 'groups' | 'invites' | 'contacts' | 'whatsapp';

type ActiveThread =
  | { kind: 'direct'; conversationId: string; peerUid: string }
  | { kind: 'group'; groupId: string }
  | { kind: 'whatsapp'; conversationId: string }
  | null;

function AvatarBox({
  name,
  photoUrl,
  online,
  size = 'md',
}: {
  name: string;
  photoUrl?: string;
  online?: boolean;
  size?: 'sm' | 'md' | 'lg';
}) {
  const cls =
    size === 'lg'
      ? 'w-11 h-11 text-sm'
      : size === 'sm'
        ? 'w-8 h-8 text-xs'
        : 'w-10 h-10 text-xs';
  const letters = (name || 'NX')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase();

  return (
    <div className="relative shrink-0">
      {photoUrl ? (
        <img
          src={photoUrl}
          alt={name}
          className={`${cls} rounded-full object-cover border border-slate-200 dark:border-slate-700`}
        />
      ) : (
        <div
          className={`${cls} rounded-full bg-[#101B35] text-teal-300 dark:bg-teal-950/80 dark:border dark:border-teal-800 flex items-center justify-center font-display font-bold`}
        >
          {letters || 'NX'}
        </div>
      )}
      {online && (
        <span
          aria-label="Online"
          className="absolute bottom-0 end-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900"
        />
      )}
    </div>
  );
}

function formatMessageTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatVoiceTime(sec?: number): string {
  const s = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function MessagesPage({ standalone = false }: { standalone?: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    user,
    profile,
    activeBusiness,
    messagingProfiles,
    directConversations,
    groupMemberships,
    pendingGroupInvites,
    messagingBlocks,
    messagingUnreadSummary,
    isOnline,
    language,
    changeLanguage,
    theme,
    toggleTheme,
    fmtDateTime,
  } = useAuth();

  const myUid = user?.uid || '';
  const mySnapshot: DirectConversationParticipantSnapshot = useMemo(
    () => ({
      uid: myUid,
      displayName: profile?.displayName || user?.displayName || user?.email || 'NEXORA User',
      photoUrl: profile?.photoUrl || user?.photoURL || undefined,
      businessName: activeBusiness?.name || undefined,
      role: profile?.role || 'business_owner',
    }),
    [myUid, profile, user, activeBusiness],
  );

  const profileMap = useMemo(() => {
    const map = new Map<string, MessagingProfile>();
    for (const p of messagingProfiles) map.set(p.uid, p);
    return map;
  }, [messagingProfiles]);

  // Tab & Thread state
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>(() => {
    const tParam = searchParams.get('tab');
    if (
      tParam === 'groups' ||
      tParam === 'invites' ||
      tParam === 'contacts' ||
      (FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && tParam === 'whatsapp')
    ) {
      return tParam;
    }
    if (FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && searchParams.get('wa')) return 'whatsapp';
    if (searchParams.get('group')) return 'groups';
    return 'chats';
  });
  const [activeThread, setActiveThread] = useState<ActiveThread>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showBlockedList, setShowBlockedList] = useState(false);

  // Business WhatsApp Inbox state
  const [waConversations, setWaConversations] = useState<WhatsAppConversationRecord[]>([]);
  const [waLoadingConversations, setWaLoadingConversations] = useState(false);
  const [waActiveConv, setWaActiveConv] = useState<WhatsAppConversationRecord | null>(null);
  const [waMessages, setWaMessages] = useState<WhatsAppMessageRecord[]>([]);
  const [waWithinWindow, setWaWithinWindow] = useState(false);
  const [waLoadingMessages, setWaLoadingMessages] = useState(false);
  const [waDraftText, setWaDraftText] = useState('');
  const [waMediaUrl, setWaMediaUrl] = useState('');
  const [waMediaType, setWaMediaType] = useState<'document' | 'image'>('document');
  const [waShowMediaInput, setWaShowMediaInput] = useState(false);
  const [waSending, setWaSending] = useState(false);
  const [waRetryingId, setWaRetryingId] = useState<string | null>(null);
  const [waNewOpen, setWaNewOpen] = useState(false);
  const [waNewPhone, setWaNewPhone] = useState('');
  const [waNewName, setWaNewName] = useState('');
  const [waNewConsent, setWaNewConsent] = useState(true);
  const [waNewMessage, setWaNewMessage] = useState('');
  const [waNewAttachment, setWaNewAttachment] = useState<{
    file: File;
    kind: 'image' | 'document';
    mimeType: string;
    previewUrl?: string;
  } | null>(null);
  const [waNewUploading, setWaNewUploading] = useState(false);
  const [waNewUploadPct, setWaNewUploadPct] = useState<number | null>(null);
  const [waNewError, setWaNewError] = useState<string | null>(null);
  const [waNewSuccess, setWaNewSuccess] = useState<string | null>(null);
  const waNewImageInputRef = useRef<HTMLInputElement | null>(null);
  const waNewDocInputRef = useRef<HTMLInputElement | null>(null);
  const waNewSubmittingRef = useRef(false);
  const waNewIdempotencyKeyRef = useRef('');

  // Thread real-time data
  const [serverMessages, setServerMessages] = useState<ChatMessage[]>([]);
  const [pendingMessages, setPendingMessages] = useState<ChatMessage[]>([]);
  const [activeGroupDoc, setActiveGroupDoc] = useState<BusinessGroup | null>(null);
  const [activeGroupMembers, setActiveGroupMembers] = useState<BusinessGroupMember[]>([]);
  const [activeGroupInvites, setActiveGroupInvites] = useState<GroupInvite[]>([]);

  // Composer state
  const [draftText, setDraftText] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState<StagedChatAttachment | null>(null);
  const [replyTo, setReplyTo] = useState<ChatReplySnapshot | null>(null);
  const [sharedRecord, setSharedRecord] = useState<ChatSharedBusinessRef | null>(null);
  const [voiceMode, setVoiceMode] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);

  // Feedback & Modals
  const [toastMsg, setToastMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  const [directInfoOpen, setDirectInfoOpen] = useState(false);
  const [shareRecordOpen, setShareRecordOpen] = useState(false);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const [blockModalTarget, setBlockModalTarget] = useState<{
    uid: string;
    name: string;
    blockedByMe: boolean;
  } | null>(null);
  const [reportModalTarget, setReportModalTarget] = useState<{
    targetType: 'user' | 'direct_message' | 'group_message' | 'group';
    targetId: string;
    targetUid?: string;
    conversationOrGroupId?: string;
    targetPreview: string;
  } | null>(null);
  const [inviteActionId, setInviteActionId] = useState<string | null>(null);
  const [connectRequests, setConnectRequests] = useState<ConnectRequestRecord[]>([]);
  const [connectActionId, setConnectActionId] = useState<string | null>(null);
  const [followedTargetIds, setFollowedTargetIds] = useState<Set<string>>(new Set());
  const [userOutboxItems, setUserOutboxItems] = useState<MessagingOutboxItem[]>([]);
  const [syncingOutbox, setSyncingOutbox] = useState(false);
  const [outboxActionId, setOutboxActionId] = useState<string | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [newMessagesBelowCount, setNewMessagesBelowCount] = useState(0);
  const [mobileViewportHeight, setMobileViewportHeight] = useState<number | null>(null);

  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const prevThreadKeyRef = useRef<string>('');
  const prevMessageCountRef = useRef<number>(0);
  const prefilledShipmentKeyRef = useRef<string | null>(null);
  const pendingObjectUrlsRef = useRef<string[]>([]);

  const fromSource = normalizeNexoraConnectSource(searchParams.get('from'));
  const [contextTrackingCode, setContextTrackingCode] = useState<string | null>(
    () => searchParams.get('shipment')?.trim().toUpperCase() || null,
  );

  const backRoute = useMemo(
    () =>
      resolveNexoraConnectBackRoute({
        from: fromSource,
        trackingCode: contextTrackingCode,
        hasBusinesses: Boolean(activeBusiness),
      }),
    [fromSource, contextTrackingCode, activeBusiness],
  );

  const backLabel = useMemo(() => {
    if (fromSource === 'driver') {
      return FEATURE_FLAGS.ENABLE_TRANSPORTATION_MODULE
        ? t('nexoraConnect.backToDriverBtn')
        : t('liveTracking.navLabel');
    }
    if (fromSource === 'logistics') {
      return FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE
        ? t('nexoraConnect.backToLogisticsBtn')
        : t('liveTracking.navLabel');
    }
    if (fromSource === 'track') return t('nexoraConnect.backToTrackingBtn');
    if (fromSource === 'hub') return t('serviceHub.backToHubBtn');
    return activeBusiness ? t('nav.dashboard') : t('serviceHub.backToHubBtn');
  }, [fromSource, activeBusiness, t]);

  const showToast = useCallback((text: string, type: 'success' | 'error' = 'success') => {
    setToastMsg({ type, text });
    window.setTimeout(() => {
      setToastMsg((cur) => (cur?.text === text ? null : cur));
    }, 4500);
  }, []);

  // Sync URL ?chat=, ?group=, ?tab=, or ?shipment= query parameters on mount/change
  useEffect(() => {
    const shipmentCode = searchParams.get('shipment')?.trim().toUpperCase();
    if (shipmentCode) {
      setContextTrackingCode(shipmentCode);
    }
    const parsedRef = parseShipmentRefFromSearchParams(searchParams);
    if (parsedRef) {
      const key = `${parsedRef.entityId}::${parsedRef.title}`;
      if (prefilledShipmentKeyRef.current !== key) {
        prefilledShipmentKeyRef.current = key;
        setSharedRecord(parsedRef);
      }
    }

    if (!myUid) return;
    const chatParam = searchParams.get('chat');
    const groupParam = searchParams.get('group');
    const waParam = searchParams.get('wa');
    const tabParam = searchParams.get('tab');

    if (
      tabParam === 'chats' ||
      tabParam === 'groups' ||
      tabParam === 'invites' ||
      tabParam === 'contacts' ||
      (FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && tabParam === 'whatsapp')
    ) {
      setSidebarTab(tabParam);
    } else if (tabParam === 'whatsapp' && !FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING) {
      setSidebarTab('chats');
    }

    if (waParam && FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING) {
      setSidebarTab('whatsapp');
      setActiveThread({ kind: 'whatsapp', conversationId: waParam });
    } else if (groupParam) {
      setSidebarTab('groups');
      setActiveThread({ kind: 'group', groupId: groupParam });
    } else if (chatParam) {
      // Could be conversationId or peerUid
      const matchingConv = directConversations.find((c) => c.id === chatParam);
      if (matchingConv) {
        const peerUid = matchingConv.participantUids.find((u) => u !== myUid) || '';
        if (peerUid) {
          setActiveThread({ kind: 'direct', conversationId: matchingConv.id, peerUid });
        }
      } else if (chatParam.includes('__')) {
        const parts = chatParam.split('__');
        const peerUid = parts.find((u) => u !== myUid) || '';
        if (peerUid) {
          setActiveThread({ kind: 'direct', conversationId: chatParam, peerUid });
        }
      } else if (chatParam !== myUid) {
        const convId = buildDirectConversationId(myUid, chatParam);
        setActiveThread({ kind: 'direct', conversationId: convId, peerUid: chatParam });
      }
    }
  }, [myUid, searchParams, directConversations]);

  // Fetch WhatsApp conversations scoped strictly to activeBusiness
  const loadWaConversations = useCallback(async () => {
    if (!activeBusiness?.id) {
      setWaConversations([]);
      return;
    }
    setWaLoadingConversations(true);
    try {
      const list = await fetchWhatsAppConversationsApi(activeBusiness.id);
      setWaConversations(list);
    } finally {
      setWaLoadingConversations(false);
    }
  }, [activeBusiness?.id]);

  useEffect(() => {
    if (!FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING) {
      setWaConversations([]);
      return;
    }
    void loadWaConversations();
  }, [loadWaConversations]);

  useEffect(() => {
    if (!FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING) return;
    if (!activeBusiness?.id) return;
    if (sidebarTab !== 'whatsapp' && activeThread?.kind !== 'whatsapp') return;
    const timer = window.setInterval(() => {
      void loadWaConversations();
    }, 20000);
    return () => window.clearInterval(timer);
  }, [activeBusiness?.id, sidebarTab, activeThread, loadWaConversations]);

  const loadActiveWaThread = useCallback(
    async (conversationId: string, showSpinner = false) => {
      if (!activeBusiness?.id) return;
      if (showSpinner) setWaLoadingMessages(true);
      try {
        const res = await fetchWhatsAppConversationMessagesApi({
          businessId: activeBusiness.id,
          conversationId,
          markRead: true,
        });
        setWaActiveConv(res.conversation);
        setWaWithinWindow(res.withinServiceWindow);
        setWaMessages(res.messages);
        setWaConversations((prev) =>
          prev.map((c) => (c.id === conversationId ? { ...c, unreadCount: 0 } : c)),
        );
      } finally {
        if (showSpinner) setWaLoadingMessages(false);
      }
    },
    [activeBusiness?.id],
  );

  // Subscribe to active thread messages
  useEffect(() => {
    setServerMessages([]);
    setPendingMessages([]);
    setActiveGroupDoc(null);
    setActiveGroupMembers([]);
    setActiveGroupInvites([]);
    setWaActiveConv(null);
    setWaMessages([]);
    setWaWithinWindow(false);
    setWaDraftText('');
    setWaMediaUrl('');
    setWaShowMediaInput(false);
    setReplyTo(null);
    setVoiceMode(false);
    setDirectInfoOpen(false);
    setShowScrollToBottom(false);
    setNewMessagesBelowCount(0);
    isNearBottomRef.current = true;

    if (!activeThread || !myUid) return;

    if (activeThread.kind === 'whatsapp') {
      void loadActiveWaThread(activeThread.conversationId, true);
      const timer = window.setInterval(() => {
        void loadActiveWaThread(activeThread.conversationId, false);
      }, 12000);
      return () => window.clearInterval(timer);
    }

    if (activeThread.kind === 'direct') {
      const unsubMsgs = subscribeConversationMessages(activeThread.conversationId, setServerMessages);
      return () => unsubMsgs();
    }

    const unsubGroup = subscribeBusinessGroup(activeThread.groupId, setActiveGroupDoc);
    const unsubMembers = subscribeBusinessGroupMembers(activeThread.groupId, setActiveGroupMembers);
    const unsubMsgs = subscribeGroupMessages(activeThread.groupId, setServerMessages);
    const unsubInvites = subscribeGroupPendingInvites(activeThread.groupId, setActiveGroupInvites);
    return () => {
      unsubGroup();
      unsubMembers();
      unsubMsgs();
      unsubInvites();
    };
  }, [activeThread, myUid, loadActiveWaThread]);

  // Load IndexedDB outbox items across all conversations & pending messages for active thread
  const revokePendingObjectUrls = useCallback((urls: string[]) => {
    for (const url of urls) {
      if (url.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      }
    }
  }, []);

  const refreshOutboxState = useCallback(async () => {
    if (!myUid) {
      setUserOutboxItems([]);
      revokePendingObjectUrls(pendingObjectUrlsRef.current);
      pendingObjectUrlsRef.current = [];
      setPendingMessages([]);
      return;
    }

    const allOutbox = await listMessagingOutboxForUser(myUid);
    setUserOutboxItems(allOutbox);

    if (!activeThread || activeThread.kind === 'whatsapp') {
      revokePendingObjectUrls(pendingObjectUrlsRef.current);
      pendingObjectUrlsRef.current = [];
      setPendingMessages([]);
      return;
    }

    const targetId =
      activeThread.kind === 'direct' ? activeThread.conversationId : activeThread.groupId;
    const rows = await outboxToPendingChatMessages(myUid, targetId);
    const nextUrls = rows
      .map((r) => r.localObjectUrl)
      .filter((u): u is string => Boolean(u));
    const previousUrls = pendingObjectUrlsRef.current;
    pendingObjectUrlsRef.current = nextUrls;
    revokePendingObjectUrls(previousUrls);
    setPendingMessages(rows);
  }, [myUid, activeThread, revokePendingObjectUrls]);

  useEffect(() => {
    void refreshOutboxState();
    const handler = () => void refreshOutboxState();
    window.addEventListener('nexora:messaging-outbox-updated', handler);
    return () => {
      window.removeEventListener('nexora:messaging-outbox-updated', handler);
    };
  }, [refreshOutboxState]);

  useEffect(() => {
    return () => {
      revokePendingObjectUrls(pendingObjectUrlsRef.current);
      pendingObjectUrlsRef.current = [];
    };
  }, [revokePendingObjectUrls]);

  const mergedMessages = useMemo(
    () => mergeChatMessagesWithPending(serverMessages, pendingMessages),
    [serverMessages, pendingMessages],
  );

  // Track mobile visualViewport height so soft keyboard never hides composer
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const handleResize = () => {
      if (window.innerWidth < 1024 && activeThread) {
        const headerOffset = standalone ? 56 : 56;
        setMobileViewportHeight(Math.max(300, Math.round(vv.height - headerOffset)));
      } else {
        setMobileViewportHeight(null);
      }
    };
    handleResize();
    vv.addEventListener('resize', handleResize);
    window.addEventListener('resize', handleResize);
    return () => {
      vv.removeEventListener('resize', handleResize);
      window.removeEventListener('resize', handleResize);
    };
  }, [activeThread, standalone]);

  const scrollMessagesToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = messagesScrollRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior });
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior, block: 'end' });
    }
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    setNewMessagesBelowCount(0);
  }, []);

  const handleMessagesScroll = useCallback(() => {
    const el = messagesScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom <= 120;
    isNearBottomRef.current = nearBottom;
    setShowScrollToBottom(!nearBottom);
    if (nearBottom) {
      setNewMessagesBelowCount(0);
    }
  }, []);

  // Smart auto-scroll on thread change or new messages
  useEffect(() => {
    const threadKey = activeThread
      ? activeThread.kind === 'direct'
        ? `d:${activeThread.conversationId}`
        : activeThread.kind === 'group'
          ? `g:${activeThread.groupId}`
          : `w:${activeThread.conversationId}`
      : '';

    const activeCount = activeThread?.kind === 'whatsapp' ? waMessages.length : mergedMessages.length;
    const threadChanged = prevThreadKeyRef.current !== threadKey;
    const prevCount = prevMessageCountRef.current;
    prevThreadKeyRef.current = threadKey;
    prevMessageCountRef.current = activeCount;

    if (!activeThread || activeCount === 0) return;

    if (threadChanged) {
      window.requestAnimationFrame(() => scrollMessagesToBottom('auto'));
      return;
    }

    if (activeCount > prevCount) {
      if (activeThread.kind === 'whatsapp') {
        if (isNearBottomRef.current) {
          window.requestAnimationFrame(() => scrollMessagesToBottom('smooth'));
        }
      } else {
        const latest = mergedMessages[mergedMessages.length - 1];
        if (isNearBottomRef.current || latest?.senderUid === myUid) {
          window.requestAnimationFrame(() => scrollMessagesToBottom('smooth'));
        } else {
          setNewMessagesBelowCount((c) => c + (mergedMessages.length - prevCount));
        }
      }
    }
  }, [mergedMessages, waMessages, activeThread, myUid, scrollMessagesToBottom]);

  // Mark messages delivered & read when viewing active thread
  useEffect(() => {
    if (!myUid || !activeThread || activeThread.kind === 'whatsapp' || serverMessages.length === 0) return;

    if (activeThread.kind === 'direct') {
      const conv = directConversations.find((c) => c.id === activeThread.conversationId);
      const unreadHint = conv?.unreadByUid?.[myUid] || 0;
      void markDirectMessagesDelivered(activeThread.conversationId, myUid, serverMessages);
      void markDirectConversationRead(activeThread.conversationId, myUid, serverMessages, unreadHint);
    } else {
      const membership = groupMemberships.find((g) => g.groupId === activeThread.groupId);
      const unreadHint = membership?.unreadCount || 0;
      void markGroupMessagesRead(activeThread.groupId, myUid, serverMessages, unreadHint);
    }
  }, [myUid, activeThread, serverMessages, directConversations, groupMemberships]);

  const conversationsWithOutbox = useMemo(
    () =>
      overlayOutboxOnDirectConversations({
        conversations: directConversations,
        outboxItems: userOutboxItems,
        currentUid: myUid,
        language,
      }),
    [directConversations, userOutboxItems, myUid, language],
  );

  const groupsWithOutbox = useMemo(
    () =>
      overlayOutboxOnGroupMemberships({
        groups: groupMemberships,
        outboxItems: userOutboxItems,
        currentUid: myUid,
        language,
      }),
    [groupMemberships, userOutboxItems, myUid, language],
  );

  // Filtered Sidebar Lists
  const activeDirectConv = useMemo(() => {
    if (activeThread?.kind !== 'direct') return null;
    return conversationsWithOutbox.find((c) => c.id === activeThread.conversationId) || null;
  }, [activeThread, conversationsWithOutbox]);

  const activeDirectPeer: DirectConversationParticipantSnapshot | null = useMemo(() => {
    if (activeThread?.kind !== 'direct') return null;
    const live = profileMap.get(activeThread.peerUid);
    const snap = activeDirectConv?.participantProfiles?.[activeThread.peerUid];
    return {
      uid: activeThread.peerUid,
      displayName: live?.displayName || snap?.displayName || 'NEXORA User',
      photoUrl: live?.photoUrl || snap?.photoUrl,
      businessName: live?.businessName || snap?.businessName,
      role: live?.role || snap?.role,
    };
  }, [activeThread, profileMap, activeDirectConv]);

  const activePeerProfile = useMemo(() => {
    if (activeThread?.kind !== 'direct') return undefined;
    return profileMap.get(activeThread.peerUid);
  }, [activeThread, profileMap]);

  const activePeerOnline = useMemo(() => {
    return isUserEffectivelyOnline(activePeerProfile?.isOnline, activePeerProfile?.lastSeenAtIso);
  }, [activePeerProfile]);

  const activePeerStatusText = useMemo(() => {
    if (activePeerOnline) return t('messages.onlineLabel');
    const lastSeen = formatLastSeenLabel(activePeerProfile?.lastSeenAtIso, language);
    if (lastSeen) return lastSeen;
    return activeDirectPeer?.businessName || t('messages.offlineLabel');
  }, [activePeerOnline, activePeerProfile, activeDirectPeer, language, t]);

  const activePairBlockStatus = useMemo(() => {
    if (activeThread?.kind !== 'direct' || !myUid) {
      return { blockedByMe: false, blockedMe: false, anyBlocked: false };
    }
    return isBlockPairActive(messagingBlocks, myUid, activeThread.peerUid);
  }, [activeThread, messagingBlocks, myUid]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversationsWithOutbox.filter((conv) => {
      const peerUid = conv.participantUids.find((u) => u !== myUid) || '';
      const livePeer = profileMap.get(peerUid);
      const snapPeer = conv.participantProfiles?.[peerUid];
      const peerName = livePeer?.displayName || snapPeer?.displayName || '';
      const bizName = livePeer?.businessName || snapPeer?.businessName || '';
      if (!q) return true;
      return `${peerName} ${bizName} ${conv.lastMessage || ''}`.toLowerCase().includes(q);
    });
  }, [conversationsWithOutbox, myUid, profileMap, searchQuery]);

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return groupsWithOutbox.filter((gm) => {
      if (!q) return true;
      return `${gm.groupName} ${gm.lastMessage || ''}`.toLowerCase().includes(q);
    });
  }, [groupsWithOutbox, searchQuery]);

  const filteredContacts = useMemo(
    () =>
      filterDirectoryProfilesForSearch(messagingProfiles, {
        currentUid: myUid,
        queryText: searchQuery,
        blocks: messagingBlocks,
      }),
    [messagingProfiles, myUid, searchQuery, messagingBlocks],
  );

  const myBlockedList = useMemo(
    () => messagingBlocks.filter((b) => b.blockerUid === myUid),
    [messagingBlocks, myUid],
  );

  const filteredWaConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return waConversations;
    return waConversations.filter((c) =>
      `${c.customerName || ''} ${c.customerPhoneE164} ${c.lastMessagePreview || ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [waConversations, searchQuery]);

  const waUnreadTotal = useMemo(
    () => waConversations.reduce((acc, c) => acc + Math.max(0, Number(c.unreadCount) || 0), 0),
    [waConversations],
  );

  // Handlers
  const syncThreadParams = useCallback(
    (next: { chat?: string; group?: string; wa?: string; tab?: SidebarTab }) => {
      const params = new URLSearchParams();
      if (fromSource) params.set('from', fromSource);
      if (next.tab) params.set('tab', next.tab);
      if (next.chat) params.set('chat', next.chat);
      if (next.group) params.set('group', next.group);
      if (next.wa) params.set('wa', next.wa);
      setSearchParams(params);
    },
    [fromSource, setSearchParams],
  );

  const openDirectChatWithUser = async (target: MessagingProfile | DirectConversationParticipantSnapshot) => {
    if (!myUid || target.uid === myUid) return;
    const convId = buildDirectConversationId(myUid, target.uid);
    setActiveThread({ kind: 'direct', conversationId: convId, peerUid: target.uid });
    syncThreadParams({ chat: convId });
    try {
      await ensureDirectConversation({
        myProfile: mySnapshot,
        peerProfile: {
          uid: target.uid,
          displayName: target.displayName,
          photoUrl: target.photoUrl,
          businessName: target.businessName,
          role: target.role,
        },
      });
    } catch (err) {
      if (isOnline && !isLikelyNetworkFailure(err)) {
        showToast(getFriendlyErrorMessage(err), 'error');
      }
    }
  };

  useEffect(() => {
    if (!myUid) {
      setConnectRequests([]);
      setFollowedTargetIds(new Set());
      return;
    }
    const unsub = subscribeMyConnectRequests(myUid, setConnectRequests);
    void fetchSocialFollowingForUser(myUid)
      .then((rows) => setFollowedTargetIds(new Set(rows.map((r) => r.targetId || r.businessId))))
      .catch(() => undefined);
    return () => unsub();
  }, [myUid]);

  const incomingConnectRequests = useMemo(
    () =>
      connectRequests.filter(
        (r) => r.status === 'pending' && r.recipientUid === myUid,
      ),
    [connectRequests, myUid],
  );

  const dmParamUid = searchParams.get('dm')?.trim() || '';
  const handledDmRef = useRef<string>('');
  useEffect(() => {
    if (!myUid || !dmParamUid || dmParamUid === myUid) return;
    if (handledDmRef.current === dmParamUid) return;
    const peer = profileMap.get(dmParamUid);
    if (peer) {
      handledDmRef.current = dmParamUid;
      void openDirectChatWithUser(peer);
    }
  }, [myUid, dmParamUid, profileMap]);

  const handleConnectToggle = async (target: MessagingProfile) => {
    if (!myUid || target.uid === myUid) return;
    const rel = resolveConnectionRelationship(connectRequests, myUid, target.uid);
    const key = rel.request?.id || target.uid;
    setConnectActionId(key);
    try {
      if (rel.state === 'incoming_pending' && rel.request) {
        await acceptConnectRequest({
          requestId: rel.request.id,
          responderUid: myUid,
          responderName: mySnapshot.displayName,
          responderBusinessName: mySnapshot.businessName,
        });
        showToast(t('connect.acceptedToast', 'Connection accepted.'));
      } else if ((rel.state === 'outgoing_pending' || rel.state === 'connected') && rel.request) {
        await removeConnectionOrCancelRequest(rel.request.id);
      } else {
        await sendConnectRequest({
          requesterUid: myUid,
          requesterName: mySnapshot.displayName,
          requesterPhotoUrl: mySnapshot.photoUrl,
          requesterBusinessName: mySnapshot.businessName,
          recipientUid: target.uid,
          recipientName: target.displayName,
          recipientPhotoUrl: target.photoUrl,
          recipientBusinessName: target.businessName,
        });
        showToast(t('connect.requestSentToast', 'Connection request sent.'));
      }
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setConnectActionId(null);
    }
  };

  const handleToggleFollowUser = async (target: MessagingProfile) => {
    if (!myUid || target.uid === myUid) return;
    const currentlyFollowing = followedTargetIds.has(target.uid);
    setFollowedTargetIds((prev) => {
      const next = new Set(prev);
      if (currentlyFollowing) next.delete(target.uid);
      else next.add(target.uid);
      return next;
    });
    try {
      await toggleSocialFollow({
        businessId: target.uid,
        businessName: target.businessName || target.displayName,
        businessOwnerId: target.uid,
        followerUid: myUid,
        followerName: mySnapshot.displayName,
        currentlyFollowing,
        targetType: 'user',
        targetId: target.uid,
      });
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const openExistingConversation = (conv: DirectConversation) => {
    const peerUid = conv.participantUids.find((u) => u !== myUid) || '';
    if (!peerUid) return;
    setActiveThread({ kind: 'direct', conversationId: conv.id, peerUid });
    syncThreadParams({ chat: conv.id });
  };

  const openGroupChat = (groupId: string) => {
    setActiveThread({ kind: 'group', groupId });
    syncThreadParams({ group: groupId });
  };

  const openWhatsAppThread = (conv: WhatsAppConversationRecord) => {
    if (!FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING) return;
    setSidebarTab('whatsapp');
    setActiveThread({ kind: 'whatsapp', conversationId: conv.id });
    syncThreadParams({ tab: 'whatsapp', wa: conv.id });
  };

  const handleSendWhatsAppMessage = async (modeOverride?: 'template' | 'auto' | 'text') => {
    if (
      !activeBusiness?.id ||
      activeThread?.kind !== 'whatsapp' ||
      !waActiveConv ||
      waSending
    ) {
      return;
    }
    const mode = modeOverride || (waWithinWindow ? 'text' : 'template');
    const cleanText = waDraftText.trim();
    const cleanMedia = waMediaUrl.trim();
    if (mode === 'text' && !cleanText && !cleanMedia) return;

    setWaSending(true);
    try {
      const res = await sendConnectWhatsAppMessageApi({
        businessId: activeBusiness.id,
        businessName: activeBusiness.name,
        conversationId: waActiveConv.id,
        customerPhone: waActiveConv.customerPhoneE164,
        customerName: waActiveConv.customerName,
        text: cleanText || undefined,
        mediaUrl: cleanMedia || undefined,
        mediaType: cleanMedia ? waMediaType : undefined,
        messageMode: mode,
        consentGranted: true,
        language,
        idempotencyKey: `inbox_${waActiveConv.id}_${Date.now()}`,
      });
      if (res.sent) {
        setWaDraftText('');
        setWaMediaUrl('');
        setWaShowMediaInput(false);
        showToast(t('whatsappBiz.status.sentSuccess'));
        await Promise.all([
          loadActiveWaThread(waActiveConv.id, false),
          loadWaConversations(),
        ]);
      } else {
        showToast(res.error || t('whatsappBiz.status.failed'), 'error');
        await loadActiveWaThread(waActiveConv.id, false);
      }
    } finally {
      setWaSending(false);
    }
  };

  const clearWaNewAttachment = useCallback(() => {
    setWaNewAttachment((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    waNewIdempotencyKeyRef.current = '';
  }, []);

  const resetWaNewChatForm = useCallback(() => {
    clearWaNewAttachment();
    setWaNewPhone('');
    setWaNewName('');
    setWaNewMessage('');
    setWaNewError(null);
    setWaNewSuccess(null);
    setWaNewUploadPct(null);
    waNewIdempotencyKeyRef.current = '';
  }, [clearWaNewAttachment]);

  useEffect(() => {
    return () => {
      if (waNewAttachment?.previewUrl) URL.revokeObjectURL(waNewAttachment.previewUrl);
    };
  }, [waNewAttachment]);

  const handleSelectWaNewAttachment = (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: 'image' | 'document',
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setWaNewError(null);
    setWaNewSuccess(null);

    if (kind === 'image') {
      const mime = (file.type || '').trim().toLowerCase();
      const validImageMime = mime === 'image/jpeg' || mime === 'image/jpg' || mime === 'image/png';
      if (!validImageMime || file.size <= 0 || file.size > 5 * 1024 * 1024) {
        setWaNewError(t('whatsappBiz.inbox.unsupportedAttachmentError'));
        return;
      }
      const previewUrl = URL.createObjectURL(file);
      setWaNewAttachment((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return {
          file,
          kind: 'image',
          mimeType: mime === 'image/jpg' ? 'image/jpeg' : mime,
          previewUrl,
        };
      });
      waNewIdempotencyKeyRef.current = '';
      return;
    }

    const check = validateChatAttachmentFile(file, 'document', { language });
    if (!check.valid) {
      setWaNewError(check.message || t('whatsappBiz.inbox.unsupportedAttachmentError'));
      return;
    }
    setWaNewAttachment((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return {
        file,
        kind: 'document',
        mimeType: check.normalizedMime || file.type || 'application/pdf',
      };
    });
    waNewIdempotencyKeyRef.current = '';
  };

  const handleStartNewWhatsAppChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusiness?.id || waSending || waNewUploading || waNewSubmittingRef.current) return;
    setWaNewError(null);
    setWaNewSuccess(null);

    const countryLower = String(activeBusiness.country || '').trim().toLowerCase();
    const dialCode =
      countryLower.includes('kenya') || countryLower === 'ke'
        ? '+254'
        : countryLower.includes('uganda') || countryLower === 'ug'
          ? '+256'
          : '+255';
    const phoneClean = waNewPhone.trim();
    const normalizedPhone = normalizeWhatsAppPhone(
      phoneClean,
      phoneClean.startsWith('+') ? undefined : dialCode,
    );
    if (!normalizedPhone) {
      setWaNewError(t('whatsappBiz.inbox.invalidPhoneError'));
      return;
    }
    if (!waNewConsent) {
      setWaNewError(t('whatsappBiz.inbox.consentRequiredError'));
      return;
    }
    const cleanText = waNewMessage.trim();
    if (!cleanText && !waNewAttachment) {
      setWaNewError(t('whatsappBiz.inbox.emptyMessageError'));
      return;
    }

    waNewSubmittingRef.current = true;
    setWaSending(true);
    try {
      let uploadedMediaUrl: string | undefined;
      let uploadedMediaType: 'image' | 'document' | undefined;
      let uploadedFilename: string | undefined;

      if (waNewAttachment) {
        setWaNewUploading(true);
        setWaNewUploadPct(0);
        try {
          const uploaded = await uploadBlobToCloudinarySigned({
            scope: 'chat_media',
            blob: waNewAttachment.file,
            mimeType: waNewAttachment.mimeType,
            fileName: waNewAttachment.file.name,
            businessId: activeBusiness.id,
            onProgress: (prog) => setWaNewUploadPct(prog.pct),
          });
          uploadedMediaUrl = uploaded.url;
          uploadedMediaType = waNewAttachment.kind;
          uploadedFilename = waNewAttachment.file.name;
        } catch (uploadErr) {
          const msg =
            uploadErr instanceof Error && uploadErr.message
              ? uploadErr.message
              : t('whatsappBiz.inbox.attachmentUploadFailed');
          setWaNewError(msg);
          showToast(msg, 'error');
          return;
        } finally {
          setWaNewUploading(false);
          setWaNewUploadPct(null);
        }
      }

      if (!waNewIdempotencyKeyRef.current) {
        waNewIdempotencyKeyRef.current = `new_inbox_${activeBusiness.id}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      }

      const res = await sendConnectWhatsAppMessageApi({
        businessId: activeBusiness.id,
        businessName: activeBusiness.name,
        customerPhone: normalizedPhone,
        customerName: waNewName.trim() || undefined,
        text: cleanText || undefined,
        ...(uploadedMediaUrl
          ? {
              mediaUrl: uploadedMediaUrl,
              mediaType: uploadedMediaType,
              filename: uploadedFilename,
            }
          : {}),
        messageMode: 'auto',
        consentGranted: waNewConsent,
        language,
        idempotencyKey: waNewIdempotencyKeyRef.current,
      });
      if (res.sent && res.conversationId) {
        const successLabel = t('whatsappBiz.status.sentSuccess');
        setWaNewSuccess(successLabel);
        showToast(successLabel);
        resetWaNewChatForm();
        setWaNewOpen(false);
        await loadWaConversations();
        setActiveThread({ kind: 'whatsapp', conversationId: res.conversationId });
        syncThreadParams({ tab: 'whatsapp', wa: res.conversationId });
      } else {
        const errMsg = res.error || t('whatsappBiz.status.failed');
        setWaNewError(errMsg);
        showToast(errMsg, 'error');
      }
    } finally {
      waNewSubmittingRef.current = false;
      setWaSending(false);
    }
  };

  const handleRetryWaMessage = async (msgId: string) => {
    if (!activeBusiness?.id || activeThread?.kind !== 'whatsapp' || waRetryingId) return;
    setWaRetryingId(msgId);
    try {
      const res = await retryWhatsAppMessageApi({
        messageId: msgId,
        businessId: activeBusiness.id,
      });
      if (res.sent) {
        showToast(t('whatsappBiz.status.sentSuccess'));
      } else {
        showToast(res.error || t('whatsappBiz.status.failed'), 'error');
      }
      await loadActiveWaThread(activeThread.conversationId, false);
    } finally {
      setWaRetryingId(null);
    }
  };

  const handleSelectAttachment = (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: 'image' | 'document' | 'video',
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const check = validateChatAttachmentFile(file, kind, { language });
    if (!check.valid) {
      showToast(check.message || t('messages.errors.unsupportedFile'), 'error');
      return;
    }
    if (pendingAttachment?.previewUrl) URL.revokeObjectURL(pendingAttachment.previewUrl);
    const previewUrl = kind === 'image' || kind === 'video' ? URL.createObjectURL(file) : undefined;
    setPendingAttachment({
      messageType: kind,
      blob: file,
      fileName: file.name,
      mimeType: check.normalizedMime,
      previewUrl,
    });
  };

  const clearPendingAttachment = () => {
    if (pendingAttachment?.previewUrl) URL.revokeObjectURL(pendingAttachment.previewUrl);
    setPendingAttachment(null);
  };

  const handleSendMessage = async (voicePayload?: {
    blob: Blob;
    fileName: string;
    mimeType: string;
    durationSec: number;
  }) => {
    if (!activeThread || !myUid || sending) return;
    if (activeThread.kind === 'direct' && activePairBlockStatus.anyBlocked) {
      showToast(t('messages.moderation.blockedCannotSend'), 'error');
      return;
    }

    const messageType: ChatMessageType = voicePayload
      ? 'voice'
      : pendingAttachment
        ? pendingAttachment.messageType
        : 'text';
    const textToSend = draftText.trim();

    if (messageType === 'text' && !textToSend && !sharedRecord) {
      return;
    }

    setSending(true);
    setUploadPct(voicePayload || pendingAttachment ? 5 : null);

    try {
      const attachmentArg = voicePayload
        ? {
            blob: voicePayload.blob,
            fileName: voicePayload.fileName,
            mimeType: voicePayload.mimeType,
            durationSec: voicePayload.durationSec,
          }
        : pendingAttachment
          ? {
              blob: pendingAttachment.blob,
              fileName: pendingAttachment.fileName,
              mimeType: pendingAttachment.mimeType,
            }
          : null;

      if (activeThread.kind === 'direct' && activeDirectPeer) {
        const res = await sendDirectMessageOfflineFirst({
          myProfile: mySnapshot,
          peerProfile: activeDirectPeer,
          messageType,
          text: textToSend,
          attachmentFile: attachmentArg,
          replyTo: replyTo || undefined,
          sharedBusinessRef: sharedRecord || undefined,
          language,
          onUploadProgress: (pct) => setUploadPct(pct),
        });
        if (res.mode === 'queued_offline') {
          showToast(t('messages.queuedOfflineNotice'));
        }
      } else if (activeThread.kind === 'group' && activeGroupDoc) {
        const res = await sendGroupMessageOfflineFirst({
          group: activeGroupDoc,
          members: activeGroupMembers,
          senderProfile: mySnapshot,
          messageType,
          text: textToSend,
          attachmentFile: attachmentArg,
          replyTo: replyTo || undefined,
          sharedBusinessRef: sharedRecord || undefined,
          language,
          onUploadProgress: (pct) => setUploadPct(pct),
        });
        if (res.mode === 'queued_offline') {
          showToast(t('messages.queuedOfflineNotice'));
        }
      }

      setDraftText('');
      clearPendingAttachment();
      setReplyTo(null);
      setSharedRecord(null);
      setVoiceMode(false);
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSending(false);
      setUploadPct(null);
    }
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    const textToCopy = msg.text?.trim() || msg.mediaName?.trim() || '';
    if (!textToCopy) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(textToCopy);
      } else {
        const helper = document.createElement('textarea');
        helper.value = textToCopy;
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.focus();
        helper.select();
        document.execCommand('copy');
        document.body.removeChild(helper);
      }
      setCopiedMsgId(msg.id);
      showToast(t('messages.copiedNotice', { defaultValue: 'Message copied.' }));
      window.setTimeout(() => {
        setCopiedMsgId((cur) => (cur === msg.id ? null : cur));
      }, 2000);
    } catch {
      showToast(t('messages.copyFailed', { defaultValue: 'Could not copy message.' }), 'error');
    }
  };

  const handleDeleteMessage = async (msg: ChatMessage) => {
    if (!activeThread || activeThread.kind === 'whatsapp' || msg.pendingOffline || msg.isDeleted) return;
    try {
      await softDeleteChatMessage({
        scope: activeThread.kind,
        conversationOrGroupId:
          activeThread.kind === 'direct' ? activeThread.conversationId : activeThread.groupId,
        messageId: msg.id,
      });
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const handleAcceptInvite = async (inv: GroupInvite) => {
    setInviteActionId(inv.id);
    try {
      await acceptGroupInvite({ invite: inv, myProfile: mySnapshot });
      showToast(t('messages.groups.inviteAcceptedFeedback', { name: inv.groupName }));
      setSidebarTab('groups');
      openGroupChat(inv.groupId);
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setInviteActionId(null);
    }
  };

  const handleDeclineInvite = async (inv: GroupInvite) => {
    setInviteActionId(inv.id);
    try {
      await declineGroupInvite(inv);
    } catch (err) {
      showToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setInviteActionId(null);
    }
  };

  const isGroupAdmin = useMemo(() => {
    if (activeThread?.kind !== 'group' || !activeGroupDoc) return false;
    if (activeGroupDoc.createdBy === myUid) return true;
    return activeGroupMembers.some((m) => m.uid === myUid && m.role === 'admin');
  }, [activeThread, activeGroupDoc, activeGroupMembers, myUid]);

  const navigateSharedRef = (ref: ChatSharedBusinessRef) => {
    if (ref.entityType === 'product') navigate('/inventory');
    else if (ref.entityType === 'sale') navigate('/sales');
    else if (ref.entityType === 'debt') navigate('/debts');
    else if (ref.entityType === 'shipment') {
      if (FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE && activeBusiness) {
        navigate('/logistics');
      } else {
        const candidate = extractTrackingCodeFromInput(ref.title || ref.subtitle || '');
        if (candidate && isValidTrackingCodeFormat(candidate)) {
          navigate(`/track/${encodeURIComponent(candidate)}`);
        } else {
          navigate('/track');
        }
      }
    }
  };

  const handleSyncAllOutbox = async () => {
    if (!myUid || !isOnline || syncingOutbox) return;
    setSyncingOutbox(true);
    try {
      await flushMessagingOutbox(myUid, { force: true });
    } finally {
      setSyncingOutbox(false);
    }
  };

  const handleRetryOutboxMessage = async (msg: ChatMessage) => {
    if (!myUid || !msg.pendingOffline) return;
    const outboxId = `outbox_${msg.clientMessageId || msg.id}`;
    setOutboxActionId(outboxId);
    try {
      await retrySingleOutboxMessage(myUid, outboxId);
    } finally {
      setOutboxActionId(null);
    }
  };

  const handleDiscardOutboxMessage = async (msg: ChatMessage) => {
    if (!myUid || !msg.pendingOffline) return;
    const outboxId = `outbox_${msg.clientMessageId || msg.id}`;
    setOutboxActionId(outboxId);
    try {
      await discardSingleOutboxMessage(myUid, outboxId);
    } finally {
      setOutboxActionId(null);
    }
  };

  const renderDeliveryIcon = (msg: ChatMessage) => {
    if (msg.senderUid !== myUid) return null;
    if (msg.pendingOffline) {
      if (msg.offlineSyncStatus === 'failed') {
        return (
          <AlertCircle
            className="w-3.5 h-3.5 text-rose-400"
            aria-label={t('messages.offlineFailedTag')}
          />
        );
      }
      if (msg.offlineSyncStatus === 'syncing') {
        return (
          <Loader2
            className="w-3.5 h-3.5 animate-spin text-teal-400"
            aria-label={t('messages.sendingLabel')}
          />
        );
      }
      return <Clock className="w-3.5 h-3.5 text-amber-400" aria-label={t('messages.pendingQueueTag')} />;
    }
    const status = resolveMessageDeliveryStatus(
      msg,
      activeThread?.kind === 'direct' ? activeThread.peerUid : undefined,
    );
    if (status === 'sending') {
      return <Clock className="w-3.5 h-3.5 text-slate-400" aria-label={t('messages.statusSending')} />;
    }
    if (status === 'sent') {
      return <Check className="w-3.5 h-3.5 text-slate-400" aria-label={t('messages.statusSent')} />;
    }
    if (status === 'delivered') {
      return (
        <CheckCheck className="w-3.5 h-3.5 text-slate-400" aria-label={t('messages.statusDelivered')} />
      );
    }
    return <CheckCheck className="w-3.5 h-3.5 text-teal-400" aria-label={t('messages.statusRead')} />;
  };

  const showEmbeddedReturnBar =
    !standalone &&
    (fromSource === 'driver' ||
      fromSource === 'track' ||
      fromSource === 'logistics' ||
      fromSource === 'hub');

  const isMobileThreadOpen = Boolean(activeThread);

  const outerHeightClass = standalone
    ? isMobileThreadOpen
      ? 'h-[calc(100dvh-3.5rem)] sm:h-[calc(100dvh-4.5rem)]'
      : 'h-[calc(100dvh-4.5rem)]'
    : showEmbeddedReturnBar
      ? isMobileThreadOpen
        ? 'h-[calc(100dvh-3.5rem)] lg:h-[calc(100dvh-10.5rem)]'
        : 'h-[calc(100dvh-11.5rem)] lg:h-[calc(100dvh-10.5rem)]'
      : isMobileThreadOpen
        ? 'h-[calc(100dvh-3.5rem)] sm:h-[calc(100dvh-8.5rem)] lg:h-[calc(100dvh-7.5rem)]'
        : 'h-[calc(100dvh-8.5rem)] lg:h-[calc(100dvh-7.5rem)]';

  const content = (
    <div className={`flex flex-col ${isMobileThreadOpen ? 'gap-0 sm:gap-3' : 'gap-3'}`}>
      {/* Cross-Service Return Strip when coming from FATILIA MZIGO / Hub */}
      {showEmbeddedReturnBar && (
        <div
          className={`px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 items-center justify-between gap-3 ${
            isMobileThreadOpen ? 'hidden sm:flex' : 'flex'
          }`}
        >
          <Link
            to={backRoute}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#101B35] dark:text-white hover:text-[#079B87] dark:hover:text-teal-300 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
            <span>{backLabel}</span>
          </Link>
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
            {t('nexoraConnect.brandTitle')}
          </span>
        </div>
      )}

      {/* Staged Shipment Context Notice (when user navigated from a shipment but hasn't picked a thread yet) */}
      {!activeThread && sharedRecord?.entityType === 'shipment' && (
        <div className="px-3.5 py-2.5 rounded-xl bg-teal-50/90 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-xs text-[#066B5D] dark:text-teal-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Package className="w-4 h-4 shrink-0 text-[#079B87]" />
            <span className="font-medium truncate">
              {t('nexoraConnect.shipmentPrefillBanner', { code: sharedRecord.title })}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSharedRecord(null)}
            aria-label={t('common.close')}
            className="p-1 rounded hover:bg-teal-100 dark:hover:bg-teal-900/50 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Cached Outbox Sync Strip */}
      {userOutboxItems.length > 0 && (() => {
        const failedCount = userOutboxItems.filter((i) => i.status === 'failed').length;
        const syncingCount = userOutboxItems.filter((i) => i.status === 'syncing').length;
        return (
          <div
            className={`px-3.5 py-2 bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2.5 ${
              isMobileThreadOpen ? 'rounded-none border-x-0 border-t-0 sm:rounded-xl sm:border' : 'rounded-xl'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {syncingCount > 0 || syncingOutbox ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#079B87] shrink-0" />
              ) : failedCount > 0 ? (
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              ) : (
                <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              )}
              <div className="min-w-0">
                <span className="font-semibold">
                  {t('messages.outboxBannerPending', { count: userOutboxItems.length })}
                </span>
                {failedCount > 0 && (
                  <span className="ms-2 text-rose-700 dark:text-rose-300 font-medium">
                    · {t('messages.outboxBannerFailed', { count: failedCount })}
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              disabled={!isOnline || syncingOutbox}
              onClick={() => void handleSyncAllOutbox()}
              className="inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg bg-[#101B35] dark:bg-[#079B87] text-white text-[11px] font-semibold disabled:opacity-45 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingOutbox ? 'animate-spin' : ''}`} />
              <span>{t('messages.syncOutboxBtn')}</span>
            </button>
          </div>
        );
      })()}

      {/* Feedback Toast */}
      {toastMsg && (
        <div
          role="status"
          className={`px-4 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
            toastMsg.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300'
              : 'bg-teal-50 dark:bg-teal-950/50 border-teal-200 dark:border-teal-800 text-[#066B5D] dark:text-teal-300'
          }`}
        >
          <span>{toastMsg.text}</span>
          <button type="button" onClick={() => setToastMsg(null)} aria-label={t('common.close')}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Two-Column Messaging Shell */}
      <div
        style={
          isMobileThreadOpen && mobileViewportHeight
            ? { height: `${mobileViewportHeight}px` }
            : undefined
        }
        className={`${outerHeightClass} ${
          isMobileThreadOpen
            ? 'min-h-0 rounded-none border-0 sm:min-h-[520px] sm:rounded-2xl sm:border'
            : 'min-h-[460px] sm:min-h-[520px] rounded-2xl border'
        } bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 overflow-hidden flex shadow-[0_1px_3px_rgba(16,27,53,0.04)]`}
      >
        {/* LEFT PANE: Conversations, Groups, Invites, User Directory */}
        <aside
          className={`${
            activeThread ? 'hidden lg:flex' : 'flex'
          } w-full lg:w-[340px] xl:w-[370px] shrink-0 flex-col border-e border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900`}
        >
          {/* Left Header */}
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#101B35] flex items-center justify-center shrink-0">
                  <NexoraConnectIcon className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <h1 className="text-base font-display font-bold text-[#101B35] dark:text-white truncate">
                    {t('nexoraConnect.brandTitle')}
                  </h1>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {messagingUnreadSummary.totalUnread > 0
                      ? t('messages.unreadSummaryLabel', { count: messagingUnreadSummary.totalUnread })
                      : t('messages.subtitle')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCreateGroupOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('messages.groups.newBtn')}</span>
              </button>
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('messages.searchPlaceholder')}
                className="w-full ps-9 pe-3 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
              />
            </div>

            {/* Navigation Tabs (Chats, Groups, Invites, Directory; Business WhatsApp hidden when general WA UI is disabled) */}
            <div
              className={`grid ${FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING ? 'grid-cols-5' : 'grid-cols-4'} gap-1 bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800`}
            >
              {(
                [
                  {
                    id: 'chats' as const,
                    label: t('messages.tabs.chats'),
                    count: messagingUnreadSummary.unreadDirectCount,
                  },
                  {
                    id: 'groups' as const,
                    label: t('messages.tabs.groups'),
                    count: messagingUnreadSummary.unreadGroupCount,
                  },
                  ...(FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING
                    ? [
                        {
                          id: 'whatsapp' as const,
                          label: t('messages.tabs.whatsapp'),
                          count: waUnreadTotal,
                        },
                      ]
                    : []),
                  {
                    id: 'invites' as const,
                    label: t('messages.tabs.invites'),
                    count:
                      messagingUnreadSummary.pendingInvitesCount +
                      incomingConnectRequests.length,
                  },
                  {
                    id: 'contacts' as const,
                    label: t('messages.tabs.contacts'),
                    count: 0,
                  },
                ]
              ).map((tab) => {
                const active = sidebarTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setSidebarTab(tab.id);
                      if (tab.id === 'whatsapp') void loadWaConversations();
                    }}
                    className={`min-h-[34px] px-1 rounded-lg text-[10px] sm:text-[11px] font-semibold flex items-center justify-center gap-0.5 transition-colors ${
                      active
                        ? 'bg-[#101B35] text-white dark:bg-[#079B87]'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <span className="truncate">{tab.label}</span>
                    {tab.count > 0 && (
                      <span
                        className={`px-1 py-0.2 rounded-md text-[9px] font-mono-tabular font-bold ${
                          active ? 'bg-white/20 text-white' : 'bg-[#079B87] text-white'
                        }`}
                      >
                        {tab.count > 99 ? '99+' : tab.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Left Pane Body */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {sidebarTab === 'chats' && (
              <>
                {filteredConversations.length === 0 ? (
                  <div className="p-6 text-center space-y-3">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t('messages.emptyChats')}
                    </p>
                    <button
                      type="button"
                      onClick={() => setSidebarTab('contacts')}
                      className="px-4 min-h-[38px] rounded-xl bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 text-xs font-semibold text-[#066B5D] dark:text-teal-300"
                    >
                      {t('messages.findUsersBtn')}
                    </button>
                  </div>
                ) : (
                  filteredConversations.map((conv) => {
                    const peerUid = conv.participantUids.find((u) => u !== myUid) || '';
                    const livePeer = profileMap.get(peerUid);
                    const snapPeer = conv.participantProfiles?.[peerUid];
                    const name = livePeer?.displayName || snapPeer?.displayName || 'NEXORA User';
                    const photo = livePeer?.photoUrl || snapPeer?.photoUrl;
                    const online = isUserEffectivelyOnline(livePeer?.isOnline, livePeer?.lastSeenAtIso);
                    const unread = conv.unreadByUid?.[myUid] || 0;
                    const selected =
                      activeThread?.kind === 'direct' && activeThread.conversationId === conv.id;

                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => openExistingConversation(conv)}
                        className={`w-full p-3.5 flex items-center gap-3 text-start transition-colors ${
                          selected
                            ? 'bg-teal-50/80 dark:bg-teal-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <AvatarBox name={name} photoUrl={photo} online={online} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-[#101B35] dark:text-white truncate">
                              {name}
                            </span>
                            {conv.lastMessageAtIso && (
                              <span className="text-[10px] font-mono-tabular text-slate-400 shrink-0">
                                {fmtDateTime(conv.lastMessageAtIso)}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <span className="text-xs text-slate-500 dark:text-slate-400 truncate flex items-center gap-1">
                              {(conv.pendingOutboxCount || 0) > 0 && (
                                <Clock
                                  className={`w-3 h-3 shrink-0 ${
                                    conv.hasFailedOutbox ? 'text-rose-500' : 'text-amber-500'
                                  }`}
                                />
                              )}
                              <span className="truncate">
                                {conv.lastMessage || t('messages.startConversationHint')}
                              </span>
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              {(conv.pendingOutboxCount || 0) > 0 && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono-tabular font-semibold ${
                                    conv.hasFailedOutbox
                                      ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                  }`}
                                >
                                  {conv.pendingOutboxCount}
                                </span>
                              )}
                              {unread > 0 && (
                                <span className="px-1.5 py-0.5 rounded-md bg-[#079B87] text-white text-[10px] font-mono-tabular font-bold shrink-0">
                                  {unread > 99 ? '99+' : unread}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </>
            )}

            {sidebarTab === 'groups' && (
              <>
                {filteredGroups.length === 0 ? (
                  <div className="p-6 text-center space-y-3">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t('messages.groups.emptyGroups')}
                    </p>
                    <button
                      type="button"
                      onClick={() => setCreateGroupOpen(true)}
                      className="px-4 min-h-[38px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold"
                    >
                      {t('messages.groups.createSubmitBtn')}
                    </button>
                  </div>
                ) : (
                  filteredGroups.map((gm) => {
                    const selected =
                      activeThread?.kind === 'group' && activeThread.groupId === gm.groupId;
                    return (
                      <button
                        key={gm.id}
                        type="button"
                        onClick={() => openGroupChat(gm.groupId)}
                        className={`w-full p-3.5 flex items-center gap-3 text-start transition-colors ${
                          selected
                            ? 'bg-teal-50/80 dark:bg-teal-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <AvatarBox name={gm.groupName} photoUrl={gm.groupPhotoUrl} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-[#101B35] dark:text-white truncate">
                              {gm.groupName}
                            </span>
                            {gm.lastMessageAtIso && (
                              <span className="text-[10px] font-mono-tabular text-slate-400 shrink-0">
                                {fmtDateTime(gm.lastMessageAtIso)}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <span className="text-xs text-slate-500 dark:text-slate-400 truncate flex items-center gap-1">
                              {(gm.pendingOutboxCount || 0) > 0 && (
                                <Clock
                                  className={`w-3 h-3 shrink-0 ${
                                    gm.hasFailedOutbox ? 'text-rose-500' : 'text-amber-500'
                                  }`}
                                />
                              )}
                              <span className="truncate">
                                {gm.lastMessage || t('messages.groups.noMessagesYet')}
                              </span>
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              {(gm.pendingOutboxCount || 0) > 0 && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono-tabular font-semibold ${
                                    gm.hasFailedOutbox
                                      ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                  }`}
                                >
                                  {gm.pendingOutboxCount}
                                </span>
                              )}
                              {gm.unreadCount > 0 && (
                                <span className="px-1.5 py-0.5 rounded-md bg-[#079B87] text-white text-[10px] font-mono-tabular font-bold shrink-0">
                                  {gm.unreadCount > 99 ? '99+' : gm.unreadCount}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </>
            )}

            {sidebarTab === 'invites' && (
              <>
                {incomingConnectRequests.length > 0 && (
                  <div className="p-3 bg-teal-50/50 dark:bg-teal-950/20 space-y-2.5 border-b border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-teal-800 dark:text-teal-300 flex items-center gap-1.5">
                      <Handshake className="w-3.5 h-3.5" />
                      <span>{t('connect.incomingRequestsTitle', 'Connection Requests')}</span>
                    </div>
                    {incomingConnectRequests.map((reqItem) => {
                      const busy = connectActionId === reqItem.id;
                      return (
                        <div
                          key={reqItem.id}
                          className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2"
                        >
                          <div className="flex items-center gap-2.5">
                            <AvatarBox
                              name={reqItem.requesterName}
                              photoUrl={reqItem.requesterPhotoUrl}
                              size="sm"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-[#101B35] dark:text-white truncate">
                                {reqItem.requesterName}
                              </div>
                              {reqItem.requesterBusinessName && (
                                <div className="text-[11px] text-slate-500 truncate">
                                  {reqItem.requesterBusinessName}
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setConnectActionId(reqItem.id);
                                void acceptConnectRequest({
                                  requestId: reqItem.id,
                                  responderUid: myUid,
                                  responderName: mySnapshot.displayName,
                                  responderBusinessName: mySnapshot.businessName,
                                })
                                  .then(() =>
                                    showToast(t('connect.acceptedToast', 'Connection accepted.')),
                                  )
                                  .catch((err) => showToast(getFriendlyErrorMessage(err), 'error'))
                                  .finally(() => setConnectActionId(null));
                              }}
                              className="flex-1 min-h-[36px] rounded-lg bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-50"
                            >
                              {t('connect.acceptBtn', 'Accept')}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setConnectActionId(reqItem.id);
                                void declineConnectRequest({
                                  requestId: reqItem.id,
                                  responderUid: myUid,
                                })
                                  .catch((err) => showToast(getFriendlyErrorMessage(err), 'error'))
                                  .finally(() => setConnectActionId(null));
                              }}
                              className="flex-1 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                            >
                              {t('connect.declineBtn', 'Decline')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {pendingGroupInvites.length === 0 && incomingConnectRequests.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    {t('messages.groups.emptyInvites')}
                  </div>
                ) : (
                  pendingGroupInvites.map((inv) => {
                    const busy = inviteActionId === inv.id;
                    return (
                      <div key={inv.id} className="p-3.5 space-y-2.5">
                        <div className="flex items-center gap-3">
                          <AvatarBox name={inv.groupName} photoUrl={inv.groupPhotoUrl} />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-semibold text-[#101B35] dark:text-white truncate">
                              {inv.groupName}
                            </div>
                            <div className="text-xs text-slate-500 truncate">
                              {t('messages.groups.invitedByLabel', { name: inv.inviterName })}
                            </div>
                          </div>
                        </div>
                        {inv.groupDescription && (
                          <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                            {inv.groupDescription}
                          </p>
                        )}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAcceptInvite(inv)}
                            className="flex-1 min-h-[36px] rounded-lg bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-50"
                          >
                            {t('messages.groups.acceptInviteBtn')}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeclineInvite(inv)}
                            className="flex-1 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                          >
                            {t('messages.groups.declineInviteBtn')}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </>
            )}

            {sidebarTab === 'contacts' && (
              <div>
                {myBlockedList.length > 0 && (
                  <div className="p-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setShowBlockedList((v) => !v)}
                      className="w-full flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Ban className="w-3.5 h-3.5 text-rose-500" />
                        {t('messages.moderation.blockedUsersCount', { count: myBlockedList.length })}
                      </span>
                      <span className="text-[#079B87]">
                        {showBlockedList ? t('common.close') : t('common.viewAll')}
                      </span>
                    </button>
                    {showBlockedList && (
                      <div className="mt-2 space-y-1.5">
                        {myBlockedList.map((blk) => (
                          <div
                            key={blk.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                          >
                            <span className="truncate font-medium">{blk.blockedName}</span>
                            <button
                              type="button"
                              onClick={() => void unblockMessagingUser(blk.blockedUid)}
                              className="text-[#079B87] font-semibold hover:underline shrink-0"
                            >
                              {t('messages.moderation.unblockBtn')}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {filteredContacts.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    {t('messages.noUsersFound')}
                  </div>
                ) : (
                  filteredContacts.map((prof) => {
                    const online = isUserEffectivelyOnline(prof.isOnline, prof.lastSeenAtIso);
                    const rel = resolveConnectionRelationship(connectRequests, myUid, prof.uid);
                    const isFollowingPeer = followedTargetIds.has(prof.uid);
                    const connectBusy =
                      connectActionId === (rel.request?.id || prof.uid);
                    return (
                      <div
                        key={prof.uid}
                        className="p-3.5 space-y-2.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => void openDirectChatWithUser(prof)}
                            className="flex items-center gap-3 min-w-0 flex-1 text-start"
                          >
                            <AvatarBox name={prof.displayName} photoUrl={prof.photoUrl} online={online} />
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-[#101B35] dark:text-white truncate">
                                {prof.displayName}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                {prof.businessName || t(`roles.${prof.role}`)}
                                {prof.country ? ` · ${prof.country}` : ''}
                              </div>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => void openDirectChatWithUser(prof)}
                            className="px-2.5 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-[#079B87] hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
                          >
                            {online ? t('messages.onlineLabel') : t('messages.messageBtn')}
                          </button>
                        </div>

                        <div className="flex items-center gap-2 ps-13">
                          <button
                            type="button"
                            disabled={connectBusy}
                            onClick={() => void handleConnectToggle(prof)}
                            className={`inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg border text-[11px] font-semibold transition-colors ${
                              rel.state === 'connected'
                                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                : rel.state === 'incoming_pending'
                                  ? 'border-teal-600 bg-teal-600 text-white'
                                  : rel.state === 'outgoing_pending'
                                    ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            <Handshake className="w-3 h-3" />
                            <span>
                              {rel.state === 'connected'
                                ? t('connect.connectedBadge', 'Connected')
                                : rel.state === 'incoming_pending'
                                  ? t('connect.acceptBtn', 'Accept')
                                  : rel.state === 'outgoing_pending'
                                    ? t('connect.pendingBtn', 'Pending')
                                    : t('connect.connectBtn', 'Connect')}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleToggleFollowUser(prof)}
                            className={`inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg text-[11px] font-semibold transition-colors ${
                              isFollowingPeer
                                ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                                : 'bg-[#101B35] dark:bg-slate-700 text-white'
                            }`}
                          >
                            {isFollowingPeer ? (
                              <>
                                <UserCheck className="w-3 h-3" />
                                <span>{t('social.followingBtn', 'Following')}</span>
                              </>
                            ) : (
                              <>
                                <UserPlus className="w-3 h-3" />
                                <span>{t('social.followBtn', 'Follow')}</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && sidebarTab === 'whatsapp' && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                <div className="p-3 bg-emerald-50/50 dark:bg-emerald-950/20 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#101B35] dark:text-white truncate flex items-center gap-1.5">
                      <MessageCircle className="w-3.5 h-3.5 text-[#079B87]" />
                      <span>{t('whatsappBiz.inbox.title')}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {activeBusiness?.name || t('whatsappBiz.inbox.noBusinessSelected')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void loadWaConversations()}
                      title={t('common.refresh', { defaultValue: 'Refresh' })}
                      className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[#079B87]"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${waLoadingConversations ? 'animate-spin' : ''}`} />
                    </button>
                    {activeBusiness && FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
                      <button
                        type="button"
                        onClick={() => setWaNewOpen((v) => !v)}
                        className="inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg bg-[#079B87] hover:bg-[#068271] text-white text-[11px] font-semibold"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t('whatsappBiz.inbox.newChatBtn')}</span>
                      </button>
                    )}
                  </div>
                </div>

                {!FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
                  <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200">
                    {t('whatsappTrackingOnly.bannerShort', {
                      defaultValue:
                        'WhatsApp is currently used exclusively for NEXORA TRACK shipment tracking links. General chats are paused; business alerts use NEXORA in-app and push notifications.',
                    })}
                  </div>
                )}

                {waNewOpen && activeBusiness && FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
                  <form
                    onSubmit={handleStartNewWhatsAppChat}
                    noValidate
                    className="p-3 bg-slate-50 dark:bg-slate-900/70 space-y-2.5 border-b border-slate-200 dark:border-slate-800"
                  >
                    <input
                      type="tel"
                      value={waNewPhone}
                      onChange={(e) => {
                        setWaNewPhone(e.target.value);
                        if (waNewError) setWaNewError(null);
                        waNewIdempotencyKeyRef.current = '';
                      }}
                      placeholder={`${t('whatsappBiz.inbox.phoneLabel')} (+255 712 345 678)`}
                      aria-label={t('whatsappBiz.inbox.phoneLabel')}
                      className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                    />
                    <input
                      type="text"
                      value={waNewName}
                      onChange={(e) => {
                        setWaNewName(e.target.value);
                        waNewIdempotencyKeyRef.current = '';
                      }}
                      placeholder={`${t('whatsappBiz.modal.recipientNameLabel')} (${t('common.optional')})`}
                      aria-label={t('whatsappBiz.modal.recipientNameLabel')}
                      className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                    />

                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="wa-new-message-composer"
                          className="text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                        >
                          {t('whatsappBiz.inbox.messageLabel')}
                        </label>
                        <span className="text-[10px] font-mono-tabular text-slate-400">
                          {waNewMessage.length}/4096
                        </span>
                      </div>
                      <textarea
                        id="wa-new-message-composer"
                        rows={3}
                        maxLength={4096}
                        value={waNewMessage}
                        onChange={(e) => {
                          setWaNewMessage(e.target.value);
                          if (waNewError) setWaNewError(null);
                          if (waNewSuccess) setWaNewSuccess(null);
                          waNewIdempotencyKeyRef.current = '';
                        }}
                        placeholder={t('whatsappBiz.inbox.messagePlaceholder')}
                        className="w-full min-h-[82px] px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs leading-relaxed resize-y focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        ref={waNewImageInputRef}
                        type="file"
                        accept="image/jpeg,image/jpg,image/png"
                        onChange={(e) => handleSelectWaNewAttachment(e, 'image')}
                        className="hidden"
                      />
                      <input
                        ref={waNewDocInputRef}
                        type="file"
                        accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/plain"
                        onChange={(e) => handleSelectWaNewAttachment(e, 'document')}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={waSending || waNewUploading}
                        onClick={() => waNewImageInputRef.current?.click()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-[#079B87] hover:text-[#079B87] disabled:opacity-50"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>{t('whatsappBiz.inbox.attachImageBtn')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={waSending || waNewUploading}
                        onClick={() => waNewDocInputRef.current?.click()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-[#079B87] hover:text-[#079B87] disabled:opacity-50"
                      >
                        <Paperclip className="w-3.5 h-3.5" />
                        <span>{t('whatsappBiz.inbox.attachDocBtn')}</span>
                      </button>
                    </div>

                    {waNewAttachment && (
                      <div className="flex items-center justify-between gap-2 p-2 rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30">
                        <div className="flex items-center gap-2 min-w-0">
                          {waNewAttachment.kind === 'image' && waNewAttachment.previewUrl ? (
                            <img
                              src={waNewAttachment.previewUrl}
                              alt={waNewAttachment.file.name}
                              className="w-10 h-10 rounded-md object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                              <FileText className="w-4 h-4 text-[#079B87]" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-[11px] font-semibold text-[#101B35] dark:text-white truncate">
                              {waNewAttachment.file.name}
                            </p>
                            <p className="text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400">
                              {waNewAttachment.kind === 'image' ? 'Image' : 'Document'} ·{' '}
                              {(waNewAttachment.file.size / 1024).toFixed(0)} KB
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={waSending || waNewUploading}
                          onClick={clearWaNewAttachment}
                          title={t('whatsappBiz.inbox.removeAttachment')}
                          aria-label={t('whatsappBiz.inbox.removeAttachment')}
                          className="p-1.5 rounded-md hover:bg-rose-100 dark:hover:bg-rose-950/50 text-slate-500 hover:text-rose-600 shrink-0 disabled:opacity-50"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    <p className="text-[10px] leading-snug text-slate-500 dark:text-slate-400">
                      {waNewAttachment
                        ? t('whatsappBiz.inbox.templateAttachmentNote')
                        : t('whatsappBiz.inbox.newChatTemplateNote')}
                    </p>

                    <label className="flex items-start gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={waNewConsent}
                        onChange={(e) => {
                          setWaNewConsent(e.target.checked);
                          if (waNewError) setWaNewError(null);
                        }}
                        className="mt-0.5 w-3.5 h-3.5 accent-[#079B87]"
                      />
                      <span>{t('whatsappBiz.modal.consentLabel')}</span>
                    </label>

                    {waNewError && (
                      <div
                        role="alert"
                        className="flex items-start gap-1.5 p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-[11px] text-rose-700 dark:text-rose-300"
                      >
                        <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                        <span className="break-words">{waNewError}</span>
                      </div>
                    )}

                    {waNewSuccess && (
                      <div className="flex items-start gap-1.5 p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-700 dark:text-emerald-300">
                        <Check className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                        <span>{waNewSuccess}</span>
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-1.5 pt-0.5">
                      <button
                        type="button"
                        disabled={waSending || waNewUploading}
                        onClick={() => {
                          resetWaNewChatForm();
                          setWaNewOpen(false);
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold disabled:opacity-50"
                      >
                        {t('common.cancel')}
                      </button>
                      <button
                        type="submit"
                        disabled={waSending || waNewUploading}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#079B87] hover:bg-[#068271] text-white text-[11px] font-semibold disabled:opacity-60"
                      >
                        {waNewUploading || waSending ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Send className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {waNewUploading
                            ? `${t('whatsappBiz.inbox.uploadingAttachment')}${waNewUploadPct !== null ? ` ${waNewUploadPct}%` : ''}`
                            : waSending
                              ? t('common.sending', { defaultValue: 'Sending...' })
                              : t('whatsappBiz.inbox.sendWhatsAppBtn')}
                        </span>
                      </button>
                    </div>
                  </form>
                )}

                {!activeBusiness ? (
                  <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    {t('whatsappBiz.inbox.noBusinessSelected')}
                  </div>
                ) : waLoadingConversations && waConversations.length === 0 ? (
                  <div className="p-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin text-[#079B87]" />
                    <span>{t('common.loading')}</span>
                  </div>
                ) : filteredWaConversations.length === 0 ? (
                  <div className="p-6 text-center space-y-2 text-xs text-slate-500 dark:text-slate-400">
                    <p>{t('whatsappBiz.inbox.emptyList')}</p>
                  </div>
                ) : (
                  filteredWaConversations.map((conv) => {
                    const selected =
                      activeThread?.kind === 'whatsapp' && activeThread.conversationId === conv.id;
                    const cswActive =
                      !conv.optedOut && isWithinCustomerServiceWindow(conv.lastInboundAtIso);
                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => openWhatsAppThread(conv)}
                        className={`w-full p-3.5 flex items-center gap-3 text-start transition-colors ${
                          selected
                            ? 'bg-emerald-50/80 dark:bg-emerald-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <AvatarBox
                          name={conv.customerName || conv.customerPhoneE164}
                          online={Boolean(cswActive)}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-[#101B35] dark:text-white truncate">
                              {conv.customerName || conv.customerPhoneE164}
                            </span>
                            {conv.lastMessageAtIso && (
                              <span className="text-[10px] font-mono-tabular text-slate-400 shrink-0">
                                {fmtDateTime(conv.lastMessageAtIso)}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {conv.lastDirection === 'outbound' ? 'You: ' : ''}
                              {conv.lastMessagePreview || conv.customerPhoneE164}
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              {conv.optedOut && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[9px] font-bold">
                                  STOP
                                </span>
                              )}
                              {conv.unreadCount > 0 && (
                                <span className="px-1.5 py-0.5 rounded-md bg-[#079B87] text-white text-[10px] font-mono-tabular font-bold">
                                  {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </aside>

        {/* RIGHT PANE: Active Conversation or Group Thread */}
        <section
          className={`${
            activeThread ? 'flex' : 'hidden lg:flex'
          } flex-1 flex-col min-w-0 bg-slate-50/70 dark:bg-slate-950/60`}
        >
          {!activeThread ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center max-w-md mx-auto space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-[#101B35] border border-slate-800 flex items-center justify-center shadow-sm">
                <NexoraConnectIcon className="w-9 h-9" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-display font-bold text-[#101B35] dark:text-white">
                  {t('messages.emptyThreadTitle')}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {t('messages.emptyThreadSubtitle')}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setSidebarTab('contacts')}
                  className="px-4 min-h-[40px] rounded-xl bg-[#101B35] dark:bg-[#079B87] text-white text-xs font-semibold"
                >
                  {t('messages.findUsersBtn')}
                </button>
                <button
                  type="button"
                  onClick={() => setCreateGroupOpen(true)}
                  className="px-4 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                >
                  {t('messages.groups.newBtn')}
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="shrink-0 px-2.5 sm:px-4 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveThread(null);
                      syncThreadParams({});
                    }}
                    aria-label={t('messages.backToList')}
                    className="lg:hidden w-11 h-11 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0"
                  >
                    <ArrowLeft className="w-5 h-5 rtl:rotate-180" />
                  </button>

                  {activeThread.kind === 'whatsapp' ? (
                    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                      <AvatarBox
                        name={waActiveConv?.customerName || waActiveConv?.customerPhoneE164 || 'WA'}
                        online={waWithinWindow && !waActiveConv?.optedOut}
                      />
                      <div className="min-w-0 flex-1">
                        <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white truncate">
                          {waActiveConv?.customerName ||
                            waActiveConv?.customerPhoneE164 ||
                            'WhatsApp Customer'}
                        </h2>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono-tabular">
                          {waActiveConv?.customerPhoneE164 || ''}
                          {waActiveConv?.optedOut
                            ? ` · ${t('whatsappBiz.inbox.optedOutTag')}`
                            : waWithinWindow
                              ? ` · ${t('whatsappBiz.inbox.windowActiveTag')}`
                              : ` · ${t('whatsappBiz.inbox.templateOnlyTag')}`}
                        </p>
                      </div>
                    </div>
                  ) : activeThread.kind === 'direct' && activeDirectPeer ? (
                    <button
                      type="button"
                      onClick={() => setDirectInfoOpen(true)}
                      className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 text-start rounded-xl py-0.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <AvatarBox
                        name={activeDirectPeer.displayName}
                        photoUrl={activeDirectPeer.photoUrl}
                        online={activePeerOnline}
                      />
                      <div className="min-w-0 flex-1">
                        <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white truncate">
                          {activeDirectPeer.displayName}
                        </h2>
                        <p
                          className={`text-[11px] truncate ${
                            activePeerOnline
                              ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {activePeerStatusText}
                        </p>
                      </div>
                    </button>
                  ) : activeGroupDoc ? (
                    <button
                      type="button"
                      onClick={() => setGroupInfoOpen(true)}
                      className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 text-start rounded-xl py-0.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <AvatarBox name={activeGroupDoc.name} photoUrl={activeGroupDoc.photoUrl} />
                      <div className="min-w-0 flex-1">
                        <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white truncate">
                          {activeGroupDoc.name}
                        </h2>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {activeGroupMembers.length} {t('messages.groups.membersCountLabel')}
                        </p>
                      </div>
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{t('common.loading')}</span>
                    </div>
                  )}
                </div>

                {/* Thread Actions */}
                <div className="flex items-center gap-1 shrink-0">
                  {activeThread.kind === 'whatsapp' && (
                    <button
                      type="button"
                      onClick={() => void loadActiveWaThread(activeThread.conversationId, true)}
                      title={t('common.refresh', { defaultValue: 'Refresh' })}
                      className="w-10 h-10 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200"
                    >
                      <RefreshCw className={`w-4 h-4 ${waLoadingMessages ? 'animate-spin' : ''}`} />
                    </button>
                  )}

                  {activeThread.kind === 'direct' && activeDirectPeer && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setBlockModalTarget({
                            uid: activeDirectPeer.uid,
                            name: activeDirectPeer.displayName,
                            blockedByMe: activePairBlockStatus.blockedByMe,
                          })
                        }
                        title={
                          activePairBlockStatus.blockedByMe
                            ? t('messages.moderation.unblockBtn')
                            : t('messages.moderation.blockBtn')
                        }
                        aria-label={
                          activePairBlockStatus.blockedByMe
                            ? t('messages.moderation.unblockBtn')
                            : t('messages.moderation.blockBtn')
                        }
                        className="hidden sm:flex w-10 h-10 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 items-center justify-center text-slate-600 dark:text-slate-300"
                      >
                        <Ban className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setReportModalTarget({
                            targetType: 'user',
                            targetId: activeDirectPeer.uid,
                            targetUid: activeDirectPeer.uid,
                            conversationOrGroupId: activeThread.conversationId,
                            targetPreview: activeDirectPeer.displayName,
                          })
                        }
                        title={t('messages.moderation.reportUserBtn')}
                        aria-label={t('messages.moderation.reportUserBtn')}
                        className="hidden sm:flex w-10 h-10 rounded-full hover:bg-rose-50 dark:hover:bg-rose-950/40 items-center justify-center text-rose-600 dark:text-rose-400"
                      >
                        <Flag className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDirectInfoOpen(true)}
                        title={t('messages.contactInfoTitle', { defaultValue: 'Contact Info' })}
                        aria-label={t('messages.contactInfoTitle', { defaultValue: 'Contact Info' })}
                        className="w-10 h-10 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200"
                      >
                        <Info className="w-5 h-5" />
                      </button>
                    </>
                  )}

                  {activeThread.kind === 'group' && activeGroupDoc && (
                    <>
                      <button
                        type="button"
                        onClick={() => setInviteModalOpen(true)}
                        title={t('messages.groups.inviteMembersBtn')}
                        aria-label={t('messages.groups.inviteMembersBtn')}
                        className="w-10 h-10 rounded-full hover:bg-teal-50 dark:hover:bg-teal-950/40 flex items-center justify-center text-[#079B87]"
                      >
                        <UserPlus className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setGroupInfoOpen(true)}
                        title={t('messages.groups.infoTitle')}
                        aria-label={t('messages.groups.infoTitle')}
                        className="w-10 h-10 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200"
                      >
                        <Info className="w-5 h-5" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Offline Sync Warning */}
              {!isOnline && (
                <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                  <WifiOff className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('messages.offlineModeHint')}</span>
                </div>
              )}

              {activeThread.kind === 'whatsapp' ? (
                <>
                  <div className="relative flex-1 min-h-0 flex flex-col">
                    <div
                      ref={messagesScrollRef}
                      onScroll={handleMessagesScroll}
                      className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 sm:px-4 py-3.5 space-y-2.5 bg-[#EDF2F7]/75 dark:bg-slate-950/80"
                    >
                      {waLoadingMessages && waMessages.length === 0 ? (
                        <div className="h-full flex items-center justify-center gap-2 text-xs text-slate-500">
                          <Loader2 className="w-4 h-4 animate-spin text-[#079B87]" />
                          <span>{t('common.loading')}</span>
                        </div>
                      ) : waMessages.length === 0 ? (
                        <div className="h-full flex items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400 px-4">
                          {t('whatsappBiz.inbox.emptyMessages')}
                        </div>
                      ) : (
                        waMessages.map((wm, idx) => {
                          const isOut = wm.direction !== 'inbound';
                          const tsIso = wm.createdAtIso || wm.deliveredAtIso || wm.updatedAtIso;
                          const msgDateKey = formatChatDateKey(tsIso);
                          const prevDateKey =
                            idx > 0
                              ? formatChatDateKey(
                                  waMessages[idx - 1].createdAtIso ||
                                    waMessages[idx - 1].deliveredAtIso ||
                                    waMessages[idx - 1].updatedAtIso,
                                )
                              : '';
                          const showDateDivider = Boolean(msgDateKey && msgDateKey !== prevDateKey);
                          const dateDividerLabel = showDateDivider
                            ? formatChatDateDivider(tsIso, language)
                            : '';
                          const displayBody =
                            wm.bodyText ||
                            (wm.templateName ? `[${wm.templateName}]` : wm.messageType);

                          return (
                            <div key={wm.id} className="space-y-2.5">
                              {showDateDivider && dateDividerLabel && (
                                <div className="flex justify-center py-1">
                                  <span className="px-3 py-1 rounded-full bg-white/90 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 shadow-2xs">
                                    {dateDividerLabel}
                                  </span>
                                </div>
                              )}
                              <div className={`flex ${isOut ? 'justify-end' : 'justify-start'}`}>
                                <div
                                  className={`max-w-[88%] sm:max-w-[74%] rounded-2xl px-3.5 py-2.5 border shadow-[0_1px_1px_rgba(16,27,53,0.06)] space-y-1.5 ${
                                    isOut
                                      ? 'rounded-ee-sm bg-[#101B35] text-white border-[#101B35] dark:bg-teal-900/90 dark:border-teal-700'
                                      : 'rounded-es-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-slate-200/80 dark:border-slate-800'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase opacity-75">
                                    <Phone className="w-2.5 h-2.5" />
                                    <span>
                                      {wm.relatedEntityType || wm.messageType || 'whatsapp'}
                                    </span>
                                  </div>
                                  {wm.mediaUrl && (
                                    <a
                                      href={wm.mediaUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="flex items-center gap-2 p-2 rounded-xl bg-black/15 text-xs underline"
                                    >
                                      <FileText className="w-4 h-4 shrink-0" />
                                      <span className="truncate">
                                        {wm.filename || 'Media attachment'}
                                      </span>
                                    </a>
                                  )}
                                  <p className="text-[14px] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                                    {displayBody}
                                  </p>
                                  {wm.status === 'failed' && wm.errorMessage && (
                                    <div className="pt-1 text-[11px] text-rose-200 flex items-center justify-between gap-2">
                                      <span className="truncate">{wm.errorMessage}</span>
                                      <button
                                        type="button"
                                        disabled={waRetryingId === wm.id}
                                        onClick={() => void handleRetryWaMessage(wm.id)}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-600 text-white text-[10px] font-semibold shrink-0"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                        {t('whatsappBiz.actions.retryBtn')}
                                      </button>
                                    </div>
                                  )}
                                  <div className="flex items-center justify-end gap-1 text-[10px] font-mono-tabular opacity-85">
                                    <span>{formatMessageTime(tsIso)}</span>
                                    {isOut && (
                                      wm.status === 'failed' ? (
                                        <AlertCircle className="w-3.5 h-3.5 text-rose-400" />
                                      ) : wm.status === 'read' ? (
                                        <CheckCheck className="w-3.5 h-3.5 text-teal-400" />
                                      ) : wm.status === 'delivered' ? (
                                        <CheckCheck className="w-3.5 h-3.5 text-slate-300" />
                                      ) : (
                                        <Check className="w-3.5 h-3.5 text-slate-300" />
                                      )
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                      <div ref={messagesEndRef} />
                    </div>
                  </div>

                  {/* Business WhatsApp Composer (Respects 24h CSW & Opt-Out) */}
                  <div className="shrink-0 p-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    {waActiveConv?.optedOut ? (
                      <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
                        {t('whatsappBiz.status.optedOut')}
                      </div>
                    ) : !waWithinWindow ? (
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-600 dark:text-slate-300">
                          {t('whatsappBiz.inbox.outsideWindowHint')}
                        </span>
                        <button
                          type="button"
                          disabled={waSending}
                          onClick={() => void handleSendWhatsAppMessage('template')}
                          className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold disabled:opacity-50"
                        >
                          {waSending ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                          <span>{t('whatsappBiz.inbox.sendTemplateBtn')}</span>
                        </button>
                      </div>
                    ) : (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleSendWhatsAppMessage('text');
                        }}
                        className="space-y-2"
                      >
                        {waShowMediaInput && (
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={waMediaType}
                              onChange={(e) =>
                                setWaMediaType(e.target.value === 'image' ? 'image' : 'document')
                              }
                              className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                            >
                              <option value="document">PDF / Document URL</option>
                              <option value="image">Image URL</option>
                            </select>
                            <input
                              type="url"
                              value={waMediaUrl}
                              onChange={(e) => setWaMediaUrl(e.target.value)}
                              placeholder="https://..."
                              className="flex-1 min-w-[180px] min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                            />
                          </div>
                        )}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setWaShowMediaInput((v) => !v)}
                            title="Attach public HTTPS media URL"
                            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                              waShowMediaInput
                                ? 'border-[#079B87] bg-[#079B87]/10 text-[#079B87]'
                                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            <FileText className="w-4 h-4" />
                          </button>
                          <input
                            type="text"
                            value={waDraftText}
                            onChange={(e) => setWaDraftText(e.target.value)}
                            placeholder={t('whatsappBiz.inbox.replyPlaceholder')}
                            className="flex-1 min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                          />
                          <button
                            type="submit"
                            disabled={waSending || (!waDraftText.trim() && !waMediaUrl.trim())}
                            className="inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold disabled:opacity-50 shrink-0"
                          >
                            {waSending ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Send className="w-4 h-4" />
                            )}
                            <span className="hidden sm:inline">{t('whatsappBiz.actions.sendNowBtn')}</span>
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                </>
              ) : (
                <>
                  {/* Message Feed */}
              <div className="relative flex-1 min-h-0 flex flex-col">
                <div
                  ref={messagesScrollRef}
                  onScroll={handleMessagesScroll}
                  className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 sm:px-4 py-3.5 space-y-2.5 bg-[#EDF2F7]/75 dark:bg-slate-950/80"
                >
                  {mergedMessages.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400 px-4">
                      {t('messages.noMessagesInThread')}
                    </div>
                  ) : (
                    mergedMessages.map((msg, idx) => {
                      const isMine = msg.senderUid === myUid;
                      const mediaSrc = msg.mediaUrl || msg.localObjectUrl;
                      const canDelete =
                        !msg.isDeleted && !msg.pendingOffline && (isMine || isGroupAdmin);
                      const canCopy = !msg.isDeleted && Boolean(msg.text?.trim() || msg.mediaName?.trim());
                      const msgDateKey = formatChatDateKey(msg.createdAtIso);
                      const prevDateKey =
                        idx > 0 ? formatChatDateKey(mergedMessages[idx - 1].createdAtIso) : '';
                      const showDateDivider = Boolean(msgDateKey && msgDateKey !== prevDateKey);
                      const dateDividerLabel = showDateDivider
                        ? formatChatDateDivider(msg.createdAtIso, language)
                        : '';

                      return (
                        <div key={msg.id} className="space-y-2.5">
                          {showDateDivider && dateDividerLabel && (
                            <div className="flex justify-center py-1">
                              <span className="px-3 py-1 rounded-full bg-white/90 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 shadow-2xs">
                                {dateDividerLabel}
                              </span>
                            </div>
                          )}

                          <div className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                            <div
                              className={`group relative max-w-[88%] sm:max-w-[74%] rounded-2xl px-3.5 py-2.5 border shadow-[0_1px_1px_rgba(16,27,53,0.06)] ${
                                isMine
                                  ? 'rounded-ee-sm bg-[#101B35] text-white border-[#101B35] dark:bg-teal-900/90 dark:border-teal-700'
                                  : 'rounded-es-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-slate-200/80 dark:border-slate-800'
                              }`}
                            >
                              {/* Sender label in Groups */}
                              {activeThread.kind === 'group' && !isMine && (
                                <div className="text-[11px] font-semibold text-[#079B87] dark:text-teal-400 mb-1">
                                  {msg.senderName}
                                </div>
                              )}

                              {msg.isDeleted ? (
                                <p className="text-xs italic opacity-75">
                                  {t('messages.deletedPlaceholder')}
                                </p>
                              ) : (
                                <div className="space-y-2">
                                  {/* Reply Snapshot */}
                                  {msg.replyTo && (
                                    <div
                                      className={`px-2.5 py-1.5 rounded-xl border-s-[3px] border-[#079B87] text-[11px] ${
                                        isMine
                                          ? 'bg-white/10 text-slate-200'
                                          : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                      }`}
                                    >
                                      <div className="font-semibold truncate">
                                        {msg.replyTo.senderName}
                                      </div>
                                      <div className="truncate opacity-85">
                                        {msg.replyTo.preview}
                                      </div>
                                    </div>
                                  )}

                                  {/* Shared Business Record Card */}
                                  {msg.sharedBusinessRef && (
                                    <button
                                      type="button"
                                      onClick={() => navigateSharedRef(msg.sharedBusinessRef!)}
                                      className={`w-full text-start p-2.5 rounded-xl border transition-colors ${
                                        isMine
                                          ? 'bg-white/10 border-white/20 hover:bg-white/15'
                                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:border-[#079B87]'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[10px] font-mono uppercase tracking-wider text-teal-400 font-semibold truncate">
                                          {msg.sharedBusinessRef.entityType} ·{' '}
                                          {msg.sharedBusinessRef.businessName}
                                        </span>
                                        {msg.sharedBusinessRef.amountLabel && (
                                          <span className="text-[11px] font-mono-tabular font-bold text-teal-300 shrink-0">
                                            {msg.sharedBusinessRef.amountLabel}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-xs font-semibold mt-0.5 truncate">
                                        {msg.sharedBusinessRef.title}
                                      </div>
                                      {msg.sharedBusinessRef.subtitle && (
                                        <div className="text-[11px] opacity-75 truncate">
                                          {msg.sharedBusinessRef.subtitle}
                                        </div>
                                      )}
                                    </button>
                                  )}

                                  {/* Image Attachment */}
                                  {msg.messageType === 'image' && mediaSrc && (
                                    <button
                                      type="button"
                                      onClick={() => setLightboxImageUrl(mediaSrc)}
                                      className="block rounded-xl overflow-hidden border border-black/10 max-w-xs"
                                    >
                                      <img
                                        src={mediaSrc}
                                        alt={msg.mediaName || 'Chat image'}
                                        className="max-h-72 w-auto object-cover"
                                      />
                                    </button>
                                  )}

                                  {/* Video Attachment */}
                                  {msg.messageType === 'video' && mediaSrc && (
                                    <div className="space-y-1.5 max-w-xs sm:max-w-sm">
                                      <div className="rounded-xl overflow-hidden bg-slate-950 border border-black/10">
                                        <video
                                          controls
                                          playsInline
                                          preload="metadata"
                                          src={mediaSrc}
                                          className="w-full max-h-72 object-contain"
                                        />
                                      </div>
                                      <div className="flex items-center justify-between gap-2 text-[11px] opacity-80">
                                        <span className="inline-flex items-center gap-1 truncate min-w-0">
                                          <Film className="w-3.5 h-3.5 shrink-0" />
                                          <span className="truncate">
                                            {msg.mediaName || t('messages.videoLabel', { defaultValue: 'Video' })}
                                          </span>
                                        </span>
                                        <a
                                          href={mediaSrc}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          download={msg.mediaName || 'video.mp4'}
                                          className="inline-flex items-center gap-1 font-semibold hover:underline shrink-0"
                                        >
                                          <Download className="w-3.5 h-3.5" />
                                          <span>{t('messages.downloadBtn', { defaultValue: 'Download' })}</span>
                                        </a>
                                      </div>
                                    </div>
                                  )}

                                  {/* Document Attachment */}
                                  {msg.messageType === 'document' && mediaSrc && (
                                    <a
                                      href={mediaSrc}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      download={msg.mediaName || 'document'}
                                      className={`flex items-center gap-2.5 p-2.5 rounded-xl border ${
                                        isMine
                                          ? 'bg-white/10 border-white/20 text-white hover:bg-white/15'
                                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 hover:border-[#079B87]'
                                      }`}
                                    >
                                      <FileText className="w-5 h-5 text-teal-400 shrink-0" />
                                      <div className="min-w-0 flex-1">
                                        <div className="text-xs font-semibold truncate">
                                          {msg.mediaName || t('messages.documentLabel')}
                                        </div>
                                        {msg.mediaSizeBytes && (
                                          <div className="text-[10px] opacity-75">
                                            {formatFileSize(msg.mediaSizeBytes)}
                                          </div>
                                        )}
                                      </div>
                                      <Download className="w-4 h-4 shrink-0" />
                                    </a>
                                  )}

                                  {/* Voice Attachment */}
                                  {msg.messageType === 'voice' && mediaSrc && (
                                    <div className="space-y-1">
                                      <audio
                                        controls
                                        src={mediaSrc}
                                        className="h-9 w-full max-w-[230px] sm:max-w-xs"
                                      />
                                      {msg.voiceDurationSec && (
                                        <div className="text-[10px] font-mono-tabular opacity-75">
                                          {formatVoiceTime(msg.voiceDurationSec)}
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  {/* Message Text */}
                                  {msg.text && (
                                    <p className="text-[15px] sm:text-sm leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                                      {msg.text}
                                    </p>
                                  )}
                                </div>
                              )}

                              {/* Timestamp, Receipt & Quick Actions */}
                              <div className="mt-1.5 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-0.5 opacity-80 group-hover:opacity-100">
                                  {!msg.isDeleted && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setReplyTo({
                                          messageId: msg.id,
                                          senderUid: msg.senderUid,
                                          senderName: msg.senderName,
                                          messageType: msg.messageType,
                                          preview: formatMessagePreviewText(
                                            {
                                              messageType: msg.messageType,
                                              text: msg.text,
                                              mediaName: msg.mediaName,
                                            },
                                            language,
                                          ),
                                        })
                                      }
                                      aria-label={t('messages.replyBtn')}
                                      title={t('messages.replyBtn')}
                                      className="p-1.5 rounded-lg hover:bg-black/10 dark:hover:bg-white/10"
                                    >
                                      <Reply className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {canCopy && (
                                    <button
                                      type="button"
                                      onClick={() => void handleCopyMessage(msg)}
                                      aria-label={t('messages.copyBtn', { defaultValue: 'Copy' })}
                                      title={t('messages.copyBtn', { defaultValue: 'Copy' })}
                                      className="p-1.5 rounded-lg hover:bg-black/10 dark:hover:bg-white/10"
                                    >
                                      {copiedMsgId === msg.id ? (
                                        <Check className="w-3.5 h-3.5 text-teal-400" />
                                      ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  )}
                                  {canDelete && (
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteMessage(msg)}
                                      aria-label={t('common.delete')}
                                      title={t('common.delete')}
                                      className="p-1.5 rounded-lg hover:bg-rose-500/20"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {!isMine && !msg.isDeleted && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setReportModalTarget({
                                          targetType:
                                            activeThread.kind === 'direct'
                                              ? 'direct_message'
                                              : 'group_message',
                                          targetId: msg.id,
                                          targetUid: msg.senderUid,
                                          conversationOrGroupId:
                                            activeThread.kind === 'direct'
                                              ? activeThread.conversationId
                                              : activeThread.groupId,
                                          targetPreview: msg.text || msg.mediaName || msg.messageType,
                                        })
                                      }
                                      aria-label={t('messages.moderation.reportMsgBtn')}
                                      title={t('messages.moderation.reportMsgBtn')}
                                      className="p-1.5 rounded-lg hover:bg-rose-500/20"
                                    >
                                      <Flag className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>

                                <div className="flex items-center gap-1 text-[10px] font-mono-tabular opacity-85 ms-auto shrink-0">
                                  <span
                                    className={
                                      msg.pendingOffline && msg.offlineSyncStatus === 'failed'
                                        ? 'text-rose-300 font-semibold'
                                        : ''
                                    }
                                  >
                                    {msg.pendingOffline
                                      ? msg.offlineSyncStatus === 'failed'
                                        ? t('messages.offlineFailedTag')
                                        : msg.offlineSyncStatus === 'syncing'
                                          ? t('messages.sendingLabel')
                                          : t('messages.pendingQueueTag')
                                      : formatMessageTime(msg.createdAtIso)}
                                  </span>
                                  {renderDeliveryIcon(msg)}
                                </div>
                              </div>

                              {/* Outbox Retry / Cancel Controls */}
                              {msg.pendingOffline && (
                                <div className="mt-1.5 pt-1.5 border-t border-white/15 flex flex-wrap items-center justify-between gap-2">
                                  {msg.offlineError && msg.offlineSyncStatus === 'failed' ? (
                                    <span className="text-[10px] text-rose-200 leading-tight line-clamp-2 max-w-[200px]">
                                      {msg.offlineError}
                                    </span>
                                  ) : (
                                    <span className="text-[10px] opacity-70">
                                      {fmtDateTime(msg.createdAtIso)}
                                    </span>
                                  )}
                                  <div className="flex items-center gap-1.5 ms-auto">
                                    {(msg.offlineSyncStatus === 'failed' || isOnline) &&
                                      msg.offlineSyncStatus !== 'syncing' && (
                                        <button
                                          type="button"
                                          disabled={
                                            !isOnline ||
                                            outboxActionId ===
                                              `outbox_${msg.clientMessageId || msg.id}`
                                          }
                                          onClick={() => void handleRetryOutboxMessage(msg)}
                                          className="inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-semibold disabled:opacity-45"
                                        >
                                          <RotateCcw className="w-3 h-3" />
                                          <span>{t('messages.retrySendBtn')}</span>
                                        </button>
                                      )}
                                    <button
                                      type="button"
                                      disabled={
                                        outboxActionId ===
                                        `outbox_${msg.clientMessageId || msg.id}`
                                      }
                                      onClick={() => void handleDiscardOutboxMessage(msg)}
                                      className="inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-100 text-[11px] font-semibold disabled:opacity-45"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      <span>{t('messages.discardPendingBtn')}</span>
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Floating Scroll-to-Latest Button */}
                {showScrollToBottom && (
                  <button
                    type="button"
                    onClick={() => scrollMessagesToBottom('smooth')}
                    aria-label={t('messages.scrollToLatestBtn', {
                      defaultValue: 'Scroll to latest messages',
                    })}
                    className="absolute bottom-3 end-3 z-20 w-11 h-11 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-lg flex items-center justify-center text-[#101B35] dark:text-white hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                  >
                    <ChevronDown className="w-5 h-5" />
                    {newMessagesBelowCount > 0 && (
                      <span className="absolute -top-1.5 -end-1 px-1.5 min-w-[20px] h-5 rounded-full bg-[#079B87] text-white text-[10px] font-mono-tabular font-bold flex items-center justify-center shadow">
                        {newMessagesBelowCount > 99 ? '99+' : newMessagesBelowCount}
                      </span>
                    )}
                  </button>
                )}
              </div>

              {/* Clean WhatsApp-Style Composer */}
              <MessageComposer
                draftText={draftText}
                onDraftChange={setDraftText}
                pendingAttachment={pendingAttachment}
                onSelectFile={handleSelectAttachment}
                onClearAttachment={clearPendingAttachment}
                replyTo={replyTo}
                onClearReply={() => setReplyTo(null)}
                sharedRecord={sharedRecord}
                onClearSharedRecord={() => setSharedRecord(null)}
                onOpenShareRecord={() => setShareRecordOpen(true)}
                hasActiveBusiness={Boolean(activeBusiness)}
                voiceMode={voiceMode}
                onSetVoiceMode={setVoiceMode}
                sending={sending}
                uploadPct={uploadPct}
                onSend={handleSendMessage}
                mobileFlush={isMobileThreadOpen}
                blockedState={
                  activeThread.kind === 'direct'
                    ? {
                        anyBlocked: activePairBlockStatus.anyBlocked,
                        blockedByMe: activePairBlockStatus.blockedByMe,
                        onUnblock: activeDirectPeer
                          ? () => void unblockMessagingUser(activeDirectPeer.uid)
                          : undefined,
                      }
                    : undefined
                }
              />
                </>
              )}
            </>
          )}
        </section>
      </div>

      {/* Modals & Drawers */}
      <CreateGroupModal
        open={createGroupOpen}
        onClose={() => setCreateGroupOpen(false)}
        creatorProfile={mySnapshot}
        activeBusinessId={activeBusiness?.id}
        directoryProfiles={messagingProfiles}
        blocks={messagingBlocks}
        language={language}
        onCreated={(grp) => {
          setSidebarTab('groups');
          openGroupChat(grp.id);
          showToast(t('messages.groups.createdFeedback', { name: grp.name }));
        }}
      />

      {activeThread?.kind === 'group' && activeGroupDoc && (
        <>
          <InviteUsersModal
            open={inviteModalOpen}
            onClose={() => setInviteModalOpen(false)}
            group={activeGroupDoc}
            members={activeGroupMembers}
            pendingGroupInvites={activeGroupInvites}
            directoryProfiles={messagingProfiles}
            blocks={messagingBlocks}
            myProfile={mySnapshot}
            isGroupAdmin={isGroupAdmin}
            language={language}
            onFeedback={(msg) => showToast(msg)}
          />
          <GroupInfoDrawer
            open={groupInfoOpen}
            onClose={() => setGroupInfoOpen(false)}
            group={activeGroupDoc}
            members={activeGroupMembers}
            pendingGroupInvites={activeGroupInvites}
            directoryProfiles={messagingProfiles}
            myUid={myUid}
            language={language}
            onOpenInviteModal={() => {
              setGroupInfoOpen(false);
              setInviteModalOpen(true);
            }}
            onLeftGroup={() => {
              setActiveThread(null);
              syncThreadParams({});
              showToast(t('messages.groups.leftFeedback'));
            }}
            onFeedback={(msg) => showToast(msg)}
          />
        </>
      )}

      <ShareBusinessRecordModal
        open={shareRecordOpen}
        onClose={() => setShareRecordOpen(false)}
        onSelect={(ref) => setSharedRecord(ref)}
      />

      {blockModalTarget && (
        <BlockConfirmModal
          open={Boolean(blockModalTarget)}
          onClose={() => setBlockModalTarget(null)}
          targetUid={blockModalTarget.uid}
          targetName={blockModalTarget.name}
          currentlyBlockedByMe={blockModalTarget.blockedByMe}
          onCompleted={(msg) => showToast(msg)}
        />
      )}

      {reportModalTarget && (
        <ReportAbuseModal
          open={Boolean(reportModalTarget)}
          onClose={() => setReportModalTarget(null)}
          reporterName={mySnapshot.displayName}
          targetType={reportModalTarget.targetType}
          targetId={reportModalTarget.targetId}
          targetUid={reportModalTarget.targetUid}
          conversationOrGroupId={reportModalTarget.conversationOrGroupId}
          targetPreview={reportModalTarget.targetPreview}
          onSubmitted={(msg) => showToast(msg)}
        />
      )}

      {activeThread?.kind === 'direct' && activeDirectPeer && (
        <DirectChatInfoDrawer
          open={directInfoOpen}
          onClose={() => setDirectInfoOpen(false)}
          peer={activeDirectPeer}
          liveProfile={activePeerProfile}
          isOnline={activePeerOnline}
          blockedByMe={activePairBlockStatus.blockedByMe}
          messages={mergedMessages}
          language={language}
          onOpenImage={(url) => {
            setDirectInfoOpen(false);
            setLightboxImageUrl(url);
          }}
          onToggleBlock={() =>
            setBlockModalTarget({
              uid: activeDirectPeer.uid,
              name: activeDirectPeer.displayName,
              blockedByMe: activePairBlockStatus.blockedByMe,
            })
          }
          onReportUser={() =>
            setReportModalTarget({
              targetType: 'user',
              targetId: activeDirectPeer.uid,
              targetUid: activeDirectPeer.uid,
              conversationOrGroupId: activeThread.conversationId,
              targetPreview: activeDirectPeer.displayName,
            })
          }
        />
      )}

      {/* Fullscreen Image Lightbox */}
      {lightboxImageUrl && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/90 flex items-center justify-center p-4"
          onClick={() => setLightboxImageUrl(null)}
        >
          <div className="absolute top-4 end-4 flex items-center gap-2">
            <a
              href={lightboxImageUrl}
              target="_blank"
              rel="noopener noreferrer"
              download="nexora-image"
              onClick={(e) => e.stopPropagation()}
              aria-label={t('messages.downloadBtn', { defaultValue: 'Download' })}
              className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
            >
              <Download className="w-5 h-5" />
            </a>
            <button
              type="button"
              onClick={() => setLightboxImageUrl(null)}
              aria-label={t('common.close')}
              className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <img
            src={lightboxImageUrl}
            alt="Preview"
            className="max-h-[88vh] max-w-[92vw] rounded-xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );

  if (standalone) {
    return (
      <div className="min-h-screen overflow-x-clip bg-[#F1F5F9] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
        <header className="h-14 sm:h-16 px-2.5 min-[360px]:px-3 sm:px-6 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200/90 dark:border-slate-800/90 flex items-center justify-between gap-2 sticky top-0 z-30 shadow-[0_1px_2px_rgba(16,27,53,0.04)]">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <Link
              to={backRoute}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 h-9 sm:h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
              <span className="truncate max-w-[110px] sm:max-w-none">{backLabel}</span>
            </Link>
            <NexoraBrandLockup compact />
            <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#101B35] text-white text-[11px] font-display font-bold tracking-wide shrink-0">
              <NexoraConnectIcon className="w-4 h-4" />
              <span>{t('nexoraConnect.brandTitle')}</span>
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <div className="flex items-center">
              <HeaderLanguageToggle
                language={language}
                onSelect={(code) => void changeLanguage(code)}
                ariaLabel={t('common.language')}
              />
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={t('common.theme')}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main
          className={`flex-1 max-w-6xl w-full mx-auto ${
            isMobileThreadOpen ? 'p-0 sm:p-5' : 'p-3 sm:p-5'
          }`}
        >
          {content}
        </main>
      </div>
    );
  }

  return content;
}
