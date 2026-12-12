import {
  decideVideoCompressionStrategy,
  normalizeVideoMimeType,
  SOCIAL_MAX_VIDEO_BYTES,
  type VideoCompressionDecision,
} from '../../shared/nexoraSocialEngine';

export interface VideoCompressionOptions {
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
  lowBandwidth?: boolean;
}

export interface VideoCompressionResult {
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
  originalBytes: number;
  compressed: boolean;
  width: number;
  height: number;
  decision: VideoCompressionDecision;
}

export function isLowBandwidthConnection(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  const conn = nav.connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  return conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g' || conn.effectiveType === '3g';
}

export function selectBestRecorderMimeType(): string | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return null;
  }
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // Ignore probe error
    }
  }
  return null;
}

function toBaseStorageVideoMime(mimeType: string): string {
  const base = mimeType.split(';')[0].trim().toLowerCase();
  if (base === 'video/mp4' || base === 'video/webm') return base;
  return 'video/webm';
}

/**
 * Compresses video in-browser only when resolution, bitrate, size, or container requires it.
 * Never degrades already-optimized short videos. Yields between frames so the UI stays responsive.
 */
export async function compressVideoIfNeeded(
  file: File,
  meta: { durationSec: number; width: number; height: number },
  options: VideoCompressionOptions = {},
): Promise<VideoCompressionResult> {
  const normalizedMime = normalizeVideoMimeType(file.name, file.type) || 'video/mp4';
  const lowBandwidth = options.lowBandwidth ?? isLowBandwidthConnection();

  const decision = decideVideoCompressionStrategy({
    sizeBytes: file.size,
    width: meta.width,
    height: meta.height,
    durationSec: meta.durationSec,
    mimeType: normalizedMime,
    lowBandwidth,
  });

  if (!decision.shouldCompress) {
    options.onProgress?.(100);
    return {
      blob: file,
      mimeType: normalizedMime,
      sizeBytes: file.size,
      originalBytes: file.size,
      compressed: false,
      width: meta.width,
      height: meta.height,
      decision,
    };
  }

  const recorderMime = selectBestRecorderMimeType();
  if (
    typeof document === 'undefined' ||
    !recorderMime ||
    typeof HTMLCanvasElement === 'undefined'
  ) {
    if (file.size <= SOCIAL_MAX_VIDEO_BYTES) {
      return {
        blob: file,
        mimeType: normalizedMime,
        sizeBytes: file.size,
        originalBytes: file.size,
        compressed: false,
        width: meta.width,
        height: meta.height,
        decision,
      };
    }
    throw new Error(
      `This video (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds 25 MB and your browser does not support automatic video compression. Please trim or compress it to under 25 MB.`,
    );
  }

  if (options.signal?.aborted) {
    throw new DOMException('Video optimization cancelled', 'AbortError');
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  let audioCtx: AudioContext | null = null;
  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
        video.onloadeddata = null;
        video.oncanplay = null;
        video.onerror = null;
        resolve();
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        video.onloadeddata = null;
        video.oncanplay = null;
        video.onerror = null;
        reject(new DOMException('Video optimization cancelled', 'AbortError'));
      };
      if (options.signal) {
        if (options.signal.aborted) return onAbort();
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
      const timer = window.setTimeout(
        () => {
          if (settled) return;
          settled = true;
          video.onloadeddata = null;
          video.oncanplay = null;
          video.onerror = null;
          reject(new Error('Video decoding timed out during optimization.'));
        },
        15000,
      );
      video.onloadeddata = done;
      video.oncanplay = done;
      video.onerror = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
        video.onloadeddata = null;
        video.oncanplay = null;
        video.onerror = null;
        reject(new Error('Unable to decode video for optimization.'));
      };
      try {
        video.load();
      } catch {
        // Ignore eager load error
      }
    });

    const canvas = document.createElement('canvas');
    canvas.width = decision.targetWidth;
    canvas.height = decision.targetHeight;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx || typeof canvas.captureStream !== 'function') {
      if (file.size <= SOCIAL_MAX_VIDEO_BYTES) {
        return {
          blob: file,
          mimeType: normalizedMime,
          sizeBytes: file.size,
          originalBytes: file.size,
          compressed: false,
          width: meta.width,
          height: meta.height,
          decision,
        };
      }
      throw new Error('Video canvas encoding is unavailable on this browser.');
    }

    const canvasStream = canvas.captureStream(decision.targetFps);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    // Preserve audio cleanly without playing loud audio out of device speakers during optimization
    try {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtxCtor) {
        audioCtx = new AudioCtxCtor();
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume().catch(() => undefined);
        }
        const source = audioCtx.createMediaElementSource(video);
        const dest = audioCtx.createMediaStreamDestination();
        source.connect(dest);
        for (const audioTrack of dest.stream.getAudioTracks()) {
          tracks.push(audioTrack);
        }
      } else {
        video.muted = true;
      }
    } catch {
      video.muted = true;
    }

    stream = new MediaStream(tracks);
    const chunks: BlobPart[] = [];
    try {
      recorder = new MediaRecorder(stream, {
        mimeType: recorderMime,
        videoBitsPerSecond: decision.targetVideoBitrateBps,
        audioBitsPerSecond: decision.targetAudioBitrateBps,
      });
    } catch {
      recorder = new MediaRecorder(stream, { mimeType: recorderMime });
    }
    recorder.ondataavailable = (evt) => {
      if (evt.data && evt.data.size > 0) {
        chunks.push(evt.data);
      }
    };

    const totalDuration = Math.max(0.25, meta.durationSec || video.duration || 1);
    let stopped = false;

    const encodedBlob = await new Promise<Blob>((resolve, reject) => {
      if (!recorder) {
        reject(new Error('Recorder unavailable'));
        return;
      }

      let rafId = 0;
      let vfcId = 0;
      const maxEncodeMs = Math.min(180_000, Math.max(30_000, Math.round(totalDuration * 3500)));
      const encodeTimeoutId = window.setTimeout(() => {
        if (!stopped) {
          stopped = true;
          cleanupTimers();
          try {
            video.pause();
            if (recorder && recorder.state !== 'inactive') recorder.stop();
          } catch {
            // ignore
          }
          reject(new Error('Video optimization timed out.'));
        }
      }, maxEncodeMs);

      const vidWithVfc = video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number;
        cancelVideoFrameCallback?: (id: number) => void;
      };

      const cleanupTimers = () => {
        window.clearTimeout(encodeTimeoutId);
        if (rafId) window.cancelAnimationFrame(rafId);
        if (vfcId && vidWithVfc.cancelVideoFrameCallback) {
          vidWithVfc.cancelVideoFrameCallback(vfcId);
        }
      };

      const onAbort = () => {
        stopped = true;
        cleanupTimers();
        try {
          video.pause();
          if (recorder && recorder.state !== 'inactive') recorder.stop();
        } catch {
          // Ignore stop failure
        }
        reject(new DOMException('Video optimization cancelled', 'AbortError'));
      };

      if (options.signal) {
        if (options.signal.aborted) return onAbort();
        options.signal.addEventListener('abort', onAbort, { once: true });
      }

      recorder.onerror = () => {
        stopped = true;
        cleanupTimers();
        options.signal?.removeEventListener('abort', onAbort);
        reject(new Error('Video encoder encountered an error.'));
      };

      recorder.onstop = () => {
        stopped = true;
        cleanupTimers();
        options.signal?.removeEventListener('abort', onAbort);
        const outType = toBaseStorageVideoMime(recorder?.mimeType || recorderMime);
        resolve(new Blob(chunks, { type: outType }));
      };

      const minFrameIntervalMs = Math.floor(1000 / Math.max(15, decision.targetFps));
      let lastDrawMs = -Infinity;
      let lastEmittedPct = -1;

      const drawFrame = () => {
        if (stopped) return;
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (video.readyState >= 2 && now - lastDrawMs >= minFrameIntervalMs) {
          lastDrawMs = now;
          ctx.drawImage(video, 0, 0, decision.targetWidth, decision.targetHeight);
          const pct = Math.min(99, Math.max(1, Math.round((video.currentTime / totalDuration) * 100)));
          if (pct > lastEmittedPct) {
            lastEmittedPct = pct;
            options.onProgress?.(pct);
          }
        }
        if (video.ended) {
          if (recorder && recorder.state !== 'inactive') {
            recorder.stop();
          }
          return;
        }
        if (typeof vidWithVfc.requestVideoFrameCallback === 'function') {
          vfcId = vidWithVfc.requestVideoFrameCallback(drawFrame);
        } else {
          rafId = window.requestAnimationFrame(drawFrame);
        }
      };

      video.onended = () => {
        ctx.drawImage(video, 0, 0, decision.targetWidth, decision.targetHeight);
        if (recorder && recorder.state !== 'inactive') {
          recorder.stop();
        }
      };

      recorder.start(500);
      const startPlayback = async () => {
        try {
          await video.play();
        } catch {
          // Mobile Safari/Chrome block unmuted async playback; retry muted cleanly
          video.muted = true;
          await video.play();
        }
      };

      void startPlayback()
        .then(() => {
          drawFrame();
        })
        .catch((playErr) => {
          stopped = true;
          cleanupTimers();
          if (recorder && recorder.state !== 'inactive') {
            try {
              recorder.stop();
            } catch {
              // ignore
            }
          }
          reject(playErr);
        });
    });

    options.onProgress?.(100);

    const outMime = toBaseStorageVideoMime(encodedBlob.type || recorderMime);
    const shouldUseCompressed =
      encodedBlob.size > 1024 &&
      encodedBlob.size <= SOCIAL_MAX_VIDEO_BYTES &&
      (file.size > SOCIAL_MAX_VIDEO_BYTES ||
        decision.reason === 'container_transcode' ||
        encodedBlob.size < file.size * 0.94);

    if (shouldUseCompressed) {
      return {
        blob: encodedBlob,
        mimeType: outMime,
        sizeBytes: encodedBlob.size,
        originalBytes: file.size,
        compressed: true,
        width: decision.targetWidth,
        height: decision.targetHeight,
        decision,
      };
    }

    if (file.size <= SOCIAL_MAX_VIDEO_BYTES) {
      return {
        blob: file,
        mimeType: normalizedMime,
        sizeBytes: file.size,
        originalBytes: file.size,
        compressed: false,
        width: meta.width,
        height: meta.height,
        decision,
      };
    }

    throw new Error(
      `Compressed video is still ${(encodedBlob.size / (1024 * 1024)).toFixed(1)} MB (max 25 MB). Please select a shorter clip.`,
    );
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    // Graceful fallback if original file already fits within Firebase Storage limit (including valid .mov)
    if (file.size <= SOCIAL_MAX_VIDEO_BYTES) {
      return {
        blob: file,
        mimeType: normalizedMime,
        sizeBytes: file.size,
        originalBytes: file.size,
        compressed: false,
        width: meta.width,
        height: meta.height,
        decision,
      };
    }
    throw err;
  } finally {
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // ignore cleanup error
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
    }
    if (audioCtx) {
      void audioCtx.close().catch(() => undefined);
    }
    URL.revokeObjectURL(objectUrl);
  }
}
