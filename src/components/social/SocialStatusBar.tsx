import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Film, History, Image as ImageIcon, Plus, Type } from 'lucide-react';
import { isSafeHttpUrl } from '../../../shared/nexoraSocialEngine';
import type { SocialStatus } from '../../types/domain';

interface SocialStatusBarProps {
  statuses: SocialStatus[];
  currentBusinessId?: string;
  onAddStatus: () => void;
  onViewStatus: (status: SocialStatus) => void;
  onOpenHistory?: () => void;
}

export function SocialStatusBar({
  statuses,
  currentBusinessId,
  onAddStatus,
  onViewStatus,
  onOpenHistory,
}: SocialStatusBarProps) {
  const { t } = useTranslation();
  const [failedThumbIds, setFailedThumbIds] = useState<Set<string>>(new Set());

  return (
    <section
      aria-label={t('social.statusBarTitle')}
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5"
    >
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {t('social.statusBarTitle')}
        </h2>
        <div className="flex items-center gap-3">
          <span className="text-[11px] font-mono-tabular text-slate-400">
            {statuses.length} active
          </span>
          {onOpenHistory && (
            <button
              type="button"
              onClick={onOpenHistory}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-600 dark:text-teal-400 hover:underline"
            >
              <History className="w-3.5 h-3.5" />
              <span>{t('social.statusHistory.button', { defaultValue: 'My History' })}</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex items-stretch gap-3 overflow-x-auto pb-1">
        {/* Add Status Tile */}
        <button
          type="button"
          onClick={onAddStatus}
          className="w-24 shrink-0 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 hover:border-teal-500 dark:hover:border-teal-500 p-2.5 flex flex-col items-center justify-center gap-2 text-center min-h-[112px] transition-colors"
        >
          <span className="w-9 h-9 rounded-full bg-teal-600 text-white flex items-center justify-center shrink-0">
            <Plus className="w-4 h-4" />
          </span>
          <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 leading-tight">
            {t('social.addStatusBtn')}
          </span>
        </button>

        {statuses.length === 0 ? (
          <div className="flex-1 flex items-center px-3 text-xs text-slate-500 dark:text-slate-400">
            {t('social.shareStatusCta')}
          </div>
        ) : (
          statuses.map((st) => {
            const thumbUrl =
              !failedThumbIds.has(st.id) &&
              isSafeHttpUrl(st.posterUrl || st.mediaUrl || st.businessLogoUrl)
                ? (st.posterUrl || st.mediaUrl || st.businessLogoUrl)!.trim()
                : '';
            const isMine = currentBusinessId === st.businessId;

            return (
              <button
                key={st.id}
                type="button"
                onClick={() => onViewStatus(st)}
                className="w-24 shrink-0 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden relative min-h-[112px] flex flex-col justify-between text-start group bg-slate-900 text-white"
              >
                {st.statusType === 'text' || !thumbUrl ? (
                  <div
                    className={`absolute inset-0 p-2 flex items-center justify-center text-center ${
                      st.textBgColor || 'bg-slate-800'
                    }`}
                  >
                    <p className="text-[10px] font-medium leading-snug line-clamp-3 text-white">
                      {st.caption}
                    </p>
                  </div>
                ) : (
                  <img
                    src={thumbUrl}
                    alt={st.businessName}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={() => setFailedThumbIds((prev) => new Set(prev).add(st.id))}
                    className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                  />
                )}

                <div className="relative z-10 p-1.5 flex items-center justify-between">
                  <span className="w-5 h-5 rounded-md bg-slate-950/70 text-white flex items-center justify-center">
                    {st.statusType === 'video' ? (
                      <Film className="w-3 h-3" />
                    ) : st.statusType === 'photo' ? (
                      <ImageIcon className="w-3 h-3" />
                    ) : (
                      <Type className="w-3 h-3" />
                    )}
                  </span>
                  {isMine && (
                    <span className="px-1.5 py-0.5 rounded bg-teal-600/90 text-[9px] font-semibold">
                      You
                    </span>
                  )}
                </div>

                <div className="relative z-10 p-2 pt-4 bg-gradient-to-t from-slate-950/90 via-slate-950/50 to-transparent">
                  <div className="text-[11px] font-semibold truncate">{st.businessName}</div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}
