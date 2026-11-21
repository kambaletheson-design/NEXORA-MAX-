import { useEffect, useState } from 'react';

function normalizeApiKey(raw: string | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim().replace(/^["']|["']$/g, '');
  if (!trimmed || trimmed === 'MY_GOOGLE_MAPS_API_KEY') return '';
  return trimmed;
}

const BUILD_TIME_KEY = normalizeApiKey(import.meta.env.VITE_GOOGLE_MAPS_API_KEY);

let cachedRuntimeKey: string | null = BUILD_TIME_KEY || null;
let inflightLookup: Promise<string> | null = null;

async function resolveRuntimeKey(): Promise<string> {
  if (cachedRuntimeKey !== null) return cachedRuntimeKey;
  if (!inflightLookup) {
    inflightLookup = fetch('/api/maps/config')
      .then(async (res) => {
        if (!res.ok) return '';
        const data = (await res.json()) as { apiKey?: string };
        return normalizeApiKey(data.apiKey);
      })
      .catch(() => '')
      .then((key) => {
        cachedRuntimeKey = key;
        return key;
      })
      .finally(() => {
        inflightLookup = null;
      });
  }
  return inflightLookup;
}

export function useGoogleMapsApiKey() {
  const [apiKey, setApiKey] = useState<string>(() => cachedRuntimeKey ?? '');
  const [loading, setLoading] = useState<boolean>(() => cachedRuntimeKey === null);

  useEffect(() => {
    if (cachedRuntimeKey !== null) {
      setApiKey(cachedRuntimeKey);
      setLoading(false);
      return;
    }
    let cancelled = false;
    void resolveRuntimeKey().then((resolved) => {
      if (!cancelled) {
        setApiKey(resolved);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return { apiKey, loading };
}
