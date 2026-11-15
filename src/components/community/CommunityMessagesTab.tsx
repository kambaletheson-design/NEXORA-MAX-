import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { MessageSquare, Send } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type {
  CommunityConversation,
  CommunityMessage,
} from '../../types/domain';

interface CommunityMessagesTabProps {
  conversations: CommunityConversation[];
  activeConversationId: string | null;
  currentUid: string;
  fmtDateTime: (val: unknown) => string;
  onSelectConversation: (convId: string) => void;
  onSendMessage: (conversation: CommunityConversation, text: string) => Promise<void>;
}

export function CommunityMessagesTab({
  conversations,
  activeConversationId,
  currentUid,
  fmtDateTime,
  onSelectConversation,
  onSendMessage,
}: CommunityMessagesTabProps) {
  const { t } = useTranslation();
  const [messages, setMessages] = useState<CommunityMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const activeConversation =
    conversations.find((c) => c.id === activeConversationId) || conversations[0] || null;

  useEffect(() => {
    if (!activeConversation) {
      setMessages([]);
      return;
    }

    const q = query(
      collection(db, 'community_messages'),
      where('conversationId', '==', activeConversation.id),
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as CommunityMessage)
          .sort((a, b) => {
            const ta = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
            const tb = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
            return ta - tb || a.id.localeCompare(b.id);
          });
        setMessages(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'community_messages'),
    );

    return () => unsub();
  }, [activeConversation?.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const getOtherProfile = (conv: CommunityConversation) => {
    const otherUid = conv.participants.find((p) => p !== currentUid) || currentUid;
    return (
      conv.participantProfiles?.[otherUid] || {
        displayName: 'Member',
        role: 'business_owner',
        country: 'Global',
      }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConversation || !draft.trim() || sending) return;
    setSending(true);
    try {
      await onSendMessage(activeConversation, draft);
      setDraft('');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[480px]">
      {/* Conversations List */}
      <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col">
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
            {t('community.messages.conversations')}
          </h2>
        </div>

        {conversations.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            {t('community.messages.emptyConversations')}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 overflow-y-auto">
            {conversations.map((conv) => {
              const other = getOtherProfile(conv);
              const active = activeConversation?.id === conv.id;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onSelectConversation(conv.id)}
                  className={`w-full px-4 py-3 text-start flex items-start gap-3 transition-colors ${
                    active
                      ? 'bg-slate-100 dark:bg-slate-800'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="w-9 h-9 rounded-xl bg-slate-900 dark:bg-teal-600 text-white flex items-center justify-center font-display font-bold text-xs shrink-0">
                    {other.displayName.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {other.displayName}
                      </span>
                      <span className="text-[11px] text-slate-400 shrink-0">{other.country}</span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {conv.lastMessage || t('community.messages.emptyMessages')}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Active Thread */}
      <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col min-h-[420px]">
        {!activeConversation ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500 gap-2">
            <MessageSquare className="w-8 h-8 text-slate-300 dark:text-slate-700" />
            <p className="text-sm">{t('community.messages.selectConversation')}</p>
          </div>
        ) : (
          <>
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <div className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                  {getOtherProfile(activeConversation).displayName}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {getOtherProfile(activeConversation).businessName
                    ? `${getOtherProfile(activeConversation).businessName} · `
                    : ''}
                  {getOtherProfile(activeConversation).country}
                </div>
              </div>
            </div>

            <div className="flex-1 p-4 overflow-y-auto space-y-3 max-h-[420px]">
              {messages.length === 0 ? (
                <div className="text-center text-xs text-slate-500 py-8">
                  {t('community.messages.emptyMessages')}
                </div>
              ) : (
                messages.map((msg) => {
                  const mine = msg.senderUid === currentUid;
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-line ${
                          mine
                            ? 'bg-slate-900 dark:bg-teal-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {msg.text}
                      </div>
                      <span className="text-[11px] text-slate-400 mt-1 font-mono-tabular">
                        {fmtDateTime(msg.createdAt)}
                      </span>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="p-3 border-t border-slate-200 dark:border-slate-800 flex gap-2"
            >
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={t('community.messages.typeMessage')}
                className="flex-1 px-3.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <button
                type="submit"
                disabled={!draft.trim() || sending}
                className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                {t('community.messages.send')}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
