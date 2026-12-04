import type { SupportedLanguage } from '../src/types/domain';

export type MessagingLang = 'sw' | 'en' | 'fr';

export function normalizeMessagingLanguage(lang?: string | null): MessagingLang {
  const base = (lang || '').trim().toLowerCase().split('-')[0];
  if (base === 'sw' || base === 'en' || base === 'fr') return base;
  return 'sw';
}

export const PRESENCE_ONLINE_WINDOW_MS = 5 * 60 * 1000;

export const CHAT_ATTACHMENT_LIMITS = {
  IMAGE_MAX_BYTES: 8 * 1024 * 1024,
  GROUP_AVATAR_MAX_BYTES: 8 * 1024 * 1024,
  DOCUMENT_MAX_BYTES: 10 * 1024 * 1024,
  VOICE_MAX_BYTES: 8 * 1024 * 1024,
  VOICE_MAX_DURATION_SEC: 300,
} as const;

export const ALLOWED_CHAT_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export const ALLOWED_CHAT_DOCUMENT_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'text/plain',
]);

export const ALLOWED_CHAT_DOCUMENT_EXTENSIONS = new Set([
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'csv',
  'txt',
]);

export const ALLOWED_CHAT_VOICE_MIME_TYPES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/aac',
]);

export const FORBIDDEN_ATTACHMENT_EXTENSIONS = new Set([
  'exe',
  'bat',
  'cmd',
  'sh',
  'ps1',
  'js',
  'mjs',
  'cjs',
  'html',
  'htm',
  'svg',
  'apk',
  'dmg',
  'msi',
  'php',
  'py',
  'rb',
  'jar',
]);

export function normalizeBaseMimeType(rawMime?: string | null): string {
  return (rawMime || '').trim().toLowerCase().split(';')[0].trim();
}

export function extractFileExtension(fileName?: string | null): string {
  const clean = (fileName || '').trim().toLowerCase();
  const idx = clean.lastIndexOf('.');
  if (idx === -1 || idx === clean.length - 1) return '';
  return clean.slice(idx + 1).replace(/[^a-z0-9]/g, '');
}

export type ChatAttachmentKind = 'image' | 'document' | 'voice' | 'group_avatar';

export interface ChatAttachmentValidationResult {
  valid: boolean;
  code?:
    | 'empty_file'
    | 'size_exceeded'
    | 'unsupported_mime'
    | 'forbidden_extension'
    | 'duration_exceeded';
  message?: string;
  normalizedMime: string;
}

export function validateChatAttachmentFile(
  file: { size: number; type?: string | null; name?: string | null },
  kind: ChatAttachmentKind,
  options?: { durationSec?: number; language?: SupportedLanguage },
): ChatAttachmentValidationResult {
  const lang = normalizeMessagingLanguage(options?.language);
  const size = Number(file.size || 0);
  const baseMime = normalizeBaseMimeType(file.type);
  const ext = extractFileExtension(file.name);

  if (!Number.isFinite(size) || size <= 0) {
    return {
      valid: false,
      code: 'empty_file',
      normalizedMime: baseMime,
      message:
        lang === 'sw'
          ? 'Faili lililochaguliwa ni tupu.'
          : lang === 'fr'
            ? 'Le fichier sélectionné est vide.'
            : 'The selected file is empty.',
    };
  }

  if (ext && FORBIDDEN_ATTACHMENT_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      code: 'forbidden_extension',
      normalizedMime: baseMime,
      message:
        lang === 'sw'
          ? 'Aina hii ya faili hairuhusiwi kwa sababu za kiusalama.'
          : lang === 'fr'
            ? 'Ce type de fichier est interdit pour des raisons de sécurité.'
            : 'This file type is blocked for security reasons.',
    };
  }

  if (kind === 'image' || kind === 'group_avatar') {
    const maxBytes =
      kind === 'group_avatar'
        ? CHAT_ATTACHMENT_LIMITS.GROUP_AVATAR_MAX_BYTES
        : CHAT_ATTACHMENT_LIMITS.IMAGE_MAX_BYTES;
    if (size > maxBytes) {
      return {
        valid: false,
        code: 'size_exceeded',
        normalizedMime: baseMime,
        message:
          lang === 'sw'
            ? 'Picha ni kubwa mno (kiwango cha juu ni 8 MB).'
            : lang === 'fr'
              ? "L'image dépasse la limite autorisée de 8 Mo."
              : 'Image exceeds the 8 MB maximum upload size.',
      };
    }
    if (!ALLOWED_CHAT_IMAGE_MIME_TYPES.has(baseMime)) {
      return {
        valid: false,
        code: 'unsupported_mime',
        normalizedMime: baseMime,
        message:
          lang === 'sw'
            ? 'Tumia picha ya JPG, PNG, WEBP au GIF pekee.'
            : lang === 'fr'
              ? 'Utilisez uniquement une image JPG, PNG, WEBP ou GIF.'
              : 'Please select a JPG, PNG, WEBP, or GIF image.',
      };
    }
    return { valid: true, normalizedMime: baseMime };
  }

  if (kind === 'voice') {
    if (size > CHAT_ATTACHMENT_LIMITS.VOICE_MAX_BYTES) {
      return {
        valid: false,
        code: 'size_exceeded',
        normalizedMime: baseMime,
        message:
          lang === 'sw'
            ? 'Ujumbe wa sauti unazidi kikomo cha 8 MB.'
            : lang === 'fr'
              ? 'Le message vocal dépasse la limite de 8 Mo.'
              : 'Voice message exceeds the 8 MB limit.',
      };
    }
    if (
      typeof options?.durationSec === 'number' &&
      Number.isFinite(options.durationSec) &&
      options.durationSec > CHAT_ATTACHMENT_LIMITS.VOICE_MAX_DURATION_SEC
    ) {
      return {
        valid: false,
        code: 'duration_exceeded',
        normalizedMime: baseMime,
        message:
          lang === 'sw'
            ? 'Muda wa sauti usizidi dakika 5.'
            : lang === 'fr'
              ? 'La durée vocale ne doit pas dépasser 5 minutes.'
              : 'Voice recording cannot exceed 5 minutes.',
      };
    }
    const effectiveAudioMime = baseMime || (ext === 'webm' ? 'audio/webm' : ext === 'ogg' ? 'audio/ogg' : ext === 'mp3' ? 'audio/mpeg' : ext === 'm4a' ? 'audio/mp4' : ext === 'wav' ? 'audio/wav' : '');
    if (!ALLOWED_CHAT_VOICE_MIME_TYPES.has(effectiveAudioMime)) {
      return {
        valid: false,
        code: 'unsupported_mime',
        normalizedMime: effectiveAudioMime,
        message:
          lang === 'sw'
            ? 'Muundo wa sauti hauungwi mkono.'
            : lang === 'fr'
              ? 'Format audio non pris en charge.'
              : 'Unsupported voice audio format.',
      };
    }
    return { valid: true, normalizedMime: effectiveAudioMime };
  }

  // document
  if (size > CHAT_ATTACHMENT_LIMITS.DOCUMENT_MAX_BYTES) {
    return {
      valid: false,
      code: 'size_exceeded',
      normalizedMime: baseMime,
      message:
        lang === 'sw'
          ? 'Nyaraka inazidi kikomo cha 10 MB.'
          : lang === 'fr'
            ? 'Le document dépasse la limite de 10 Mo.'
            : 'Document exceeds the 10 MB maximum limit.',
    };
  }

  const inferredMime =
    baseMime ||
    (ext === 'pdf'
      ? 'application/pdf'
      : ext === 'doc'
        ? 'application/msword'
        : ext === 'docx'
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : ext === 'xls'
            ? 'application/vnd.ms-excel'
            : ext === 'xlsx'
              ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
              : ext === 'csv'
                ? 'text/csv'
                : ext === 'txt'
                  ? 'text/plain'
                  : '');

  const mimeOk = ALLOWED_CHAT_DOCUMENT_MIME_TYPES.has(inferredMime);
  const extOk = !ext || ALLOWED_CHAT_DOCUMENT_EXTENSIONS.has(ext);
  if (!mimeOk || !extOk) {
    return {
      valid: false,
      code: 'unsupported_mime',
      normalizedMime: inferredMime,
      message:
        lang === 'sw'
          ? 'Tumia PDF, Word, Excel, CSV au TXT pekee.'
          : lang === 'fr'
            ? 'Formats acceptés : PDF, Word, Excel, CSV ou TXT.'
            : 'Supported documents: PDF, Word, Excel, CSV, or TXT.',
    };
  }
  return { valid: true, normalizedMime: inferredMime };
}

export function buildDirectConversationId(uidA: string, uidB: string): string {
  const a = (uidA || '').trim();
  const b = (uidB || '').trim();
  if (!a || !b || a === b) {
    throw new Error('Two distinct participant user IDs are required.');
  }
  return [a, b].sort().join('__');
}

export function buildMessagingBlockId(blockerUid: string, blockedUid: string): string {
  const blocker = (blockerUid || '').trim();
  const blocked = (blockedUid || '').trim();
  if (!blocker || !blocked || blocker === blocked) {
    throw new Error('Valid distinct blocker and blocked user IDs are required.');
  }
  return `${blocker}_${blocked}`;
}

export function buildGroupMembershipId(groupId: string, uid: string): string {
  return `${groupId.trim()}_${uid.trim()}`;
}

export function buildGroupInviteId(groupId: string, inviteeUid: string): string {
  return `${groupId.trim()}_${inviteeUid.trim()}`;
}

export function isUserEffectivelyOnline(
  isOnlineFlag: boolean | undefined,
  lastSeenAtIso: string | undefined,
  nowMs = Date.now(),
): boolean {
  if (!isOnlineFlag) return false;
  if (!lastSeenAtIso) return false;
  const parsed = Date.parse(lastSeenAtIso);
  if (!Number.isFinite(parsed)) return false;
  return nowMs - parsed <= PRESENCE_ONLINE_WINDOW_MS;
}

export function isBlockPairActive(
  blocks: Array<{ blockerUid: string; blockedUid: string }>,
  uidA: string,
  uidB: string,
): { blockedByMe: boolean; blockedMe: boolean; anyBlocked: boolean } {
  const blockedByMe = blocks.some((b) => b.blockerUid === uidA && b.blockedUid === uidB);
  const blockedMe = blocks.some((b) => b.blockerUid === uidB && b.blockedUid === uidA);
  return {
    blockedByMe,
    blockedMe,
    anyBlocked: blockedByMe || blockedMe,
  };
}

export interface SearchableMessagingProfile {
  uid: string;
  displayName: string;
  businessName?: string;
  role?: string;
  country?: string;
}

export function filterDirectoryProfilesForSearch<T extends SearchableMessagingProfile>(
  profiles: T[],
  options: {
    currentUid: string;
    queryText: string;
    blocks?: Array<{ blockerUid: string; blockedUid: string }>;
  },
): T[] {
  const q = (options.queryText || '').trim().toLowerCase();
  const blockedSet = new Set<string>();
  for (const blk of options.blocks || []) {
    if (blk.blockerUid === options.currentUid) blockedSet.add(blk.blockedUid);
    if (blk.blockedUid === options.currentUid) blockedSet.add(blk.blockerUid);
  }

  return profiles.filter((p) => {
    if (!p.uid || p.uid === options.currentUid) return false;
    if (blockedSet.has(p.uid)) return false;
    if (!q) return true;
    const hay = `${p.displayName || ''} ${p.businessName || ''} ${p.role || ''} ${p.country || ''}`.toLowerCase();
    return hay.includes(q);
  });
}

export type ChatMessageContentType = 'text' | 'image' | 'document' | 'voice';
export type ChatDeliveryStatus = 'sending' | 'sent' | 'delivered' | 'read';

export function resolveMessageDeliveryStatus(
  msg: {
    pendingOffline?: boolean;
    status?: ChatDeliveryStatus;
    deliveredAtIso?: string;
    readAtIso?: string;
    deliveredToUids?: string[];
    readByUids?: string[];
  },
  peerUid?: string,
): ChatDeliveryStatus {
  if (msg.pendingOffline) return 'sending';
  if (msg.status === 'read' || msg.readAtIso) return 'read';
  if (peerUid && Array.isArray(msg.readByUids) && msg.readByUids.includes(peerUid)) return 'read';
  if (msg.status === 'delivered' || msg.deliveredAtIso) return 'delivered';
  if (peerUid && Array.isArray(msg.deliveredToUids) && msg.deliveredToUids.includes(peerUid)) {
    return 'delivered';
  }
  return 'sent';
}

export function formatMessagePreviewText(
  input: {
    messageType: ChatMessageContentType;
    text?: string;
    mediaName?: string;
    isDeleted?: boolean;
  },
  language?: SupportedLanguage,
): string {
  const lang = normalizeMessagingLanguage(language);
  if (input.isDeleted) {
    return lang === 'sw'
      ? 'Ujumbe umefutwa'
      : lang === 'fr'
        ? 'Message supprimé'
        : 'Message deleted';
  }
  const cleanText = (input.text || '').trim();
  if (input.messageType === 'image') {
    const label = lang === 'sw' ? 'Picha' : lang === 'fr' ? 'Photo' : 'Photo';
    return cleanText ? `📷 ${label}: ${cleanText}`.slice(0, 140) : `📷 ${label}`;
  }
  if (input.messageType === 'document') {
    const label =
      lang === 'sw' ? 'Nyaraka' : lang === 'fr' ? 'Document' : 'Document';
    const name = (input.mediaName || '').trim();
    return name ? `📄 ${name}`.slice(0, 140) : `📄 ${label}`;
  }
  if (input.messageType === 'voice') {
    const label =
      lang === 'sw'
        ? 'Ujumbe wa sauti'
        : lang === 'fr'
          ? 'Message vocal'
          : 'Voice message';
    return `🎤 ${label}`;
  }
  return cleanText.slice(0, 140);
}

export interface MergeableChatMessage {
  id: string;
  clientMessageId?: string;
  createdAtIso?: string;
  pendingOffline?: boolean;
}

export function mergeChatMessagesWithPending<T extends MergeableChatMessage>(
  serverMessages: T[],
  pendingMessages: T[],
): T[] {
  const byId = new Map<string, T>();
  const clientIdsSeen = new Set<string>();

  for (const msg of serverMessages) {
    byId.set(msg.id, { ...msg, pendingOffline: false });
    if (msg.clientMessageId) clientIdsSeen.add(msg.clientMessageId);
  }

  for (const pending of pendingMessages) {
    const key = pending.clientMessageId || pending.id;
    if (byId.has(pending.id) || (key && clientIdsSeen.has(key))) {
      // Server confirmation already arrived — suppress pending duplicate
      continue;
    }
    byId.set(pending.id, { ...pending, pendingOffline: true });
  }

  return Array.from(byId.values()).sort((a, b) => {
    const tA = a.createdAtIso ? Date.parse(a.createdAtIso) : 0;
    const tB = b.createdAtIso ? Date.parse(b.createdAtIso) : 0;
    const safeA = Number.isFinite(tA) ? tA : 0;
    const safeB = Number.isFinite(tB) ? tB : 0;
    if (safeA !== safeB) return safeA - safeB;
    return a.id.localeCompare(b.id);
  });
}

export function computeMessagingUnreadSummary(params: {
  currentUid: string;
  directConversations: Array<{
    participantUids: string[];
    unreadByUid?: Record<string, number>;
  }>;
  groupMemberships: Array<{
    groupId: string;
    uid: string;
    unreadCount?: number;
  }>;
  groupInvites: Array<{
    inviteeUid: string;
    status: string;
  }>;
  blocks?: Array<{ blockerUid: string; blockedUid: string }>;
}): {
  unreadDirectCount: number;
  unreadGroupCount: number;
  pendingInvitesCount: number;
  totalUnread: number;
} {
  const blockedPeers = new Set<string>();
  for (const blk of params.blocks || []) {
    if (blk.blockerUid === params.currentUid) blockedPeers.add(blk.blockedUid);
  }

  let unreadDirectCount = 0;
  for (const conv of params.directConversations) {
    const peerUid = conv.participantUids.find((u) => u !== params.currentUid);
    if (peerUid && blockedPeers.has(peerUid)) continue;
    const count = Number(conv.unreadByUid?.[params.currentUid] || 0);
    if (Number.isFinite(count) && count > 0) unreadDirectCount += Math.trunc(count);
  }

  let unreadGroupCount = 0;
  for (const gm of params.groupMemberships) {
    if (gm.uid !== params.currentUid) continue;
    const count = Number(gm.unreadCount || 0);
    if (Number.isFinite(count) && count > 0) unreadGroupCount += Math.trunc(count);
  }

  let pendingInvitesCount = 0;
  for (const inv of params.groupInvites) {
    if (inv.inviteeUid === params.currentUid && inv.status === 'pending') {
      pendingInvitesCount += 1;
    }
  }

  return {
    unreadDirectCount,
    unreadGroupCount,
    pendingInvitesCount,
    totalUnread: unreadDirectCount + unreadGroupCount + pendingInvitesCount,
  };
}

export interface MessagingFcmPayload {
  title: string;
  body: string;
  route: string;
  tag: string;
  data: Record<string, string>;
}

export function buildMessagingFcmNotification(params: {
  eventType: 'direct_message' | 'group_message' | 'group_invite';
  senderName: string;
  conversationOrGroupId: string;
  messageId: string;
  messageType?: ChatMessageContentType;
  text?: string;
  mediaName?: string;
  groupName?: string;
  language?: SupportedLanguage;
}): MessagingFcmPayload {
  const lang = normalizeMessagingLanguage(params.language);
  const title = 'NEXORA MAX';

  if (params.eventType === 'group_invite') {
    const grp = (params.groupName || 'Business Group').trim();
    const body =
      lang === 'sw'
        ? `💬 ${params.senderName} amekualika kujiunga na kikundi "${grp}".`
        : lang === 'fr'
          ? `💬 ${params.senderName} vous a invité à rejoindre le groupe « ${grp} ».`
          : `💬 ${params.senderName} invited you to join "${grp}".`;
    const route = `/messages?tab=invites&group=${encodeURIComponent(params.conversationOrGroupId)}`;
    return {
      title,
      body: body.slice(0, 260),
      route,
      tag: `nexora_msg_inv_${params.conversationOrGroupId}`.slice(0, 100),
      data: {
        title,
        body: body.slice(0, 260),
        route,
        category: 'messaging_invite',
        notificationId: `inv_${params.messageId}`,
        icon: '/pwa-192x192.png',
      },
    };
  }

  const preview = formatMessagePreviewText(
    {
      messageType: params.messageType || 'text',
      text: params.text,
      mediaName: params.mediaName,
    },
    lang,
  );

  if (params.eventType === 'group_message') {
    const grp = (params.groupName || 'Group').trim();
    const body = `💬 [${grp}] ${params.senderName}: ${preview}`;
    const route = `/messages?group=${encodeURIComponent(params.conversationOrGroupId)}`;
    return {
      title,
      body: body.slice(0, 260),
      route,
      tag: `nexora_grp_${params.conversationOrGroupId}`.slice(0, 100),
      data: {
        title,
        body: body.slice(0, 260),
        route,
        category: 'messaging_group',
        notificationId: params.messageId,
        icon: '/pwa-192x192.png',
      },
    };
  }

  const body = `💬 ${params.senderName}: ${preview}`;
  const route = `/messages?chat=${encodeURIComponent(params.conversationOrGroupId)}`;
  return {
    title,
    body: body.slice(0, 260),
    route,
    tag: `nexora_dm_${params.conversationOrGroupId}`.slice(0, 100),
    data: {
      title,
      body: body.slice(0, 260),
      route,
      category: 'messaging_direct',
      notificationId: params.messageId,
      icon: '/pwa-192x192.png',
    },
  };
}
