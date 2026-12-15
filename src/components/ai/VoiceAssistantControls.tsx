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

interface SpeechRecognitionAlternativeLike { transcript: string; }
interface SpeechRecognitionResultLike { isFinal: boolean; 0: SpeechRecognitionAlternativeLike; }
interface SpeechRecognitionEventLike { resultIndex: number; results: ArrayLike<SpeechRecognitionResultLike>; }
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
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function resolveSpeechLocale(language?: string | null): string {
  const base = (language || 'en').trim().toLowerCase().split(/[-_]/)[0];
  return SPEECH_LANG_MAP[base] || 'en-US';
}

export function speakBusinessText(text: string, language?: string | null, onEnd?: () => void): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) return false;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.trim().slice(0, 1800));
    utterance.lang = resolveSpeechLocale(language);
    utterance.rate = 0.98;
    if (onEnd) {
      utterance.onend = onEnd;
      utterance.onerror = onEnd;
    }
    window.speechSynthesis.speak(utterance);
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
}: {
  language?: string | null;
  disabled?: boolean;
  onTranscript: (text: string, isFinal: boolean) => void;
  onStatusChange?: (status: { listening: boolean; unsupported?: boolean; error?: string | null }) => void;
}) {
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const supported = getSpeechRecognitionCtor() !== null;
  const baseLang = (language || 'en').trim().toLowerCase().split(/[-_]/)[0];

  useEffect(() => () => { try { recognitionRef.current?.stop(); } catch { /* ignore */ } }, []);

  const toggleListening = () => {
    if (disabled) return;
    if (!supported) {
      onStatusChange?.({
        listening: false,
        unsupported: true,
        error: baseLang === 'sw' ? 'Kivinjari hiki hakiauni sauti. Tafadhali andika swali lako.' : baseLang === 'fr' ? 'La dictée vocale n’est pas prise en charge sur ce navigateur.' : 'Voice input is not supported in this browser. Please type your question.',
      });
      return;
    }
    if (listening && recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch { /* ignore */ }
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = resolveSpeechLocale(language);
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onstart = () => { setListening(true); onStatusChange?.({ listening: true, error: null }); };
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
      const msg = code === 'not-allowed' || code === 'service-not-allowed'
        ? (baseLang === 'sw'
            ? 'Ruhusa ya kipaza sauti imekataliwa.'
            : baseLang === 'fr'
              ? 'Autorisation du microphone refusée. Veuillez l’activer dans les paramètres du navigateur.'
              : 'Microphone permission denied. Please enable it in browser settings.')
        : code === 'no-speech'
          ? (baseLang === 'sw'
              ? 'Hakuna sauti iliyosikika. Jaribu tena.'
              : baseLang === 'fr'
                ? 'Aucune voix détectée. Veuillez réessayer.'
                : 'No speech detected. Please try again.')
          : (baseLang === 'sw'
              ? 'Imeshindwa kusikiliza sauti. Jaribu tena au andika.'
              : baseLang === 'fr'
                ? 'Échec de la reconnaissance vocale. Réessayez ou saisissez votre question.'
                : 'Voice recognition failed. Please retry or type your question.');
      onStatusChange?.({ listening: false, error: msg });
    };
    rec.onend = () => { setListening(false); recognitionRef.current = null; onStatusChange?.({ listening: false, error: null }); };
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
    ? (baseLang === 'sw' ? 'Acha kusikiliza' : baseLang === 'fr' ? 'Arrêter l’écoute' : 'Stop listening')
    : (baseLang === 'sw' ? 'Uliza kwa sauti' : baseLang === 'fr' ? 'Demander par la voix' : 'Ask by voice');

  return (
    <button
      type="button"
      onClick={toggleListening}
      disabled={disabled}
      title={micLabel}
      aria-label={micLabel}
      className={`inline-flex items-center justify-center w-11 h-11 rounded-xl border transition-colors shrink-0 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40 ${
        listening
          ? 'bg-rose-600 border-rose-600 text-white animate-pulse motion-reduce:animate-none'
          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#079B87] hover:text-[#079B87]'
      }`}
    >
      {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
    </button>
  );
}

export function VoiceReadAloudToggle({ enabled, language, onToggle }: { enabled: boolean; language?: string | null; onToggle: () => void; }) {
  const baseLang = (language || 'en').trim().toLowerCase().split(/[-_]/)[0];
  const label = baseLang === 'sw' ? (enabled ? 'Sauti imewashwa' : 'Soma majibu kwa sauti') : baseLang === 'fr' ? (enabled ? 'Lecture auto activée' : 'Lire les réponses') : (enabled ? 'Voice replies ON' : 'Read replies aloud');
  return (
    <button
      type="button"
      onClick={() => { if (enabled) stopSpeakingBusinessText(); onToggle(); }}
      className={`inline-flex items-center justify-center gap-1.5 min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-[38px] px-2.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40 ${
        enabled ? 'bg-[#079B87]/10 dark:bg-teal-950/50 border-[#079B87]/50 text-[#079B87] dark:text-teal-300' : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
      }`}
      title={label}
      aria-label={label}
      aria-pressed={enabled}
    >
      {enabled ? <Volume2 className="w-4 h-4 shrink-0" /> : <VolumeX className="w-4 h-4 shrink-0" />}
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}
