import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getSpeechBaseLanguage, resolveSpeechLocale } from '../../../shared/aiSpeechEngine';
import {
  getSpeechSnapshot,
  pauseSpeech,
  replaySpeech,
  resumeSpeech,
  startSpeech,
  stopSpeech,
  subscribeSpeechState,
  type SpeechSnapshot,
} from '../../lib/aiSpeechController';

export {
  getSpeechSnapshot,
  pauseSpeech,
  replaySpeech,
  resolveSpeechLocale,
  resumeSpeech,
  subscribeSpeechState,
  type SpeechSnapshot,
};

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionInstanceLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function useSpeechPlayback(): SpeechSnapshot {
  return useSyncExternalStore(subscribeSpeechState, getSpeechSnapshot, getSpeechSnapshot);
}

export function speakBusinessText(
  text: string,
  language?: string | null,
  onEnd?: () => void,
  options?: { id?: string },
): boolean {
  const id = options?.id || `speech_${Date.now()}`;
  return startSpeech({
    id,
    text,
    language: language || 'sw',
    onComplete: onEnd,
  });
}

export function stopSpeakingBusinessText(): void {
  stopSpeech();
}

function getPlaybackLabels(language?: string | null) {
  const base = getSpeechBaseLanguage(language);
  if (base === 'sw') {
    return {
      play: 'Cheza',
      pause: 'Sitisha',
      resume: 'Endelea',
      stop: 'Simamisha',
      replay: 'Cheza tena',
      preparing: 'Inaandaa sauti…',
      reading: 'Inasoma',
      paused: 'Imesitishwa',
      completed: 'Imekamilika',
      error: 'Hitilafu ya sauti',
      progress: 'Maendeleo ya usomaji',
    };
  }
  if (base === 'fr') {
    return {
      play: 'Lire',
      pause: 'Pause',
      resume: 'Reprendre',
      stop: 'Arrêter',
      replay: 'Réécouter',
      preparing: 'Préparation…',
      reading: 'Lecture',
      paused: 'En pause',
      completed: 'Terminé',
      error: 'Erreur audio',
      progress: 'Progression de la lecture',
    };
  }
  return {
    play: 'Play',
    pause: 'Pause',
    resume: 'Resume',
    stop: 'Stop',
    replay: 'Replay',
    preparing: 'Preparing…',
    reading: 'Reading',
    paused: 'Paused',
    completed: 'Completed',
    error: 'Audio error',
    progress: 'Reading progress',
  };
}

export function SpeechPlaybackBar({
  speech,
  language,
  onPlayFromStart,
  variant = 'default',
  compact = false,
}: {
  speech: SpeechSnapshot;
  language?: string | null;
  onPlayFromStart?: () => void;
  variant?: 'default' | 'dark';
  compact?: boolean;
}) {
  const labels = getPlaybackLabels(language || speech.language);
  const isDark = variant === 'dark';
  const isActiveRun = speech.status === 'playing' || speech.status === 'loading';
  const isPaused = speech.status === 'paused';
  const isError = speech.status === 'error';
  const isCompleted = speech.status === 'completed';

  const currentDisplayChunk =
    speech.totalChunks <= 0
      ? 0
      : isCompleted
        ? speech.totalChunks
        : Math.min(speech.totalChunks, speech.chunkIndex + 1);

  const statusText =
    speech.status === 'loading'
      ? labels.preparing
      : speech.status === 'playing'
        ? labels.reading
        : isPaused
          ? labels.paused
          : isCompleted
            ? labels.completed
            : isError
              ? labels.error
              : labels.play;

  const containerClass = isDark
    ? 'rounded-xl bg-white/10 border border-white/15 px-3 py-2 text-white'
    : 'rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700/80 px-2.5 py-2 text-slate-700 dark:text-slate-200';

  const primaryBtnClass = isDark
    ? 'bg-[#079B87] hover:bg-[#068271] text-white'
    : 'bg-[#079B87] hover:bg-[#068271] text-white';

  const secondaryBtnClass = isDark
    ? 'bg-white/10 hover:bg-white/20 text-white border border-white/15'
    : 'bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700';

  const trackClass = isDark
    ? 'bg-white/20'
    : 'bg-slate-200 dark:bg-slate-700';

  const metaClass = isDark
    ? 'text-slate-200/90'
    : 'text-slate-500 dark:text-slate-400';

  const btnHeight = compact ? 'min-h-[30px] px-2 text-[11px]' : 'min-h-[34px] px-2.5 text-xs';

  const handleReplay = () => {
    if (!replaySpeech() && onPlayFromStart) {
      onPlayFromStart();
    }
  };

  return (
    <div className={`${containerClass} space-y-1.5`} role="region" aria-label={labels.progress}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {isActiveRun ? (
            <button
              type="button"
              onClick={() => pauseSpeech()}
              aria-label={labels.pause}
              className={`inline-flex items-center gap-1 ${btnHeight} rounded-lg font-semibold transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40 ${primaryBtnClass}`}
            >
              {speech.status === 'loading' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Pause className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{labels.pause}</span>
            </button>
          ) : isPaused || isError ? (
            <button
              type="button"
              onClick={() => {
                if (!resumeSpeech() && onPlayFromStart) {
                  onPlayFromStart();
                }
              }}
              aria-label={labels.resume}
              className={`inline-flex items-center gap-1 ${btnHeight} rounded-lg font-semibold transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40 ${primaryBtnClass}`}
            >
              <Play className="w-3.5 h-3.5 fill-current shrink-0" />
              <span>{labels.resume}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleReplay}
              aria-label={labels.play}
              className={`inline-flex items-center gap-1 ${btnHeight} rounded-lg font-semibold transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40 ${primaryBtnClass}`}
            >
              <Play className="w-3.5 h-3.5 fill-current shrink-0" />
              <span>{labels.play}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleReplay}
            aria-label={labels.replay}
            title={labels.replay}
            className={`inline-flex items-center gap-1 ${btnHeight} rounded-lg font-medium transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40 ${secondaryBtnClass}`}
          >
            <RotateCcw className="w-3 h-3 shrink-0" />
            <span>{labels.replay}</span>
          </button>

          <button
            type="button"
            onClick={() => stopSpeakingBusinessText()}
            aria-label={labels.stop}
            title={labels.stop}
            className={`inline-flex items-center gap-1 ${btnHeight} rounded-lg font-medium transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40 ${secondaryBtnClass}`}
          >
            <Square className="w-3 h-3 fill-current shrink-0" />
            <span>{labels.stop}</span>
          </button>
        </div>

        <div className={`inline-flex items-center gap-1.5 text-[11px] font-medium tabular-nums ${metaClass}`}>
          <span>{statusText}</span>
          {speech.totalChunks > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                {currentDisplayChunk}/{speech.totalChunks}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-[#079B87] dark:text-teal-300">
                {speech.progressPercent}%
              </span>
            </>
          )}
        </div>
      </div>

      <div
        className={`h-1.5 w-full rounded-full overflow-hidden ${trackClass}`}
        role="progressbar"
        aria-label={labels.progress}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={speech.progressPercent}
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            isError ? 'bg-amber-500' : 'bg-[#079B87]'
          }`}
          style={{ width: `${speech.progressPercent}%` }}
        />
      </div>

      {speech.errorMessage && (
        <p
          className={`text-[11px] leading-snug ${
            isDark ? 'text-amber-200' : 'text-amber-700 dark:text-amber-300'
          }`}
        >
          {speech.errorMessage}
        </p>
      )}
    </div>
  );
}

export function VoiceMicButton({
  language,
  disabled = false,
  onTranscript,
  onStatusChange,
  compact = false,
}: {
  language?: string | null;
  disabled?: boolean;
  onTranscript: (text: string, isFinal: boolean) => void;
  onStatusChange?: (status: {
    listening: boolean;
    unsupported?: boolean;
    error?: string | null;
  }) => void;
  compact?: boolean;
}) {
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const supported = getSpeechRecognitionCtor() !== null;
  const baseLang = (language || 'sw').trim().toLowerCase().split(/[-_]/)[0];

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore stop errors on unmount
      }
    };
  }, []);

  const toggleListening = () => {
    if (disabled) return;
    if (!supported) {
      onStatusChange?.({
        listening: false,
        unsupported: true,
        error:
          baseLang === 'sw'
            ? 'Kivinjari hiki hakiauni sauti. Tafadhali andika swali lako.'
            : baseLang === 'fr'
              ? 'La dictée vocale n’est pas prise en charge sur ce navigateur.'
              : 'Voice input is not supported in this browser. Please type your question.',
      });
      return;
    }
    if (listening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore
      }
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    stopSpeakingBusinessText();
    const rec = new Ctor();
    rec.lang = resolveSpeechLocale(language || 'sw');
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onstart = () => {
      setListening(true);
      onStatusChange?.({ listening: true, error: null });
    };
    rec.onresult = (event) => {
      let finalChunk = '';
      let interimChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const transcript = result?.[0]?.transcript || '';
        if (result?.isFinal) finalChunk += transcript;
        else interimChunk += transcript;
      }
      if (finalChunk.trim()) onTranscript(finalChunk.trim(), true);
      else if (interimChunk.trim()) onTranscript(interimChunk.trim(), false);
    };
    rec.onerror = (ev) => {
      setListening(false);
      const code = String(ev?.error || '');
      const msg =
        code === 'not-allowed' || code === 'service-not-allowed'
          ? baseLang === 'sw'
            ? 'Ruhusa ya kipaza sauti imekataliwa. Washa ruhusa ya mic kwenye mipangilio ya Chrome.'
            : baseLang === 'fr'
              ? 'Autorisation du microphone refusée. Veuillez l’activer dans les paramètres du navigateur.'
              : 'Microphone permission denied. Please enable it in browser settings.'
          : code === 'no-speech'
            ? baseLang === 'sw'
              ? 'Hakuna sauti iliyosikika. Jaribu tena.'
              : baseLang === 'fr'
                ? 'Aucune voix détectée. Veuillez réessayer.'
                : 'No speech detected. Please try again.'
            : baseLang === 'sw'
              ? 'Imeshindwa kusikiliza sauti. Jaribu tena au andika.'
              : baseLang === 'fr'
                ? 'Échec de la reconnaissance vocale. Réessayez ou saisissez votre question.'
                : 'Voice recognition failed. Please retry or type your question.';
      onStatusChange?.({ listening: false, error: msg });
    };
    rec.onend = () => {
      setListening(false);
      recognitionRef.current = null;
      onStatusChange?.({ listening: false, error: null });
    };
    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      setListening(false);
      onStatusChange?.({
        listening: false,
        error:
          baseLang === 'sw'
            ? 'Imeshindwa kuwasha kipaza sauti.'
            : baseLang === 'fr'
              ? 'Impossible de démarrer le microphone.'
              : 'Unable to start microphone.',
      });
    }
  };

  const micLabel = listening
    ? baseLang === 'sw'
      ? 'Acha kusikiliza'
      : baseLang === 'fr'
        ? 'Arrêter l’écoute'
        : 'Stop listening'
    : baseLang === 'sw'
      ? 'Uliza kwa sauti'
      : baseLang === 'fr'
        ? 'Demander par la voix'
        : 'Ask by voice';

  return (
    <button
      type="button"
      onClick={toggleListening}
      disabled={disabled}
      title={micLabel}
      aria-label={micLabel}
      className={`inline-flex items-center justify-center ${
        compact ? 'w-10 h-10 rounded-full' : 'w-11 h-11 rounded-xl'
      } border transition-colors shrink-0 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40 ${
        listening
          ? 'bg-rose-600 border-rose-600 text-white animate-pulse motion-reduce:animate-none'
          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#079B87] hover:text-[#079B87]'
      }`}
    >
      {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
    </button>
  );
}

export function VoiceReadAloudToggle({
  enabled,
  language,
  onToggle,
  alwaysShowLabel = false,
}: {
  enabled: boolean;
  language?: string | null;
  onToggle: () => void;
  alwaysShowLabel?: boolean;
}) {
  const baseLang = (language || 'sw').trim().toLowerCase().split(/[-_]/)[0];
  const prefix = baseLang === 'sw' ? 'Sauti' : baseLang === 'fr' ? 'Voix' : 'Voice';
  const label = `${prefix}: ${enabled ? 'ON' : 'OFF'}`;
  return (
    <button
      type="button"
      onClick={() => {
        if (enabled) stopSpeakingBusinessText();
        onToggle();
      }}
      className={`inline-flex items-center justify-center gap-1.5 min-h-[36px] px-2.5 rounded-lg border text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40 ${
        enabled
          ? 'bg-[#079B87]/12 dark:bg-teal-950/60 border-[#079B87]/50 text-[#079B87] dark:text-teal-300'
          : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
      }`}
      title={label}
      aria-label={label}
      aria-pressed={enabled}
    >
      {enabled ? <Volume2 className="w-3.5 h-3.5 shrink-0" /> : <VolumeX className="w-3.5 h-3.5 shrink-0" />}
      <span className={alwaysShowLabel ? 'inline' : 'hidden sm:inline'}>{label}</span>
    </button>
  );
}
