import { auth } from '../lib/firebase';
import {
  isFxSnapshotStale,
  normalizeCurrencyCode,
  type FxRateSnapshot,
} from '../../shared/currencyEngine';

const FX_CACHE_KEY = 'nexora_fx_rates_cache_v1';
const DISPLAY_CURRENCY_KEY = 'nexora_display_currency_v1';

export function getSavedDisplayCurrency(fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  try {
    const saved = window.localStorage.getItem(DISPLAY_CURRENCY_KEY);
    return normalizeCurrencyCode(saved) || fallback;
  } catch {
    return fallback;
  }
}

export function saveDisplayCurrency(code: string): void {
  const norm = normalizeCurrencyCode(code);
  if (!norm || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DISPLAY_CURRENCY_KEY, norm);
  } catch {
    // Ignore storage errors
  }
}

export function readCachedFxRates(): FxRateSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(FX_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FxRateSnapshot;
    if (!parsed || typeof parsed.rates !== 'object' || !parsed.baseCurrency) return null;
    return {
      ...parsed,
      source: 'cache',
      stale: isFxSnapshotStale(parsed.fetchedAtMs),
    };
  } catch {
    return null;
  }
}

export function writeCachedFxRates(snapshot: FxRateSnapshot): void {
  if (typeof window === 'undefined') return;
  if (!snapshot || snapshot.source === 'unavailable' || Object.keys(snapshot.rates).length === 0) return;
  try {
    window.localStorage.setItem(FX_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const user = auth.currentUser;
  if (user) {
    try {
      const token = await user.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // Proceed without token for public cached reads
    }
  }
  return headers;
}

export async function fetchLiveFxRates(base = 'USD'): Promise<FxRateSnapshot> {
  const normBase = normalizeCurrencyCode(base) || 'USD';
  try {
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/fx/rates?base=${encodeURIComponent(normBase)}`, {
      method: 'GET',
      headers,
    });
    if (!res.ok) {
      const cached = readCachedFxRates();
      if (cached) {
        return {
          ...cached,
          stale: true,
          error: `Live FX service unavailable (HTTP ${res.status}). Showing last cached rates.`,
        };
      }
      return {
        baseCurrency: normBase,
        rates: {},
        providerName: 'unavailable',
        updatedAtIso: '',
        fetchedAtMs: 0,
        stale: true,
        source: 'unavailable',
        error: `Live FX service unavailable (HTTP ${res.status}).`,
      };
    }
    const data = (await res.json()) as FxRateSnapshot;
    if (data && data.rates && Object.keys(data.rates).length > 0 && data.source !== 'unavailable') {
      writeCachedFxRates(data);
      return data;
    }
    const cached = readCachedFxRates();
    if (cached) {
      return {
        ...cached,
        stale: true,
        error: data?.error || 'Live FX provider returned no rates. Showing last cached rates.',
      };
    }
    return data;
  } catch {
    const cached = readCachedFxRates();
    if (cached) {
      return {
        ...cached,
        stale: true,
        error: 'Offline or network unreachable. Showing last cached exchange rates.',
      };
    }
    return {
      baseCurrency: normBase,
      rates: {},
      providerName: 'unavailable',
      updatedAtIso: '',
      fetchedAtMs: 0,
      stale: true,
      source: 'unavailable',
      error: 'Unable to reach live exchange-rate server and no cached rates exist.',
    };
  }
}

export async function refreshLiveFxRates(base = 'USD'): Promise<FxRateSnapshot> {
  const normBase = normalizeCurrencyCode(base) || 'USD';
  const headers = await getAuthHeaders();
  const res = await fetch('/api/fx/refresh', {
    method: 'POST',
    headers,
    body: JSON.stringify({ base: normBase }),
  });
  const data = (await res.json()) as FxRateSnapshot;
  if (!res.ok) {
    throw new Error(data?.error || `FX refresh failed (HTTP ${res.status})`);
  }
  if (data && data.rates && Object.keys(data.rates).length > 0 && data.source !== 'unavailable') {
    writeCachedFxRates(data);
  }
  return data;
}

export interface FxHistoryPoint {
  id: string;
  baseCurrency: string;
  providerName: string;
  updatedAtIso: string;
  fetchedAtMs: number;
  rates: Record<string, number>;
}

export async function fetchFxRateHistory(limitCount = 15): Promise<FxHistoryPoint[]> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/fx/history?limit=${encodeURIComponent(String(limitCount))}`, {
      method: 'GET',
      headers,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { snapshots?: FxHistoryPoint[] };
    return Array.isArray(data.snapshots) ? data.snapshots : [];
  } catch {
    return [];
  }
}
