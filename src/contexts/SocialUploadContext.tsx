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

interface SocialUploadContextValue {
  jobs: SocialUploadJobSnapshot[];
  activeJobsCount: number;
  lastPublishedPost: SocialPost | null;
  clearLastPublishedPost: () => void;
  startMediaPostUpload: (
    req: SocialPostUploadRequest,
  ) => { jobId: string; deduplicated: boolean };
  pauseUpload: (jobId: string) => void;
  resumeUpload: (jobId: string) => void;
  retryUpload: (jobId: string) => void;
  cancelUpload: (jobId: string) => void;
  dismissJob: (jobId: string) => void;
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
  const handledTerminalIdsRef = useRef<Set<string>>(new Set());

  const updateJobSnapshot = useCallback(
    (snap: SocialUploadJobSnapshot) => {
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
    },
    [],
  );

  // Clean up upload jobs cleanly if signed out
  useEffect(() => {
    if (!user) {
      for (const run of runsRef.current.values()) {
        run.cancel();
      }
      runsRef.current.clear();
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
        if (!run) continue;
        if (job.stage === 'paused') {
          run.resume();
        } else if (job.stage === 'failed' && job.retryAttempt < job.maxRetries) {
          void run.retry();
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

  const pauseUpload = useCallback((jobId: string) => {
    runsRef.current.get(jobId)?.pause();
  }, []);

  const resumeUpload = useCallback((jobId: string) => {
    runsRef.current.get(jobId)?.resume();
  }, []);

  const retryUpload = useCallback((jobId: string) => {
    const run = runsRef.current.get(jobId);
    if (run) {
      void run.retry();
    }
  }, []);

  const cancelUpload = useCallback((jobId: string) => {
    const run = runsRef.current.get(jobId);
    if (run) {
      run.cancel();
    }
  }, []);

  const dismissJob = useCallback((jobId: string) => {
    runsRef.current.delete(jobId);
    setJobs((prev) => {
      const next = prev.filter((j) => j.jobId !== jobId);
      jobsRef.current = next;
      return next;
    });
  }, []);

  const clearLastPublishedPost = useCallback(() => {
    setLastPublishedPost(null);
  }, []);

  const activeJobsCount = useMemo(
    () => jobs.filter((j) => ACTIVE_STAGES.has(j.stage)).length,
    [jobs],
  );

  const value = useMemo<SocialUploadContextValue>(
    () => ({
      jobs,
      activeJobsCount,
      lastPublishedPost,
      clearLastPublishedPost,
      startMediaPostUpload,
      pauseUpload,
      resumeUpload,
      retryUpload,
      cancelUpload,
      dismissJob,
    }),
    [
      jobs,
      activeJobsCount,
      lastPublishedPost,
      clearLastPublishedPost,
      startMediaPostUpload,
      pauseUpload,
      resumeUpload,
      retryUpload,
      cancelUpload,
      dismissJob,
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
