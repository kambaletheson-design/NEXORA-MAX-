import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';

export const AI_CHATS_COLLECTION = 'aiChats';
export const AI_CHATS_LOCAL_KEY = 'nexora_ai_chats';
export const AI_VOICE_PREF_KEY = 'nexora_ai_voice_enabled';
const MAX_STORED_MESSAGES = 200;

export interface AiChatHistoryMessage {
  id: string;
  sessionId: string;
  sessionTitle: string;
  role: 'user' | 'ai';
  text: string;
  timestamp: string;
}

export interface AiChatSessionSummary {
  sessionId: string;
  title: string;
  preview: string;
  messageCount: number;
  lastTimestamp: string;
  messages: AiChatHistoryMessage[];
}

type LocalChatsStore = Record<string, AiChatHistoryMessage[]>;

export function buildChatSessionTitle(firstUserMessage: string): string {
  const cleaned = firstUserMessage.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Mazungumzo mapya';
  return cleaned.length > 48 ? `${cleaned.slice(0, 45).trim()}...` : cleaned;
}

export function createChatSessionId(): string {
  return `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function formatChatTimestamp(isoOrValue?: string | null): string {
  if (!isoOrValue) return '';
  const date = new Date(isoOrValue);
  if (Number.isNaN(date.getTime())) return '';
  try {
    const now = new Date();
    const isSameDay =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();
    if (isSameDay) {
      return date.toLocaleTimeString('sw-TZ', {
        hour: '2-digit',
        minute: '2-digit',
      });
    }
    return date.toLocaleString('sw-TZ', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export function loadVoiceEnabledPreference(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(AI_VOICE_PREF_KEY);
    if (raw === null) return true; // Default ON as requested
    return raw === '1' || raw === 'true';
  } catch {
    return true;
  }
}

export function saveVoiceEnabledPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AI_VOICE_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

function normalizeMessage(raw: unknown, fallbackIndex: number): AiChatHistoryMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const role: 'user' | 'ai' =
    item.role === 'user' ? 'user' : 'ai';
  const text = typeof item.text === 'string' ? item.text.trim() : '';
  if (!text) return null;
  const timestamp =
    typeof item.timestamp === 'string' && item.timestamp.trim()
      ? item.timestamp.trim()
      : new Date().toISOString();
  const sessionId =
    typeof item.sessionId === 'string' && item.sessionId.trim()
      ? item.sessionId.trim()
      : 'default_session';
  const sessionTitle =
    typeof item.sessionTitle === 'string' && item.sessionTitle.trim()
      ? item.sessionTitle.trim()
      : role === 'user'
        ? buildChatSessionTitle(text)
        : 'Mazungumzo ya AI';
  const id =
    typeof item.id === 'string' && item.id.trim()
      ? item.id.trim()
      : `msg_${fallbackIndex}_${timestamp}`;
  return {
    id,
    sessionId,
    sessionTitle,
    role,
    text: text.slice(0, 12000),
    timestamp,
  };
}

function readLocalStore(): LocalChatsStore {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(AI_CHATS_LOCAL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as LocalChatsStore;
  } catch {
    return {};
  }
}

export function loadLocalAiChats(userId: string): AiChatHistoryMessage[] {
  if (!userId) return [];
  const store = readLocalStore();
  const list = store[userId];
  if (!Array.isArray(list)) return [];
  const normalized: AiChatHistoryMessage[] = [];
  list.forEach((entry, idx) => {
    const msg = normalizeMessage(entry, idx);
    if (msg) normalized.push(msg);
  });
  return normalized.slice(-MAX_STORED_MESSAGES);
}

export function saveLocalAiChats(userId: string, messages: AiChatHistoryMessage[]): void {
  if (!userId || typeof window === 'undefined') return;
  try {
    const store = readLocalStore();
    store[userId] = messages.slice(-MAX_STORED_MESSAGES);
    window.localStorage.setItem(AI_CHATS_LOCAL_KEY, JSON.stringify(store));
  } catch {
    // Ignore quota errors
  }
}

export async function loadAiChatsFromFirestore(
  userId: string,
): Promise<AiChatHistoryMessage[]> {
  if (!userId) return [];
  const localFallback = loadLocalAiChats(userId);
  try {
    const ref = doc(db, AI_CHATS_COLLECTION, userId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      return localFallback;
    }
    const data = snap.data() as { messages?: unknown[] };
    const remoteRaw = Array.isArray(data.messages) ? data.messages : [];
    const remote: AiChatHistoryMessage[] = [];
    remoteRaw.forEach((entry, idx) => {
      const msg = normalizeMessage(entry, idx);
      if (msg) remote.push(msg);
    });
    // Merge by id preserving chronological order so offline local entries aren't lost
    const byId = new Map<string, AiChatHistoryMessage>();
    for (const m of remote) byId.set(m.id, m);
    for (const m of localFallback) {
      if (!byId.has(m.id)) byId.set(m.id, m);
    }
    const merged = Array.from(byId.values())
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
      .slice(-MAX_STORED_MESSAGES);
    saveLocalAiChats(userId, merged);
    return merged;
  } catch {
    return localFallback;
  }
}

export async function syncAiChatsToFirestore(params: {
  userId: string;
  businessId?: string | null;
  messages: AiChatHistoryMessage[];
}): Promise<boolean> {
  const { userId, businessId, messages } = params;
  if (!userId) return false;
  const bounded = messages.slice(-MAX_STORED_MESSAGES).map((m) => ({
    id: m.id.slice(0, 128),
    sessionId: m.sessionId.slice(0, 128),
    sessionTitle: m.sessionTitle.slice(0, 120),
    role: m.role === 'user' ? ('user' as const) : ('ai' as const),
    text: m.text.slice(0, 12000),
    timestamp: m.timestamp.slice(0, 40),
  }));

  // Always save to localStorage backup first
  saveLocalAiChats(userId, bounded);

  try {
    const ref = doc(db, AI_CHATS_COLLECTION, userId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const updatePayload: Record<string, unknown> = {
        messages: bounded,
        updatedAt: serverTimestamp(),
      };
      if (businessId) updatePayload.businessId = businessId;
      await setDoc(ref, updatePayload, { merge: true });
    } else {
      const createPayload: Record<string, unknown> = {
        userId,
        ownerId: userId,
        messages: bounded,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (businessId) createPayload.businessId = businessId;
      await setDoc(ref, createPayload);
    }
    return true;
  } catch {
    return false;
  }
}

export function groupAiChatsBySession(
  messages: AiChatHistoryMessage[],
): AiChatSessionSummary[] {
  const map = new Map<string, AiChatHistoryMessage[]>();
  for (const msg of messages) {
    const list = map.get(msg.sessionId) || [];
    list.push(msg);
    map.set(msg.sessionId, list);
  }

  const summaries: AiChatSessionSummary[] = [];
  for (const [sessionId, list] of map.entries()) {
    const sorted = [...list].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const firstUser = sorted.find((m) => m.role === 'user');
    const last = sorted[sorted.length - 1];
    const title = firstUser
      ? buildChatSessionTitle(firstUser.text)
      : sorted[0]?.sessionTitle || 'Mazungumzo';
    const preview = last?.text.replace(/\s+/g, ' ').trim().slice(0, 90) || '';
    summaries.push({
      sessionId,
      title,
      preview,
      messageCount: sorted.length,
      lastTimestamp: last?.timestamp || '',
      messages: sorted,
    });
  }

  return summaries.sort((a, b) => b.lastTimestamp.localeCompare(a.lastTimestamp));
}
