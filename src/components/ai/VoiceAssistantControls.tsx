import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Volume2, VolumeX } from 'lucide-react';

const SPEECH_LANG_MAP: Record<string, string> = {
  en: 'en-US',
  sw: 'sw-TZ',
  fr: 'fr-FR',
  ar: 'ar-SA',
  es: 'es-ES',
  pt: 'pt-BR',
  de: 'de-DE',
  zh: 'zh-CN',
  ja: 'ja-JP',
  hi: 'hi-IN',
  it: 'it-IT',
  ru: 'ru-RU',
  tr: 'tr-TR',
  id: 'id-ID',
  ko: 'ko-KR',
};

const FEMALE_VOICE_HINTS = [
  'female',
  'woman',
  'amani',
  'zuri',
  'rehema',
  'neema',
  'zawadi',
  'salma',
  'halima',
  'fatuma',
  'subira',
  'rafiki',
  'sw-ke-zuri',
  'sw-tz-rehema',
  'google kiswahili',
  'samantha',
  'aria',
  'jenny',
  'zira',
];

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

let cachedVoices: SpeechSynthesisVoice[] = [];
let voiceListenerBound = false;

function refreshCachedVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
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

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  refreshCachedVoices();
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function resolveSpeechLocale(language?: string | null): string {
  const base = (language || 'sw').trim().toLowerCase().split(/[-_]/)[0];
  return SPEECH_LANG_MAP[base] || 'sw-TZ';
}

function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/\[\[VISUAL_QUERY:[^\]]*\]\]/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\|?[\s:-]+\|[\s|:-]*$/gm, ' ')
    .replace(/[|*_~>#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pickPreferredVoice(locale: string): SpeechSynthesisVoice | null {
  const voices = refreshCachedVoices();
  if (voices.length === 0) return null;

  const base = locale.split('-')[0].toLowerCase();
  const localeLower = locale.toLowerCase();

  const matchesFemaleHint = (voice: SpeechSynthesisVoice): boolean => {
    const haystack = `${voice.name} ${voice.voiceURI}`.toLowerCase();
    return FEMALE_VOICE_HINTS.some((hint) => haystack.includes(hint));
  };

  // Prefer Swahili female voice first when speaking Swahili
  const exactLocaleVoices = voices.filter((v) => v.lang.toLowerCase().replace('_', '-') === localeLower);
  const exactFemale = exactLocaleVoices.find(matchesFemaleHint);
  if (exactFemale) return exactFemale;

  const baseVoices = voices.filter((v) => v.lang.toLowerCase().startsWith(base));
  const baseFemale = baseVoices.find(matchesFemaleHint);
  if (baseFemale) return baseFemale;

  if (exactLocaleVoices.length > 0) return exactLocaleVoices[0];
  if (baseVoices.length > 0) return baseVoices[0];

  // Android Chrome fallback: try sw-KE / sw-TZ / any sw voice
  if (base === 'sw') {
    const anySw = voices.find((v) => /kiswahili|swahili/i.test(`${v.name} ${v.lang}`));
    if (anySw) return anySw;
  }

  return voices.find((v) => v.default) || voices[0] || null;
}

export function speakBusinessText(
  text: string,
  language?: string | null,
  onEnd?: () => void,
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  const cleanText = stripMarkdownForSpeech(text).slice(0, 1800);
  if (!cleanText) return false;

  try {
    window.speechSynthesis.cancel();
    // Android Chrome sometimes pauses synthesis when idle
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }

    const locale = resolveSpeechLocale(language);
    const speakNow = () => {
      const utterance = new SpeechSynthesisUtterance(cleanText);
      utterance.lang = locale;
      utterance.rate = locale.startsWith('sw') ? 0.96 : 0.98;
      utterance.pitch = 1.04;
      const voice = pickPreferredVoice(locale);
      if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang || locale;
      }
      if (onEnd) {
        utterance.onend = onEnd;
        utterance.onerror = onEnd;
      }
      window.speechSynthesis.speak(utterance);
    };

    const voices = refreshCachedVoices();
    if (voices.length === 0) {
      // Briefly wait for Android Chrome to populate voices, then speak immediately
      let spoken = false;
      const once = () => {
        if (spoken) return;
        spoken = true;
        refreshCachedVoices();
        speakNow();
      };
      window.speechSynthesis.onvoiceschanged = once;
      window.setTimeout(once, 220);
    } else {
      speakNow();
    }
    return true;
  } catch {
    return false;
  }
}

export function stopSpeakingBusinessText(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore synthesis cancel errors
  }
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
