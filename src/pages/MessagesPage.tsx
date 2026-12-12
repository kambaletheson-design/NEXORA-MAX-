import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  Briefcase,
  Check,
  CheckCheck,
  Clock,
  Download,
  FileText,
  Flag,
  Image as ImageIcon,
  Info,
  Loader2,
  Mic,
  Moon,
  Package,
  Paperclip,
  Plus,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Sun,
  Trash2,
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
import { VoiceRecorderBar } from '../components/messaging/VoiceRecorderBar';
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
import type {
  BusinessGroup,
  BusinessGroupMember,
  ChatMessage,
  ChatMessageType,
  ChatReplySnapshot,
  ChatSharedBusinessRef,
  DirectConversation,
  DirectConversationParticipantSnapshot,
  GroupInvite,
  MessagingProfile,
} from '../types/domain';

type SidebarTab = 'chats' | 'groups' | 'invites' | 'contacts';

type ActiveThread =
  | { kind: 'direct'; conversationId: string; peerUid: string }
  | { kind: 'group'; groupId: string }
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
          className={`${cls} rounded-xl object-cover border border-slate-200 dark:border-slate-700`}
        />
      ) : (
        <div
          className={`${cls} rounded-xl bg-[#101B35] text-teal-300 dark:bg-teal-950/80 dark:border dark:border-teal-800 flex items-center justify-center font-display font-bold`}
        >
          {letters || 'NX'}
        </div>
      )}
      {online && (
        <span
          aria-label="Online"
          className="absolute -bottom-0.5 -end-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900"
        />
      )}
    </div>
  );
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
      photoUrl: user?.photoURL || undefined,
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
    if (tParam === 'groups' || tParam === 'invites' || tParam === 'contacts') return tParam;
    if (searchParams.get('group')) return 'groups';
    return 'chats';
  });
  const [activeThread, setActiveThread] = useState<ActiveThread>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showBlockedList, setShowBlockedList] = useState(false);

  // Thread real-time data
  const [serverMessages, setServerMessages] = useState<ChatMessage[]>([]);
  const [pendingMessages, setPendingMessages] = useState<ChatMessage[]>([]);
  const [activeGroupDoc, setActiveGroupDoc] = useState<BusinessGroup | null>(null);
  const [activeGroupMembers, setActiveGroupMembers] = useState<BusinessGroupMember[]>([]);
  const [activeGroupInvites, setActiveGroupInvites] = useState<GroupInvite[]>([]);

  // Composer state
  const [draftText, setDraftText] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState<{
    messageType: Extract<ChatMessageType, 'image' | 'document'>;
    blob: File;
    fileName: string;
    mimeType: string;
    previewUrl?: string;
  } | null>(null);
  const [replyTo, setReplyTo] = useState<ChatReplySnapshot | null>(null);
  const [sharedRecord, setSharedRecord] = useState<ChatSharedBusinessRef | null>(null);
  const [voiceMode, setVoiceMode] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);

  // Feedback & Modals
  const [toastMsg, setToastMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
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
  const [userOutboxItems, setUserOutboxItems] = useState<MessagingOutboxItem[]>([]);
  const [syncingOutbox, setSyncingOutbox] = useState(false);
  const [outboxActionId, setOutboxActionId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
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
    const tabParam = searchParams.get('tab');

    if (tabParam === 'chats' || tabParam === 'groups' || tabParam === 'invites' || tabParam === 'contacts') {
      setSidebarTab(tabParam);
    }

    if (groupParam) {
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

  // Subscribe to active thread messages
  useEffect(() => {
    setServerMessages([]);
    setPendingMessages([]);
    setActiveGroupDoc(null);
    setActiveGroupMembers([]);
    setActiveGroupInvites([]);
    setReplyTo(null);
    setVoiceMode(false);

    if (!activeThread || !myUid) return;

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
  }, [activeThread, myUid]);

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

    if (!activeThread) {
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

  // Auto-scroll on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [mergedMessages.length, activeThread]);

  // Mark messages delivered & read when viewing active thread
  useEffect(() => {
    if (!myUid || !activeThread || serverMessages.length === 0) return;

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

  const activePeerOnline = useMemo(() => {
    if (activeThread?.kind !== 'direct') return false;
    const prof = profileMap.get(activeThread.peerUid);
    return isUserEffectivelyOnline(prof?.isOnline, prof?.lastSeenAtIso);
  }, [activeThread, profileMap]);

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

  // Handlers
  const syncThreadParams = useCallback(
    (next: { chat?: string; group?: string }) => {
      const params = new URLSearchParams();
      if (fromSource) params.set('from', fromSource);
      if (next.chat) params.set('chat', next.chat);
      if (next.group) params.set('group', next.group);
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

  const handleSelectAttachment = (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: 'image' | 'document',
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
    const previewUrl = kind === 'image' ? URL.createObjectURL(file) : undefined;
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

  const handleDeleteMessage = async (msg: ChatMessage) => {
    if (!activeThread || msg.pendingOffline || msg.isDeleted) return;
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

  const outerHeightClass = standalone
    ? 'h-[calc(100vh-4.5rem)]'
    : showEmbeddedReturnBar
      ? 'h-[calc(100vh-11.5rem)] lg:h-[calc(100vh-10.5rem)]'
      : 'h-[calc(100vh-8.5rem)] lg:h-[calc(100vh-7.5rem)]';

  const content = (
    <div className="flex flex-col gap-3">
      {/* Cross-Service Return Strip when coming from FATILIA MZIGO / Hub */}
      {showEmbeddedReturnBar && (
        <div className="px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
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
          <div className="px-3.5 py-2.5 rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2.5">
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
        className={`${outerHeightClass} min-h-[520px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex shadow-[0_1px_3px_rgba(16,27,53,0.04)]`}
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

            {/* 4 Navigation Tabs */}
            <div className="grid grid-cols-4 gap-1 bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800">
              {(
                [
                  {
                    id: 'chats',
                    label: t('messages.tabs.chats'),
                    count: messagingUnreadSummary.unreadDirectCount,
                  },
                  {
                    id: 'groups',
                    label: t('messages.tabs.groups'),
                    count: messagingUnreadSummary.unreadGroupCount,
                  },
                  {
                    id: 'invites',
                    label: t('messages.tabs.invites'),
                    count: messagingUnreadSummary.pendingInvitesCount,
                  },
                  {
                    id: 'contacts',
                    label: t('messages.tabs.contacts'),
                    count: 0,
                  },
                ] as const
              ).map((tab) => {
                const active = sidebarTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSidebarTab(tab.id)}
                    className={`min-h-[34px] px-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors ${
                      active
                        ? 'bg-[#101B35] text-white dark:bg-[#079B87]'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <span className="truncate">{tab.label}</span>
                    {tab.count > 0 && (
                      <span
                        className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono-tabular font-bold ${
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
                {pendingGroupInvites.length === 0 ? (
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
                    return (
                      <button
                        key={prof.uid}
                        type="button"
                        onClick={() => void openDirectChatWithUser(prof)}
                        className="w-full p-3.5 flex items-center justify-between gap-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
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
                        </div>
                        <span className="text-[11px] font-semibold text-[#079B87] shrink-0">
                          {online ? t('messages.onlineLabel') : t('messages.messageBtn')}
                        </span>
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
              <div className="px-4 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveThread(null);
                      syncThreadParams({});
                    }}
                    aria-label={t('messages.backToList')}
                    className="lg:hidden w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0"
                  >
                    <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
                  </button>

                  {activeThread.kind === 'direct' && activeDirectPeer ? (
                    <>
                      <AvatarBox
                        name={activeDirectPeer.displayName}
                        photoUrl={activeDirectPeer.photoUrl}
                        online={activePeerOnline}
                      />
                      <div className="min-w-0">
                        <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white truncate">
                          {activeDirectPeer.displayName}
                        </h2>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {activePeerOnline
                            ? t('messages.onlineLabel')
                            : activeDirectPeer.businessName || t('messages.offlineLabel')}
                        </p>
                      </div>
                    </>
                  ) : activeGroupDoc ? (
                    <button
                      type="button"
                      onClick={() => setGroupInfoOpen(true)}
                      className="flex items-center gap-3 min-w-0 text-start"
                    >
                      <AvatarBox name={activeGroupDoc.name} photoUrl={activeGroupDoc.photoUrl} />
                      <div className="min-w-0">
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
                <div className="flex items-center gap-1.5 shrink-0">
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
                        className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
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
                        className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      >
                        <Flag className="w-4 h-4" />
                      </button>
                    </>
                  )}

                  {activeThread.kind === 'group' && activeGroupDoc && (
                    <>
                      <button
                        type="button"
                        onClick={() => setInviteModalOpen(true)}
                        title={t('messages.groups.inviteMembersBtn')}
                        className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-[#079B87] hover:bg-teal-50 dark:hover:bg-teal-950/40"
                      >
                        <UserPlus className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setGroupInfoOpen(true)}
                        title={t('messages.groups.infoTitle')}
                        className="w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Info className="w-4 h-4" />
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

              {/* Message Feed */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {mergedMessages.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400">
                    {t('messages.noMessagesInThread')}
                  </div>
                ) : (
                  mergedMessages.map((msg) => {
                    const isMine = msg.senderUid === myUid;
                    const mediaSrc = msg.mediaUrl || msg.localObjectUrl;
                    const canDelete = !msg.isDeleted && !msg.pendingOffline && (isMine || isGroupAdmin);

                    return (
                      <div
                        key={msg.id}
                        className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`group relative max-w-[85%] sm:max-w-[72%] rounded-2xl px-3.5 py-2.5 border shadow-2xs ${
                            isMine
                              ? 'bg-[#101B35] text-white border-[#101B35] dark:bg-teal-900/80 dark:border-teal-700'
                              : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          {/* Sender label in Groups */}
                          {activeThread.kind === 'group' && !isMine && (
                            <div className="text-[11px] font-semibold text-[#079B87] dark:text-teal-400 mb-1">
                              {msg.senderName}
                            </div>
                          )}

                          {msg.isDeleted ? (
                            <p className="text-xs italic opacity-75">{t('messages.deletedPlaceholder')}</p>
                          ) : (
                            <div className="space-y-2">
                              {/* Reply Snapshot */}
                              {msg.replyTo && (
                                <div
                                  className={`px-2.5 py-1.5 rounded-lg border-s-2 border-[#079B87] text-[11px] ${
                                    isMine
                                      ? 'bg-white/10 text-slate-200'
                                      : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  <div className="font-semibold truncate">{msg.replyTo.senderName}</div>
                                  <div className="truncate opacity-85">{msg.replyTo.preview}</div>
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
                                    <span className="text-[10px] font-mono uppercase tracking-wider text-teal-400 font-semibold">
                                      {msg.sharedBusinessRef.entityType} · {msg.sharedBusinessRef.businessName}
                                    </span>
                                    {msg.sharedBusinessRef.amountLabel && (
                                      <span className="text-[11px] font-mono-tabular font-bold text-teal-300">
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
                                    className="max-h-64 w-auto object-cover"
                                  />
                                </button>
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
                                      ? 'bg-white/10 border-white/20 text-white'
                                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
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
                                  <audio controls src={mediaSrc} className="h-9 max-w-[230px] sm:max-w-xs" />
                                  {msg.voiceDurationSec && (
                                    <div className="text-[10px] font-mono-tabular opacity-75">
                                      {formatVoiceTime(msg.voiceDurationSec)}
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* Message Text */}
                              {msg.text && (
                                <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                                  {msg.text}
                                </p>
                              )}
                            </div>
                          )}

                          {/* Timestamp, Receipt & Quick Actions */}
                          <div className="mt-1 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-1.5 opacity-85 group-hover:opacity-100">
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
                                  className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10"
                                >
                                  <Reply className="w-3 h-3" />
                                </button>
                              )}
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteMessage(msg)}
                                  aria-label={t('common.delete')}
                                  className="p-1 rounded hover:bg-rose-500/20"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                              {!isMine && !msg.isDeleted && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReportModalTarget({
                                      targetType:
                                        activeThread.kind === 'direct' ? 'direct_message' : 'group_message',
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
                                  className="p-1 rounded hover:bg-rose-500/20"
                                >
                                  <Flag className="w-3 h-3" />
                                </button>
                              )}
                            </div>

                            <div className="flex items-center gap-1 text-[10px] font-mono-tabular opacity-85 ms-auto">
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
                                  : fmtDateTime(msg.createdAtIso)}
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
                                      disabled={!isOnline || outboxActionId === `outbox_${msg.clientMessageId || msg.id}`}
                                      onClick={() => void handleRetryOutboxMessage(msg)}
                                      className="inline-flex items-center gap-1 px-2 min-h-[32px] rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-semibold disabled:opacity-45"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                      <span>{t('messages.retrySendBtn')}</span>
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  disabled={outboxActionId === `outbox_${msg.clientMessageId || msg.id}`}
                                  onClick={() => void handleDiscardOutboxMessage(msg)}
                                  className="inline-flex items-center gap-1 px-2 min-h-[32px] rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-100 text-[11px] font-semibold disabled:opacity-45"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>{t('messages.discardPendingBtn')}</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer Area */}
              <div className="p-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                {activeThread.kind === 'direct' && activePairBlockStatus.anyBlocked ? (
                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 shrink-0" />
                      {activePairBlockStatus.blockedByMe
                        ? t('messages.moderation.youBlockedNotice')
                        : t('messages.moderation.theyBlockedNotice')}
                    </span>
                    {activePairBlockStatus.blockedByMe && activeDirectPeer && (
                      <button
                        type="button"
                        onClick={() => void unblockMessagingUser(activeDirectPeer.uid)}
                        className="px-3 min-h-[34px] rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 font-semibold shrink-0"
                      >
                        {t('messages.moderation.unblockBtn')}
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Reply Preview */}
                    {replyTo && (
                      <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 border-s-2 border-[#079B87] ps-2.5">
                          <div className="font-semibold text-[#079B87] truncate">{replyTo.senderName}</div>
                          <div className="text-slate-500 truncate">{replyTo.preview}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setReplyTo(null)}
                          aria-label={t('common.cancel')}
                          className="p-1 text-slate-400 hover:text-slate-700"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}

                    {/* Shared Business Record Preview */}
                    {sharedRecord && (
                      <div className="px-3 py-2 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="text-[10px] font-mono uppercase text-[#079B87] font-bold">
                            {sharedRecord.entityType} · {sharedRecord.businessName}
                          </div>
                          <div className="font-semibold truncate">{sharedRecord.title}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSharedRecord(null)}
                          aria-label={t('common.cancel')}
                        >
                          <X className="w-4 h-4 text-slate-500" />
                        </button>
                      </div>
                    )}

                    {/* Staged File Attachment Preview */}
                    {pendingAttachment && (
                      <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {pendingAttachment.previewUrl ? (
                            <img
                              src={pendingAttachment.previewUrl}
                              alt={pendingAttachment.fileName}
                              className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                            />
                          ) : (
                            <FileText className="w-5 h-5 text-[#079B87] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate">{pendingAttachment.fileName}</div>
                            <div className="text-[11px] text-slate-500">
                              {formatFileSize(pendingAttachment.blob.size)}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={clearPendingAttachment}
                          aria-label={t('common.cancel')}
                        >
                          <X className="w-4 h-4 text-slate-500" />
                        </button>
                      </div>
                    )}

                    {/* Upload Progress Bar */}
                    {uploadPct !== null && (
                      <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-[#079B87] transition-all duration-150"
                          style={{ width: `${Math.min(100, Math.max(5, uploadPct))}%` }}
                        />
                      </div>
                    )}

                    {/* Voice Recorder Bar or Text Composer */}
                    {voiceMode ? (
                      <VoiceRecorderBar
                        disabled={sending}
                        onCancel={() => setVoiceMode(false)}
                        onSendVoice={async (voiceFile) => {
                          await handleSendMessage(voiceFile);
                        }}
                      />
                    ) : (
                      <div className="flex items-end gap-1.5 sm:gap-2">
                        <input
                          ref={imageInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          onChange={(e) => handleSelectAttachment(e, 'image')}
                          className="sr-only"
                        />
                        <input
                          ref={docInputRef}
                          type="file"
                          accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,application/pdf,text/csv,text/plain"
                          onChange={(e) => handleSelectAttachment(e, 'document')}
                          className="sr-only"
                        />

                        <button
                          type="button"
                          onClick={() => imageInputRef.current?.click()}
                          title={t('messages.attachImageBtn')}
                          aria-label={t('messages.attachImageBtn')}
                          className="w-11 h-11 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
                        >
                          <ImageIcon className="w-4 h-4" />
                        </button>

                        <button
                          type="button"
                          onClick={() => docInputRef.current?.click()}
                          title={t('messages.attachDocBtn')}
                          aria-label={t('messages.attachDocBtn')}
                          className="w-11 h-11 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
                        >
                          <Paperclip className="w-4 h-4" />
                        </button>

                        {activeBusiness && (
                          <button
                            type="button"
                            onClick={() => setShareRecordOpen(true)}
                            title={t('messages.shareRecord.title')}
                            aria-label={t('messages.shareRecord.title')}
                            className="w-11 h-11 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-[#079B87] hover:bg-teal-50 dark:hover:bg-teal-950/40 shrink-0"
                          >
                            <Briefcase className="w-4 h-4" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setVoiceMode(true)}
                          title={t('messages.voice.recordBtn')}
                          aria-label={t('messages.voice.recordBtn')}
                          className="w-11 h-11 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
                        >
                          <Mic className="w-4 h-4" />
                        </button>

                        <textarea
                          value={draftText}
                          onChange={(e) => setDraftText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              void handleSendMessage();
                            }
                          }}
                          rows={1}
                          maxLength={4000}
                          placeholder={t('messages.typePlaceholder')}
                          className="flex-1 min-w-0 px-3.5 py-2.5 min-h-[44px] max-h-28 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87] resize-none"
                        />

                        <button
                          type="button"
                          disabled={
                            sending || (!draftText.trim() && !pendingAttachment && !sharedRecord)
                          }
                          onClick={() => void handleSendMessage()}
                          aria-label={t('messages.sendBtn')}
                          className="w-11 h-11 rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white flex items-center justify-center shrink-0 disabled:opacity-40 transition-colors"
                        >
                          {sending ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Send className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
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

      {/* Fullscreen Image Lightbox */}
      {lightboxImageUrl && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setLightboxImageUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxImageUrl(null)}
            aria-label={t('common.close')}
            className="absolute top-4 end-4 w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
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

        <main className="flex-1 max-w-6xl w-full mx-auto p-3 sm:p-5">{content}</main>
      </div>
    );
  }

  return content;
}
