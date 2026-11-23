import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Clock,
  Film,
  Image as ImageIcon,
  Megaphone,
  RefreshCw,
  RotateCcw,
  ShoppingBag,
  Trash2,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useOffline } from '../../contexts/OfflineContext';
import { getOfflineMediaBlob } from '../../lib/offlineDb';
import type {
  OfflineSocialPostPayload,
  OfflineSocialStatusPayload,
} from '../../../shared/offlineSyncEngine';

export function OfflineSocialQueueTray() {
  const { t } = useTranslation();
  const { user, activeBusiness, fmtDateTime } = useAuth();
  const {
    queue,
    isOnline,
    syncing,
    syncProgress,
    syncNow,
    retryQueuedItem,
    discardQueuedItem,
  } = useOffline();

  const socialItems = useMemo(
    () => queue.filter((q) => q.module === 'social'),
    [queue],
  );

  const [previewUrls, setPreviewUrls] = useState<Record<string, { url: string; isVideo: boolean }>>({});

  useEffect(() => {
    let cancelled = false;
    const createdUrls: string[] = [];

    const loadPreviews = async () => {
      if (!user?.uid || !activeBusiness?.id || socialItems.length === 0) {
        setPreviewUrls({});
        return;
      }

      const next: Record<string, { url: string; isVideo: boolean }> = {};
      for (const item of socialItems) {
        if (item.opType === 'social_post_create') {
          const payload = item.payload as unknown as OfflineSocialPostPayload;
          const blobId = payload.posterBlobId || payload.mediaBlobId;
          if (!blobId) continue;
          const rec = await getOfflineMediaBlob(blobId, user.uid, activeBusiness.id);
          if (rec && !cancelled) {
            const objUrl = URL.createObjectURL(rec.blob);
            createdUrls.push(objUrl);
            next[item.id] = {
              url: objUrl,
              isVideo: Boolean(!payload.posterBlobId && rec.mimeType.startsWith('video/')),
            };
          }
        } else if (item.opType === 'social_status_create') {
          const payload = item.payload as unknown as OfflineSocialStatusPayload;
          if (!payload.mediaBlobId) continue;
          const rec = await getOfflineMediaBlob(payload.mediaBlobId, user.uid, activeBusiness.id);
          if (rec && !cancelled) {
            const objUrl = URL.createObjectURL(rec.blob);
            createdUrls.push(objUrl);
            next[item.id] = {
              url: objUrl,
              isVideo: rec.mimeType.startsWith('video/'),
            };
          }
        }
      }
      if (!cancelled) {
        setPreviewUrls(next);
      }
    };

    void loadPreviews();

    return () => {
      cancelled = true;
      for (const url of createdUrls) {
        URL.revokeObjectURL(url);
      }
    };
  }, [socialItems, user?.uid, activeBusiness?.id]);

  if (socialItems.length === 0) return null;

  return (
    <section
      aria-label={t('offline.socialQueuedTitle')}
      className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl p-4 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <WifiOff className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h2 className="text-sm font-display font-bold text-amber-950 dark:text-amber-100">
              {t('offline.socialQueuedTitle')} ({socialItems.length})
            </h2>
            <p className="text-xs text-amber-900 dark:text-amber-200 mt-0.5">
              {t('offline.socialQueuedSubtitle')}
            </p>
          </div>
        </div>

        {isOnline && (
          <button
            type="button"
            disabled={syncing}
            onClick={() => void syncNow(true)}
            className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-teal-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{t('offline.syncNowBtn')}</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {socialItems.map((item) => {
          const isPost = item.opType === 'social_post_create';
          const postPayload = isPost
            ? (item.payload as unknown as OfflineSocialPostPayload)
            : null;
          const statusPayload = !isPost
            ? (item.payload as unknown as OfflineSocialStatusPayload)
            : null;
          const preview = previewUrls[item.id];
          const caption = postPayload?.caption || statusPayload?.caption || item.summary;
          const isCurrentlyUploading =
            syncing && syncProgress?.currentOpId === item.id;
          const pct = isCurrentlyUploading ? syncProgress?.mediaPct : undefined;

          const TypeIcon = !isPost
            ? Clock
            : postPayload?.type === 'video'
              ? Film
              : postPayload?.type === 'photo'
                ? ImageIcon
                : postPayload?.type === 'product_list'
                  ? ShoppingBag
                  : Megaphone;

          return (
            <div
              key={item.id}
              className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900/70 flex gap-3 items-start"
            >
              <div className="w-14 h-14 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center overflow-hidden shrink-0">
                {preview ? (
                  preview.isVideo ? (
                    <video
                      src={preview.url}
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <img
                      src={preview.url}
                      alt={caption}
                      className="w-full h-full object-cover"
                    />
                  )
                ) : (
                  <TypeIcon className="w-5 h-5 text-slate-500" />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {caption}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isPost ? `Post (${postPayload?.type})` : `Status (${statusPayload?.statusType})`} ·{' '}
                      {fmtDateTime(item.recordedOfflineAtIso)}
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold shrink-0 whitespace-nowrap ${
                      item.status === 'failed'
                        ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                        : isCurrentlyUploading
                          ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300'
                          : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {item.status === 'failed' ? (
                      <XCircle className="w-3 h-3" />
                    ) : isCurrentlyUploading ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : (
                      <Clock className="w-3 h-3" />
                    )}
                    {item.status === 'failed'
                      ? t('offline.failedStatus')
                      : isCurrentlyUploading
                        ? typeof pct === 'number'
                          ? `${t('offline.uploadingStatus')} ${pct}%`
                          : t('offline.uploadingStatus')
                        : t('offline.waitingForInternet')}
                  </span>
                </div>

                {item.lastError && (
                  <div className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/30 rounded px-2 py-1">
                    {item.lastError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={!isOnline || syncing}
                    onClick={() => void retryQueuedItem(item.id)}
                    className="inline-flex items-center gap-1 px-2.5 min-h-[30px] rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{t('offline.retryBtn')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isCurrentlyUploading}
                    onClick={() => void discardQueuedItem(item.id)}
                    className="inline-flex items-center gap-1 px-2.5 min-h-[30px] rounded-lg border border-rose-200 dark:border-rose-900/70 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-45"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{t('offline.discardBtn')}</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
