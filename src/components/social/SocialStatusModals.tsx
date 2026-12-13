import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  Clock,
  Eye,
  Film,
  History,
  Image as ImageIcon,
  Lock,
  RefreshCw,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import {
  formatEtaRemaining,
  isSafeHttpUrl,
  isStatusActive,
  validateRawSocialVideoFile,
  validateSocialImageFile,
} from '../../../shared/nexoraSocialEngine';
import {
  inspectVideoAndExtractPoster,
  uploadSocialImage,
  uploadSocialVideo,
} from '../../lib/mediaOptimizer';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import {
  createSocialStatus,
  deleteSocialStatus,
  fetchMyOwnStatusesHistory,
  recordStatusView,
} from '../../services/nexoraSocialService';
import {
  isNavigatorOffline,
  queueOfflineSocialStatus,
} from '../../services/offlineSyncService';
import { isLikelyNetworkFailure } from '../../../shared/offlineSyncEngine';
import type {
  Business,
  SocialBusinessProfile,
  SocialStatus,
  SocialStatusType,
  SocialVisibility,
} from '../../types/domain';
import { SocialVideoPlayer } from './SocialVideoPlayer';

const TEXT_STATUS_BG_OPTIONS = [
  { id: 'bg-slate-900', label: 'Slate' },
  { id: 'bg-teal-800', label: 'Teal' },
  { id: 'bg-emerald-800', label: 'Emerald' },
  { id: 'bg-indigo-900', label: 'Indigo' },
  { id: 'bg-amber-800', label: 'Amber' },
];

interface StatusComposerModalProps {
  uid: string;
  business: Business;
  socialProfile: SocialBusinessProfile | null;
  onClose: () => void;
  onCreated: (status: SocialStatus) => void;
  onQueuedOffline?: () => void;
}

export function StatusComposerModal({
  uid,
  business,
  socialProfile,
  onClose,
  onCreated,
  onQueuedOffline,
}: StatusComposerModalProps) {
  const { t } = useTranslation();
  const [statusType, setStatusType] = useState<SocialStatusType>('photo');
  const [caption, setCaption] = useState('');
  const [textBgColor, setTextBgColor] = useState('bg-teal-800');
  const [privacy, setPrivacy] = useState<SocialVisibility>('public');
  const [expiresIn24h, setExpiresIn24h] = useState(true);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [uploadStage, setUploadStage] = useState<
    'optimizing' | 'uploading_poster' | 'uploading_video' | 'uploading_photo' | 'publishing' | null
  >(null);
  const [uploadEtaSec, setUploadEtaSec] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [canRetry, setCanRetry] = useState(false);
  const mountedRef = useRef(true);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const statusIdRef = useRef<string>(`st_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      uploadAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleFileChange = async (file: File | null) => {
    setErrorMsg('');
    if (!file) return;

    if (statusType === 'photo') {
      const check = validateSocialImageFile(file);
      if (!check.valid) {
        setErrorMsg(check.message || 'Invalid photo file.');
        return;
      }
      setCanRetry(false);
      statusIdRef.current = `st_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      setSelectedFile(file);
      setPreviewUrl(URL.createObjectURL(file));
      return;
    }

    if (statusType === 'video') {
      const check = validateRawSocialVideoFile(file);
      if (!check.valid) {
        setErrorMsg(check.message || 'Invalid video file.');
        return;
      }
      try {
        const meta = await inspectVideoAndExtractPoster(file);
        const durCheck = validateRawSocialVideoFile(file, meta.durationSec);
        if (!durCheck.valid) {
          if (meta.posterPreviewUrl) URL.revokeObjectURL(meta.posterPreviewUrl);
          setErrorMsg(durCheck.message || 'Video exceeds 90s limit.');
          return;
        }
        setCanRetry(false);
        statusIdRef.current = `st_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        setSelectedFile(file);
        setPreviewUrl(meta.posterPreviewUrl);
      } catch (err) {
        setErrorMsg(getFriendlyErrorMessage(err));
      }
    }
  };

  const submitStatus = async () => {
    if (submitting) return;
    setErrorMsg('');
    setCanRetry(false);

    if (statusType === 'text' && !caption.trim()) {
      setErrorMsg('Please enter a status text message.');
      return;
    }
    if ((statusType === 'photo' || statusType === 'video') && !selectedFile) {
      setErrorMsg('Please select a photo or short video file for this status.');
      return;
    }

    setSubmitting(true);
    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    const stableStatusId = statusIdRef.current;

    const saveOfflineStatusQueue = async () => {
      await queueOfflineSocialStatus({
        statusId: stableStatusId,
        businessId: business.id,
        ownerId: business.ownerId,
        authorUid: uid,
        businessName: socialProfile?.businessName || business.name,
        businessLogoUrl: socialProfile?.logoUrl,
        statusType,
        selectedFile,
        caption,
        textBgColor: statusType === 'text' ? textBgColor : undefined,
        privacy,
        expiresIn24h,
      });
      if (!mountedRef.current) return;
      onQueuedOffline?.();
      onClose();
    };

    try {
      if (isNavigatorOffline()) {
        await saveOfflineStatusQueue();
        return;
      }

      let mediaUrl: string | undefined;
      let posterUrl: string | undefined;

      if (statusType === 'photo' && selectedFile) {
        setUploadStage('uploading_photo');
        setUploadPct(0);
        const up = await uploadSocialImage(
          uid,
          selectedFile,
          'statuses',
          (p) => {
            if (mountedRef.current) setUploadPct(p);
          },
          stableStatusId,
          { signal: controller.signal },
        );
        mediaUrl = up.mediaUrl;
      } else if (statusType === 'video' && selectedFile) {
        setUploadStage('optimizing');
        setUploadPct(0);
        const up = await uploadSocialVideo(
          uid,
          selectedFile,
          'statuses',
          (p) => {
            if (mountedRef.current) setUploadPct(p);
          },
          {
            deterministicId: stableStatusId,
            signal: controller.signal,
            onStageChange: (st, info) => {
              if (!mountedRef.current) return;
              setUploadStage(st);
              if (info) setUploadEtaSec(info.etaSeconds);
            },
          },
        );
        mediaUrl = up.mediaUrl;
        posterUrl = up.posterUrl;
      }

      if (!mountedRef.current || controller.signal.aborted) return;
      setUploadStage('publishing');
      setUploadEtaSec(null);
      const created = await createSocialStatus({
        statusId: stableStatusId,
        businessId: business.id,
        ownerId: business.ownerId,
        authorUid: uid,
        businessName: socialProfile?.businessName || business.name,
        businessLogoUrl: socialProfile?.logoUrl,
        statusType,
        mediaUrl,
        posterUrl,
        caption,
        textBgColor: statusType === 'text' ? textBgColor : undefined,
        privacy,
        expiresIn24h,
      });

      if (!mountedRef.current) return;
      onCreated(created);
      onClose();
    } catch (err) {
      if (!mountedRef.current || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      if (isNavigatorOffline() || isLikelyNetworkFailure(err)) {
        try {
          await saveOfflineStatusQueue();
          return;
        } catch (qErr) {
          if (mountedRef.current) {
            setErrorMsg(getFriendlyErrorMessage(qErr));
          }
          return;
        }
      }
      if (mountedRef.current) {
        setErrorMsg(getFriendlyErrorMessage(err));
        setCanRetry(true);
      }
    } finally {
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
      }
      if (mountedRef.current) {
        setSubmitting(false);
        setUploadPct(null);
        setUploadStage(null);
        setUploadEtaSec(null);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitStatus();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('social.statusModal.createTitle')}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-display font-bold text-slate-900 dark:text-slate-100">
            {t('social.statusModal.createTitle')}
          </h2>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4 overflow-y-auto">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              {canRetry && !submitting && (
                <button
                  type="button"
                  onClick={() => void submitStatus()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-semibold shrink-0 hover:bg-rose-700"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>{t('common.retry', { defaultValue: 'Retry' })}</span>
                </button>
              )}
            </div>
          )}

          {/* Status Type Picker */}
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'photo', label: t('social.statusModal.typePhoto'), icon: ImageIcon },
                { id: 'video', label: t('social.statusModal.typeVideo'), icon: Film },
                { id: 'text', label: t('social.statusModal.typeText'), icon: Type },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = statusType === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setStatusType(opt.id);
                    setSelectedFile(null);
                    setPreviewUrl(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 px-3 min-h-[42px] rounded-xl border text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-slate-900 dark:bg-teal-600 text-white border-slate-900 dark:border-teal-600'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{opt.label}</span>
                </button>
              );
            })}
          </div>

          {statusType === 'text' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                {t('social.statusModal.bgLabel')}
              </label>
              <div className="flex flex-wrap gap-2">
                {TEXT_STATUS_BG_OPTIONS.map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() => setTextBgColor(bg.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold text-white ${bg.id} ${
                      textBgColor === bg.id ? 'ring-2 ring-teal-500 ring-offset-2' : 'opacity-80'
                    }`}
                  >
                    {bg.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {(statusType === 'photo' || statusType === 'video') && (
            <div className="p-3.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {previewUrl && (
                  <img
                    src={previewUrl}
                    alt="Status preview"
                    className="w-12 h-12 rounded-lg object-cover shrink-0"
                  />
                )}
                <span className="text-xs text-slate-600 dark:text-slate-300 truncate">
                  {selectedFile ? selectedFile.name : 'Choose media for your status'}
                </span>
              </div>
              <label className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold cursor-pointer shrink-0">
                <Upload className="w-3.5 h-3.5" />
                <span>Select</span>
                <input
                  type="file"
                  accept={
                    statusType === 'video'
                      ? 'video/mp4,video/webm,video/quicktime'
                      : 'image/jpeg,image/png,image/webp'
                  }
                  onChange={(e) => void handleFileChange(e.target.files?.[0] || null)}
                  className="hidden"
                />
              </label>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t('social.statusModal.captionLabel')}
              {statusType === 'text' ? ' *' : ''}
            </label>
            <textarea
              rows={3}
              maxLength={400}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="New shipment just arrived — limited wholesale stock ready..."
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>

          <div className="space-y-2.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('social.statusModal.privacyLabel')}
              </label>
              <select
                value={privacy}
                onChange={(e) => setPrivacy(e.target.value as SocialVisibility)}
                className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium"
              >
                <option value="public">{t('social.composer.visPublic')}</option>
                <option value="followers">{t('social.composer.visFollowers')}</option>
              </select>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={expiresIn24h}
                onChange={(e) => setExpiresIn24h(e.target.checked)}
                className="rounded border-slate-300 text-teal-600"
              />
              <span>{t('social.statusModal.expire24h')}</span>
            </label>
          </div>

          {uploadPct !== null && (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs font-mono-tabular text-teal-700 dark:text-teal-400">
                <span>
                  {uploadStage === 'optimizing'
                    ? 'Optimizing video...'
                    : uploadStage === 'uploading_poster'
                      ? 'Uploading thumbnail...'
                      : uploadStage === 'publishing'
                        ? 'Publishing status...'
                        : `Uploading... ${uploadPct}%`}
                </span>
                {formatEtaRemaining(uploadEtaSec) && (
                  <span>{formatEtaRemaining(uploadEtaSec)}</span>
                )}
              </div>
              <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-teal-600 transition-all"
                  style={{ width: `${Math.min(100, Math.max(0, uploadPct))}%` }}
                />
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 min-h-[42px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold disabled:opacity-50"
            >
              {submitting ? t('social.composer.publishing') : t('social.statusModal.postStatus')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface StatusViewerModalProps {
  status: SocialStatus;
  currentUid?: string;
  onClose: () => void;
  onDeleted: (statusId: string) => void;
  onViewedRecorded: (statusId: string) => void;
  onOpenProfile: (businessId: string) => void;
  formatDateTime: (val: unknown) => string;
}

export function StatusViewerModal({
  status,
  currentUid,
  onClose,
  onDeleted,
  onViewedRecorded,
  onOpenProfile,
  formatDateTime,
}: StatusViewerModalProps) {
  const { t } = useTranslation();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [imgFailed, setImgFailed] = useState(false);

  const isOwner = Boolean(currentUid && status.ownerId === currentUid);
  const safeMedia = !imgFailed && isSafeHttpUrl(status.mediaUrl) ? status.mediaUrl!.trim() : '';

  useEffect(() => {
    if (!currentUid) return;
    void recordStatusView(status.id, currentUid).then((incremented) => {
      if (incremented) onViewedRecorded(status.id);
    });
  }, [status.id, currentUid]);

  const handleDelete = async () => {
    setDeleting(true);
    setDeleteError('');
    try {
      await deleteSocialStatus(status.id);
      onDeleted(status.id);
      onClose();
    } catch (err) {
      setDeleteError(getFriendlyErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={status.businessName}
      className="fixed inset-0 z-50 bg-slate-950/90 flex items-center justify-center p-3 sm:p-6"
    >
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden text-white flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenProfile(status.businessId);
            }}
            className="text-start min-w-0"
          >
            <div className="text-sm font-display font-bold truncate flex items-center gap-1.5">
              <span>{status.businessName}</span>
              {status.privacy === 'followers' && <Lock className="w-3.5 h-3.5 text-slate-400" />}
            </div>
            <div className="text-[11px] text-slate-400 font-mono-tabular">
              {formatDateTime(status.createdAt)}
              {status.expiresAtIso ? ' · 24h status' : ''}
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {isOwner && (
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleDelete()}
                aria-label={t('social.deleteBtn')}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-rose-400 hover:bg-rose-950/50"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-300 hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 flex flex-col items-center justify-center space-y-3">
          {deleteError && (
            <div className="w-full p-2.5 rounded-xl bg-rose-950/70 border border-rose-700 text-xs text-rose-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{deleteError}</span>
            </div>
          )}
          {status.statusType === 'video' ? (
            <SocialVideoPlayer
              src={status.mediaUrl}
              posterUrl={status.posterUrl}
              caption={status.caption}
              compact
            />
          ) : status.statusType === 'photo' && safeMedia ? (
            <img
              src={safeMedia}
              alt={status.caption}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full max-h-[420px] rounded-xl object-contain bg-slate-950"
            />
          ) : (
            <div
              className={`w-full min-h-[260px] rounded-xl p-6 flex items-center justify-center text-center ${
                status.textBgColor || 'bg-teal-800'
              }`}
            >
              <p className="text-base sm:text-lg font-display font-semibold leading-relaxed text-white">
                {status.caption}
              </p>
            </div>
          )}

          {status.statusType !== 'text' && (
            <p className="text-sm text-slate-200 text-center px-2">{status.caption}</p>
          )}
        </div>

        {/* Footer Views & Expiry */}
        <div className="px-4 py-3 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5 font-mono-tabular">
            <Eye className="w-3.5 h-3.5 text-teal-400" />
            {t('social.viewsCount', { count: status.viewsCount || 0 })}
          </span>
          {status.expiresAtIso && (
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              24h ephemeral
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

interface StatusHistoryModalProps {
  uid: string;
  onClose: () => void;
  onViewStatus: (status: SocialStatus) => void;
  onDeleted: (statusId: string) => void;
  formatDateTime: (val: unknown) => string;
}

export function StatusHistoryModal({
  uid,
  onClose,
  onViewStatus,
  onDeleted,
  formatDateTime,
}: StatusHistoryModalProps) {
  const { t } = useTranslation();
  const [items, setItems] = useState<SocialStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadHistory = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const rows = await fetchMyOwnStatusesHistory(uid, 50);
      setItems(rows);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadHistory();
  }, [uid]);

  const handleDelete = async (statusId: string) => {
    setDeletingId(statusId);
    setErrorMsg('');
    try {
      await deleteSocialStatus(statusId);
      setItems((prev) => prev.filter((item) => item.id !== statusId));
      onDeleted(statusId);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('social.statusHistory.title', { defaultValue: 'My Status History' })}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[85vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-display font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <History className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            <span>{t('social.statusHistory.title', { defaultValue: 'My Status History' })}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-3 flex-1">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </span>
              <button
                type="button"
                onClick={() => void loadHistory()}
                className="text-[11px] font-semibold underline shrink-0"
              >
                {t('common.retry', { defaultValue: 'Retry' })}
              </button>
            </div>
          )}

          {loading ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {t('common.loading', { defaultValue: 'Loading...' })}
            </div>
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {t('social.statusHistory.empty', { defaultValue: 'No statuses published yet.' })}
            </div>
          ) : (
            items.map((st) => {
              const active = isStatusActive(st);
              const thumb = isSafeHttpUrl(st.posterUrl || st.mediaUrl)
                ? (st.posterUrl || st.mediaUrl)!.trim()
                : '';
              return (
                <div
                  key={st.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center gap-3 bg-slate-50/50 dark:bg-slate-800/40"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onViewStatus(st);
                    }}
                    className="w-12 h-12 rounded-lg overflow-hidden shrink-0 bg-slate-900 flex items-center justify-center text-white"
                  >
                    {thumb ? (
                      <img src={thumb} alt={st.caption} className="w-full h-full object-cover" />
                    ) : st.statusType === 'video' ? (
                      <Film className="w-4 h-4" />
                    ) : st.statusType === 'photo' ? (
                      <ImageIcon className="w-4 h-4" />
                    ) : (
                      <Type className="w-4 h-4" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onViewStatus(st);
                    }}
                    className="flex-1 min-w-0 text-start"
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {st.caption || st.businessName}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2 mt-0.5 font-mono-tabular">
                      <span>{formatDateTime(st.createdAt)}</span>
                      <span>·</span>
                      <span className={active ? 'text-teal-600 dark:text-teal-400 font-semibold' : 'text-slate-400'}>
                        {active
                          ? t('social.statusHistory.active', { defaultValue: 'Active' })
                          : t('social.statusHistory.expired', { defaultValue: 'Expired' })}
                      </span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <Eye className="w-3 h-3" />
                        {st.viewsCount || 0}
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={deletingId === st.id}
                    onClick={() => void handleDelete(st.id)}
                    aria-label={t('social.deleteBtn')}
                    className="w-9 h-9 rounded-lg flex items-center justify-center text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50 disabled:opacity-40 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
