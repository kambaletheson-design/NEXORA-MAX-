import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Loader2, X } from 'lucide-react';
import { VoiceMicButton } from './VoiceAssistantControls';

interface AiChatComposerProps {
  value: string;
  onChange: (next: string) => void;
  onSend: () => void;
  language: string;
  placeholder: string;
  sendLabel: string;
  disabled?: boolean;
  voiceNotice: string | null;
  onDismissVoiceNotice: () => void;
  onVoiceError: (msg: string) => void;
  onFocusScroll?: () => void;
  onVoiceFinalSend?: (spokenText: string) => void;
}

export function AiChatComposer({
  value,
  onChange,
  onSend,
  language,
  placeholder,
  sendLabel,
  disabled = false,
  voiceNotice,
  onDismissVoiceNotice,
  onVoiceError,
  onFocusScroll,
  onVoiceFinalSend,
}: AiChatComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [interimText, setInterimText] = useState('');
  const [keyboardOffsetPx, setKeyboardOffsetPx] = useState(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  // Auto-grow multiline textarea smoothly up to 144px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(el.scrollHeight, 144);
    el.style.height = `${Math.max(40, nextHeight)}px`;
  }, [value]);

  // Keep composer visible directly above Android/iOS soft keyboard using visualViewport
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;

    const handleViewport = () => {
      const gap = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      const isKbOpen = gap > 110;
      setKeyboardOpen(isKbOpen);
      setKeyboardOffsetPx(isKbOpen ? gap : 0);
      if (isKbOpen) {
        onFocusScroll?.();
      }
    };

    handleViewport();
    vv.addEventListener('resize', handleViewport);
    vv.addEventListener('scroll', handleViewport);
    return () => {
      vv.removeEventListener('resize', handleViewport);
      vv.removeEventListener('scroll', handleViewport);
    };
  }, [onFocusScroll]);

  const canSend = !disabled && value.trim().length > 0;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      // Preserve desktop Enter-to-send; avoid hijacking IME composition
      if (e.nativeEvent.isComposing) return;
      const isCoarsePointer =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
      if (isCoarsePointer) return;
      e.preventDefault();
      if (canSend) onSend();
    }
  };

  // On mobile (< lg): bottom nav is hidden on active chat threads, so the composer
  // docks cleanly to bottom: 0 with safe-area padding, or lifts directly above
  // the soft keyboard on browsers using overlays-content / iOS visualViewport.
  const mobileBottomStyle = keyboardOpen
    ? { bottom: `${keyboardOffsetPx}px`, paddingBottom: '0.625rem' }
    : { bottom: '0px', paddingBottom: 'max(0.625rem, env(safe-area-inset-bottom, 0px))' };

  return (
    <div
      style={mobileBottomStyle}
      className="fixed inset-x-0 z-30 lg:static lg:bottom-auto lg:inset-x-auto lg:!pb-3 bg-white/95 dark:bg-slate-900/95 lg:bg-white lg:dark:bg-slate-900 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 px-3 pt-2.5 sm:px-4 sm:pt-3"
    >
      <div className="max-w-3xl mx-auto space-y-2">
        {voiceNotice && (
          <div
            role="status"
            className="px-3 py-2 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-100 flex items-center justify-between gap-2"
          >
            <span className="min-w-0 flex-1 leading-snug">{voiceNotice}</span>
            <button
              type="button"
              onClick={onDismissVoiceNotice}
              aria-label="Dismiss notice"
              className="p-1 rounded-md text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {interimText && (
          <div className="px-3 py-1.5 rounded-lg bg-[#079B87]/10 text-[#079B87] dark:text-teal-300 text-xs truncate">
            {interimText}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canSend) onSend();
          }}
          className="flex items-end gap-2 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-950 p-1.5 focus-within:border-[#079B87] focus-within:ring-2 focus-within:ring-[#079B87]/20 transition-all"
        >
          <VoiceMicButton
            language={language}
            disabled={disabled}
            onTranscript={(spoken, isFinal) => {
              onDismissVoiceNotice();
              if (isFinal && spoken.trim()) {
                setInterimText('');
                const combined = value.trim() ? `${value.trim()} ${spoken.trim()}` : spoken.trim();
                if (onVoiceFinalSend) {
                  onChange('');
                  onVoiceFinalSend(combined);
                } else {
                  onChange(combined);
                  textareaRef.current?.focus();
                }
              } else {
                setInterimText(spoken);
              }
            }}
            onStatusChange={(status) => {
              if (!status.listening) setInterimText('');
              if (status.error) onVoiceError(status.error);
            }}
          />

          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={() => {
              setTimeout(() => onFocusScroll?.(), 180);
            }}
            maxLength={1500}
            placeholder={placeholder}
            aria-label={placeholder}
            enterKeyHint="send"
            className="flex-1 min-w-0 resize-none bg-transparent px-2 py-2.5 text-[14px] sm:text-[15px] leading-[1.45] text-[#101B35] dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none max-h-36 overflow-y-auto"
          />

          <button
            type="submit"
            disabled={!canSend}
            aria-label={sendLabel}
            title={sendLabel}
            className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-[#101B35] hover:bg-[#1a2b52] dark:bg-[#079B87] dark:hover:bg-[#068271] text-white transition-colors disabled:opacity-35 disabled:cursor-not-allowed shrink-0"
          >
            {disabled ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ArrowUp className="w-5 h-5" />
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
