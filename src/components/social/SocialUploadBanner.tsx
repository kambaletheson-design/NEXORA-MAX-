import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  CloudOff,
  Film,
  Image as ImageIcon,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  X,
} from 'lucide-react';
import { formatEtaRemaining } from '../../../shared/nexoraSocialEngine';
import { FEATURE_FLAGS } from '../../config/featureFlags';
import { useSocialUpload } from '../../contexts/SocialUploadContext';
import type { SocialUploadJobSnapshot, SocialUploadStage } from '../../services/socialUploadPipeline';

function formatMb(bytes: number): string {
  if (!bytes || bytes <= 0) return '0.0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getStageLabel(job: SocialUploadJobSnapshot): string {
  const map: Record<SocialUploadStage, string> = {
    queued: 'Preparing upload',
    optimizing: job.type === 'video' ? 'Optimizing video for mobile' : 'Optimizing photo',
    uploading_poster: 'Uploading video preview',
    uploading_video: 'Uploading video',
    uploading_photo: 'Uploading photo',
    publishing: FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL
      ? 'Publishing to NEXORA SOCIAL'
      : 'Publishing to Marketplace',
    paused: 'Upload paused',
    retrying: `Reconnecting (attempt ${job.retryAttempt}/${job.maxRetries})`,
    queued_offline: 'Saved offline — will auto-sync',
    completed: FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL
      ? 'Published to NEXORA SOCIAL'
      : 'Published to Marketplace',
    failed: 'Upload failed',
    cancelled: 'Upload cancelled',
  };
  return map[job.stage];
}

export function SocialUploadBanner() {
  const {
    jobs,
    pauseUpload,
    resumeUpload,
    retryUpload,
    cancelUpload,
    dismissJob,
  } = useSocialUpload();
  const navigate = useNavigate();
  const location = useLocation();

  if (jobs.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="no-print mb-4 space-y-2"
    >
      {jobs.slice(0, 3).map((job) => {
        const isDone = job.stage === 'completed';
        const isFailed = job.stage === 'failed';
        const isCancelled = job.stage === 'cancelled';
        const isOfflineQueued = job.stage === 'queued_offline';
        const isPaused = job.stage === 'paused';
        const isUploadingBytes =
          job.stage === 'uploading_poster' ||
          job.stage === 'uploading_video' ||
          job.stage === 'uploading_photo';
        const isActive =
          job.stage === 'queued' ||
          job.stage === 'optimizing' ||
          isUploadingBytes ||
          job.stage === 'publishing' ||
          job.stage === 'retrying';

        const etaText = isUploadingBytes ? formatEtaRemaining(job.etaSeconds) : null;
        const savingsText =
          job.compressed &&
          typeof job.originalBytes === 'number' &&
          typeof job.optimizedBytes === 'number' &&
          job.originalBytes > job.optimizedBytes
            ? `${formatMb(job.originalBytes)} → ${formatMb(job.optimizedBytes)}`
            : null;

        return (
          <div
            key={job.jobId}
            className={`p-3 rounded-xl border shadow-xs flex flex-col gap-2 text-xs transition-colors ${
              isFailed
                ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-900 dark:text-rose-100'
                : isDone
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-100'
                  : isOfflineQueued
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-100'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
            }`}
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                  {isDone ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  ) : isFailed ? (
                    <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                  ) : isOfflineQueued ? (
                    <CloudOff className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  ) : isActive ? (
                    <Loader2 className="w-4 h-4 text-teal-600 dark:text-teal-400 animate-spin" />
                  ) : job.type === 'video' ? (
                    <Film className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                  ) : (
                    <ImageIcon className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-semibold truncate max-w-[220px] sm:max-w-sm">
                      {job.caption || job.fileName || 'NEXORA SOCIAL post'}
                    </span>
                    <span className="text-[11px] font-medium text-teal-700 dark:text-teal-400">
                      {getStageLabel(job)}
                    </span>
                  </div>

                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                    {isUploadingBytes && job.totalBytes > 0 && (
                      <span>
                        {formatMb(job.bytesTransferred)} / {formatMb(job.totalBytes)} ({job.progressPct}%)
                      </span>
                    )}
                    {job.stage === 'optimizing' && (
                      <span>
                        {job.progressPct > 0 ? `${job.progressPct}%` : 'Checking resolution & bitrate'}
                      </span>
                    )}
                    {etaText && <span>· {etaText}</span>}
                    {savingsText && <span className="text-emerald-700 dark:text-emerald-400">· Compressed {savingsText}</span>}
                    {job.errorMessage && !isDone && (
                      <span className="text-rose-600 dark:text-rose-400 font-sans">· {job.errorMessage}</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {isUploadingBytes && (
                  <button
                    type="button"
                    onClick={() => pauseUpload(job.jobId)}
                    aria-label="Pause upload"
                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 inline-flex items-center gap-1 font-medium"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Pause</span>
                  </button>
                )}

                {isPaused && (
                  <button
                    type="button"
                    onClick={() => resumeUpload(job.jobId)}
                    aria-label="Resume upload"
                    className="h-8 px-2.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white inline-flex items-center gap-1 font-medium"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Resume</span>
                  </button>
                )}

                {isFailed && (
                  <button
                    type="button"
                    onClick={() => retryUpload(job.jobId)}
                    aria-label="Retry upload"
                    className="h-8 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white inline-flex items-center gap-1 font-medium"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                )}

                {isDone &&
                  (FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL
                    ? !location.pathname.startsWith('/social')
                    : !location.pathname.startsWith('/marketplace')) && (
                  <button
                    type="button"
                    onClick={() => {
                      navigate(FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL ? '/social' : '/marketplace?tab=feed');
                      dismissJob(job.jobId);
                    }}
                    className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                  >
                    View
                  </button>
                )}

                {(isActive || isPaused) ? (
                  <button
                    type="button"
                    onClick={() => cancelUpload(job.jobId)}
                    aria-label="Cancel upload"
                    className="w-8 h-8 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => dismissJob(job.jobId)}
                    aria-label="Dismiss upload status"
                    className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {(isActive || isPaused) && (
              <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-150 ${
                    isPaused
                      ? 'bg-amber-500'
                      : job.stage === 'optimizing'
                        ? 'bg-sky-500'
                        : 'bg-teal-600'
                  }`}
                  style={{
                    width: `${Math.min(100, Math.max(0, job.stage === 'publishing' ? 100 : job.progressPct))}%`,
                  }}
                />
              </div>
            )}

            {isCancelled && (
              <div className="text-[11px] text-slate-500">
                Upload cancelled before publishing.
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
