import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mic, Send, Square, Trash2, AlertCircle } from 'lucide-react';
import { CHAT_ATTACHMENT_LIMITS } from '../../../shared/messagingEngine';

interface VoiceRecorderBarProps {
  onSendVoice: (file: { blob: Blob; fileName: string; mimeType: string; durationSec: number }) => Promise<void>;
  onCancel: () => void;
  disabled?: boolean;
}

function formatDuration(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function VoiceRecorderBar({ onSendVoice, onCancel, disabled }: VoiceRecorderBarProps) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<'initializing' | 'recording' | 'preview' | 'sending' | 'error'>(
    'initializing',
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [durationSec, setDurationSec] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedMime, setRecordedMime] = useState('audio/webm');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);

  const stopTracks = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
  };

  useEffect(() => {
    let active = true;

    async function startRecording() {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === 'undefined'
      ) {
        if (active) {
          setStatus('error');
          setErrorMsg(t('messages.voice.unsupported'));
        }
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!active) {
          for (const tr of stream.getTracks()) tr.stop();
          return;
        }
        streamRef.current = stream;

        const candidates = [
          'audio/webm;codecs=opus',
          'audio/webm',
          'audio/ogg;codecs=opus',
          'audio/mp4',
        ];
        const chosenMime = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
        const recorder = chosenMime
          ? new MediaRecorder(stream, { mimeType: chosenMime })
          : new MediaRecorder(stream);

        mediaRecorderRef.current = recorder;
        chunksRef.current = [];
        startTimeRef.current = Date.now();
        setRecordedMime(recorder.mimeType || chosenMime || 'audio/webm');

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            chunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = () => {
          stopTracks();
          if (!active) return;
          const mime = recorder.mimeType || chosenMime || 'audio/webm';
          const blob = new Blob(chunksRef.current, { type: mime });
          if (blob.size <= 0) {
            setStatus('error');
            setErrorMsg(t('messages.voice.emptyError'));
            return;
          }
          const finalSec = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
          setDurationSec(finalSec);
          setRecordedBlob(blob);
          setRecordedMime(mime);
          setPreviewUrl(URL.createObjectURL(blob));
          setStatus('preview');
        };

        recorder.start(250);
        setStatus('recording');

        timerRef.current = window.setInterval(() => {
          const elapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
          setDurationSec(elapsed);
          if (elapsed >= CHAT_ATTACHMENT_LIMITS.VOICE_MAX_DURATION_SEC) {
            if (recorder.state === 'recording') {
              recorder.stop();
            }
          }
        }, 500);
      } catch (err) {
        stopTracks();
        if (!active) return;
        setStatus('error');
        const msg = err instanceof Error && err.name === 'NotAllowedError'
          ? t('messages.voice.permissionDenied')
          : t('messages.voice.startFailed');
        setErrorMsg(msg);
      }
    }

    void startRecording();

    return () => {
      active = false;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      stopTracks();
    };
  }, [t]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleStopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleSend = async () => {
    if (!recordedBlob || status === 'sending') return;
    setStatus('sending');
    const cleanMime = recordedMime.split(';')[0].trim() || 'audio/webm';
    const ext = cleanMime.includes('ogg')
      ? 'ogg'
      : cleanMime.includes('mp4') || cleanMime.includes('m4a')
        ? 'm4a'
        : cleanMime.includes('mpeg')
          ? 'mp3'
          : 'webm';
    try {
      await onSendVoice({
        blob: recordedBlob,
        fileName: `voice_${Date.now()}.${ext}`,
        mimeType: cleanMime,
        durationSec,
      });
    } catch (err) {
      setStatus('error');
      setErrorMsg(err instanceof Error ? err.message : t('common.errorOccurred'));
    }
  };

  if (status === 'error') {
    return (
      <div className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
        <div className="flex items-center gap-2 min-w-0">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="truncate">{errorMsg}</span>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="px-3 min-h-[36px] rounded-lg border border-rose-300 dark:border-rose-800 font-semibold shrink-0 hover:bg-rose-100 dark:hover:bg-rose-900/50"
        >
          {t('common.close')}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-teal-50/75 dark:bg-teal-950/35 border border-teal-200 dark:border-teal-800">
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <button
          type="button"
          onClick={onCancel}
          disabled={status === 'sending'}
          aria-label={t('common.cancel')}
          className="w-11 h-11 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0 hover:bg-rose-50 dark:hover:bg-rose-950/40"
        >
          <Trash2 className="w-4 h-4" />
        </button>

        {status === 'recording' || status === 'initializing' ? (
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-pulse shrink-0" />
            <Mic className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
              {status === 'initializing' ? t('messages.voice.starting') : t('messages.voice.recording')}
            </span>
            <span className="font-mono-tabular text-xs font-bold text-rose-600 dark:text-rose-400 shrink-0">
              {formatDuration(durationSec)} / 05:00
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {previewUrl && (
              <audio
                controls
                src={previewUrl}
                className="h-9 w-full max-w-[220px] sm:max-w-xs min-w-0"
              />
            )}
            <span className="font-mono-tabular text-xs font-semibold text-slate-600 dark:text-slate-300 shrink-0">
              {formatDuration(durationSec)}
            </span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {status === 'recording' ? (
          <button
            type="button"
            onClick={handleStopRecording}
            className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-full bg-[#101B35] hover:bg-slate-800 text-white text-xs font-semibold"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>{t('messages.voice.stopBtn')}</span>
          </button>
        ) : status === 'preview' || status === 'sending' ? (
          <button
            type="button"
            disabled={disabled || status === 'sending' || !recordedBlob}
            onClick={() => void handleSend()}
            className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-full bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{status === 'sending' ? t('messages.sendingLabel') : t('messages.voice.sendBtn')}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
