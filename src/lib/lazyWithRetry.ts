import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const RELOAD_STORAGE_KEY = 'nexora_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 60_000;
const RETRY_DELAYS_MS = [350, 900];

export function isChunkLoadError(error: unknown): boolean {
  const name =
    error && typeof error === 'object' && 'name' in error && typeof (error as { name?: unknown }).name === 'string'
      ? (error as { name: string }).name.toLowerCase()
      : '';
  const message =
    error instanceof Error
      ? error.message.toLowerCase()
      : typeof error === 'string'
        ? error.toLowerCase()
        : '';

  if (name === 'chunkloaderror') {
    return true;
  }

  return (
    message.includes('failed to fetch dynamically imported module') ||
    message.includes('error loading dynamically imported module') ||
    message.includes('importing a module script failed') ||
    message.includes('loading chunk') ||
    message.includes('loading css chunk') ||
    message.includes('unable to preload css') ||
    message.includes("cannot read properties of null (reading 'usecontext')") ||
    message.includes('invalid hook call')
  );
}

export function clearChunkReloadFlag(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(RELOAD_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in restricted browser contexts
  }
}

export function canAttemptChunkReload(now = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(RELOAD_STORAGE_KEY);
    if (!raw) return true;
    const lastAttempt = Number(raw);
    if (!Number.isFinite(lastAttempt)) return true;
    return now - lastAttempt > RELOAD_COOLDOWN_MS;
  } catch {
    return false;
  }
}

export function triggerChunkReloadOnce(now = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  if (!canAttemptChunkReload(now)) return false;
  try {
    window.sessionStorage.setItem(RELOAD_STORAGE_KEY, String(now));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function retryDynamicImport<T>(
  importer: () => Promise<T>,
  options: {
    delaysMs?: number[];
    sleep?: (ms: number) => Promise<void>;
    onFinalChunkError?: () => boolean;
    onSuccess?: () => void;
  } = {},
): Promise<T> {
  const delaysMs = options.delaysMs ?? RETRY_DELAYS_MS;
  const sleep = options.sleep ?? wait;

  let lastError: unknown;
  for (let attempt = 0; attempt <= delaysMs.length; attempt += 1) {
    try {
      const mod = await importer();
      options.onSuccess?.();
      return mod;
    } catch (error) {
      lastError = error;
      if (!isChunkLoadError(error) || attempt === delaysMs.length) {
        break;
      }
      await sleep(delaysMs[attempt]);
    }
  }

  if (isChunkLoadError(lastError) && options.onFinalChunkError?.()) {
    // Keep suspense pending while the browser performs a single hard reload
    return new Promise<T>(() => {});
  }

  throw lastError;
}

export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(() =>
    retryDynamicImport(importer, {
      onSuccess: clearChunkReloadFlag,
      onFinalChunkError: () => {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          return false;
        }
        return triggerChunkReloadOnce();
      },
    }),
  );
}
