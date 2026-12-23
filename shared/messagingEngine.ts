import type {
  DirectConversation,
  DirectConversationParticipantSnapshot,
  GroupMembershipLink,
  SupportedLanguage,
} from '../src/types/domain.js';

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
  VIDEO_MAX_BYTES: 25 * 1024 * 1024,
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

export const ALLOWED_CHAT_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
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

export type ChatAttachmentKind = 'image' | 'document' | 'voice' | 'video' | 'group_avatar';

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

  if (kind === 'video') {
    if (size > CHAT_ATTACHMENT_LIMITS.VIDEO_MAX_BYTES) {
      return {
        valid: false,
        code: 'size_exceeded',
        normalizedMime: baseMime,
        message:
          lang === 'sw'
            ? 'Video ni kubwa mno (kiwango cha juu ni 25 MB).'
            : lang === 'fr'
              ? 'La vidéo dépasse la limite autorisée de 25 Mo.'
              : 'Video exceeds the 25 MB maximum upload size.',
      };
    }
    const rawVideoMime =
      baseMime ||
      (ext === 'mp4' || ext === 'm4v'
        ? 'video/mp4'
        : ext === 'webm'
          ? 'video/webm'
          : ext === 'mov'
            ? 'video/quicktime'
            : '');
    const normalizedVideoMime = rawVideoMime === 'video/x-m4v' ? 'video/mp4' : rawVideoMime;
    if (!ALLOWED_CHAT_VIDEO_MIME_TYPES.has(normalizedVideoMime)) {
      return {
        valid: false,
        code: 'unsupported_mime',
        normalizedMime: normalizedVideoMime,
        message:
          lang === 'sw'
            ? 'Tumia video ya MP4, WEBM au MOV pekee.'
            : lang === 'fr'
              ? 'Formats vidéo acceptés : MP4, WEBM ou MOV.'
              : 'Please select an MP4, WEBM, or MOV video.',
      };
    }
    return { valid: true, normalizedMime: normalizedVideoMime };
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
  city?: string;
  industry?: string;
  services?: string;
  accountType?: 'business' | 'individual';
}

export interface DirectorySearchOptions {
  currentUid: string;
  queryText: string;
  blocks?: Array<{ blockerUid: string; blockedUid: string }>;
  countryFilter?: string;
  roleFilter?: string;
  accountTypeFilter?: 'all' | 'business' | 'individual';
}

export function resolveProfileAccountType(profile: Pick<SearchableMessagingProfile, 'accountType' | 'businessName' | 'role'>): 'business' | 'individual' {
  if (profile.accountType === 'business' || profile.accountType === 'individual') {
    return profile.accountType;
  }
  if (profile.businessName && profile.businessName.trim().length > 0) return 'business';
  if (profile.role === 'business_owner' || profile.role === 'supplier' || profile.role === 'logistics_manager') {
    return 'business';
  }
  return 'individual';
}

export function filterDirectoryProfilesForSearch<T extends SearchableMessagingProfile>(
  profiles: T[],
  options: DirectorySearchOptions,
): T[] {
  const q = (options.queryText || '').trim().toLowerCase();
  const countryFilter = (options.countryFilter || '').trim().toLowerCase();
  const roleFilter = (options.roleFilter || '').trim().toLowerCase();
  const accountTypeFilter = options.accountTypeFilter || 'all';
  const blockedSet = new Set<string>();
  for (const blk of options.blocks || []) {
    if (blk.blockerUid === options.currentUid) blockedSet.add(blk.blockedUid);
    if (blk.blockedUid === options.currentUid) blockedSet.add(blk.blockerUid);
  }

  return profiles.filter((p) => {
    if (!p.uid || p.uid === options.currentUid) return false;
    if (blockedSet.has(p.uid)) return false;
    if (countryFilter && countryFilter !== 'all' && (p.country || '').trim().toLowerCase() !== countryFilter) {
      return false;
    }
    if (roleFilter && roleFilter !== 'all' && (p.role || '').trim().toLowerCase() !== roleFilter) {
      return false;
    }
    if (accountTypeFilter !== 'all' && resolveProfileAccountType(p) !== accountTypeFilter) {
      return false;
    }
    if (!q) return true;
    const hay = `${p.displayName || ''} ${p.businessName || ''} ${p.role || ''} ${p.country || ''} ${p.city || ''} ${p.industry || ''} ${p.services || ''}`.toLowerCase();
    return hay.includes(q);
  });
}

const COUNTRY_META_MAP: Record<string, { flag: string; dialCode: string }> = {
  tanzania: { flag: '🇹🇿', dialCode: '+255' },
  kenya: { flag: '🇰🇪', dialCode: '+254' },
  uganda: { flag: '🇺🇬', dialCode: '+256' },
  rwanda: { flag: '🇷🇼', dialCode: '+250' },
  burundi: { flag: '🇧🇮', dialCode: '+257' },
  'dr congo': { flag: '🇨🇩', dialCode: '+243' },
  'democratic republic of the congo': { flag: '🇨🇩', dialCode: '+243' },
  zambia: { flag: '🇿🇲', dialCode: '+260' },
  malawi: { flag: '🇲🇼', dialCode: '+265' },
  ethiopia: { flag: '🇪🇹', dialCode: '+251' },
  nigeria: { flag: '🇳🇬', dialCode: '+234' },
  ghana: { flag: '🇬🇭', dialCode: '+233' },
  'south africa': { flag: '🇿🇦', dialCode: '+27' },
  egypt: { flag: '🇪🇬', dialCode: '+20' },
  morocco: { flag: '🇲🇦', dialCode: '+212' },
  'united arab emirates': { flag: '🇦🇪', dialCode: '+971' },
  uae: { flag: '🇦🇪', dialCode: '+971' },
  'saudi arabia': { flag: '🇸🇦', dialCode: '+966' },
  'united states': { flag: '🇺🇸', dialCode: '+1' },
  usa: { flag: '🇺🇸', dialCode: '+1' },
  canada: { flag: '🇨🇦', dialCode: '+1' },
  'united kingdom': { flag: '🇬🇧', dialCode: '+44' },
  uk: { flag: '🇬🇧', dialCode: '+44' },
  france: { flag: '🇫🇷', dialCode: '+33' },
  germany: { flag: '🇩🇪', dialCode: '+49' },
  spain: { flag: '🇪🇸', dialCode: '+34' },
  italy: { flag: '🇮🇹', dialCode: '+39' },
  portugal: { flag: '🇵🇹', dialCode: '+351' },
  switzerland: { flag: '🇨🇭', dialCode: '+41' },
  brazil: { flag: '🇧🇷', dialCode: '+55' },
  mexico: { flag: '🇲🇽', dialCode: '+52' },
  india: { flag: '🇮🇳', dialCode: '+91' },
  china: { flag: '🇨🇳', dialCode: '+86' },
  japan: { flag: '🇯🇵', dialCode: '+81' },
  australia: { flag: '🇦🇺', dialCode: '+61' },
};

export function getCountryFlagEmoji(country?: string): string {
  const key = (country || '').trim().toLowerCase();
  return COUNTRY_META_MAP[key]?.flag || '🌍';
}

export function getCountryDialCodeLabel(country?: string): string {
  const key = (country || '').trim().toLowerCase();
  return COUNTRY_META_MAP[key]?.dialCode || '';
}

export type ChatMessageContentType = 'text' | 'image' | 'document' | 'voice' | 'video';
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
  if (input.messageType === 'video') {
    const label = lang === 'sw' ? 'Video' : lang === 'fr' ? 'Vidéo' : 'Video';
    return cleanText ? `🎥 ${label}: ${cleanText}`.slice(0, 140) : `🎥 ${label}`;
  }
  return cleanText.slice(0, 140);
}

export function formatChatDateKey(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatChatDateDivider(
  iso?: string,
  language?: SupportedLanguage,
  nowMs = Date.now(),
): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const lang = normalizeMessagingLanguage(language);
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfMsg) / 86_400_000);
  if (diffDays === 0) {
    return lang === 'sw' ? 'Leo' : lang === 'fr' ? "Aujourd'hui" : 'Today';
  }
  if (diffDays === 1) {
    return lang === 'sw' ? 'Jana' : lang === 'fr' ? 'Hier' : 'Yesterday';
  }
  try {
    return d.toLocaleDateString(lang === 'sw' ? 'sw-TZ' : lang === 'fr' ? 'fr-FR' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
    });
  } catch {
    return formatChatDateKey(iso);
  }
}

export function formatLastSeenLabel(
  lastSeenAtIso?: string,
  language?: SupportedLanguage,
  nowMs = Date.now(),
): string {
  if (!lastSeenAtIso) return '';
  const parsed = Date.parse(lastSeenAtIso);
  if (!Number.isFinite(parsed)) return '';
  const lang = normalizeMessagingLanguage(language);
  const d = new Date(parsed);
  const diffMin = Math.max(0, Math.floor((nowMs - parsed) / 60_000));
  const timeStr = (() => {
    try {
      return d.toLocaleTimeString(lang === 'sw' ? 'sw-TZ' : lang === 'fr' ? 'fr-FR' : 'en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    } catch {
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
  })();

  if (diffMin < 1) {
    return lang === 'sw'
      ? 'Alionekana sasa hivi'
      : lang === 'fr'
        ? "Vu à l'instant"
        : 'Last seen just now';
  }
  if (diffMin < 60) {
    return lang === 'sw'
      ? `Alionekana dakika ${diffMin} zilizopita`
      : lang === 'fr'
        ? `Vu il y a ${diffMin} min`
        : `Last seen ${diffMin}m ago`;
  }
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfMsg) / 86_400_000);
  if (diffDays === 0) {
    return lang === 'sw'
      ? `Alionekana leo saa ${timeStr}`
      : lang === 'fr'
        ? `Vu aujourd'hui à ${timeStr}`
        : `Last seen today at ${timeStr}`;
  }
  if (diffDays === 1) {
    return lang === 'sw'
      ? `Alionekana jana saa ${timeStr}`
      : lang === 'fr'
        ? `Vu hier à ${timeStr}`
        : `Last seen yesterday at ${timeStr}`;
  }
  const dateLabel = formatChatDateDivider(lastSeenAtIso, language, nowMs);
  return lang === 'sw'
    ? `Alionekana ${dateLabel} saa ${timeStr}`
    : lang === 'fr'
      ? `Vu le ${dateLabel} à ${timeStr}`
      : `Last seen ${dateLabel} at ${timeStr}`;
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

export type NexoraConnectSource = 'biashara' | 'hub' | 'track' | 'driver' | 'logistics' | 'marketplace';

export interface BuildNexoraConnectUrlOptions {
  from?: NexoraConnectSource;
  dm?: string;
  chat?: string;
  group?: string;
  tab?: 'chats' | 'groups' | 'invites' | 'contacts';
  shipment?: string;
  shipmentId?: string;
  route?: string;
  cargo?: string;
  businessId?: string;
  businessName?: string;
  status?: string;
  product?: string;
}

export function buildNexoraConnectUrl(options?: BuildNexoraConnectUrlOptions): string {
  if (!options) return '/messages';
  const params = new URLSearchParams();
  if (options.from) params.set('from', options.from);
  if (options.tab) params.set('tab', options.tab);
  if (options.dm?.trim()) params.set('dm', options.dm.trim());
  if (options.group?.trim()) params.set('group', options.group.trim());
  if (options.chat?.trim()) params.set('chat', options.chat.trim());
  if (options.shipment?.trim()) params.set('shipment', options.shipment.trim().toUpperCase());
  if (options.shipmentId?.trim()) params.set('shipmentId', options.shipmentId.trim());
  if (options.route?.trim()) params.set('route', options.route.trim().slice(0, 140));
  if (options.cargo?.trim()) params.set('cargo', options.cargo.trim().slice(0, 140));
  if (options.businessId?.trim()) params.set('businessId', options.businessId.trim());
  if (options.businessName?.trim()) params.set('businessName', options.businessName.trim().slice(0, 100));
  if (options.status?.trim()) params.set('status', options.status.trim().slice(0, 60));
  if (options.product?.trim()) params.set('product', options.product.trim().slice(0, 120));

  const qs = params.toString();
  return qs ? `/messages?${qs}` : '/messages';
}

export function normalizeNexoraConnectSource(raw?: string | null): NexoraConnectSource | null {
  const val = (raw || '').trim().toLowerCase();
  if (val === 'biashara' || val === 'hub' || val === 'track' || val === 'driver' || val === 'logistics' || val === 'marketplace') {
    return val;
  }
  return null;
}

export function resolveNexoraConnectBackRoute(params: {
  from?: string | null;
  trackingCode?: string | null;
  hasBusinesses: boolean;
}): string {
  const source = normalizeNexoraConnectSource(params.from);
  if (source === 'driver') return '/driver';
  if (source === 'logistics') return '/logistics';
  if (source === 'track') {
    const code = (params.trackingCode || '').trim().toUpperCase();
    return code ? `/track/${encodeURIComponent(code)}` : '/track';
  }
  if (source === 'hub') return '/hub';
  return params.hasBusinesses ? '/dashboard' : '/hub';
}

export function resolveShipmentChatPeer(params: {
  currentUid?: string | null;
  ownerId?: string | null;
  createdBy?: string | null;
  assignedDriverUid?: string | null;
}): string | null {
  const me = (params.currentUid || '').trim();
  if (!me) return null;

  const owner = (params.ownerId || '').trim();
  const creator = (params.createdBy || '').trim();
  const driver = (params.assignedDriverUid || '').trim();

  if (driver && driver === me) {
    if (owner && owner !== me) return owner;
    if (creator && creator !== me) return creator;
    return null;
  }

  if (driver && driver !== me) return driver;
  if (owner && owner !== me) return owner;
  if (creator && creator !== me) return creator;
  return null;
}

export function parseShipmentRefFromSearchParams(
  searchParams: Pick<URLSearchParams, 'get'>,
): {
  entityType: 'shipment';
  entityId: string;
  businessId: string;
  businessName: string;
  title: string;
  subtitle?: string;
} | null {
  const trackingCode = (searchParams.get('shipment') || '').trim().toUpperCase();
  if (!trackingCode) return null;
  const shipmentId = (searchParams.get('shipmentId') || trackingCode).trim();
  const route = (searchParams.get('route') || '').trim();
  const cargo = (searchParams.get('cargo') || '').trim();
  const status = (searchParams.get('status') || '').trim();
  const businessId = (searchParams.get('businessId') || 'tracking').trim();
  const businessName = (searchParams.get('businessName') || 'FATILIA MZIGO').trim();

  const title = cargo ? `${trackingCode} · ${cargo}` : trackingCode;
  const subtitleParts = [route, status].filter(Boolean);
  return {
    entityType: 'shipment',
    entityId: shipmentId,
    businessId,
    businessName,
    title: title.slice(0, 140),
    ...(subtitleParts.length > 0 ? { subtitle: subtitleParts.join(' · ').slice(0, 140) } : {}),
  };
}

// ---------------------------------------------------------------------------
// IndexedDB Offline Messaging Outbox Scheduling & List Overlays
// ---------------------------------------------------------------------------

export const MESSAGING_OUTBOX_MAX_AUTO_RETRIES = 8;

export function computeMessagingOutboxBackoffMs(
  attemptCount: number,
  jitterMs?: number,
): number {
  const safeAttempt = Math.max(0, Math.min(10, Math.floor(attemptCount)));
  const base = Math.min(60_000, 2000 * Math.pow(2, safeAttempt));
  const jitter =
    typeof jitterMs === 'number' && Number.isFinite(jitterMs)
      ? Math.max(0, Math.min(1000, Math.round(jitterMs)))
      : Math.floor(Math.random() * 350);
  return Math.min(60_000, base + jitter);
}

export function isMessagingOutboxItemDueForSync(
  item: {
    status: string;
    attemptCount: number;
    nextRetryAtMs?: number;
    permanentFailure?: boolean;
  },
  options?: {
    nowMs?: number;
    force?: boolean;
    maxAutoRetries?: number;
  },
): boolean {
  if (item.permanentFailure) return false;
  const maxRetries = options?.maxAutoRetries ?? MESSAGING_OUTBOX_MAX_AUTO_RETRIES;
  if (options?.force) {
    return item.status === 'pending' || item.status === 'syncing' || item.status === 'failed';
  }
  if (item.status === 'pending' || item.status === 'syncing') return true;
  if (item.status === 'failed') {
    if (item.attemptCount >= maxRetries) return false;
    const nowMs = options?.nowMs ?? Date.now();
    return typeof item.nextRetryAtMs !== 'number' || item.nextRetryAtMs <= nowMs;
  }
  return false;
}

export interface MessagingOutboxOverlayParticipant {
  uid: string;
  displayName: string;
  photoUrl?: string;
  businessName?: string;
  role?: string;
}

export interface MessagingOutboxOverlayItem {
  id: string;
  uid: string;
  scope: 'direct' | 'group';
  conversationOrGroupId: string;
  recipientUid?: string;
  peerProfile?: MessagingOutboxOverlayParticipant;
  senderProfile: MessagingOutboxOverlayParticipant;
  messageType: ChatMessageContentType;
  text: string;
  mediaName?: string;
  groupName?: string;
  status: 'pending' | 'syncing' | 'failed';
  createdAtMs: number;
  createdAtIso: string;
}

export interface DirectConversationWithOutbox extends DirectConversation {
  pendingOutboxCount?: number;
  hasFailedOutbox?: boolean;
}

export function overlayOutboxOnDirectConversations(params: {
  conversations: DirectConversation[];
  outboxItems: MessagingOutboxOverlayItem[];
  currentUid: string;
  language?: SupportedLanguage;
}): DirectConversationWithOutbox[] {
  const byId = new Map<string, DirectConversationWithOutbox>();
  for (const conv of params.conversations) {
    byId.set(conv.id, { ...conv, pendingOutboxCount: 0, hasFailedOutbox: false });
  }

  const directItems = params.outboxItems
    .filter((i) => i.uid === params.currentUid && i.scope === 'direct')
    .sort((a, b) => a.createdAtMs - b.createdAtMs);

  for (const item of directItems) {
    const preview = formatMessagePreviewText(
      {
        messageType: item.messageType,
        text: item.text,
        mediaName: item.mediaName,
      },
      params.language,
    );
    const existing = byId.get(item.conversationOrGroupId);
    if (existing) {
      const nextCount = (existing.pendingOutboxCount || 0) + 1;
      const isNewer = !existing.lastMessageAtIso || item.createdAtIso >= existing.lastMessageAtIso;
      byId.set(item.conversationOrGroupId, {
        ...existing,
        ...(isNewer
          ? {
              lastMessage: preview,
              lastMessageType: item.messageType,
              lastSenderUid: params.currentUid,
              lastMessageAtIso: item.createdAtIso,
            }
          : {}),
        pendingOutboxCount: nextCount,
        hasFailedOutbox: Boolean(existing.hasFailedOutbox || item.status === 'failed'),
      });
    } else if (item.peerProfile && item.recipientUid) {
      const participants = [params.currentUid, item.recipientUid].sort();
      byId.set(item.conversationOrGroupId, {
        id: item.conversationOrGroupId,
        participantUids: participants,
        participantProfiles: {
          [params.currentUid]: item.senderProfile as DirectConversationParticipantSnapshot,
          [item.recipientUid]: item.peerProfile as DirectConversationParticipantSnapshot,
        },
        lastMessage: preview,
        lastMessageType: item.messageType,
        lastSenderUid: params.currentUid,
        lastMessageAtIso: item.createdAtIso,
        unreadByUid: {
          [params.currentUid]: 0,
          [item.recipientUid]: 0,
        },
        pendingOutboxCount: 1,
        hasFailedOutbox: item.status === 'failed',
      });
    }
  }

  return Array.from(byId.values()).sort((a, b) =>
    (b.lastMessageAtIso || '').localeCompare(a.lastMessageAtIso || ''),
  );
}

export interface GroupMembershipWithOutbox extends GroupMembershipLink {
  pendingOutboxCount?: number;
  hasFailedOutbox?: boolean;
}

export function overlayOutboxOnGroupMemberships(params: {
  groups: GroupMembershipLink[];
  outboxItems: MessagingOutboxOverlayItem[];
  currentUid: string;
  language?: SupportedLanguage;
}): GroupMembershipWithOutbox[] {
  const byGroupId = new Map<string, GroupMembershipWithOutbox>();
  for (const gm of params.groups) {
    byGroupId.set(gm.groupId, { ...gm, pendingOutboxCount: 0, hasFailedOutbox: false });
  }

  const groupItems = params.outboxItems
    .filter((i) => i.uid === params.currentUid && i.scope === 'group')
    .sort((a, b) => a.createdAtMs - b.createdAtMs);

  for (const item of groupItems) {
    const existing = byGroupId.get(item.conversationOrGroupId);
    if (!existing) continue;
    const preview = formatMessagePreviewText(
      {
        messageType: item.messageType,
        text: item.text,
        mediaName: item.mediaName,
      },
      params.language,
    );
    const isNewer = !existing.lastMessageAtIso || item.createdAtIso >= existing.lastMessageAtIso;
    byGroupId.set(item.conversationOrGroupId, {
      ...existing,
      ...(isNewer
        ? {
            lastMessage: preview,
            lastMessageType: item.messageType,
            lastMessageAtIso: item.createdAtIso,
          }
        : {}),
      pendingOutboxCount: (existing.pendingOutboxCount || 0) + 1,
      hasFailedOutbox: Boolean(existing.hasFailedOutbox || item.status === 'failed'),
    });
  }

  return Array.from(byGroupId.values()).sort((a, b) =>
    (b.lastMessageAtIso || '').localeCompare(a.lastMessageAtIso || ''),
  );
}


