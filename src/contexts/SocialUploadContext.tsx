import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  createSocialPostUploadPipelineExecutor,
  type ManagedUploadRun,
  type SocialPostUploadRequest,
  type SocialUploadJobSnapshot,
} from '../services/socialUploadPipeline';
import type { SocialPost } from '../types/domain';
import { useAuth } from './AuthContext';

export interface ExternalUploadControls {
  pause?: () => void;
  resume?: () => void;
  retry?: () => void;
  cancel?: () => void;
}

interface SocialUploadContextValue {
  jobs: SocialUploadJobSnapshot[];
  activeJobsCount: number;
  failedJobsCount: number;
  completedJobsCount: number;
  lastPublishedPost: SocialPost | null;
  clearLastPublishedPost: () => void;
  startMediaPostUpload: (
    req: SocialPostUploadRequest,
  ) => { jobId: string; deduplicated: boolean };
  registerExternalJob: (
    snapshot: SocialUploadJobSnapshot,
    controls?: ExternalUploadControls,
  ) => void;
  updateExternalJob: (
    jobId: string,
    patch: Partial<SocialUploadJobSnapshot>,
  ) => void;
  pauseUpload: (jobId: string) => void;
  resumeUpload: (jobId: string) => void;
  retryUpload: (jobId: string) => void;
  retryAllFailed: () => void;
  cancelUpload: (jobId: string) => void;
  dismissJob: (jobId: string) => void;
  clearCompletedJobs: () => void;
}

const SocialUploadContext = createContext<SocialUploadContextValue | undefined>(undefined);

const ACTIVE_STAGES = new Set<SocialUploadJobSnapshot['stage']>([
  'queued',
  'optimizing',
  'uploading_poster',
  'uploading_video',
  'uploading_photo',
  'publishing',
  'paused',
  'retrying',
]);

export function SocialUploadProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const executor = useMemo(() => createSocialPostUploadPipelineExecutor(), []);

  const [jobs, setJobs] = useState<SocialUploadJobSnapshot[]>([]);
  const [lastPublishedPost, setLastPublishedPost] = useState<SocialPost | null>(null);

  const jobsRef = useRef<SocialUploadJobSnapshot[]>([]);
  const runsRef = useRef<Map<string, ManagedUploadRun>>(new Map());
  const externalControlsRef = useRef<Map<string, ExternalUploadControls>>(new Map());
  const handledTerminalIdsRef = useRef<Set<string>>(new Set());

  const updateJobSnapshot = useCallback((snap: SocialUploadJobSnapshot) => {
    setJobs((prev) => {
      const idx = prev.findIndex((j) => j.jobId === snap.jobId);
      const next = idx === -1 ? [snap, ...prev] : prev.map((j) => (j.jobId === snap.jobId ? snap : j));
      jobsRef.current = next;
      return next;
    });

    if (!handledTerminalIdsRef.current.has(`${snap.jobId}:${snap.stage}`)) {
      if (snap.stage === 'completed' && snap.createdPost) {
        handledTerminalIdsRef.current.add(`${snap.jobId}:completed`);
        setLastPublishedPost(snap.createdPost);
      } else if (snap.stage === 'queued_offline') {
        handledTerminalIdsRef.current.add(`${snap.jobId}:queued_offline`);
      }
    }
  }, []);

  // Clean up upload jobs cleanly if signed out
  useEffect(() => {
    if (!user) {
      for (const run of runsRef.current.values()) {
        run.cancel();
      }
      for (const ctrl of externalControlsRef.current.values()) {
        ctrl.cancel?.();
      }
      runsRef.current.clear();
      externalControlsRef.current.clear();
      jobsRef.current = [];
      setJobs([]);
      setLastPublishedPost(null);
    }
  }, [user]);

  // Recover paused/failed uploads automatically when device reconnects
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => {
      for (const job of jobsRef.current) {
        const run = runsRef.current.get(job.jobId);
        if (run) {
          if (job.stage === 'paused') {
            run.resume();
          } else if (job.stage === 'failed' && job.retryAttempt < job.maxRetries) {
            void run.retry();
          }
          continue;
        }
        const ext = externalControlsRef.current.get(job.jobId);
        if (ext && job.stage === 'paused') {
          ext.resume?.();
        }
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);

  const startMediaPostUpload = useCallback(
    (req: SocialPostUploadRequest): { jobId: string; deduplicated: boolean } => {
      const fingerprint = executor.buildRequestFingerprint(req);
      const now = Date.now();
      const duplicate = jobsRef.current.find(
        (j) =>
          j.fingerprint === fingerprint &&
          (ACTIVE_STAGES.has(j.stage) ||
            (j.stage === 'completed' && now - j.updatedAtMs < 10_000)),
      );
      if (duplicate) {
        return { jobId: duplicate.jobId, deduplicated: true };
      }

      const run = executor.startRun(req, updateJobSnapshot);
      runsRef.current.set(run.jobId, run);
      return { jobId: run.jobId, deduplicated: false };
    },
    [executor, updateJobSnapshot],
  );

  const registerExternalJob = useCallback(
    (snapshot: SocialUploadJobSnapshot, controls?: ExternalUploadControls) => {
      if (controls) {
        externalControlsRef.current.set(snapshot.jobId, controls);
      }
      updateJobSnapshot(snapshot);
    },
    [updateJobSnapshot],
  );

  const updateExternalJob = useCallback(
    (jobId: string, patch: Partial<SocialUploadJobSnapshot>) => {
      setJobs((prev) => {
        const idx = prev.findIndex((j) => j.jobId === jobId);
        if (idx === -1) return prev;
        const next = prev.map((j) =>
          j.jobId === jobId ? { ...j, ...patch, updatedAtMs: Date.now() } : j,
        );
        jobsRef.current = next;
        return next;
      });
    },
    [],
  );

  const pauseUpload = useCallback((jobId: string) => {
    const run = runsRef.current.get(jobId);
    if (run) {
      run.pause();
      return;
    }
    externalControlsRef.current.get(jobId)?.pause?.();
  }, []);

  const resumeUpload = useCallback((jobId: string) => {
    const run = runsRef.current.get(jobId);
    if (run) {
      run.resume();
      return;
    }
    externalControlsRef.current.get(jobId)?.resume?.();
  }, []);

  const retryUpload = useCallback((jobId: string) => {
    const run = runsRef.current.get(jobId);
    if (run) {
      void run.retry();
      return;
    }
    externalControlsRef.current.get(jobId)?.retry?.();
  }, []);

  const retryAllFailed = useCallback(() => {
    for (const job of jobsRef.current) {
      if (job.stage === 'failed') {
        const run = runsRef.current.get(job.jobId);
        if (run) {
          void run.retry();
        } else {
          externalControlsRef.current.get(job.jobId)?.retry?.();
        }
      }
    }
  }, []);

  const cancelUpload = useCallback((jobId: string) => {
    const run = runsRef.current.get(jobId);
    if (run) {
      run.cancel();
      return;
    }
    externalControlsRef.current.get(jobId)?.cancel?.();
  }, []);

  const dismissJob = useCallback((jobId: string) => {
    runsRef.current.delete(jobId);
    externalControlsRef.current.delete(jobId);
    setJobs((prev) => {
      const next = prev.filter((j) => j.jobId !== jobId);
      jobsRef.current = next;
      return next;
    });
  }, []);

  const clearCompletedJobs = useCallback(() => {
    setJobs((prev) => {
      const keep = prev.filter((j) => j.stage !== 'completed' && j.stage !== 'cancelled');
      const keepIds = new Set(keep.map((j) => j.jobId));
      for (const id of Array.from(runsRef.current.keys())) {
        if (!keepIds.has(id)) runsRef.current.delete(id);
      }
      for (const id of Array.from(externalControlsRef.current.keys())) {
        if (!keepIds.has(id)) externalControlsRef.current.delete(id);
      }
      jobsRef.current = keep;
      return keep;
    });
  }, []);

  const clearLastPublishedPost = useCallback(() => {
    setLastPublishedPost(null);
  }, []);

  const activeJobsCount = useMemo(
    () => jobs.filter((j) => ACTIVE_STAGES.has(j.stage)).length,
    [jobs],
  );
  const failedJobsCount = useMemo(
    () => jobs.filter((j) => j.stage === 'failed').length,
    [jobs],
  );
  const completedJobsCount = useMemo(
    () => jobs.filter((j) => j.stage === 'completed').length,
    [jobs],
  );

  const value = useMemo<SocialUploadContextValue>(
    () => ({
      jobs,
      activeJobsCount,
      failedJobsCount,
      completedJobsCount,
      lastPublishedPost,
      clearLastPublishedPost,
      startMediaPostUpload,
      registerExternalJob,
      updateExternalJob,
      pauseUpload,
      resumeUpload,
      retryUpload,
      retryAllFailed,
      cancelUpload,
      dismissJob,
      clearCompletedJobs,
    }),
    [
      jobs,
      activeJobsCount,
      failedJobsCount,
      completedJobsCount,
      lastPublishedPost,
      clearLastPublishedPost,
      startMediaPostUpload,
      registerExternalJob,
      updateExternalJob,
      pauseUpload,
      resumeUpload,
      retryUpload,
      retryAllFailed,
      cancelUpload,
      dismissJob,
      clearCompletedJobs,
    ],
  );

  return <SocialUploadContext.Provider value={value}>{children}</SocialUploadContext.Provider>;
}

export function useSocialUpload(): SocialUploadContextValue {
  const ctx = useContext(SocialUploadContext);
  if (!ctx) {
    throw new Error('useSocialUpload must be used within a SocialUploadProvider');
  }
  return ctx;
}
