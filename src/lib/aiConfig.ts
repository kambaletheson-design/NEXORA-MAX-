import { useEffect, useState } from 'react';

export type AiAvailabilityState = 'checking' | 'available' | 'unavailable';

let cachedAvailability: AiAvailabilityState | null = null;
let inflightCheck: Promise<AiAvailabilityState> | null = null;
const listeners = new Set<(state: AiAvailabilityState) => void>();

export function getClientViteGeminiKey(): string {
  const raw = (import.meta.env.VITE_GEMINI_API_KEY || '')
    .trim()
    .replace(/^['"]|['"]$/g, '');
  if (!raw || raw === 'MY_GEMINI_API_KEY' || raw === 'MY_VITE_GEMINI_API_KEY') {
    return '';
  }
  return raw;
}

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

  const hasClientKey = Boolean(getClientViteGeminiKey());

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
      // If /api/health is unreachable, rely solely on VITE_GEMINI_API_KEY presence
    }

    const fallbackState: AiAvailabilityState = hasClientKey ? 'available' : 'unavailable';
    notifyListeners(fallbackState);
    return fallbackState;
  })().finally(() => {
    inflightCheck = null;
  });

  return inflightCheck;
}

export function useAiAvailability(): AiAvailabilityState {
  const initial: AiAvailabilityState =
    cachedAvailability || (getClientViteGeminiKey() ? 'available' : 'checking');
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
