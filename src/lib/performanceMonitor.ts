export type DevicePerformanceTier = 'low_end_android' | 'standard';

export interface DeviceProfile {
  tier: DevicePerformanceTier;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number | null;
  effectiveConnectionType: string | null;
  saveData: boolean;
}

export interface CrashRecord {
  atIso: string;
  source: 'react_error_boundary' | 'window_error' | 'unhandled_rejection' | 'firestore';
  message: string;
}

export interface PerformanceSnapshot {
  device: DeviceProfile;
  ttfbMs: number | null;
  fcpMs: number | null;
  lcpMs: number | null;
  domInteractiveMs: number | null;
  firstTier1LoadedMs: number | null;
  lastReadLatencyMs: number | null;
  avgReadLatencyMs: number | null;
  lastMutationLatencyMs: number | null;
  avgMutationLatencyMs: number | null;
  lastSyncDelayMs: number | null;
  avgSyncDelayMs: number | null;
  syncedOpsCount: number;
  failedOpsCount: number;
  dedupedDuplicatesCount: number;
  crashesCount: number;
  recentErrors: CrashRecord[];
}

const MAX_SAMPLES = 30;
const MAX_ERRORS = 10;

function mean(samples: number[]): number | null {
  if (samples.length === 0) return null;
  const total = samples.reduce((sum, v) => sum + v, 0);
  return Math.round(total / samples.length);
}

function pushSample(arr: number[], value: number) {
  if (!Number.isFinite(value) || value < 0) return;
  arr.push(Math.round(value));
  if (arr.length > MAX_SAMPLES) {
    arr.shift();
  }
}

export function detectDeviceProfile(): DeviceProfile {
  if (typeof navigator === 'undefined') {
    return {
      tier: 'standard',
      deviceMemoryGb: null,
      hardwareConcurrency: null,
      effectiveConnectionType: null,
      saveData: false,
    };
  }

  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { effectiveType?: string; saveData?: boolean };
  };

  const deviceMemoryGb =
    typeof nav.deviceMemory === 'number' && Number.isFinite(nav.deviceMemory)
      ? nav.deviceMemory
      : null;
  const hardwareConcurrency =
    typeof nav.hardwareConcurrency === 'number' && Number.isFinite(nav.hardwareConcurrency)
      ? nav.hardwareConcurrency
      : null;
  const effectiveConnectionType =
    typeof nav.connection?.effectiveType === 'string' ? nav.connection.effectiveType : null;
  const saveData = Boolean(nav.connection?.saveData);

  const isLowMemory = deviceMemoryGb !== null && deviceMemoryGb <= 2;
  const isLowCpu = hardwareConcurrency !== null && hardwareConcurrency <= 4;
  const isSlowNet =
    effectiveConnectionType === 'slow-2g' ||
    effectiveConnectionType === '2g' ||
    effectiveConnectionType === '3g';

  return {
    tier: isLowMemory || isLowCpu || isSlowNet || saveData ? 'low_end_android' : 'standard',
    deviceMemoryGb,
    hardwareConcurrency,
    effectiveConnectionType,
    saveData,
  };
}

class PerformanceMonitor {
  private device: DeviceProfile = detectDeviceProfile();
  private ttfbMs: number | null = null;
  private fcpMs: number | null = null;
  private lcpMs: number | null = null;
  private domInteractiveMs: number | null = null;
  private firstTier1LoadedMs: number | null = null;
  private readSamples: number[] = [];
  private mutationSamples: number[] = [];
  private syncDelaySamples: number[] = [];
  private syncedOpsCount = 0;
  private failedOpsCount = 0;
  private dedupedDuplicatesCount = 0;
  private crashesCount = 0;
  private recentErrors: CrashRecord[] = [];
  private listeners = new Set<() => void>();
  private observersInitialized = false;
  private snapshotCache: PerformanceSnapshot | null = null;

  private emit() {
    this.snapshotCache = null;
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Ignore subscriber failures
      }
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): PerformanceSnapshot => {
    if (this.snapshotCache) return this.snapshotCache;
    this.snapshotCache = {
      device: this.device,
      ttfbMs: this.ttfbMs,
      fcpMs: this.fcpMs,
      lcpMs: this.lcpMs,
      domInteractiveMs: this.domInteractiveMs,
      firstTier1LoadedMs: this.firstTier1LoadedMs,
      lastReadLatencyMs:
        this.readSamples.length > 0 ? this.readSamples[this.readSamples.length - 1] : null,
      avgReadLatencyMs: mean(this.readSamples),
      lastMutationLatencyMs:
        this.mutationSamples.length > 0
          ? this.mutationSamples[this.mutationSamples.length - 1]
          : null,
      avgMutationLatencyMs: mean(this.mutationSamples),
      lastSyncDelayMs:
        this.syncDelaySamples.length > 0
          ? this.syncDelaySamples[this.syncDelaySamples.length - 1]
          : null,
      avgSyncDelayMs: mean(this.syncDelaySamples),
      syncedOpsCount: this.syncedOpsCount,
      failedOpsCount: this.failedOpsCount,
      dedupedDuplicatesCount: this.dedupedDuplicatesCount,
      crashesCount: this.crashesCount,
      recentErrors: [...this.recentErrors],
    };
    return this.snapshotCache;
  };

  initBrowserObservers() {
    if (this.observersInitialized || typeof window === 'undefined') return;
    this.observersInitialized = true;
    this.device = detectDeviceProfile();

    try {
      if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
        const navEntries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
        if (navEntries && navEntries.length > 0) {
          const nav = navEntries[0];
          if (nav.responseStart > 0) {
            this.ttfbMs = Math.round(nav.responseStart - nav.requestStart);
          }
          if (nav.domInteractive > 0) {
            this.domInteractiveMs = Math.round(nav.domInteractive);
          }
        }
        const paintEntries = performance.getEntriesByType('paint');
        for (const p of paintEntries) {
          if (p.name === 'first-contentful-paint' && p.startTime > 0) {
            this.fcpMs = Math.round(p.startTime);
          }
        }
      }

      if (typeof PerformanceObserver !== 'undefined') {
        const lcpObserver = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1];
          if (last && last.startTime > 0) {
            this.lcpMs = Math.round(last.startTime);
            this.emit();
          }
        });
        lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });

        const paintObserver = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry.name === 'first-contentful-paint' && entry.startTime > 0) {
              this.fcpMs = Math.round(entry.startTime);
              this.emit();
            }
          }
        });
        paintObserver.observe({ type: 'paint', buffered: true });
      }
    } catch {
      // Older WebViews may not support buffered PerformanceObserver
    }

    const navWithConn = navigator as Navigator & {
      connection?: { addEventListener?: (ev: string, cb: () => void) => void };
    };
    navWithConn.connection?.addEventListener?.('change', () => {
      this.device = detectDeviceProfile();
      this.emit();
    });

    this.emit();
  }

  recordTier1BootTime(durationMs: number) {
    if (this.firstTier1LoadedMs === null && Number.isFinite(durationMs) && durationMs >= 0) {
      this.firstTier1LoadedMs = Math.round(durationMs);
      this.emit();
    }
  }

  recordFirestoreRead(durationMs: number) {
    pushSample(this.readSamples, durationMs);
    this.emit();
  }

  recordMutation(durationMs: number, outcome: 'synced' | 'queued_offline' | 'failed') {
    pushSample(this.mutationSamples, durationMs);
    if (outcome === 'synced') {
      this.syncedOpsCount += 1;
    } else if (outcome === 'failed') {
      this.failedOpsCount += 1;
    }
    this.emit();
  }

  recordBackgroundSync(syncDelayMs: number, success: boolean) {
    if (success) {
      pushSample(this.syncDelaySamples, syncDelayMs);
      this.syncedOpsCount += 1;
    } else {
      this.failedOpsCount += 1;
    }
    this.emit();
  }

  recordDedupedDuplicate(count = 1) {
    if (count > 0) {
      this.dedupedDuplicatesCount += count;
      this.emit();
    }
  }

  recordCrash(source: CrashRecord['source'], rawMessage: string) {
    const message = String(rawMessage || 'Unknown error').slice(0, 220);
    this.crashesCount += 1;
    this.recentErrors.unshift({
      atIso: new Date().toISOString(),
      source,
      message,
    });
    if (this.recentErrors.length > MAX_ERRORS) {
      this.recentErrors.length = MAX_ERRORS;
    }
    this.emit();
  }

  resetForTests() {
    this.readSamples = [];
    this.mutationSamples = [];
    this.syncDelaySamples = [];
    this.syncedOpsCount = 0;
    this.failedOpsCount = 0;
    this.dedupedDuplicatesCount = 0;
    this.crashesCount = 0;
    this.recentErrors = [];
    this.firstTier1LoadedMs = null;
    this.emit();
  }
}

export const performanceMonitor = new PerformanceMonitor();
