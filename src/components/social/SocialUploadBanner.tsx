import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudOff,
  Film,
  Image as ImageIcon,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { formatEtaRemaining } from '../../../shared/nexoraSocialEngine';
import { FEATURE_FLAGS } from '../../config/featureFlags';
import { useSocialUpload } from '../../contexts/SocialUploadContext';
import type { SocialUploadJobSnapshot, SocialUploadStage } from '../../services/socialUploadPipeline';

function formatMb(bytes: number): string {
  if (!bytes || bytes <= 0) return '0.0 MB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getStageLabel(job: SocialUploadJobSnapshot): string {
  const map: Record<SocialUploadStage, string> = {
    queued: 'Preparing',
    optimizing: job.type === 'video' ? 'Optimizing video' : 'Optimizing photo',
    uploading_poster: 'Uploading preview',
    uploading_video: 'Uploading video',
    uploading_photo: 'Uploading photo',
    publishing: 'Saving to Marketplace',
    paused: 'Paused',
    retrying: `Retrying (${job.retryAttempt}/${job.maxRetries})`,
    queued_offline: 'Saved offline — pending reconnect',
    completed: 'Uploaded',
    failed: 'Failed',
    cancelled: 'Cancelled',
  };
  return map[job.stage];
}

export function SocialUploadBanner() {
  const {
    jobs,
    activeJobsCount,
    failedJobsCount,
    completedJobsCount,
    pauseUpload,
    resumeUpload,
    retryUpload,
    retryAllFailed,
    cancelUpload,
    dismissJob,
    clearCompletedJobs,
  } = useSocialUpload();
  const navigate = useNavigate();
  const location = useLocation();
  const [expanded, setExpanded] = useState(true);

  if (jobs.length === 0) return null;

  const totalPct = Math.round(
    jobs.reduce((acc, j) => {
      if (j.stage === 'completed') return acc + 100;
      if (j.stage === 'cancelled') return acc + 0;
      return acc + Math.min(100, Math.max(0, j.stage === 'publishing' ? 98 : j.progressPct));
    }, 0) / Math.max(1, jobs.filter((j) => j.stage !== 'cancelled').length),
  );

  const hasRetryable = failedJobsCount > 0;
  const hasClearable = jobs.some((j) => j.stage === 'completed' || j.stage === 'cancelled');

  return (
    <section
      aria-label="Upload Manager"
      aria-live="polite"
      className="no-print mb-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden"
    >
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 min-w-0 text-left flex-1 min-h-[36px]"
        >
          {activeJobsCount > 0 ? (
            <Loader2 className="w-4 h-4 text-[#079B87] animate-spin shrink-0" />
          ) : failedJobsCount > 0 ? (
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          ) : (
            <UploadCloud className="w-4 h-4 text-[#079B87] shrink-0" />
          )}
          <span className="text-xs font-bold text-[#101B35] dark:text-slate-100">
            Upload Manager
          </span>
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 font-mono-tabular">
            {activeJobsCount > 0
              ? `${activeJobsCount} active · ${totalPct}%`
              : failedJobsCount > 0
                ? `${failedJobsCount} failed`
                : `${completedJobsCount} completed`}
          </span>
          {expanded ? (
            <ChevronUp className="w-4 h-4 text-slate-400 ml-1 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 ml-1 shrink-0" />
          )}
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {hasRetryable && (
            <button
              type="button"
              onClick={retryAllFailed}
              className="h-9 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry failed</span>
            </button>
          )}
          {hasClearable && (
            <button
              type="button"
              onClick={clearCompletedJobs}
              className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-medium inline-flex items-center gap-1 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Clear finished</span>
            </button>
          )}
        </div>
      </div>

      {/* Overall progress bar when active */}
      {activeJobsCount > 0 && (
        <div className="w-full h-1 bg-slate-100 dark:bg-slate-800">
          <div
            className="h-full bg-[#079B87] transition-all duration-150"
            style={{ width: `${Math.min(100, Math.max(2, totalPct))}%` }}
          />
        </div>
      )}

      {expanded && (
        <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
          {jobs.map((job) => {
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
                className={`p-3 flex flex-col gap-2 text-xs transition-colors ${
                  isFailed
                    ? 'bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-100'
                    : isDone
                      ? 'bg-emerald-50/60 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-100'
                      : isOfflineQueued
                        ? 'bg-amber-50/60 dark:bg-amber-950/20 text-amber-900 dark:text-amber-100'
                        : 'text-slate-900 dark:text-slate-100'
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
                        <Loader2 className="w-4 h-4 text-[#079B87] animate-spin" />
                      ) : job.type === 'video' ? (
                        <Film className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                      ) : (
                        <ImageIcon className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-semibold truncate max-w-[200px] sm:max-w-sm">
                          {job.fileName || job.caption || 'Media upload'}
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            isFailed
                              ? 'text-rose-700 dark:text-rose-300'
                              : isDone
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : isOfflineQueued
                                  ? 'text-amber-700 dark:text-amber-300'
                                  : 'text-[#079B87] dark:text-teal-400'
                          }`}
                        >
                          {getStageLabel(job)}
                        </span>
                      </div>

                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                        {(isUploadingBytes || isPaused) && job.totalBytes > 0 && (
                          <span>
                            {formatMb(job.bytesTransferred)} / {formatMb(job.totalBytes)} ({job.progressPct}%)
                          </span>
                        )}
                        {job.stage === 'optimizing' && (
                          <span>{job.progressPct > 0 ? `${job.progressPct}%` : 'Checking format & size'}</span>
                        )}
                        {isDone && job.totalBytes > 0 && <span>{formatMb(job.totalBytes)} confirmed</span>}
                        {etaText && <span>· {etaText}</span>}
                        {savingsText && (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            · Compressed {savingsText}
                          </span>
                        )}
                        {job.errorMessage && !isDone && (
                          <span className="text-rose-600 dark:text-rose-400 font-sans break-words">
                            · {job.errorMessage}
                          </span>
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
                        className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 inline-flex items-center gap-1 font-medium"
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
                        className="h-9 px-2.5 rounded-lg bg-[#079B87] hover:bg-[#068271] text-white inline-flex items-center gap-1 font-medium"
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
                        className="h-9 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white inline-flex items-center gap-1 font-medium"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Retry</span>
                      </button>
                    )}

                    {isDone &&
                      job.createdPost &&
                      (FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL
                        ? !location.pathname.startsWith('/social')
                        : !location.pathname.startsWith('/marketplace')) && (
                        <button
                          type="button"
                          onClick={() => {
                            navigate(FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL ? '/social' : '/marketplace?tab=feed');
                            dismissJob(job.jobId);
                          }}
                          className="h-9 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                        >
                          View
                        </button>
                      )}

                    {isActive || isPaused ? (
                      <button
                        type="button"
                        onClick={() => cancelUpload(job.jobId)}
                        aria-label="Cancel upload"
                        className="w-9 h-9 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => dismissJob(job.jobId)}
                        aria-label="Dismiss upload status"
                        className="w-9 h-9 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center"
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
                            : 'bg-[#079B87]'
                      }`}
                      style={{
                        width: `${Math.min(100, Math.max(0, job.stage === 'publishing' ? 100 : job.progressPct))}%`,
                      }}
                    />
                  </div>
                )}

                {isCancelled && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Upload cancelled before publishing.
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
