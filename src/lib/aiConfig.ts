import { useEffect, useState } from 'react';

export type AiAvailabilityState = 'checking' | 'available' | 'unavailable';

let cachedAvailability: AiAvailabilityState | null = null;
let inflightCheck: Promise<AiAvailabilityState> | null = null;
const listeners = new Set<(state: AiAvailabilityState) => void>();

function notifyListeners(next: AiAvailabilityState) {
  cachedAvailability = next;
  listeners.forEach((cb) => cb(next));
}

export function markAiUnavailable() {
  notifyListeners('unavailable');
}

export function resetAiAvailabilityForTest() {
  cachedAvailability = null;
  inflightCheck = null;
}

export async function resolveAiAvailability(): Promise<AiAvailabilityState> {
  if (cachedAvailability && cachedAvailability !== 'checking') {
    return cachedAvailability;
  }
  if (inflightCheck) {
    return inflightCheck;
  }

  inflightCheck = (async () => {
    try {
      const res = await fetch('/api/health', { method: 'GET' });
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as { aiConfigured?: boolean } | null;
        if (json && typeof json.aiConfigured === 'boolean') {
          const next: AiAvailabilityState = json.aiConfigured ? 'available' : 'unavailable';
          notifyListeners(next);
          return next;
        }
      }
    } catch {
      // Backend health check unreachable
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
