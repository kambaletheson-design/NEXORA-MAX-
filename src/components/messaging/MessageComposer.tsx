import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Briefcase,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Mic,
  Plus,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import { VoiceRecorderBar } from './VoiceRecorderBar';
import type {
  ChatMessageType,
  ChatReplySnapshot,
  ChatSharedBusinessRef,
} from '../../types/domain';

export interface StagedChatAttachment {
  messageType: Extract<ChatMessageType, 'image' | 'document' | 'video'>;
  blob: File;
  fileName: string;
  mimeType: string;
  previewUrl?: string;
}

interface MessageComposerProps {
  draftText: string;
  onDraftChange: (value: string) => void;
  pendingAttachment: StagedChatAttachment | null;
  onSelectFile: (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: 'image' | 'document' | 'video',
  ) => void;
  onClearAttachment: () => void;
  replyTo: ChatReplySnapshot | null;
  onClearReply: () => void;
  sharedRecord: ChatSharedBusinessRef | null;
  onClearSharedRecord: () => void;
  onOpenShareRecord: () => void;
  hasActiveBusiness: boolean;
  voiceMode: boolean;
  onSetVoiceMode: (active: boolean) => void;
  sending: boolean;
  uploadPct: number | null;
  onSend: (voicePayload?: {
    blob: Blob;
    fileName: string;
    mimeType: string;
    durationSec: number;
  }) => Promise<void>;
  blockedState?: {
    anyBlocked: boolean;
    blockedByMe: boolean;
    onUnblock?: () => void;
  };
  mobileFlush?: boolean;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MessageComposer({
  draftText,
  onDraftChange,
  pendingAttachment,
  onSelectFile,
  onClearAttachment,
  replyTo,
  onClearReply,
  sharedRecord,
  onClearSharedRecord,
  onOpenShareRecord,
  hasActiveBusiness,
  voiceMode,
  onSetVoiceMode,
  sending,
  uploadPct,
  onSend,
  blockedState,
  mobileFlush = false,
}: MessageComposerProps) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);

  // Auto-resize textarea height cleanly as user types multiline text
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(144, Math.max(44, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [draftText, voiceMode]);

  // Close attachment popover when clicking outside or pressing Escape
  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const canSend = !sending && Boolean(draftText.trim() || pendingAttachment || sharedRecord);

  if (blockedState?.anyBlocked) {
    return (
      <div
        className={`px-3 pt-2.5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 ${
          mobileFlush ? 'pb-[max(0.75rem,env(safe-area-inset-bottom))]' : 'pb-3'
        }`}
      >
        <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 min-w-0">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span className="break-words">
              {blockedState.blockedByMe
                ? t('messages.moderation.youBlockedNotice')
                : t('messages.moderation.theyBlockedNotice')}
            </span>
          </span>
          {blockedState.blockedByMe && blockedState.onUnblock && (
            <button
              type="button"
              onClick={blockedState.onUnblock}
              className="px-3.5 min-h-[40px] rounded-xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 font-semibold shrink-0"
            >
              {t('messages.moderation.unblockBtn')}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`shrink-0 px-2.5 sm:px-3.5 pt-2 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 space-y-2 ${
        mobileFlush
          ? 'pb-[max(0.625rem,env(safe-area-inset-bottom))] lg:pb-3'
          : 'pb-3'
      }`}
    >
      {/* Hidden File Inputs */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        onChange={(e) => onSelectFile(e, 'image')}
        className="sr-only"
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,.mp4,.m4v,.webm,.mov"
        onChange={(e) => onSelectFile(e, 'video')}
        className="sr-only"
      />
      <input
        ref={docInputRef}
        type="file"
        accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,application/pdf,text/csv,text/plain"
        onChange={(e) => onSelectFile(e, 'document')}
        className="sr-only"
      />

      {/* Reply Quote Preview */}
      {replyTo && (
        <div className="px-3 py-2 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0 flex-1 border-s-[3px] border-[#079B87] ps-2.5">
            <div className="font-semibold text-[#079B87] truncate">{replyTo.senderName}</div>
            <div className="text-slate-600 dark:text-slate-400 truncate">{replyTo.preview}</div>
          </div>
          <button
            type="button"
            onClick={onClearReply}
            aria-label={t('common.cancel')}
            className="w-9 h-9 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Shared Business Record Preview */}
      {sharedRecord && (
        <div className="px-3 py-2 rounded-2xl bg-teal-50/75 dark:bg-teal-950/35 border border-teal-200 dark:border-teal-800 flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-mono uppercase text-[#079B87] font-bold truncate">
              {sharedRecord.entityType} · {sharedRecord.businessName}
            </div>
            <div className="font-semibold text-[#101B35] dark:text-white truncate">
              {sharedRecord.title}
            </div>
          </div>
          <button
            type="button"
            onClick={onClearSharedRecord}
            aria-label={t('common.cancel')}
            className="w-9 h-9 rounded-full flex items-center justify-center text-slate-500 hover:bg-teal-100/70 dark:hover:bg-teal-900/40 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Pre-send Media / Document Preview */}
      {pendingAttachment && (
        <div className="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
          {pendingAttachment.messageType === 'video' && pendingAttachment.previewUrl ? (
            <div className="relative rounded-xl overflow-hidden bg-slate-950">
              <video
                src={pendingAttachment.previewUrl}
                controls
                playsInline
                preload="metadata"
                className="w-full max-h-48 object-contain"
              />
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              {pendingAttachment.messageType === 'image' && pendingAttachment.previewUrl ? (
                <img
                  src={pendingAttachment.previewUrl}
                  alt={pendingAttachment.fileName}
                  className="w-12 h-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                />
              ) : pendingAttachment.messageType === 'video' ? (
                <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-[#079B87] flex items-center justify-center shrink-0">
                  <Film className="w-5 h-5" />
                </div>
              ) : (
                <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-[#079B87] flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {pendingAttachment.fileName}
                </div>
                <div className="text-[11px] font-mono-tabular text-slate-500">
                  {formatFileSize(pendingAttachment.blob.size)}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onClearAttachment}
              aria-label={t('common.cancel')}
              className="w-10 h-10 rounded-full flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Upload Progress Indicator */}
      {uploadPct !== null && (
        <div className="space-y-1">
          <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-[#079B87] transition-all duration-150"
              style={{ width: `${Math.min(100, Math.max(5, uploadPct))}%` }}
            />
          </div>
        </div>
      )}

      {/* Voice Recorder OR Clean Single-Row Composer */}
      {voiceMode ? (
        <VoiceRecorderBar
          disabled={sending}
          onCancel={() => onSetVoiceMode(false)}
          onSendVoice={async (voiceFile) => {
            await onSend(voiceFile);
          }}
        />
      ) : (
        <div className="flex items-end gap-2">
          {/* Unified Attachment Popover Button */}
          <div ref={menuContainerRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label={t('messages.attachMenuBtn', { defaultValue: 'Attach file or media' })}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              title={t('messages.attachMenuBtn', { defaultValue: 'Attach file or media' })}
              className={`w-11 h-11 rounded-full border flex items-center justify-center transition-all shrink-0 ${
                menuOpen
                  ? 'bg-[#101B35] border-[#101B35] text-white dark:bg-[#079B87] dark:border-[#079B87] rotate-45'
                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <Plus className="w-5 h-5" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                aria-label={t('messages.attachMenuTitle', { defaultValue: 'Send Attachment' })}
                className="absolute bottom-14 start-0 z-40 w-56 max-w-[calc(100vw-2rem)] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-1.5 space-y-0.5"
              >
                <div className="px-3 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {t('messages.attachMenuTitle', { defaultValue: 'Send Attachment' })}
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    imageInputRef.current?.click();
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-start text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <span className="w-8 h-8 rounded-full bg-teal-50 dark:bg-teal-950/60 text-[#079B87] flex items-center justify-center shrink-0">
                    <ImageIcon className="w-4 h-4" />
                  </span>
                  <span>{t('messages.attachImageBtn', { defaultValue: 'Photos' })}</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    videoInputRef.current?.click();
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-start text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <span className="w-8 h-8 rounded-full bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                    <Film className="w-4 h-4" />
                  </span>
                  <span>{t('messages.attachVideoBtn', { defaultValue: 'Videos' })}</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    docInputRef.current?.click();
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-start text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <span className="w-8 h-8 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </span>
                  <span>{t('messages.attachDocBtn', { defaultValue: 'Documents' })}</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onSetVoiceMode(true);
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-start text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <span className="w-8 h-8 rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                    <Mic className="w-4 h-4" />
                  </span>
                  <span>{t('messages.voice.recordBtn', { defaultValue: 'Voice message' })}</span>
                </button>

                {hasActiveBusiness && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenShareRecord();
                    }}
                    className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-start text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <span className="w-8 h-8 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                      <Briefcase className="w-4 h-4" />
                    </span>
                    <span>{t('messages.shareRecord.title', { defaultValue: 'Business files' })}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Wide, Auto-Expanding Multiline Input */}
          <div className="flex-1 min-w-0 flex items-end rounded-[22px] border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus-within:ring-2 focus-within:ring-[#079B87] focus-within:border-[#079B87] transition-shadow">
            <textarea
              ref={textareaRef}
              value={draftText}
              onChange={(e) => onDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (canSend) {
                    void onSend();
                  }
                }
              }}
              rows={1}
              maxLength={4000}
              enterKeyHint="send"
              placeholder={t('messages.typePlaceholder', { defaultValue: 'Message...' })}
              aria-label={t('messages.typePlaceholder', { defaultValue: 'Message...' })}
              className="w-full min-w-0 bg-transparent px-4 py-2.5 min-h-[44px] max-h-[144px] overflow-y-auto text-[15px] leading-[1.4] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none resize-none break-words"
            />
          </div>

          {/* Always-Visible Primary Send Button */}
          <button
            type="button"
            disabled={!canSend}
            onClick={() => void onSend()}
            aria-label={t('messages.sendBtn', { defaultValue: 'Send' })}
            title={t('messages.sendBtn', { defaultValue: 'Send' })}
            className="w-11 h-11 rounded-full bg-[#079B87] hover:bg-[#067F6F] active:scale-95 text-white flex items-center justify-center shrink-0 disabled:opacity-40 disabled:active:scale-100 transition-all shadow-sm"
          >
            {sending ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <Send className="w-5 h-5 -translate-x-[1px] rtl:translate-x-[1px]" />
            )}
          </button>
        </div>
      )}

      {!voiceMode && (
        <div className="hidden sm:flex justify-end px-1">
          <span className="text-[10px] text-slate-400 dark:text-slate-500">
            {t('messages.keyboardHint', { defaultValue: 'Enter to send · Shift+Enter for new line' })}
          </span>
        </div>
      )}
    </div>
  );
}
