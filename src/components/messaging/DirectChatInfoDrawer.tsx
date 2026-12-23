import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Ban,
  Building2,
  Download,
  FileText,
  Film,
  Flag,
  Globe,
  UserCheck,
  X,
} from 'lucide-react';
import {
  formatLastSeenLabel,
  getCountryDialCodeLabel,
  getCountryFlagEmoji,
} from '../../../shared/messagingEngine';
import type {
  ChatMessage,
  DirectConversationParticipantSnapshot,
  MessagingProfile,
  SupportedLanguage,
} from '../../types/domain';

interface DirectChatInfoDrawerProps {
  open: boolean;
  onClose: () => void;
  peer: DirectConversationParticipantSnapshot;
  liveProfile?: MessagingProfile;
  isOnline: boolean;
  blockedByMe: boolean;
  messages: ChatMessage[];
  language: SupportedLanguage;
  onOpenImage: (url: string) => void;
  onToggleBlock: () => void;
  onReportUser: () => void;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function DirectChatInfoDrawer({
  open,
  onClose,
  peer,
  liveProfile,
  isOnline,
  blockedByMe,
  messages,
  language,
  onOpenImage,
  onToggleBlock,
  onReportUser,
}: DirectChatInfoDrawerProps) {
  const { t } = useTranslation();

  const sharedMedia = useMemo(
    () =>
      messages.filter(
        (m) =>
          !m.isDeleted &&
          (m.messageType === 'image' || m.messageType === 'video') &&
          Boolean(m.mediaUrl || m.localObjectUrl),
      ),
    [messages],
  );

  const sharedDocs = useMemo(
    () =>
      messages.filter(
        (m) => !m.isDeleted && m.messageType === 'document' && Boolean(m.mediaUrl || m.localObjectUrl),
      ),
    [messages],
  );

  if (!open) return null;

  const initials = (peer.displayName || 'NX')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase();

  const statusText = isOnline
    ? t('messages.onlineLabel')
    : formatLastSeenLabel(liveProfile?.lastSeenAtIso, language) || t('messages.offlineLabel');

  const roleKey = liveProfile?.role || peer.role;
  const businessName = liveProfile?.businessName || peer.businessName;
  const country = liveProfile?.country;
  const city = liveProfile?.city;
  const industry = liveProfile?.industry;
  const services = liveProfile?.services;
  const countryFlag = country ? getCountryFlagEmoji(country) : '';
  const dialCode = country ? getCountryDialCodeLabel(country) : '';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 flex justify-end" onClick={onClose}>
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 border-s border-slate-200 dark:border-slate-800 h-full flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
            {t('messages.contactInfoTitle', { defaultValue: 'Contact Info' })}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Identity Summary */}
          <div className="flex flex-col items-center text-center space-y-3">
            <div className="relative">
              {peer.photoUrl ? (
                <img
                  src={peer.photoUrl}
                  alt={peer.displayName}
                  className="w-24 h-24 rounded-full object-cover border-2 border-slate-200 dark:border-slate-700"
                />
              ) : (
                <div className="w-24 h-24 rounded-full bg-[#101B35] text-teal-300 dark:bg-teal-950/80 dark:border dark:border-teal-800 flex items-center justify-center font-display font-bold text-2xl">
                  {initials || 'NX'}
                </div>
              )}
              {isOnline && (
                <span
                  aria-label={t('messages.onlineLabel')}
                  className="absolute bottom-1 end-1 w-4 h-4 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900"
                />
              )}
            </div>

            <div className="space-y-1">
              <h3 className="text-lg font-display font-bold text-[#101B35] dark:text-white">
                {peer.displayName}
              </h3>
              <p
                className={`text-xs font-medium ${
                  isOnline ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {statusText}
              </p>
            </div>
          </div>

          {/* Profile Details */}
          {(businessName || roleKey || country || city || industry || services) && (
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 divide-y divide-slate-200/70 dark:divide-slate-800">
              {businessName && (
                <div className="px-4 py-3 flex items-center gap-3 text-sm">
                  <Building2 className="w-4 h-4 text-[#079B87] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-slate-800 dark:text-slate-100 font-medium truncate">
                      {businessName}
                    </div>
                    {industry && (
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {industry}
                      </div>
                    )}
                  </div>
                </div>
              )}
              {roleKey && (
                <div className="px-4 py-3 flex items-center gap-3 text-sm">
                  <UserCheck className="w-4 h-4 text-[#079B87] shrink-0" />
                  <span className="text-slate-600 dark:text-slate-300">
                    {t(`roles.${roleKey}`)}
                  </span>
                </div>
              )}
              {(country || city) && (
                <div className="px-4 py-3 flex items-center gap-3 text-sm">
                  <Globe className="w-4 h-4 text-[#079B87] shrink-0" />
                  <span className="text-slate-600 dark:text-slate-300">
                    {[city, country ? `${countryFlag} ${country}${dialCode ? ` (${dialCode})` : ''}` : '']
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                </div>
              )}
              {services && (
                <div className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {services}
                </div>
              )}
            </div>
          )}

          {/* Shared Media */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {t('messages.sharedMediaTitle', { defaultValue: 'Shared Media' })} ({sharedMedia.length})
            </h4>
            {sharedMedia.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('messages.noSharedMedia', { defaultValue: 'No photos or videos shared yet.' })}
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {sharedMedia.slice(-12).reverse().map((m) => {
                  const src = m.mediaUrl || m.localObjectUrl || '';
                  if (m.messageType === 'video') {
                    return (
                      <a
                        key={m.id}
                        href={src}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="relative aspect-square rounded-xl overflow-hidden bg-slate-950 border border-slate-200 dark:border-slate-700 flex items-center justify-center group"
                      >
                        <video src={src} preload="metadata" muted className="w-full h-full object-cover opacity-80" />
                        <span className="absolute inset-0 flex items-center justify-center bg-black/25 text-white">
                          <Film className="w-5 h-5" />
                        </span>
                      </a>
                    );
                  }
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onOpenImage(src)}
                      className="aspect-square rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800"
                    >
                      <img src={src} alt={m.mediaName || 'Shared media'} className="w-full h-full object-cover" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Shared Documents */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {t('messages.sharedFilesTitle', { defaultValue: 'Shared Documents' })} ({sharedDocs.length})
            </h4>
            {sharedDocs.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('messages.noSharedFiles', { defaultValue: 'No documents shared yet.' })}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                {sharedDocs.slice(-10).reverse().map((m) => {
                  const src = m.mediaUrl || m.localObjectUrl || '';
                  return (
                    <a
                      key={m.id}
                      href={src}
                      target="_blank"
                      rel="noopener noreferrer"
                      download={m.mediaName || 'document'}
                      className="px-3.5 py-2.5 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                    >
                      <FileText className="w-5 h-5 text-[#079B87] shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {m.mediaName || t('messages.documentLabel')}
                        </div>
                        {m.mediaSizeBytes ? (
                          <div className="text-[10px] font-mono-tabular text-slate-500">
                            {formatFileSize(m.mediaSizeBytes)}
                          </div>
                        ) : null}
                      </div>
                      <Download className="w-4 h-4 text-slate-400 shrink-0" />
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Moderation Actions */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => {
              onClose();
              onToggleBlock();
            }}
            className="w-full min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold flex items-center justify-center gap-2"
          >
            <Ban className="w-4 h-4 text-rose-500" />
            <span>
              {blockedByMe
                ? t('messages.moderation.unblockBtn')
                : t('messages.moderation.blockBtn')}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onReportUser();
            }}
            className="w-full min-h-[44px] px-4 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold flex items-center justify-center gap-2"
          >
            <Flag className="w-4 h-4" />
            <span>{t('messages.moderation.reportUserBtn')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
