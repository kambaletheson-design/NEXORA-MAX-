import {
  buildSpeechChunks,
  estimateChunkTimeoutMs,
  getSpeechProgressPercent,
  getSpeechRateForLanguage,
  resolveSpeechLocale,
  selectBestSpeechVoice,
  type SpeechChunk,
  type SpeechStatus,
} from '../../shared/aiSpeechEngine';

export interface SpeechSnapshot {
  status: SpeechStatus;
  activeId: string | null;
  language: string;
  chunkIndex: number;
  totalChunks: number;
  progressPercent: number;
  errorMessage: string | null;
  supported: boolean;
}

type SpeechListener = (snapshot: SpeechSnapshot) => void;

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

const listeners = new Set<SpeechListener>();

let cachedVoices: SpeechSynthesisVoice[] = [];
let voiceListenerBound = false;
let connectivityListenersBound = false;

let runCounter = 0;
let activeId: string | null = null;
let activeRawText = '';
let activeLanguage = 'sw';
let activeChunks: SpeechChunk[] = [];
let activeChunkIndex = 0;
let activeStatus: SpeechStatus = 'idle';
let activeError: string | null = null;
let activeOnComplete: (() => void) | undefined;

// Strong module-level reference prevents Android Chrome / WebView GC from killing onend
let activeUtterance: SpeechSynthesisUtterance | null = null;
let startDelayTimer: number | null = null;
let nextChunkTimer: number | null = null;
let chunkWatchdogTimer: number | null = null;
let desktopKeepaliveTimer: number | null = null;
let chunkRetryCount = 0;
let wakeLockSentinel: WakeLockSentinelLike | null = null;
let pausedByVisibilityOrOffline = false;

function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
}

function isDesktopChromeLike(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /chrome|crios|edg/i.test(ua) && !/android|mobile/i.test(ua);
}

function buildSnapshot(): SpeechSnapshot {
  return {
    status: activeStatus,
    activeId,
    language: activeLanguage,
    chunkIndex: activeChunkIndex,
    totalChunks: activeChunks.length,
    progressPercent: getSpeechProgressPercent(activeChunkIndex, activeChunks.length, activeStatus),
    errorMessage: activeError,
    supported: isSpeechSupported(),
  };
}

let lastSnapshot: SpeechSnapshot = buildSnapshot();

function emitSnapshot(): void {
  lastSnapshot = buildSnapshot();
  for (const fn of listeners) {
    try {
      fn(lastSnapshot);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function getSpeechSnapshot(): SpeechSnapshot {
  return lastSnapshot;
}

export function subscribeSpeechState(listener: SpeechListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function localizedError(lang: string, kind: 'network' | 'unsupported' | 'playback'): string {
  const base = (lang || 'sw').trim().toLowerCase().split(/[-_]/)[0];
  if (kind === 'unsupported') {
    if (base === 'sw') return 'Kivinjari hiki hakiauni usomaji wa sauti.';
    if (base === 'fr') return 'La lecture vocale n’est pas prise en charge sur ce navigateur.';
    return 'Text-to-speech is not supported on this browser.';
  }
  if (kind === 'network') {
    if (base === 'sw') return 'Muunganisho wa mtandao umekatika wakati wa kusoma. Gusa Endelea kurudi.';
    if (base === 'fr') return 'Connexion interrompue pendant la lecture. Touchez Reprendre.';
    return 'Connection interrupted during playback. Tap Resume to continue.';
  }
  if (base === 'sw') return 'Sauti ilikumbana na hitilafu. Gusa Cheza tena au Endelea.';
  if (base === 'fr') return 'Erreur de lecture vocale. Touchez Réécouter ou Reprendre.';
  return 'Voice playback hit an error. Tap Replay or Resume.';
}

function clearTimers(): void {
  if (typeof window === 'undefined') return;
  if (startDelayTimer !== null) {
    window.clearTimeout(startDelayTimer);
    startDelayTimer = null;
  }
  if (nextChunkTimer !== null) {
    window.clearTimeout(nextChunkTimer);
    nextChunkTimer = null;
  }
  if (chunkWatchdogTimer !== null) {
    window.clearTimeout(chunkWatchdogTimer);
    chunkWatchdogTimer = null;
  }
  if (desktopKeepaliveTimer !== null) {
    window.clearInterval(desktopKeepaliveTimer);
    desktopKeepaliveTimer = null;
  }
}

async function requestWakeLock(): Promise<void> {
  if (typeof navigator === 'undefined') return;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  if (wakeLockSentinel) return;
  try {
    const wl = (navigator as unknown as { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> } }).wakeLock;
    if (wl && typeof wl.request === 'function') {
      wakeLockSentinel = await wl.request('screen');
    }
  } catch {
    // Unsupported or denied — safely ignore
    wakeLockSentinel = null;
  }
}

function releaseWakeLock(): void {
  const current = wakeLockSentinel;
  wakeLockSentinel = null;
  if (current) {
    void current.release().catch(() => {});
  }
}

function refreshCachedVoices(): SpeechSynthesisVoice[] {
  if (!isSpeechSupported()) return [];
  try {
    const list = window.speechSynthesis.getVoices();
    if (Array.isArray(list) && list.length > 0) {
      cachedVoices = list;
    }
    if (!voiceListenerBound && typeof window.speechSynthesis.addEventListener === 'function') {
      voiceListenerBound = true;
      window.speechSynthesis.addEventListener('voiceschanged', () => {
        try {
          const updated = window.speechSynthesis.getVoices();
          if (Array.isArray(updated) && updated.length > 0) {
            cachedVoices = updated;
          }
        } catch {
          // Ignore voiceschanged errors
        }
      });
    }
    return cachedVoices;
  } catch {
    return [];
  }
}

function waitForVoicesIfNeeded(maxWaitMs = 450): Promise<SpeechSynthesisVoice[]> {
  const existing = refreshCachedVoices();
  if (existing.length > 0 || !isSpeechSupported()) {
    return Promise.resolve(existing);
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (typeof window.speechSynthesis.removeEventListener === 'function') {
        window.speechSynthesis.removeEventListener('voiceschanged', onChanged);
      }
      resolve(refreshCachedVoices());
    };
    const onChanged = () => finish();
    if (typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', onChanged);
    }
    window.setTimeout(finish, maxWaitMs);
  });
}

function bindSystemListeners(): void {
  if (connectivityListenersBound || typeof window === 'undefined') return;
  connectivityListenersBound = true;

  window.addEventListener('offline', () => {
    if (activeStatus === 'playing') {
      pausedByVisibilityOrOffline = true;
      pauseSpeech(localizedError(activeLanguage, 'network'));
    }
  });

  window.addEventListener('online', () => {
    if (pausedByVisibilityOrOffline && activeStatus === 'paused') {
      pausedByVisibilityOrOffline = false;
      activeError = null;
      emitSnapshot();
    }
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && activeStatus === 'playing') {
        void requestWakeLock();
      } else if (document.visibilityState === 'hidden') {
        releaseWakeLock();
      }
    });
  }
}

function safeCancelSynthesis(): void {
  if (!isSpeechSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore cancel errors
  }
}

function startDesktopKeepalive(runId: number): void {
  if (!isDesktopChromeLike() || desktopKeepaliveTimer !== null) return;
  desktopKeepaliveTimer = window.setInterval(() => {
    if (runId !== runCounter || activeStatus !== 'playing') {
      if (desktopKeepaliveTimer !== null) {
        window.clearInterval(desktopKeepaliveTimer);
        desktopKeepaliveTimer = null;
      }
      return;
    }
    try {
      if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
        window.speechSynthesis.pause();
        window.speechSynthesis.resume();
      }
    } catch {
      // Ignore keepalive errors
    }
  }, 11_000);
}

function finishSession(runId: number): void {
  if (runId !== runCounter) return;
  clearTimers();
  activeUtterance = null;
  activeStatus = 'completed';
  activeChunkIndex = activeChunks.length;
  activeError = null;
  pausedByVisibilityOrOffline = false;
  releaseWakeLock();
  const cb = activeOnComplete;
  activeOnComplete = undefined;
  emitSnapshot();
  cb?.();
}

function speakChunkAt(runId: number, index: number): void {
  if (runId !== runCounter) return;
  if (activeStatus !== 'playing' && activeStatus !== 'loading') return;

  if (index >= activeChunks.length) {
    finishSession(runId);
    return;
  }

  const chunk = activeChunks[index];
  activeChunkIndex = index;
  activeStatus = 'playing';
  activeError = null;
  emitSnapshot();

  const locale = resolveSpeechLocale(activeLanguage);
  const rate = getSpeechRateForLanguage(activeLanguage);
  const voices = refreshCachedVoices();
  const selectedVoice = selectBestSpeechVoice(voices, activeLanguage);

  const utterance = new SpeechSynthesisUtterance(chunk.text);
  utterance.lang = selectedVoice?.lang || locale;
  utterance.rate = rate;
  utterance.pitch = 1.0;
  utterance.volume = 1.0;
  if (selectedVoice) {
    utterance.voice = selectedVoice;
  }

  // Keep strong module reference so mobile browsers never GC the active utterance
  activeUtterance = utterance;

  let chunkSettled = false;

  const scheduleWatchdog = () => {
    if (chunkWatchdogTimer !== null) window.clearTimeout(chunkWatchdogTimer);
    const timeoutMs = estimateChunkTimeoutMs(chunk.text, rate);
    chunkWatchdogTimer = window.setTimeout(() => {
      if (runId !== runCounter || chunkSettled || activeStatus !== 'playing') return;
      // Only treat as stalled if synthesis stopped speaking or stayed silent past generous ceiling
      chunkSettled = true;
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
      activeUtterance = null;
      chunkRetryCount = 0;
      nextChunkTimer = window.setTimeout(() => speakChunkAt(runId, index + 1), 90);
    }, timeoutMs);
  };

  utterance.onstart = () => {
    if (runId !== runCounter || chunkSettled) return;
    activeStatus = 'playing';
    chunkRetryCount = 0;
    void requestWakeLock();
    scheduleWatchdog();
    startDesktopKeepalive(runId);
  };

  utterance.onboundary = () => {
    if (runId !== runCounter || chunkSettled || activeStatus !== 'playing') return;
    // Reset watchdog while real speech progress is firing
    scheduleWatchdog();
  };

  utterance.onend = () => {
    if (runId !== runCounter || chunkSettled) return;
    chunkSettled = true;
    if (chunkWatchdogTimer !== null) {
      window.clearTimeout(chunkWatchdogTimer);
      chunkWatchdogTimer = null;
    }
    activeUtterance = null;

    if (activeStatus !== 'playing') return;

    if (index + 1 >= activeChunks.length) {
      finishSession(runId);
      return;
    }

    const gapMs = chunk.paragraphBreakAfter ? 180 : 65;
    nextChunkTimer = window.setTimeout(() => {
      if (runId !== runCounter || activeStatus !== 'playing') return;
      speakChunkAt(runId, index + 1);
    }, gapMs);
  };

  utterance.onerror = (event) => {
    if (runId !== runCounter || chunkSettled) return;
    const code = String((event as SpeechSynthesisErrorEvent | undefined)?.error || '');

    // Expected cancellation when user hits Stop / Pause / Replay / Switch
    if (code === 'canceled' || code === 'interrupted') {
      chunkSettled = true;
      return;
    }

    chunkSettled = true;
    if (chunkWatchdogTimer !== null) {
      window.clearTimeout(chunkWatchdogTimer);
      chunkWatchdogTimer = null;
    }
    activeUtterance = null;

    // Retry transient playback/network errors once before pausing gracefully
    if (
      (code === 'network' || code === 'audio-busy' || code === 'synthesis-failed') &&
      chunkRetryCount < 1
    ) {
      chunkRetryCount += 1;
      nextChunkTimer = window.setTimeout(() => {
        if (runId !== runCounter || activeStatus !== 'playing') return;
        speakChunkAt(runId, index);
      }, 450);
      return;
    }

    clearTimers();
    activeStatus = 'error';
    activeError =
      code === 'network'
        ? localizedError(activeLanguage, 'network')
        : localizedError(activeLanguage, 'playback');
    releaseWakeLock();
    emitSnapshot();
  };

  scheduleWatchdog();

  try {
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }
    window.speechSynthesis.speak(utterance);
  } catch {
    if (runId !== runCounter) return;
    clearTimers();
    activeUtterance = null;
    activeStatus = 'error';
    activeError = localizedError(activeLanguage, 'playback');
    releaseWakeLock();
    emitSnapshot();
  }
}

export function startSpeech(params: {
  id: string;
  text: string;
  language?: string | null;
  onComplete?: () => void;
  startIndex?: number;
}): boolean {
  bindSystemListeners();
  if (!isSpeechSupported()) {
    activeStatus = 'error';
    activeId = params.id;
    activeError = localizedError(params.language || 'sw', 'unsupported');
    emitSnapshot();
    return false;
  }

  const maxChars = isAndroidDevice() ? 155 : 200;
  const targetChars = isAndroidDevice() ? 130 : 165;
  const chunks = buildSpeechChunks(params.text, {
    maxChunkChars: maxChars,
    targetChunkChars: targetChars,
  });

  if (chunks.length === 0) {
    return false;
  }

  // Invalidate any previous speech run completely before starting the new one
  runCounter += 1;
  const runId = runCounter;
  clearTimers();
  activeUtterance = null;

  const wasActive =
    window.speechSynthesis.speaking || window.speechSynthesis.pending || activeStatus === 'playing';
  safeCancelSynthesis();

  activeId = params.id;
  activeRawText = params.text;
  activeLanguage = params.language || 'sw';
  activeChunks = chunks;
  activeChunkIndex = Math.max(0, Math.min(chunks.length - 1, params.startIndex ?? 0));
  activeStatus = 'loading';
  activeError = null;
  activeOnComplete = params.onComplete;
  chunkRetryCount = 0;
  pausedByVisibilityOrOffline = false;
  emitSnapshot();

  const begin = () => {
    void waitForVoicesIfNeeded(450).then(() => {
      if (runId !== runCounter || activeStatus !== 'loading') return;
      activeStatus = 'playing';
      speakChunkAt(runId, activeChunkIndex);
    });
  };

  // Chrome & Android Chrome drop the next speak() call if fired synchronously after cancel()
  const delayMs = wasActive ? (isAndroidDevice() ? 120 : 80) : 20;
  startDelayTimer = window.setTimeout(begin, delayMs);
  return true;
}

export function pauseSpeech(optionalReason?: string): void {
  if (!isSpeechSupported()) return;
  if (activeStatus !== 'playing' && activeStatus !== 'loading') return;

  // Cancel current utterance cleanly while keeping exact activeChunkIndex so
  // Android Chrome / PWA resume reliably restarts this chunk with zero skipped words
  runCounter += 1;
  clearTimers();
  activeUtterance = null;
  activeStatus = 'paused';
  activeError = optionalReason || null;
  releaseWakeLock();
  safeCancelSynthesis();
  emitSnapshot();
}

export function resumeSpeech(): boolean {
  if (!isSpeechSupported()) return false;
  if (!activeId || activeChunks.length === 0) return false;
  if (activeStatus !== 'paused' && activeStatus !== 'error') return false;

  const resumeIdx = Math.max(0, Math.min(activeChunks.length - 1, activeChunkIndex));
  return startSpeech({
    id: activeId,
    text: activeRawText,
    language: activeLanguage,
    startIndex: resumeIdx,
    onComplete: activeOnComplete,
  });
}

export function replaySpeech(): boolean {
  if (!isSpeechSupported()) return false;
  if (!activeId || !activeRawText) return false;
  return startSpeech({
    id: activeId,
    text: activeRawText,
    language: activeLanguage,
    startIndex: 0,
    onComplete: activeOnComplete,
  });
}

export function stopSpeech(): void {
  runCounter += 1;
  clearTimers();
  activeUtterance = null;
  activeOnComplete = undefined;
  pausedByVisibilityOrOffline = false;
  releaseWakeLock();
  safeCancelSynthesis();

  activeId = null;
  activeRawText = '';
  activeChunks = [];
  activeChunkIndex = 0;
  activeStatus = 'idle';
  activeError = null;
  emitSnapshot();
}

if (isSpeechSupported()) {
  refreshCachedVoices();
}
