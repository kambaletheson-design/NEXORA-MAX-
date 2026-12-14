import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  History,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { AiConversation } from '../../types/domain';

interface AiConversationHistoryPanelProps {
  conversations: AiConversation[];
  activeConversationId: string | null;
  loadingList: boolean;
  savingState: 'idle' | 'saving' | 'saved' | 'error';
  saveErrorText?: string | null;
  disabled?: boolean;
  onSelectConversation: (conversation: AiConversation) => void;
  onNewConversation: () => void;
  onRenameConversation: (conversationId: string, title: string) => Promise<void>;
  onDeleteConversation: (conversationId: string) => Promise<void>;
  formatDateTime: (val: unknown) => string;
}

export function AiConversationHistoryPanel({
  conversations,
  activeConversationId,
  loadingList,
  savingState,
  saveErrorText,
  disabled = false,
  onSelectConversation,
  onNewConversation,
  onRenameConversation,
  onDeleteConversation,
  formatDateTime,
}: AiConversationHistoryPanelProps) {
  const { t } = useTranslation();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleRenameSubmit = async (id: string) => {
    const clean = draftTitle.trim();
    if (!clean) {
      setEditingId(null);
      return;
    }
    setBusyId(id);
    try {
      await onRenameConversation(id, clean);
      setEditingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteConfirm = async (id: string) => {
    setBusyId(id);
    try {
      await onDeleteConversation(id);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <aside className="w-full flex-1 flex flex-col min-h-0 h-full">
      <div className="px-2 py-2 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <History className="w-3.5 h-3.5 text-[#079B87] shrink-0" />
          <span className="text-xs font-semibold text-[#101B35] dark:text-slate-100 truncate">
            {t('aiHistory.title')}
          </span>
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={onNewConversation}
          title={t('aiHistory.newChat')}
          className="inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg bg-[#079B87] hover:bg-[#068271] text-white text-[11px] font-semibold disabled:opacity-50 shrink-0 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{t('aiHistory.newShort')}</span>
        </button>
      </div>

      {savingState !== 'idle' && (
        <div
          role={savingState === 'error' ? 'alert' : 'status'}
          className={`px-3 py-1.5 text-[11px] border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5 shrink-0 ${
            savingState === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
              : savingState === 'saved'
                ? 'bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-cyan-50/60 dark:bg-cyan-950/25 text-cyan-800 dark:text-cyan-300'
          }`}
        >
          {savingState === 'saving' && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
          {savingState === 'saved' && <Check className="w-3 h-3 shrink-0" />}
          <span className="truncate">
            {savingState === 'saving'
              ? t('aiHistory.saving')
              : savingState === 'saved'
                ? t('aiHistory.saved')
                : saveErrorText || t('aiHistory.saveFailed')}
          </span>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {loadingList ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>{t('aiHistory.loading')}</span>
          </div>
        ) : conversations.length === 0 ? (
          <div className="py-6 px-2 text-center text-[11px] text-slate-500 dark:text-slate-400">
            {t('aiHistory.empty')}
          </div>
        ) : (
          conversations.map((conv) => {
            const isActive = conv.id === activeConversationId;
            const isEditing = editingId === conv.id;
            const isConfirming = confirmDeleteId === conv.id;
            const isBusy = busyId === conv.id;

            return (
              <div
                key={conv.id}
                className={`group rounded-xl border transition-colors ${
                  isActive
                    ? 'bg-white dark:bg-slate-800 border-[#079B87]/70 shadow-xs'
                    : 'border-transparent hover:bg-white/80 dark:hover:bg-slate-800/60'
                }`}
              >
                {isEditing ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleRenameSubmit(conv.id);
                    }}
                    className="p-2 flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={draftTitle}
                      maxLength={80}
                      autoFocus
                      onChange={(e) => setDraftTitle(e.target.value)}
                      className="flex-1 min-w-0 px-2.5 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={isBusy}
                      aria-label={t('common.save')}
                      className="w-8 h-8 inline-flex items-center justify-center text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 rounded-lg"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      aria-label={t('common.cancel')}
                      className="w-8 h-8 inline-flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </form>
                ) : isConfirming ? (
                  <div className="p-2.5 space-y-2">
                    <div className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
                      {t('aiHistory.confirmDelete')}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDeleteConfirm(conv.id)}
                        className="px-3 min-h-[32px] rounded-lg bg-rose-600 text-white text-[11px] font-semibold disabled:opacity-50"
                      >
                        {t('common.delete')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-3 min-h-[32px] rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold"
                      >
                        {t('common.cancel')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-2 flex items-start gap-1.5 min-h-[48px]">
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => onSelectConversation(conv)}
                      className="flex-1 min-w-0 text-start space-y-0.5 py-0.5"
                    >
                      <div className="flex items-center gap-1.5">
                        <MessageSquare className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-[#079B87]' : 'text-slate-400 dark:text-slate-500'}`} />
                        <span className={`text-xs font-semibold truncate ${isActive ? 'text-[#101B35] dark:text-white' : 'text-slate-700 dark:text-slate-200'}`}>
                          {conv.title}
                        </span>
                      </div>
                      {conv.lastMessagePreview && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {conv.lastMessagePreview}
                        </div>
                      )}
                      <div className="text-[10px] text-slate-400 dark:text-slate-500 font-mono-tabular">
                        {formatDateTime(conv.lastMessageAtIso || conv.updatedAt)} · {conv.messageCount || 0}
                      </div>
                    </button>
                    <div className="flex flex-col gap-0.5 shrink-0 opacity-85 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => {
                          setDraftTitle(conv.title);
                          setEditingId(conv.id);
                          setConfirmDeleteId(null);
                        }}
                        aria-label={t('aiHistory.rename')}
                        className="w-7 h-7 inline-flex items-center justify-center text-slate-500 hover:text-[#101B35] dark:hover:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-700"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(conv.id);
                          setEditingId(null);
                        }}
                        aria-label={t('common.delete')}
                        className="w-7 h-7 inline-flex items-center justify-center text-slate-500 hover:text-rose-600 rounded-md hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
