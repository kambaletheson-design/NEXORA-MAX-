import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { formatVideoDuration, isSafeHttpUrl } from '../../../shared/nexoraSocialEngine';

interface SocialVideoPlayerProps {
  src?: string;
  posterUrl?: string;
  durationSec?: number;
  caption?: string;
  onFirstPlay?: () => void;
  compact?: boolean;
}

export function SocialVideoPlayer({
  src,
  posterUrl,
  durationSec,
  caption,
  onFirstPlay,
  compact = false,
}: SocialVideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const firstPlayedRef = useRef(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [totalDuration, setTotalDuration] = useState(durationSec || 0);

  const safeSrc = isSafeHttpUrl(src) ? src!.trim() : '';
  const safePoster = !posterFailed && isSafeHttpUrl(posterUrl) ? posterUrl!.trim() : '';

  // Pause automatically when scrolled mostly off-screen to preserve mobile battery & bandwidth
  useEffect(() => {
    const el = containerRef.current;
    const video = videoRef.current;
    if (!el || !video) return;

    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting && !video.paused) {
            video.pause();
            setIsPlaying(false);
          }
        }
      },
      { threshold: 0.25 },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const togglePlay = async () => {
    const video = videoRef.current;
    if (!video || !safeSrc || hasError) return;

    if (video.paused) {
      try {
        await video.play();
        setIsPlaying(true);
        if (!firstPlayedRef.current) {
          firstPlayedRef.current = true;
          onFirstPlay?.();
        }
      } catch {
        setHasError(true);
        setIsPlaying(false);
      }
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const next = !isMuted;
    video.muted = next;
    setIsMuted(next);
  };

  if (!safeSrc || hasError) {
    return (
      <div
        className={`w-full rounded-xl bg-slate-900 border border-slate-800 flex flex-col items-center justify-center text-slate-400 p-6 text-center ${
          compact ? 'aspect-[9/16] max-h-[400px]' : 'aspect-[9/16] max-h-[500px]'
        }`}
      >
        <AlertCircle className="w-6 h-6 text-slate-500 mb-2" />
        <p className="text-xs font-medium text-slate-300">Video preview unavailable</p>
        {caption && <p className="text-[11px] text-slate-500 mt-1 line-clamp-2">{caption}</p>}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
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
          src={safeSrc}
          poster={safePoster || undefined}
          preload="metadata"
          playsInline
          muted={isMuted}
          loop
          onClick={() => void togglePlay()}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setTotalDuration(d);
          }}
          onTimeUpdate={(e) => setElapsedSec(e.currentTarget.currentTime)}
          onPause={() => setIsPlaying(false)}
          onPlay={() => setIsPlaying(true)}
          onError={() => {
            setHasError(true);
            setIsPlaying(false);
          }}
          className="w-full h-full object-cover cursor-pointer"
        />

        {/* Center Play Overlay when paused */}
        {!isPlaying && (
          <button
            type="button"
            onClick={() => void togglePlay()}
            aria-label="Play video"
            className="absolute inset-0 m-auto w-14 h-14 rounded-full bg-slate-950/75 hover:bg-slate-950/90 text-white border border-white/25 flex items-center justify-center transition-transform active:scale-95"
          >
            <Play className="w-6 h-6 fill-current ms-0.5" />
          </button>
        )}

        {/* Bottom Control Strip */}
        <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-slate-950/85 via-slate-950/40 to-transparent flex items-center justify-between gap-2">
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
  );
}
