import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatVideoDuration, isSafeHttpUrl } from '../../../shared/nexoraSocialEngine';
import { isLowBandwidthConnection } from '../../lib/videoCompressor';

interface SocialVideoPlayerProps {
  src?: string;
  posterUrl?: string;
  durationSec?: number;
  caption?: string;
  onFirstPlay?: () => void;
  compact?: boolean;
}

const SINGLE_PLAYER_EVENT = 'nexora:social-video-play';

export function SocialVideoPlayer({
  src,
  posterUrl,
  durationSec,
  caption,
  onFirstPlay,
  compact = false,
}: SocialVideoPlayerProps) {
  const playerId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const firstPlayedRef = useRef(false);

  const lowBandwidth = useMemo(() => isLowBandwidthConnection(), []);

  // Defer attaching video `src` until near-viewport (or on tap when on slow/Save-Data connection)
  const [shouldAttachSrc, setShouldAttachSrc] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [totalDuration, setTotalDuration] = useState(durationSec || 0);

  const safeSrc = isSafeHttpUrl(src) ? src!.trim() : '';
  const safePoster = !posterFailed && isSafeHttpUrl(posterUrl) ? posterUrl!.trim() : '';

  // Lazy load near viewport on normal connections, and pause automatically when scrolled out
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      if (!lowBandwidth) setShouldAttachSrc(true);
      return;
    }

    const loadObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && !lowBandwidth) {
            setShouldAttachSrc(true);
          }
        }
      },
      { rootMargin: '250px 0px', threshold: 0.01 },
    );

    const visibilityObserver = new IntersectionObserver(
      (entries) => {
        const video = videoRef.current;
        for (const entry of entries) {
          if (!entry.isIntersecting && video && !video.paused) {
            video.pause();
            setIsPlaying(false);
          }
        }
      },
      { threshold: 0.25 },
    );

    loadObserver.observe(el);
    visibilityObserver.observe(el);
    return () => {
      loadObserver.disconnect();
      visibilityObserver.disconnect();
    };
  }, [lowBandwidth]);

  // Coordinate single active video playback across the feed
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOtherPlay = (e: Event) => {
      const detail = (e as CustomEvent<{ playerId?: string }>).detail;
      const video = videoRef.current;
      if (detail?.playerId && detail.playerId !== playerId && video && !video.paused) {
        video.pause();
        setIsPlaying(false);
      }
    };
    window.addEventListener(SINGLE_PLAYER_EVENT, handleOtherPlay);
    return () => window.removeEventListener(SINGLE_PLAYER_EVENT, handleOtherPlay);
  }, [playerId]);

  const togglePlay = async () => {
    const video = videoRef.current;
    if (!video || !safeSrc || hasError) return;

    if (!shouldAttachSrc) {
      setShouldAttachSrc(true);
      // Ensure src attribute is bound cleanly on this tick before calling play()
      video.src = safeSrc;
      video.load();
    }

    if (video.paused) {
      try {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent(SINGLE_PLAYER_EVENT, { detail: { playerId } }),
          );
        }
        setIsBuffering(true);
        await video.play();
        setIsPlaying(true);
        setIsBuffering(false);
        if (!firstPlayedRef.current) {
          firstPlayedRef.current = true;
          onFirstPlay?.();
        }
      } catch {
        setIsBuffering(false);
        setHasError(true);
        setIsPlaying(false);
      }
    } else {
      video.pause();
      setIsPlaying(false);
      setIsBuffering(false);
    }
  };

  const handleRetry = () => {
    setHasError(false);
    setIsBuffering(false);
    setShouldAttachSrc(true);
    const video = videoRef.current;
    if (video && safeSrc) {
      video.src = safeSrc;
      video.load();
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const next = !isMuted;
    video.muted = next;
    setIsMuted(next);
  };

  const handleSeek = (nextSec: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(nextSec)) return;
    video.currentTime = nextSec;
    setElapsedSec(nextSec);
  };

  if (!safeSrc || hasError) {
    return (
      <div
        className={`w-full rounded-xl bg-slate-900 border border-slate-800 flex flex-col items-center justify-center text-slate-400 p-6 text-center ${
          compact ? 'aspect-[9/16] max-h-[400px]' : 'aspect-[9/16] max-h-[500px]'
        }`}
      >
        <AlertCircle className="w-6 h-6 text-slate-500 mb-2" />
        <p className="text-xs font-medium text-slate-300">
          {hasError ? 'Video playback interrupted' : 'Video preview unavailable'}
        </p>
        {caption && <p className="text-[11px] text-slate-500 mt-1 line-clamp-2">{caption}</p>}
        {safeSrc && hasError && (
          <button
            type="button"
            onClick={handleRetry}
            className="mt-3 inline-flex items-center gap-1.5 px-3.5 min-h-[36px] rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry Video</span>
          </button>
        )}
      </div>
    );
  }

  const progressPct = totalDuration > 0 ? Math.min(100, Math.round((elapsedSec / totalDuration) * 100)) : 0;

  return (
    <div
      ref={containerRef}
      data-nexora-video-player="true"
      className="w-full rounded-xl bg-slate-950 border border-slate-200 dark:border-slate-800 overflow-hidden flex items-center justify-center relative select-none"
    >
      <div
        className={`relative w-full mx-auto bg-slate-950 flex items-center justify-center ${
          compact ? 'max-w-[280px] aspect-[9/16]' : 'max-w-[320px] aspect-[9/16] max-h-[520px]'
        }`}
      >
        {!isPlaying && safePoster && elapsedSec === 0 && (
          <img
            src={safePoster}
            alt={caption || 'Business video preview'}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setPosterFailed(true)}
            className="absolute inset-0 w-full h-full object-cover pointer-events-none"
          />
        )}

        <video
          ref={videoRef}
          src={shouldAttachSrc ? safeSrc : undefined}
          poster={safePoster || undefined}
          preload={lowBandwidth ? 'none' : 'metadata'}
          playsInline
          muted={isMuted}
          loop
          onClick={() => void togglePlay()}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setTotalDuration(d);
          }}
          onWaiting={() => setIsBuffering(true)}
          onCanPlay={() => setIsBuffering(false)}
          onPlaying={() => {
            setIsBuffering(false);
            setIsPlaying(true);
          }}
          onTimeUpdate={(e) => setElapsedSec(e.currentTarget.currentTime)}
          onPause={() => {
            setIsPlaying(false);
            setIsBuffering(false);
          }}
          onPlay={() => setIsPlaying(true)}
          onError={() => {
            if (shouldAttachSrc) {
              setIsBuffering(false);
              setHasError(true);
              setIsPlaying(false);
            }
          }}
          className="w-full h-full object-cover cursor-pointer"
        />

        {/* Center Play / Buffering Overlay */}
        {isBuffering ? (
          <div className="absolute inset-0 m-auto w-14 h-14 rounded-full bg-slate-950/75 text-white border border-white/25 flex items-center justify-center pointer-events-none">
            <Loader2 className="w-6 h-6 animate-spin" />
          </div>
        ) : (
          !isPlaying && (
            <button
              type="button"
              onClick={() => void togglePlay()}
              aria-label="Play video"
              className="absolute inset-0 m-auto w-14 h-14 rounded-full bg-slate-950/75 hover:bg-slate-950/90 text-white border border-white/25 flex items-center justify-center transition-transform active:scale-95"
            >
              <Play className="w-6 h-6 fill-current ms-0.5" />
            </button>
          )
        )}

        {/* Bottom Control Strip */}
        <div className="absolute inset-x-0 bottom-0 p-2.5 pt-4 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-transparent space-y-1.5">
          {totalDuration > 0 && shouldAttachSrc && (
            <input
              type="range"
              min={0}
              max={totalDuration}
              step={0.1}
              value={Math.min(elapsedSec, totalDuration)}
              aria-label="Seek video timeline"
              onChange={(e) => handleSeek(Number(e.target.value))}
              className="w-full h-1 accent-teal-500 cursor-pointer block"
              style={{
                background: `linear-gradient(to right, #14b8a6 ${progressPct}%, rgba(255,255,255,0.25) ${progressPct}%)`,
              }}
            />
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void togglePlay()}
                aria-label={isPlaying ? 'Pause video' : 'Play video'}
                className="w-10 h-10 rounded-lg bg-slate-900/75 hover:bg-slate-900 text-white flex items-center justify-center transition-colors"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>

              <span className="text-[11px] font-mono-tabular text-white/90 px-1.5">
                {elapsedSec > 0
                  ? `${formatVideoDuration(elapsedSec)} / ${formatVideoDuration(totalDuration)}`
                  : formatVideoDuration(totalDuration)}
              </span>
            </div>

            <button
              type="button"
              onClick={toggleMute}
              aria-label={isMuted ? 'Unmute video' : 'Mute video'}
              className="w-10 h-10 rounded-lg bg-slate-900/75 hover:bg-slate-900 text-white flex items-center justify-center transition-colors"
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
