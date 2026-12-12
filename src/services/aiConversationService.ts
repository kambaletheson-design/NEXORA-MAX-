import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  increment,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  buildConversationTitle,
  buildMessagePreview,
  sanitizeConversationText,
  sortConversationMessages,
} from '../../shared/aiConversationHelpers';
import type {
  AiConversation,
  AiConversationMessage,
  SupportedLanguage,
} from '../types/domain';

const CONVERSATIONS_COL = 'ai_conversations';

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`.slice(0, 120);
}

export function subscribeAiConversations(
  ownerId: string,
  businessId: string | null | undefined,
  callback: (conversations: AiConversation[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  if (!ownerId) {
    callback([]);
    return () => undefined;
  }

  const q = query(
    collection(db, CONVERSATIONS_COL),
    where('ownerId', '==', ownerId),
    limit(60),
  );

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as AiConversation), id: d.id }))
        .filter((c) => {
          if (!businessId) return !c.businessId;
          return !c.businessId || c.businessId === businessId;
        })
        .sort((a, b) => (b.lastMessageAtIso || '').localeCompare(a.lastMessageAtIso || ''));
      callback(items);
    },
    (err) => {
      onError?.(err);
      callback([]);
    },
  );
}

export async function loadAiConversationMessages(
  conversationId: string,
  ownerId: string,
): Promise<AiConversationMessage[]> {
  if (!conversationId || !ownerId) return [];
  const snap = await getDocs(
    query(
      collection(db, CONVERSATIONS_COL, conversationId, 'messages'),
      where('ownerId', '==', ownerId),
      limit(120),
    ),
  );
  const items = snap.docs.map((d) => ({
    ...(d.data() as AiConversationMessage),
    id: d.id,
  }));
  return sortConversationMessages(items);
}

export async function saveAiConversationExchange(params: {
  conversationId?: string | null;
  ownerId: string;
  businessId?: string | null;
  language: SupportedLanguage;
  userText: string;
  assistantText: string;
  assistantNote?: string;
}): Promise<{
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  title: string;
  isNew: boolean;
}> {
  const cleanUser = sanitizeConversationText(params.userText);
  const cleanAssistant = sanitizeConversationText(params.assistantText);
  if (!params.ownerId) {
    throw new Error('Authentication required to save AI conversation.');
  }
  if (!cleanUser) {
    throw new Error('User message cannot be empty.');
  }

  const isNew = !params.conversationId;
  const conversationId = params.conversationId || makeId('aic');
  const title = buildConversationTitle(cleanUser);
  const userMessageId = makeId('aim_u');
  const assistantMessageId = makeId('aim_a');
  const userIso = new Date().toISOString();
  const assistantIso = new Date(Date.now() + 1).toISOString();
  const preview = buildMessagePreview(cleanAssistant || cleanUser);

  const convRef = doc(db, CONVERSATIONS_COL, conversationId);
  const userMsgRef = doc(db, CONVERSATIONS_COL, conversationId, 'messages', userMessageId);
  const assistantMsgRef = doc(
    db,
    CONVERSATIONS_COL,
    conversationId,
    'messages',
    assistantMessageId,
  );

  const batch = writeBatch(db);

  if (isNew) {
    const convDoc: Record<string, unknown> = {
      id: conversationId,
      ownerId: params.ownerId,
      title,
      language: params.language,
      messageCount: cleanAssistant ? 2 : 1,
      lastMessagePreview: preview,
      lastMessageAtIso: cleanAssistant ? assistantIso : userIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.businessId) {
      convDoc.businessId = params.businessId;
    }
    batch.set(convRef, convDoc);
  } else {
    batch.update(convRef, {
      messageCount: increment(cleanAssistant ? 2 : 1),
      lastMessagePreview: preview,
      lastMessageAtIso: cleanAssistant ? assistantIso : userIso,
      language: params.language,
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(userMsgRef, {
    id: userMessageId,
    conversationId,
    ownerId: params.ownerId,
    role: 'user',
    text: cleanUser,
    createdAtIso: userIso,
    createdAt: serverTimestamp(),
  });

  if (cleanAssistant) {
    const assistantDoc: Record<string, unknown> = {
      id: assistantMessageId,
      conversationId,
      ownerId: params.ownerId,
      role: 'assistant',
      text: cleanAssistant,
      createdAtIso: assistantIso,
      createdAt: serverTimestamp(),
    };
    if (params.assistantNote) {
      assistantDoc.note = String(params.assistantNote).slice(0, 400);
    }
    batch.set(assistantMsgRef, assistantDoc);
  }

  await batch.commit();

  return {
    conversationId,
    userMessageId,
    assistantMessageId,
    title,
    isNew,
  };
}

export async function renameAiConversation(
  conversationId: string,
  newTitle: string,
): Promise<string> {
  const title = buildConversationTitle(newTitle);
  await updateDoc(doc(db, CONVERSATIONS_COL, conversationId), {
    title,
    updatedAt: serverTimestamp(),
  });
  return title;
}

export async function deleteAiConversation(
  conversationId: string,
  ownerId: string,
): Promise<void> {
  const msgSnap = await getDocs(
    query(
      collection(db, CONVERSATIONS_COL, conversationId, 'messages'),
      where('ownerId', '==', ownerId),
      limit(250),
    ),
  );
  const docs = msgSnap.docs;
  for (let i = 0; i < docs.length; i += 350) {
    const batch = writeBatch(db);
    for (const d of docs.slice(i, i + 350)) {
      batch.delete(d.ref);
    }
    await batch.commit();
  }
  await deleteDoc(doc(db, CONVERSATIONS_COL, conversationId));
}
