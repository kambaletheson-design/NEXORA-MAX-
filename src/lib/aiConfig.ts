import { useEffect, useState } from 'react';

export type AiAvailabilityState = 'checking' | 'available' | 'unavailable';

let cachedAvailability: AiAvailabilityState | null = null;
let cachedAtMs = 0;
let inflightCheck: Promise<AiAvailabilityState> | null = null;
const listeners = new Set<(state: AiAvailabilityState) => void>();
const UNAVAILABLE_RECHECK_MS = 15_000;

function notifyListeners(next: AiAvailabilityState) {
  cachedAvailability = next;
  cachedAtMs = Date.now();
  listeners.forEach((cb) => cb(next));
}

export function markAiUnavailable() {
  notifyListeners('unavailable');
}

export function resetAiAvailabilityForTest() {
  cachedAvailability = null;
  cachedAtMs = 0;
  inflightCheck = null;
}

export async function resolveAiAvailability(): Promise<AiAvailabilityState> {
  if (cachedAvailability === 'available') {
    return cachedAvailability;
  }
  if (
    cachedAvailability === 'unavailable' &&
    Date.now() - cachedAtMs < UNAVAILABLE_RECHECK_MS
  ) {
    return cachedAvailability;
  }
  if (inflightCheck) {
    return inflightCheck;
  }

  inflightCheck = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const res = await fetch('/api/health', {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as { aiConfigured?: boolean } | null;
        if (json && typeof json.aiConfigured === 'boolean') {
          const next: AiAvailabilityState = json.aiConfigured ? 'available' : 'unavailable';
          notifyListeners(next);
          return next;
        }
      }
    } catch {
      // Backend health check unreachable or timed out
    } finally {
      clearTimeout(timer);
    }

    const fallbackState: AiAvailabilityState = 'unavailable';
    notifyListeners(fallbackState);
    return fallbackState;
  })().finally(() => {
    inflightCheck = null;
  });

  return inflightCheck;
}

export function useAiAvailability(): AiAvailabilityState {
  const initial: AiAvailabilityState = cachedAvailability || 'checking';
  const [state, setState] = useState<AiAvailabilityState>(initial);

  useEffect(() => {
    listeners.add(setState);
    void resolveAiAvailability().then(setState);
    return () => {
      listeners.delete(setState);
    };
  }, []);

  return state;
}
