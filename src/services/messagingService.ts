import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { getFriendlyErrorMessage, logDevWarn } from '../lib/friendlyError';
import { optimizeImageForUpload } from '../lib/imageOptimizer';
import { normalizeUploadMimeType, uploadBlobWithRetry } from '../lib/storageUpload';
import {
  enqueueMessagingOutboxItem,
  getMessagingOutboxItem,
  getOfflineMediaBlob,
  listMessagingOutboxForUser,
  markAllRetryableOutboxPending,
  removeMessagingOutboxItem,
  resetStaleSyncingMessagingOutbox,
  retryMessagingOutboxItem,
  storeOfflineMediaBlob,
  updateMessagingOutboxItem,
  type MessagingOutboxItem,
} from '../lib/offlineDb';
import { buildUserBusinessScope, isLikelyNetworkFailure } from '../../shared/offlineSyncEngine';
import {
  buildDirectConversationId,
  buildGroupInviteId,
  buildGroupMembershipId,
  buildMessagingBlockId,
  computeMessagingOutboxBackoffMs,
  formatMessagePreviewText,
  isMessagingOutboxItemDueForSync,
  MESSAGING_OUTBOX_MAX_AUTO_RETRIES,
  validateChatAttachmentFile,
  type ChatAttachmentKind,
} from '../../shared/messagingEngine';
import type {
  BusinessGroup,
  BusinessGroupMember,
  BusinessGroupMemberRole,
  ChatMessage,
  ChatMessageType,
  ChatReplySnapshot,
  ChatSharedBusinessRef,
  CommunityReportReason,
  DirectConversation,
  DirectConversationParticipantSnapshot,
  GroupInvite,
  GroupMembershipLink,
  MessagingBlock,
  MessagingProfile,
  SupportedLanguage,
  UserRole,
} from '../types/domain';

const MESSAGING_MEDIA_SCOPE_BIZ = '__messaging__';

function clampStr(val: string | undefined | null, maxLen: number): string {
  return (typeof val === 'string' ? val : String(val ?? '')).trim().slice(0, maxLen);
}

function cleanObj<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

export function emitMessagingOutboxEvent(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nexora:messaging-outbox-updated'));
  }
}

async function withMessagingNetworkTimeout<T>(promise: Promise<T>, timeoutMs = 8500): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('client is offline');
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Network timeout waiting for Firestore confirmation'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function scheduleBackgroundOutboxSync(): void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.ready
    .then((reg) => {
      const syncMgr = (reg as ServiceWorkerRegistration & {
        sync?: { register: (tag: string) => Promise<void> };
      }).sync;
      if (syncMgr && typeof syncMgr.register === 'function') {
        return syncMgr.register('nexora-messaging-outbox-sync');
      }
      return undefined;
    })
    .catch(() => {});
}

function assertVerifiedMessagingActor(): string {
  const cur = auth.currentUser;
  if (!cur || !cur.uid || !cur.emailVerified) {
    throw new Error('Please sign in with a verified account to use messaging.');
  }
  return cur.uid;
}

// ---------------------------------------------------------------------------
// Directory & Real-Time Presence
// ---------------------------------------------------------------------------

export async function syncMessagingProfilePresence(params: {
  uid: string;
  displayName: string;
  photoUrl?: string;
  role: UserRole;
  businessName?: string;
  country?: string;
  city?: string;
  industry?: string;
  services?: string;
  accountType?: 'business' | 'individual';
  isOnline: boolean;
}): Promise<void> {
  if (!params.uid || !auth.currentUser || auth.currentUser.uid !== params.uid) return;
  const profileRef = doc(db, 'messaging_profiles', params.uid);
  const nowIso = new Date().toISOString();
  const displayName = clampStr(params.displayName, 120) || 'NEXORA User';
  const displayNameLower = displayName.toLowerCase();

  try {
    const existing = await getDoc(profileRef);
    const coreFields: Record<string, unknown> = {
      displayName,
      displayNameLower,
      role: params.role || 'business_owner',
      isOnline: Boolean(params.isOnline),
      lastSeenAtIso: nowIso,
      updatedAt: serverTimestamp(),
    };
    if (params.photoUrl?.trim()) coreFields.photoUrl = clampStr(params.photoUrl, 1200);
    if (params.businessName?.trim()) coreFields.businessName = clampStr(params.businessName, 140);
    if (params.country?.trim()) coreFields.country = clampStr(params.country, 80);
    if (params.city?.trim()) coreFields.city = clampStr(params.city, 80);
    if (params.industry?.trim()) coreFields.industry = clampStr(params.industry, 80);
    if (params.services?.trim()) coreFields.services = clampStr(params.services, 200);
    if (params.accountType === 'business' || params.accountType === 'individual') {
      coreFields.accountType = params.accountType;
    }

    if (!existing.exists()) {
      await setDoc(profileRef, {
        uid: params.uid,
        ...coreFields,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(profileRef, coreFields);
    }
  } catch (err) {
    logDevWarn('Messaging presence sync skipped', err);
  }
}

export function subscribeMessagingProfiles(
  onData: (profiles: MessagingProfile[]) => void,
  onError?: (error: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'messaging_profiles'), limit(250)),
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as MessagingProfile)
        .filter((p) => Boolean(p.uid && p.displayName));
      list.sort((a, b) => a.displayName.localeCompare(b.displayName));
      onData(list);
    },
    (error) => {
      logDevWarn('Firestore read fallback for messaging_profiles', error);
      onError?.(error);
    },
  );
}

export function subscribeDirectConversations(
  uid: string,
  onData: (conversations: DirectConversation[]) => void,
  onError?: (error: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    query(
      collection(db, 'direct_conversations'),
      where('participantUids', 'array-contains', uid),
      limit(150),
    ),
    (snap) => {
      const list = snap.docs.map((d) => d.data() as DirectConversation);
      list.sort((a, b) => (b.lastMessageAtIso || '').localeCompare(a.lastMessageAtIso || ''));
      onData(list);
    },
    (error) => {
      logDevWarn('Firestore read fallback for direct_conversations', error);
      onError?.(error);
    },
  );
}

export function subscribeGroupMemberships(
  uid: string,
  onData: (memberships: GroupMembershipLink[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'group_memberships'), where('uid', '==', uid), limit(120)),
    (snap) => {
      const list = snap.docs.map((d) => d.data() as GroupMembershipLink);
      list.sort((a, b) => (b.lastMessageAtIso || '').localeCompare(a.lastMessageAtIso || ''));
      onData(list);
    },
    (error) => {
      logDevWarn('Firestore read fallback for group_memberships', error);
    },
  );
}

export function subscribeBusinessGroup(
  groupId: string,
  onData: (group: BusinessGroup | null) => void,
  onError?: (error: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    doc(db, 'business_groups', groupId),
    (snap) => {
      onData(snap.exists() ? (snap.data() as BusinessGroup) : null);
    },
    (error) => {
      logDevWarn(`Firestore read fallback for business_groups/${groupId}`, error);
      onError?.(error);
    },
  );
}

export function subscribeBusinessGroupMembers(
  groupId: string,
  onData: (members: BusinessGroupMember[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'business_groups', groupId, 'members'), limit(150)),
    (snap) => {
      const list = snap.docs.map((d) => d.data() as BusinessGroupMember);
      list.sort((a, b) => {
        if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
        return a.displayName.localeCompare(b.displayName);
      });
      onData(list);
    },
    (error) => {
      logDevWarn(`Firestore read fallback for business_groups/${groupId}/members`, error);
    },
  );
}

export function subscribeConversationMessages(
  conversationId: string,
  onData: (messages: ChatMessage[], meta?: { hasMore: boolean }) => void,
  options?: {
    limitCount?: number;
    onError?: (error: unknown) => void;
  },
): Unsubscribe {
  const pageLimit = Math.max(20, Math.min(options?.limitCount ?? 100, 500));
  return onSnapshot(
    query(
      collection(db, 'direct_conversations', conversationId, 'messages'),
      orderBy('createdAtIso', 'desc'),
      limit(pageLimit),
    ),
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as ChatMessage)
        .reverse();
      onData(list, { hasMore: snap.docs.length >= pageLimit });
    },
    (error) => {
      logDevWarn(`Firestore read fallback for direct messages ${conversationId}`, error);
      options?.onError?.(error);
    },
  );
}

export function subscribeGroupMessages(
  groupId: string,
  onData: (messages: ChatMessage[], meta?: { hasMore: boolean }) => void,
  options?: {
    limitCount?: number;
    onError?: (error: unknown) => void;
  },
): Unsubscribe {
  const pageLimit = Math.max(20, Math.min(options?.limitCount ?? 100, 500));
  return onSnapshot(
    query(
      collection(db, 'business_groups', groupId, 'messages'),
      orderBy('createdAtIso', 'desc'),
      limit(pageLimit),
    ),
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as ChatMessage)
        .reverse();
      onData(list, { hasMore: snap.docs.length >= pageLimit });
    },
    (error) => {
      logDevWarn(`Firestore read fallback for group messages ${groupId}`, error);
      options?.onError?.(error);
    },
  );
}

export function subscribeMyGroupInvites(
  uid: string,
  onData: (invites: GroupInvite[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(
      collection(db, 'group_invites'),
      where('inviteeUid', '==', uid),
      where('status', '==', 'pending'),
      limit(60),
    ),
    (snap) => {
      onData(snap.docs.map((d) => d.data() as GroupInvite));
    },
    (error) => {
      logDevWarn('Firestore read fallback for my group_invites', error);
    },
  );
}

export function subscribeGroupPendingInvites(
  groupId: string,
  onData: (invites: GroupInvite[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(
      collection(db, 'group_invites'),
      where('groupId', '==', groupId),
      where('status', '==', 'pending'),
      limit(60),
    ),
    (snap) => {
      onData(snap.docs.map((d) => d.data() as GroupInvite));
    },
    (error) => {
      logDevWarn(`Firestore read fallback for group_invites ${groupId}`, error);
    },
  );
}

export function subscribeMessagingBlocks(
  uid: string,
  onData: (blocks: MessagingBlock[]) => void,
): Unsubscribe {
  let byMe: MessagingBlock[] = [];
  let againstMe: MessagingBlock[] = [];
  const emitMerged = () => {
    const map = new Map<string, MessagingBlock>();
    for (const b of [...byMe, ...againstMe]) map.set(b.id, b);
    onData(Array.from(map.values()));
  };

  const unsubA = onSnapshot(
    query(collection(db, 'messaging_blocks'), where('blockerUid', '==', uid), limit(100)),
    (snap) => {
      byMe = snap.docs.map((d) => d.data() as MessagingBlock);
      emitMerged();
    },
    (error) => {
      logDevWarn('Firestore read fallback for messaging_blocks (blocker)', error);
    },
  );

  const unsubB = onSnapshot(
    query(collection(db, 'messaging_blocks'), where('blockedUid', '==', uid), limit(100)),
    (snap) => {
      againstMe = snap.docs.map((d) => d.data() as MessagingBlock);
      emitMerged();
    },
    (error) => {
      logDevWarn('Firestore read fallback for messaging_blocks (blocked)', error);
    },
  );

  return () => {
    unsubA();
    unsubB();
  };
}

// ---------------------------------------------------------------------------
// Attachment Preparation & Storage Upload
// ---------------------------------------------------------------------------

function sanitizeStorageFileName(rawName: string, fallback = 'attachment'): string {
  const cleaned = (rawName || fallback).replace(/[^a-zA-Z0-9._-]/g, '_');
  return cleaned.slice(0, 100) || fallback;
}

export async function prepareChatAttachment(params: {
  file: Blob | File;
  fileName: string;
  mimeType: string;
  kind: ChatAttachmentKind;
  durationSec?: number;
  language?: SupportedLanguage;
}): Promise<{
  blob: Blob;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
}> {
  const check = validateChatAttachmentFile(
    { size: params.file.size, type: params.mimeType || params.file.type, name: params.fileName },
    params.kind,
    { durationSec: params.durationSec, language: params.language },
  );
  if (!check.valid) {
    throw new Error(check.message || 'Unsupported chat attachment.');
  }

  if (params.kind === 'image' || params.kind === 'group_avatar') {
    const fileObj =
      params.file instanceof File
        ? params.file
        : new File([params.file], params.fileName || 'photo.jpg', { type: check.normalizedMime });
    const optimized = await optimizeImageForUpload(fileObj, {
      maxDimension: params.kind === 'group_avatar' ? 720 : 1280,
      quality: 0.8,
      preferWebp: true,
    });
    return {
      blob: optimized.blob,
      mimeType: optimized.mimeType,
      fileName: sanitizeStorageFileName(optimized.fileName, 'image.webp'),
      sizeBytes: optimized.optimizedBytes,
    };
  }

  return {
    blob: params.file,
    mimeType: check.normalizedMime,
    fileName: sanitizeStorageFileName(
      params.fileName,
      params.kind === 'voice' ? 'voice.webm' : params.kind === 'video' ? 'video.mp4' : 'document.pdf',
    ),
    sizeBytes: params.file.size,
  };
}

export async function uploadChatAttachmentBlob(params: {
  uid: string;
  targetId: string;
  scopePath: 'chat_media' | 'chat_groups';
  blob: Blob;
  mimeType: string;
  fileName: string;
  onProgress?: (pct: number) => void;
}): Promise<string> {
  assertVerifiedMessagingActor();
  const safeTarget = clampStr(params.targetId.replace(/[^a-zA-Z0-9_-]/g, '_'), 120) || 'thread';
  const safeFile = `${Date.now()}_${sanitizeStorageFileName(params.fileName, 'file')}`;
  const path = `${params.scopePath}/${params.uid}/${safeTarget}/${safeFile}`;
  const contentType = normalizeUploadMimeType(params.mimeType, params.fileName);

  const url = await uploadBlobWithRetry({
    path,
    blob: params.blob,
    contentType,
    expectedUid: params.uid,
    onProgress: params.onProgress ? (info) => params.onProgress?.(info.pct) : undefined,
  });
  void import('./cloudinaryMediaService').then(({ syncEntityMediaReferences }) =>
    syncEntityMediaReferences({
      ownerId: params.uid,
      entityType: 'chat_message',
      entityId: safeTarget,
      nextUrls: [url],
    }),
  );
  return url;
}

// ---------------------------------------------------------------------------
// Authenticated Push Notification Relay (Non-Blocking)
// ---------------------------------------------------------------------------

async function relayMessagingPushNotification(params: {
  eventType: 'direct_message' | 'group_message' | 'group_invite';
  targetId: string;
  messageId: string;
  senderName: string;
  messageType?: ChatMessageType;
  text?: string;
  mediaName?: string;
  groupName?: string;
  recipientUid?: string;
  targetUids?: string[];
  language?: SupportedLanguage;
}): Promise<void> {
  try {
    const user = auth.currentUser;
    if (!user) return;
    const idToken = await user.getIdToken();
    await fetch('/api/messaging/notify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        'x-idempotency-key': `msgnotify_${params.messageId}`,
      },
      body: JSON.stringify({
        eventType: params.eventType,
        targetId: params.targetId,
        messageId: params.messageId,
        senderName: clampStr(params.senderName, 120),
        messageType: params.messageType,
        text: params.text ? clampStr(params.text, 400) : undefined,
        mediaName: params.mediaName ? clampStr(params.mediaName, 200) : undefined,
        groupName: params.groupName ? clampStr(params.groupName, 120) : undefined,
        recipientUid: params.recipientUid,
        targetUids: params.targetUids?.slice(0, 50),
        language: params.language || 'en',
      }),
    });
  } catch {
    // Cloud Functions triggers also handle background push delivery
  }
}

// ---------------------------------------------------------------------------
// Private 1:1 Messaging (Online + Offline Outbox)
// ---------------------------------------------------------------------------

export async function ensureDirectConversation(params: {
  myProfile: DirectConversationParticipantSnapshot;
  peerProfile: DirectConversationParticipantSnapshot;
}): Promise<DirectConversation> {
  const uid = assertVerifiedMessagingActor();
  if (params.myProfile.uid !== uid) {
    throw new Error('User mismatch.');
  }
  const convId = buildDirectConversationId(params.myProfile.uid, params.peerProfile.uid);
  const convRef = doc(db, 'direct_conversations', convId);
  const existing = await withMessagingNetworkTimeout(getDoc(convRef), 8500);
  if (existing.exists()) {
    return existing.data() as DirectConversation;
  }

  const participants = [params.myProfile.uid, params.peerProfile.uid].sort();
  const nowIso = new Date().toISOString();
  const docData: DirectConversation = {
    id: convId,
    participantUids: participants,
    participantProfiles: {
      [params.myProfile.uid]: cleanObj({
        uid: params.myProfile.uid,
        displayName: clampStr(params.myProfile.displayName, 120) || 'NEXORA User',
        photoUrl: params.myProfile.photoUrl?.trim() ? clampStr(params.myProfile.photoUrl, 1200) : undefined,
        businessName: params.myProfile.businessName?.trim()
          ? clampStr(params.myProfile.businessName, 140)
          : undefined,
        role: params.myProfile.role,
      }),
      [params.peerProfile.uid]: cleanObj({
        uid: params.peerProfile.uid,
        displayName: clampStr(params.peerProfile.displayName, 120) || 'NEXORA User',
        photoUrl: params.peerProfile.photoUrl?.trim() ? clampStr(params.peerProfile.photoUrl, 1200) : undefined,
        businessName: params.peerProfile.businessName?.trim()
          ? clampStr(params.peerProfile.businessName, 140)
          : undefined,
        role: params.peerProfile.role,
      }),
    },
    lastMessage: '',
    lastMessageType: 'text',
    lastSenderUid: params.myProfile.uid,
    lastMessageAtIso: nowIso,
    unreadByUid: {
      [params.myProfile.uid]: 0,
      [params.peerProfile.uid]: 0,
    },
  };

  await withMessagingNetworkTimeout(
    setDoc(convRef, {
      ...docData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
    8500,
  );
  return docData;
}

export async function sendDirectMessageOfflineFirst(params: {
  myProfile: DirectConversationParticipantSnapshot;
  peerProfile: DirectConversationParticipantSnapshot;
  messageType: ChatMessageType;
  text: string;
  attachmentFile?: { blob: Blob; fileName: string; mimeType: string; durationSec?: number } | null;
  skipPrepareAttachment?: boolean;
  replyTo?: ChatReplySnapshot;
  sharedBusinessRef?: ChatSharedBusinessRef;
  language?: SupportedLanguage;
  onUploadProgress?: (pct: number) => void;
  clientMessageId?: string;
}): Promise<{ mode: 'synced' | 'queued_offline'; messageId: string; conversationId: string }> {
  const uid = assertVerifiedMessagingActor();
  if (params.myProfile.uid !== uid) throw new Error('User mismatch.');
  const convId = buildDirectConversationId(uid, params.peerProfile.uid);
  const messageId =
    params.clientMessageId || `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const cleanText = clampStr(params.text, 4000);

  let preparedMedia: Awaited<ReturnType<typeof prepareChatAttachment>> | null = null;
  if (params.attachmentFile && params.messageType !== 'text') {
    if (params.skipPrepareAttachment) {
      preparedMedia = {
        blob: params.attachmentFile.blob,
        mimeType: normalizeUploadMimeType(params.attachmentFile.mimeType, params.attachmentFile.fileName),
        fileName: sanitizeStorageFileName(params.attachmentFile.fileName, 'attachment'),
        sizeBytes: params.attachmentFile.blob.size,
      };
    } else {
      preparedMedia = await prepareChatAttachment({
        file: params.attachmentFile.blob,
        fileName: params.attachmentFile.fileName,
        mimeType: params.attachmentFile.mimeType,
        kind: params.messageType,
        durationSec: params.attachmentFile.durationSec,
        language: params.language,
      });
    }
  }

  if (typeof navigator === 'undefined' || navigator.onLine !== false) {
    try {
      await ensureDirectConversation({
        myProfile: params.myProfile,
        peerProfile: params.peerProfile,
      });

      let mediaUrl: string | undefined;
      if (preparedMedia) {
        mediaUrl = await uploadChatAttachmentBlob({
          uid,
          targetId: convId,
          scopePath: 'chat_media',
          blob: preparedMedia.blob,
          mimeType: preparedMedia.mimeType,
          fileName: preparedMedia.fileName,
          onProgress: params.onUploadProgress,
        });
      }

      const msgPayload = cleanObj({
        id: messageId,
        clientMessageId: messageId,
        conversationId: convId,
        scope: 'direct' as const,
        senderUid: uid,
        senderName: clampStr(params.myProfile.displayName, 120) || 'NEXORA User',
        senderPhotoUrl: params.myProfile.photoUrl?.trim()
          ? clampStr(params.myProfile.photoUrl, 1200)
          : undefined,
        recipientUid: params.peerProfile.uid,
        messageType: params.messageType,
        text: cleanText,
        mediaUrl,
        mediaName: preparedMedia?.fileName,
        mediaMimeType: preparedMedia?.mimeType,
        mediaSizeBytes: preparedMedia?.sizeBytes,
        voiceDurationSec: params.attachmentFile?.durationSec,
        replyTo: params.replyTo,
        sharedBusinessRef: params.sharedBusinessRef,
        status: 'sent' as const,
        readByUids: [uid],
        isDeleted: false,
        createdAtIso: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const preview = formatMessagePreviewText(
        {
          messageType: params.messageType,
          text: cleanText,
          mediaName: preparedMedia?.fileName,
        },
        params.language,
      );

      const batch = writeBatch(db);
      batch.set(doc(db, 'direct_conversations', convId, 'messages', messageId), msgPayload);
      batch.update(doc(db, 'direct_conversations', convId), {
        [`participantProfiles.${uid}`]: cleanObj({
          uid,
          displayName: clampStr(params.myProfile.displayName, 120) || 'NEXORA User',
          photoUrl: params.myProfile.photoUrl?.trim()
            ? clampStr(params.myProfile.photoUrl, 1200)
            : undefined,
          businessName: params.myProfile.businessName?.trim()
            ? clampStr(params.myProfile.businessName, 140)
            : undefined,
          role: params.myProfile.role,
        }),
        lastMessage: preview,
        lastMessageType: params.messageType,
        lastSenderUid: uid,
        lastMessageAtIso: nowIso,
        [`unreadByUid.${params.peerProfile.uid}`]: increment(1),
        [`unreadByUid.${uid}`]: 0,
        updatedAt: serverTimestamp(),
      });
      await withMessagingNetworkTimeout(batch.commit(), 9000);

      void relayMessagingPushNotification({
        eventType: 'direct_message',
        targetId: convId,
        messageId,
        senderName: params.myProfile.displayName,
        messageType: params.messageType,
        text: cleanText,
        mediaName: preparedMedia?.fileName,
        recipientUid: params.peerProfile.uid,
        language: params.language,
      });

      return { mode: 'synced', messageId, conversationId: convId };
    } catch (err) {
      if (!isLikelyNetworkFailure(err)) {
        throw err;
      }
    }
  }

  // Offline queue fallback
  const outboxId = `outbox_${messageId}`;
  let mediaBlobId: string | undefined;
  if (preparedMedia) {
    mediaBlobId = `chatblob_${messageId}`;
    await storeOfflineMediaBlob({
      id: mediaBlobId,
      scopeKey: buildUserBusinessScope(uid, MESSAGING_MEDIA_SCOPE_BIZ),
      uid,
      businessId: MESSAGING_MEDIA_SCOPE_BIZ,
      queueItemId: outboxId,
      role: 'chat_media',
      mimeType: preparedMedia.mimeType,
      fileName: preparedMedia.fileName,
      sizeBytes: preparedMedia.sizeBytes,
      blob: preparedMedia.blob,
      createdAtMs: nowMs,
    });
  }

  const outboxItem: MessagingOutboxItem = cleanObj({
    id: outboxId,
    clientMessageId: messageId,
    uid,
    scope: 'direct' as const,
    conversationOrGroupId: convId,
    recipientUid: params.peerProfile.uid,
    peerProfile: params.peerProfile,
    senderProfile: params.myProfile,
    messageType: params.messageType,
    text: cleanText,
    mediaBlobId,
    mediaName: preparedMedia?.fileName,
    mediaMimeType: preparedMedia?.mimeType,
    mediaSizeBytes: preparedMedia?.sizeBytes,
    voiceDurationSec: params.attachmentFile?.durationSec,
    replyTo: params.replyTo,
    sharedBusinessRef: params.sharedBusinessRef,
    language: params.language,
    status: 'pending' as const,
    attemptCount: 0,
    nextRetryAtMs: nowMs,
    createdAtMs: nowMs,
    createdAtIso: nowIso,
  });

  await enqueueMessagingOutboxItem(outboxItem);
  emitMessagingOutboxEvent();
  scheduleBackgroundOutboxSync();
  return { mode: 'queued_offline', messageId, conversationId: convId };
}

export async function markDirectMessagesDelivered(
  conversationId: string,
  myUid: string,
  messages: ChatMessage[],
): Promise<void> {
  if (!conversationId || !myUid) return;
  const undelivered = messages.filter(
    (m) => m.recipientUid === myUid && m.status === 'sent' && !m.pendingOffline,
  );
  if (undelivered.length === 0) return;

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  for (const m of undelivered.slice(0, 30)) {
    batch.update(doc(db, 'direct_conversations', conversationId, 'messages', m.id), {
      status: 'delivered',
      deliveredAtIso: nowIso,
      updatedAt: serverTimestamp(),
    });
  }
  await batch.commit().catch((err) => logDevWarn('Delivered receipt update skipped', err));
}

export async function markDirectConversationRead(
  conversationId: string,
  myUid: string,
  messages: ChatMessage[],
  unreadCountHint = 0,
): Promise<void> {
  if (!conversationId || !myUid) return;
  const unreadMsgs = messages.filter(
    (m) => m.recipientUid === myUid && m.status !== 'read' && !m.pendingOffline,
  );
  if (unreadMsgs.length === 0 && unreadCountHint <= 0) return;

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  for (const m of unreadMsgs.slice(0, 40)) {
    batch.update(doc(db, 'direct_conversations', conversationId, 'messages', m.id), {
      status: 'read',
      deliveredAtIso: m.deliveredAtIso || nowIso,
      readAtIso: nowIso,
      readByUids: arrayUnion(myUid),
      updatedAt: serverTimestamp(),
    });
  }
  batch.update(doc(db, 'direct_conversations', conversationId), {
    [`unreadByUid.${myUid}`]: 0,
    updatedAt: serverTimestamp(),
  });
  await batch.commit().catch((err) => logDevWarn('Read receipt update skipped', err));
}

// ---------------------------------------------------------------------------
// Business Groups, Invites, & Admin Management
// ---------------------------------------------------------------------------

export async function createBusinessGroup(params: {
  name: string;
  description: string;
  businessId?: string;
  creatorProfile: DirectConversationParticipantSnapshot;
  pictureFile?: File | null;
  initialInvitees?: MessagingProfile[];
  language?: SupportedLanguage;
}): Promise<BusinessGroup> {
  const uid = assertVerifiedMessagingActor();
  if (params.creatorProfile.uid !== uid) throw new Error('User mismatch.');
  const name = clampStr(params.name, 100);
  if (!name) throw new Error('Group name is required.');
  const description = clampStr(params.description, 400);
  const groupId = `grp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const nowIso = new Date().toISOString();

  let photoUrl: string | undefined;
  if (params.pictureFile) {
    const prepared = await prepareChatAttachment({
      file: params.pictureFile,
      fileName: params.pictureFile.name,
      mimeType: params.pictureFile.type,
      kind: 'group_avatar',
      language: params.language,
    });
    photoUrl = await uploadChatAttachmentBlob({
      uid,
      targetId: groupId,
      scopePath: 'chat_groups',
      blob: prepared.blob,
      mimeType: prepared.mimeType,
      fileName: prepared.fileName,
    });
  }

  const creatorName = clampStr(params.creatorProfile.displayName, 120) || 'NEXORA User';
  const groupDoc: BusinessGroup = cleanObj({
    id: groupId,
    name,
    description,
    photoUrl,
    businessId: params.businessId?.trim() || undefined,
    createdBy: uid,
    creatorName,
    membersCount: 1,
    adminCount: 1,
    lastMessage: '',
    lastMessageType: 'text' as const,
    lastSenderUid: uid,
    lastSenderName: creatorName,
    lastMessageAtIso: nowIso,
  });

  const memberDoc: BusinessGroupMember = cleanObj({
    uid,
    groupId,
    displayName: creatorName,
    photoUrl: params.creatorProfile.photoUrl?.trim()
      ? clampStr(params.creatorProfile.photoUrl, 1200)
      : undefined,
    businessName: params.creatorProfile.businessName?.trim()
      ? clampStr(params.creatorProfile.businessName, 140)
      : undefined,
    role: 'admin' as const,
    addedByUid: uid,
    lastReadAtIso: nowIso,
  });

  const membershipDoc: GroupMembershipLink = cleanObj({
    id: buildGroupMembershipId(groupId, uid),
    groupId,
    uid,
    groupName: name,
    groupPhotoUrl: photoUrl,
    role: 'admin' as const,
    unreadCount: 0,
    lastMessage: '',
    lastMessageType: 'text' as const,
    lastMessageAtIso: nowIso,
    joinedAtIso: nowIso,
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'business_groups', groupId), {
    ...groupDoc,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'business_groups', groupId, 'members', uid), {
    ...memberDoc,
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'group_memberships', membershipDoc.id), {
    ...membershipDoc,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await batch.commit();

  if (params.initialInvitees && params.initialInvitees.length > 0) {
    for (const invitee of params.initialInvitees.slice(0, 20)) {
      if (invitee.uid === uid) continue;
      await inviteUserToGroup({
        group: groupDoc,
        inviterProfile: params.creatorProfile,
        invitee,
        language: params.language,
      }).catch((err) => logDevWarn('Initial group invite skipped', err));
    }
  }

  return groupDoc;
}

export async function updateBusinessGroupInfo(params: {
  group: BusinessGroup;
  name: string;
  description: string;
  pictureFile?: File | null;
  members: BusinessGroupMember[];
  language?: SupportedLanguage;
}): Promise<void> {
  const uid = assertVerifiedMessagingActor();
  const cleanName = clampStr(params.name, 100);
  if (!cleanName) throw new Error('Group name is required.');
  const cleanDesc = clampStr(params.description, 400);

  let photoUrl = params.group.photoUrl;
  if (params.pictureFile) {
    const prepared = await prepareChatAttachment({
      file: params.pictureFile,
      fileName: params.pictureFile.name,
      mimeType: params.pictureFile.type,
      kind: 'group_avatar',
      language: params.language,
    });
    photoUrl = await uploadChatAttachmentBlob({
      uid,
      targetId: params.group.id,
      scopePath: 'chat_groups',
      blob: prepared.blob,
      mimeType: prepared.mimeType,
      fileName: prepared.fileName,
    });
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'business_groups', params.group.id), cleanObj({
    name: cleanName,
    description: cleanDesc,
    photoUrl,
    updatedAt: serverTimestamp(),
  }));

  for (const m of params.members.slice(0, 100)) {
    batch.update(doc(db, 'group_memberships', buildGroupMembershipId(params.group.id, m.uid)), cleanObj({
      groupName: cleanName,
      groupPhotoUrl: photoUrl,
      updatedAt: serverTimestamp(),
    }));
  }
  await batch.commit();
}

export async function inviteUserToGroup(params: {
  group: Pick<BusinessGroup, 'id' | 'name' | 'description' | 'photoUrl'>;
  inviterProfile: DirectConversationParticipantSnapshot;
  invitee: MessagingProfile;
  language?: SupportedLanguage;
}): Promise<GroupInvite> {
  const uid = assertVerifiedMessagingActor();
  if (params.inviterProfile.uid !== uid || params.invitee.uid === uid) {
    throw new Error('Cannot invite yourself.');
  }

  // Verify member does not already exist
  const memberSnap = await getDoc(
    doc(db, 'business_groups', params.group.id, 'members', params.invitee.uid),
  );
  if (memberSnap.exists()) {
    throw new Error('User is already a member of this group.');
  }

  const inviteId = buildGroupInviteId(params.group.id, params.invitee.uid);
  const inviteRef = doc(db, 'group_invites', inviteId);
  const existingInv = await getDoc(inviteRef);

  const invitePayload: GroupInvite = cleanObj({
    id: inviteId,
    groupId: params.group.id,
    groupName: clampStr(params.group.name, 100),
    groupDescription: params.group.description ? clampStr(params.group.description, 400) : undefined,
    groupPhotoUrl: params.group.photoUrl?.trim() ? clampStr(params.group.photoUrl, 1200) : undefined,
    inviterUid: uid,
    inviterName: clampStr(params.inviterProfile.displayName, 120) || 'NEXORA User',
    inviteeUid: params.invitee.uid,
    inviteeName: clampStr(params.invitee.displayName, 120) || 'NEXORA User',
    inviteePhotoUrl: params.invitee.photoUrl?.trim()
      ? clampStr(params.invitee.photoUrl, 1200)
      : undefined,
    status: 'pending' as const,
  });

  if (existingInv.exists()) {
    await updateDoc(inviteRef, {
      ...invitePayload,
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(inviteRef, {
      ...invitePayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  void relayMessagingPushNotification({
    eventType: 'group_invite',
    targetId: params.group.id,
    messageId: inviteId,
    senderName: params.inviterProfile.displayName,
    groupName: params.group.name,
    recipientUid: params.invitee.uid,
    language: params.language,
  });

  return invitePayload;
}

export async function acceptGroupInvite(params: {
  invite: GroupInvite;
  myProfile: DirectConversationParticipantSnapshot;
}): Promise<void> {
  const uid = assertVerifiedMessagingActor();
  if (params.invite.inviteeUid !== uid || params.myProfile.uid !== uid) {
    throw new Error('Only the invited user can accept this invitation.');
  }

  const nowIso = new Date().toISOString();
  const groupId = params.invite.groupId;
  const inviteRef = doc(db, 'group_invites', params.invite.id);
  const memberRef = doc(db, 'business_groups', groupId, 'members', uid);
  const membershipRef = doc(db, 'group_memberships', buildGroupMembershipId(groupId, uid));
  const groupRef = doc(db, 'business_groups', groupId);

  const batch = writeBatch(db);
  batch.update(inviteRef, {
    status: 'accepted',
    updatedAt: serverTimestamp(),
  });
  batch.set(
    memberRef,
    cleanObj({
      uid,
      groupId,
      displayName: clampStr(params.myProfile.displayName, 120) || 'NEXORA User',
      photoUrl: params.myProfile.photoUrl?.trim()
        ? clampStr(params.myProfile.photoUrl, 1200)
        : undefined,
      businessName: params.myProfile.businessName?.trim()
        ? clampStr(params.myProfile.businessName, 140)
        : undefined,
      role: 'member' as const,
      addedByUid: params.invite.inviterUid,
      lastReadAtIso: nowIso,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
  batch.set(
    membershipRef,
    cleanObj({
      id: buildGroupMembershipId(groupId, uid),
      groupId,
      uid,
      groupName: clampStr(params.invite.groupName, 100),
      groupPhotoUrl: params.invite.groupPhotoUrl?.trim()
        ? clampStr(params.invite.groupPhotoUrl, 1200)
        : undefined,
      role: 'member' as const,
      unreadCount: 0,
      lastMessage: '',
      lastMessageType: 'text' as const,
      lastMessageAtIso: nowIso,
      joinedAtIso: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
  batch.update(groupRef, {
    membersCount: increment(1),
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}

export async function declineGroupInvite(invite: GroupInvite): Promise<void> {
  const uid = assertVerifiedMessagingActor();
  if (invite.inviteeUid !== uid) {
    throw new Error('Only the invited user can decline this invitation.');
  }
  await updateDoc(doc(db, 'group_invites', invite.id), {
    status: 'declined',
    updatedAt: serverTimestamp(),
  });
}

export async function revokeGroupInvite(invite: GroupInvite): Promise<void> {
  assertVerifiedMessagingActor();
  await updateDoc(doc(db, 'group_invites', invite.id), {
    status: 'revoked',
    updatedAt: serverTimestamp(),
  });
}

export async function addMemberDirectlyByAdmin(params: {
  group: BusinessGroup;
  targetUser: MessagingProfile;
}): Promise<void> {
  const adminUid = assertVerifiedMessagingActor();
  const nowIso = new Date().toISOString();
  const memberRef = doc(db, 'business_groups', params.group.id, 'members', params.targetUser.uid);
  const existing = await getDoc(memberRef);
  if (existing.exists()) {
    throw new Error('User is already a member of this group.');
  }

  const batch = writeBatch(db);
  batch.set(
    memberRef,
    cleanObj({
      uid: params.targetUser.uid,
      groupId: params.group.id,
      displayName: clampStr(params.targetUser.displayName, 120) || 'NEXORA User',
      photoUrl: params.targetUser.photoUrl?.trim()
        ? clampStr(params.targetUser.photoUrl, 1200)
        : undefined,
      businessName: params.targetUser.businessName?.trim()
        ? clampStr(params.targetUser.businessName, 140)
        : undefined,
      role: 'member' as const,
      addedByUid: adminUid,
      lastReadAtIso: nowIso,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
  batch.set(
    doc(db, 'group_memberships', buildGroupMembershipId(params.group.id, params.targetUser.uid)),
    cleanObj({
      id: buildGroupMembershipId(params.group.id, params.targetUser.uid),
      groupId: params.group.id,
      uid: params.targetUser.uid,
      groupName: clampStr(params.group.name, 100),
      groupPhotoUrl: params.group.photoUrl?.trim()
        ? clampStr(params.group.photoUrl, 1200)
        : undefined,
      role: 'member' as const,
      unreadCount: 0,
      lastMessage: params.group.lastMessage || '',
      lastMessageType: params.group.lastMessageType || 'text',
      lastMessageAtIso: params.group.lastMessageAtIso || nowIso,
      joinedAtIso: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
  batch.update(doc(db, 'business_groups', params.group.id), {
    membersCount: increment(1),
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}

export async function updateGroupMemberRole(params: {
  groupId: string;
  targetUid: string;
  newRole: BusinessGroupMemberRole;
  currentMembers: BusinessGroupMember[];
}): Promise<void> {
  assertVerifiedMessagingActor();
  const target = params.currentMembers.find((m) => m.uid === params.targetUid);
  if (!target || target.role === params.newRole) return;

  const admins = params.currentMembers.filter((m) => m.role === 'admin');
  if (target.role === 'admin' && params.newRole === 'member' && admins.length <= 1) {
    throw new Error('At least one group admin is required. Promote another member first.');
  }

  const adminDelta = params.newRole === 'admin' ? 1 : -1;
  const batch = writeBatch(db);
  batch.update(doc(db, 'business_groups', params.groupId, 'members', params.targetUid), {
    role: params.newRole,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'group_memberships', buildGroupMembershipId(params.groupId, params.targetUid)), {
    role: params.newRole,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'business_groups', params.groupId), {
    adminCount: increment(adminDelta),
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}

export async function removeGroupMember(params: {
  groupId: string;
  targetUid: string;
  currentMembers: BusinessGroupMember[];
}): Promise<void> {
  const actorUid = assertVerifiedMessagingActor();
  const target = params.currentMembers.find((m) => m.uid === params.targetUid);
  if (!target) return;

  const otherMembers = params.currentMembers.filter((m) => m.uid !== params.targetUid);
  const adminsLeft = otherMembers.filter((m) => m.role === 'admin');
  if (target.role === 'admin' && otherMembers.length > 0 && adminsLeft.length === 0) {
    throw new Error('Promote another member to admin before leaving or removing the last admin.');
  }

  const batch = writeBatch(db);
  batch.delete(doc(db, 'business_groups', params.groupId, 'members', params.targetUid));
  batch.delete(doc(db, 'group_memberships', buildGroupMembershipId(params.groupId, params.targetUid)));
  if (otherMembers.length === 0 && actorUid === params.targetUid && target.role === 'admin') {
    batch.delete(doc(db, 'business_groups', params.groupId));
  } else {
    batch.update(doc(db, 'business_groups', params.groupId), {
      membersCount: increment(-1),
      ...(target.role === 'admin' ? { adminCount: increment(-1) } : {}),
      updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();
}

export async function sendGroupMessageOfflineFirst(params: {
  group: BusinessGroup;
  members: BusinessGroupMember[];
  senderProfile: DirectConversationParticipantSnapshot;
  messageType: ChatMessageType;
  text: string;
  attachmentFile?: { blob: Blob; fileName: string; mimeType: string; durationSec?: number } | null;
  skipPrepareAttachment?: boolean;
  replyTo?: ChatReplySnapshot;
  sharedBusinessRef?: ChatSharedBusinessRef;
  language?: SupportedLanguage;
  onUploadProgress?: (pct: number) => void;
  clientMessageId?: string;
}): Promise<{ mode: 'synced' | 'queued_offline'; messageId: string; groupId: string }> {
  const uid = assertVerifiedMessagingActor();
  if (params.senderProfile.uid !== uid) throw new Error('User mismatch.');
  const groupId = params.group.id;
  const messageId =
    params.clientMessageId || `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const cleanText = clampStr(params.text, 4000);

  let preparedMedia: Awaited<ReturnType<typeof prepareChatAttachment>> | null = null;
  if (params.attachmentFile && params.messageType !== 'text') {
    if (params.skipPrepareAttachment) {
      preparedMedia = {
        blob: params.attachmentFile.blob,
        mimeType: normalizeUploadMimeType(params.attachmentFile.mimeType, params.attachmentFile.fileName),
        fileName: sanitizeStorageFileName(params.attachmentFile.fileName, 'attachment'),
        sizeBytes: params.attachmentFile.blob.size,
      };
    } else {
      preparedMedia = await prepareChatAttachment({
        file: params.attachmentFile.blob,
        fileName: params.attachmentFile.fileName,
        mimeType: params.attachmentFile.mimeType,
        kind: params.messageType,
        durationSec: params.attachmentFile.durationSec,
        language: params.language,
      });
    }
  }

  if (typeof navigator === 'undefined' || navigator.onLine !== false) {
    try {
      let mediaUrl: string | undefined;
      if (preparedMedia) {
        mediaUrl = await uploadChatAttachmentBlob({
          uid,
          targetId: groupId,
          scopePath: 'chat_media',
          blob: preparedMedia.blob,
          mimeType: preparedMedia.mimeType,
          fileName: preparedMedia.fileName,
          onProgress: params.onUploadProgress,
        });
      }

      const senderName = clampStr(params.senderProfile.displayName, 120) || 'NEXORA User';
      const msgPayload = cleanObj({
        id: messageId,
        clientMessageId: messageId,
        conversationId: groupId,
        scope: 'group' as const,
        senderUid: uid,
        senderName,
        senderPhotoUrl: params.senderProfile.photoUrl?.trim()
          ? clampStr(params.senderProfile.photoUrl, 1200)
          : undefined,
        messageType: params.messageType,
        text: cleanText,
        mediaUrl,
        mediaName: preparedMedia?.fileName,
        mediaMimeType: preparedMedia?.mimeType,
        mediaSizeBytes: preparedMedia?.sizeBytes,
        voiceDurationSec: params.attachmentFile?.durationSec,
        replyTo: params.replyTo,
        sharedBusinessRef: params.sharedBusinessRef,
        status: 'sent' as const,
        readByUids: [uid],
        isDeleted: false,
        createdAtIso: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const preview = formatMessagePreviewText(
        {
          messageType: params.messageType,
          text: cleanText,
          mediaName: preparedMedia?.fileName,
        },
        params.language,
      );

      let memberList = params.members;
      if (memberList.length === 0) {
        const memSnap = await withMessagingNetworkTimeout(
          getDocs(query(collection(db, 'business_groups', groupId, 'members'), limit(100))),
          8500,
        );
        memberList = memSnap.docs.map((d) => d.data() as BusinessGroupMember);
      }

      const batch = writeBatch(db);
      batch.set(doc(db, 'business_groups', groupId, 'messages', messageId), msgPayload);
      batch.update(doc(db, 'business_groups', groupId), {
        lastMessage: preview,
        lastMessageType: params.messageType,
        lastSenderUid: uid,
        lastSenderName: senderName,
        lastMessageAtIso: nowIso,
        updatedAt: serverTimestamp(),
      });

      const targetUids: string[] = [];
      for (const m of memberList.slice(0, 100)) {
        const linkRef = doc(db, 'group_memberships', buildGroupMembershipId(groupId, m.uid));
        batch.update(linkRef, {
          lastMessage: preview,
          lastMessageType: params.messageType,
          lastMessageAtIso: nowIso,
          unreadCount: m.uid === uid ? 0 : increment(1),
          updatedAt: serverTimestamp(),
        });
        if (m.uid !== uid) targetUids.push(m.uid);
      }

      await withMessagingNetworkTimeout(batch.commit(), 9000);

      void relayMessagingPushNotification({
        eventType: 'group_message',
        targetId: groupId,
        messageId,
        senderName,
        groupName: params.group.name,
        messageType: params.messageType,
        text: cleanText,
        mediaName: preparedMedia?.fileName,
        targetUids,
        language: params.language,
      });

      return { mode: 'synced', messageId, groupId };
    } catch (err) {
      if (!isLikelyNetworkFailure(err)) {
        throw err;
      }
    }
  }

  // Offline queue fallback
  const outboxId = `outbox_${messageId}`;
  let mediaBlobId: string | undefined;
  if (preparedMedia) {
    mediaBlobId = `chatblob_${messageId}`;
    await storeOfflineMediaBlob({
      id: mediaBlobId,
      scopeKey: buildUserBusinessScope(uid, MESSAGING_MEDIA_SCOPE_BIZ),
      uid,
      businessId: MESSAGING_MEDIA_SCOPE_BIZ,
      queueItemId: outboxId,
      role: 'chat_media',
      mimeType: preparedMedia.mimeType,
      fileName: preparedMedia.fileName,
      sizeBytes: preparedMedia.sizeBytes,
      blob: preparedMedia.blob,
      createdAtMs: nowMs,
    });
  }

  const outboxItem: MessagingOutboxItem = cleanObj({
    id: outboxId,
    clientMessageId: messageId,
    uid,
    scope: 'group' as const,
    conversationOrGroupId: groupId,
    groupName: params.group.name,
    senderProfile: params.senderProfile,
    messageType: params.messageType,
    text: cleanText,
    mediaBlobId,
    mediaName: preparedMedia?.fileName,
    mediaMimeType: preparedMedia?.mimeType,
    mediaSizeBytes: preparedMedia?.sizeBytes,
    voiceDurationSec: params.attachmentFile?.durationSec,
    replyTo: params.replyTo,
    sharedBusinessRef: params.sharedBusinessRef,
    language: params.language,
    status: 'pending' as const,
    attemptCount: 0,
    nextRetryAtMs: nowMs,
    createdAtMs: nowMs,
    createdAtIso: nowIso,
  });

  await enqueueMessagingOutboxItem(outboxItem);
  emitMessagingOutboxEvent();
  scheduleBackgroundOutboxSync();
  return { mode: 'queued_offline', messageId, groupId };
}

export async function markGroupMessagesRead(
  groupId: string,
  myUid: string,
  messages: ChatMessage[],
  unreadCountHint = 0,
): Promise<void> {
  if (!groupId || !myUid) return;
  const unreadMsgs = messages.filter(
    (m) =>
      m.senderUid !== myUid &&
      !m.pendingOffline &&
      (!Array.isArray(m.readByUids) || !m.readByUids.includes(myUid)),
  );
  if (unreadMsgs.length === 0 && unreadCountHint <= 0) return;

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  batch.update(doc(db, 'group_memberships', buildGroupMembershipId(groupId, myUid)), {
    unreadCount: 0,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'business_groups', groupId, 'members', myUid), {
    lastReadAtIso: nowIso,
    updatedAt: serverTimestamp(),
  });
  for (const m of unreadMsgs.slice(-25)) {
    batch.update(doc(db, 'business_groups', groupId, 'messages', m.id), {
      readByUids: arrayUnion(myUid),
      status: 'read',
      updatedAt: serverTimestamp(),
    });
  }
  await batch.commit().catch((err) => logDevWarn('Group read update skipped', err));
}

// ---------------------------------------------------------------------------
// Delete, Block, Unblock, & Report Abuse
// ---------------------------------------------------------------------------

export async function softDeleteChatMessage(params: {
  scope: 'direct' | 'group';
  conversationOrGroupId: string;
  messageId: string;
}): Promise<void> {
  assertVerifiedMessagingActor();
  const msgRef =
    params.scope === 'direct'
      ? doc(db, 'direct_conversations', params.conversationOrGroupId, 'messages', params.messageId)
      : doc(db, 'business_groups', params.conversationOrGroupId, 'messages', params.messageId);
  await updateDoc(msgRef, {
    isDeleted: true,
    text: '',
    mediaUrl: '',
    mediaName: '',
    updatedAt: serverTimestamp(),
  });
}

export async function blockMessagingUser(params: {
  blockedUid: string;
  blockedName: string;
}): Promise<void> {
  const uid = assertVerifiedMessagingActor();
  if (!params.blockedUid || params.blockedUid === uid) return;
  const id = buildMessagingBlockId(uid, params.blockedUid);
  await setDoc(doc(db, 'messaging_blocks', id), {
    id,
    blockerUid: uid,
    blockedUid: params.blockedUid,
    blockedName: clampStr(params.blockedName, 120) || 'User',
    createdAt: serverTimestamp(),
  });
}

export async function unblockMessagingUser(blockedUid: string): Promise<void> {
  const uid = assertVerifiedMessagingActor();
  const id = buildMessagingBlockId(uid, blockedUid);
  await deleteDoc(doc(db, 'messaging_blocks', id));
}

export async function submitMessagingReport(params: {
  reporterName: string;
  targetType: 'user' | 'direct_message' | 'group_message' | 'group';
  targetId: string;
  targetUid?: string;
  conversationOrGroupId?: string;
  targetPreview: string;
  reason: CommunityReportReason;
  details?: string;
}): Promise<void> {
  const uid = assertVerifiedMessagingActor();
  const reportId = `mrep_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  await setDoc(
    doc(db, 'messaging_reports', reportId),
    cleanObj({
      id: reportId,
      reporterUid: uid,
      reporterName: clampStr(params.reporterName, 120) || 'NEXORA User',
      targetUid: params.targetUid?.trim() || undefined,
      targetType: params.targetType,
      targetId: clampStr(params.targetId, 160),
      conversationOrGroupId: params.conversationOrGroupId?.trim()
        ? clampStr(params.conversationOrGroupId, 160)
        : undefined,
      targetPreview: clampStr(params.targetPreview, 240),
      reason: params.reason,
      details: params.details?.trim() ? clampStr(params.details, 600) : undefined,
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
}

// ---------------------------------------------------------------------------
// Offline Outbox Flush Engine (IndexedDB -> Firestore / Storage)
// ---------------------------------------------------------------------------

export interface FlushMessagingOutboxResult {
  syncedCount: number;
  failedCount: number;
  remainingCount: number;
  nextRetryAtMs: number | null;
}

let outboxFlushPromise: Promise<FlushMessagingOutboxResult> | null = null;
let queuedFollowupFlushUid: string | null = null;
let queuedFollowupForce = false;

export async function flushMessagingOutbox(
  uid: string,
  options?: { force?: boolean; targetOutboxId?: string },
): Promise<FlushMessagingOutboxResult> {
  if (!uid || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    const remaining = uid ? await listMessagingOutboxForUser(uid) : [];
    return { syncedCount: 0, failedCount: 0, remainingCount: remaining.length, nextRetryAtMs: null };
  }

  const cur = auth.currentUser;
  if (!cur || cur.uid !== uid || !cur.emailVerified) {
    const remaining = await listMessagingOutboxForUser(uid);
    return { syncedCount: 0, failedCount: 0, remainingCount: remaining.length, nextRetryAtMs: null };
  }

  if (outboxFlushPromise) {
    queuedFollowupFlushUid = uid;
    if (options?.force) queuedFollowupForce = true;
    return outboxFlushPromise;
  }

  outboxFlushPromise = (async () => {
    let syncedCount = 0;
    let failedCount = 0;

    if (options?.force) {
      await markAllRetryableOutboxPending(uid);
    } else {
      await resetStaleSyncingMessagingOutbox(uid);
    }

    const items = await listMessagingOutboxForUser(uid);
    for (const item of items) {
      if (options?.targetOutboxId && item.id !== options.targetOutboxId) continue;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) break;

      const nowMs = Date.now();
      if (!isMessagingOutboxItemDueForSync(item, { nowMs, force: Boolean(options?.force) })) {
        continue;
      }

      try {
        await updateMessagingOutboxItem({ ...item, status: 'syncing' });
        emitMessagingOutboxEvent();

        const msgRef =
          item.scope === 'direct'
            ? doc(db, 'direct_conversations', item.conversationOrGroupId, 'messages', item.clientMessageId)
            : doc(db, 'business_groups', item.conversationOrGroupId, 'messages', item.clientMessageId);

        const existingMsg = await withMessagingNetworkTimeout(getDoc(msgRef), 8500);
        if (existingMsg.exists()) {
          await removeMessagingOutboxItem(item.id);
          emitMessagingOutboxEvent();
          syncedCount += 1;
          continue;
        }

        let attachmentFile: { blob: Blob; fileName: string; mimeType: string; durationSec?: number } | null =
          null;
        if (item.mediaBlobId) {
          const blobRec = await getOfflineMediaBlob(item.mediaBlobId, uid, MESSAGING_MEDIA_SCOPE_BIZ);
          if (!blobRec) {
            await updateMessagingOutboxItem({
              ...item,
              status: 'failed',
              permanentFailure: true,
              lastError: 'Local media attachment was cleared by the browser before sync.',
            });
            failedCount += 1;
            emitMessagingOutboxEvent();
            continue;
          }
          attachmentFile = {
            blob: blobRec.blob,
            fileName: blobRec.fileName,
            mimeType: blobRec.mimeType,
            durationSec: item.voiceDurationSec,
          };
        }

        let syncResultMode: 'synced' | 'queued_offline' = 'queued_offline';
        if (item.scope === 'direct' && item.peerProfile) {
          const res = await sendDirectMessageOfflineFirst({
            myProfile: {
              ...item.senderProfile,
              role: item.senderProfile.role as UserRole | undefined,
            },
            peerProfile: {
              ...item.peerProfile,
              role: item.peerProfile.role as UserRole | undefined,
            },
            messageType: item.messageType,
            text: item.text,
            attachmentFile,
            skipPrepareAttachment: true,
            replyTo: item.replyTo,
            sharedBusinessRef: item.sharedBusinessRef,
            language: (item.language as SupportedLanguage) || 'en',
            clientMessageId: item.clientMessageId,
          });
          syncResultMode = res.mode;
        } else if (item.scope === 'group') {
          const grpSnap = await withMessagingNetworkTimeout(
            getDoc(doc(db, 'business_groups', item.conversationOrGroupId)),
            8500,
          );
          if (!grpSnap.exists()) {
            await removeMessagingOutboxItem(item.id);
            emitMessagingOutboxEvent();
            continue;
          }
          const grp = grpSnap.data() as BusinessGroup;
          const memSnap = await withMessagingNetworkTimeout(
            getDocs(query(collection(db, 'business_groups', grp.id, 'members'), limit(100))),
            8500,
          );
          const members = memSnap.docs.map((d) => d.data() as BusinessGroupMember);
          const res = await sendGroupMessageOfflineFirst({
            group: grp,
            members,
            senderProfile: {
              ...item.senderProfile,
              role: item.senderProfile.role as UserRole | undefined,
            },
            messageType: item.messageType,
            text: item.text,
            attachmentFile,
            skipPrepareAttachment: true,
            replyTo: item.replyTo,
            sharedBusinessRef: item.sharedBusinessRef,
            language: (item.language as SupportedLanguage) || 'en',
            clientMessageId: item.clientMessageId,
          });
          syncResultMode = res.mode;
        } else {
          await removeMessagingOutboxItem(item.id);
          emitMessagingOutboxEvent();
          continue;
        }

        if (syncResultMode === 'synced') {
          await removeMessagingOutboxItem(item.id);
          emitMessagingOutboxEvent();
          syncedCount += 1;
        } else {
          const stillOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
          const nextAttempt = item.attemptCount + (stillOnline ? 1 : 0);
          const backoffMs = stillOnline ? computeMessagingOutboxBackoffMs(nextAttempt) : 0;
          await updateMessagingOutboxItem({
            ...item,
            status: stillOnline ? 'failed' : 'pending',
            attemptCount: nextAttempt,
            nextRetryAtMs: Date.now() + backoffMs,
            lastError: stillOnline ? 'Connection unstable while sending — retrying automatically.' : undefined,
          });
          if (stillOnline) failedCount += 1;
          emitMessagingOutboxEvent();
        }
      } catch (err) {
        const retryable = isLikelyNetworkFailure(err);
        const msg = getFriendlyErrorMessage(err);
        const nextAttempt = item.attemptCount + 1;
        const nextRetryAtMs = retryable
          ? Date.now() + computeMessagingOutboxBackoffMs(nextAttempt)
          : undefined;
        await updateMessagingOutboxItem({
          ...item,
          status: 'failed',
          attemptCount: nextAttempt,
          nextRetryAtMs,
          permanentFailure: !retryable && nextAttempt >= 1,
          lastError: msg,
        }).catch(() => {});
        failedCount += 1;
        emitMessagingOutboxEvent();
      }
    }

    const remainingAfter = await listMessagingOutboxForUser(uid);
    const nextRetryCandidates = remainingAfter
      .filter(
        (r) =>
          !r.permanentFailure &&
          r.attemptCount < MESSAGING_OUTBOX_MAX_AUTO_RETRIES &&
          typeof r.nextRetryAtMs === 'number',
      )
      .map((r) => r.nextRetryAtMs as number)
      .sort((a, b) => a - b);

    return {
      syncedCount,
      failedCount,
      remainingCount: remainingAfter.length,
      nextRetryAtMs: nextRetryCandidates[0] ?? null,
    };
  })().finally(() => {
    outboxFlushPromise = null;
    const followupUid = queuedFollowupFlushUid;
    const followupForce = queuedFollowupForce;
    queuedFollowupFlushUid = null;
    queuedFollowupForce = false;
    if (followupUid && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      window.setTimeout(() => {
        void flushMessagingOutbox(followupUid, { force: followupForce });
      }, 250);
    }
  });

  return outboxFlushPromise;
}

export async function retrySingleOutboxMessage(uid: string, outboxId: string): Promise<void> {
  if (!uid || !outboxId) return;
  const reset = await retryMessagingOutboxItem(outboxId, uid);
  if (reset) {
    emitMessagingOutboxEvent();
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      await flushMessagingOutbox(uid, { force: true, targetOutboxId: outboxId });
    }
  }
}

export async function discardSingleOutboxMessage(uid: string, outboxId: string): Promise<void> {
  if (!uid || !outboxId) return;
  const existing = await getMessagingOutboxItem(outboxId);
  if (!existing || existing.uid !== uid) return;
  await removeMessagingOutboxItem(outboxId);
  emitMessagingOutboxEvent();
}

export async function outboxToPendingChatMessages(
  uid: string,
  conversationOrGroupId: string,
): Promise<ChatMessage[]> {
  const items = await listMessagingOutboxForUser(uid);
  const filtered = items.filter((i) => i.conversationOrGroupId === conversationOrGroupId);
  const out: ChatMessage[] = [];
  for (const item of filtered) {
    let localObjectUrl: string | undefined;
    if (item.mediaBlobId) {
      const rec = await getOfflineMediaBlob(item.mediaBlobId, uid, MESSAGING_MEDIA_SCOPE_BIZ);
      if (rec) {
        try {
          localObjectUrl = URL.createObjectURL(rec.blob);
        } catch {
          localObjectUrl = undefined;
        }
      }
    }
    out.push(
      cleanObj({
        id: item.clientMessageId,
        clientMessageId: item.clientMessageId,
        conversationId: item.conversationOrGroupId,
        scope: item.scope,
        senderUid: item.uid,
        senderName: item.senderProfile.displayName,
        senderPhotoUrl: item.senderProfile.photoUrl,
        recipientUid: item.recipientUid,
        messageType: item.messageType,
        text: item.text,
        mediaName: item.mediaName,
        mediaMimeType: item.mediaMimeType,
        mediaSizeBytes: item.mediaSizeBytes,
        voiceDurationSec: item.voiceDurationSec,
        replyTo: item.replyTo,
        sharedBusinessRef: item.sharedBusinessRef,
        status: 'sending' as const,
        isDeleted: false,
        pendingOffline: true,
        offlineSyncStatus: item.status,
        offlineAttemptCount: item.attemptCount,
        offlineError: item.lastError,
        localObjectUrl,
        createdAtIso: item.createdAtIso,
      }),
    );
  }
  return out;
}
