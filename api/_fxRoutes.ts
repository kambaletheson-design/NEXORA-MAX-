import type { Express, Request, Response } from 'express';
import {
  CORE_CURRENCY_CODES,
  FX_STALE_THRESHOLD_MS,
  isFxSnapshotStale,
  normalizeCurrencyCode,
  type FxRateSnapshot,
} from '../shared/currencyEngine.js';

export interface FxRouteContext {
  firestoreBase: string;
  verifyFirebaseIdToken: (token: string) => Promise<{
    uid: string;
    email: string;
    emailVerified: boolean;
    disabled: boolean;
  } | null>;
  mintAdminAccessToken: () => Promise<string | null>;
  decodeFirestoreFields: (fields: Record<string, Record<string, unknown>> | undefined) => Record<string, unknown>;
}

const DEFAULT_FX_PROVIDER_URL = 'https://open.er-api.com/v6/latest/{BASE}';
const MEMORY_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

let memorySnapshot: FxRateSnapshot | null = null;
let memoryHistory: Array<{
  id: string;
  baseCurrency: string;
  providerName: string;
  updatedAtIso: string;
  fetchedAtMs: number;
  rates: Record<string, number>;
}> = [];

function resolveProviderUrl(base: string): { url: string; providerName: string; hasKey: boolean } {
  const configured = (process.env.FX_RATE_PROVIDER_URL || '').trim();
  const apiKey = (process.env.FX_RATE_API_KEY || '').trim();
  if (configured) {
    const resolved = configured
      .replace('{BASE}', encodeURIComponent(base))
      .replace('{API_KEY}', encodeURIComponent(apiKey));
    let host = 'custom-provider';
    try {
      host = new URL(resolved).hostname;
    } catch {
      host = 'custom-provider';
    }
    return { url: resolved, providerName: host, hasKey: Boolean(apiKey) };
  }
  return {
    url: DEFAULT_FX_PROVIDER_URL.replace('{BASE}', encodeURIComponent(base)),
    providerName: 'open.er-api.com',
    hasKey: false,
  };
}

function sanitizeRatesMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const code = normalizeCurrencyCode(k);
    if (!code) continue;
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
      out[code] = v;
    }
  }
  return out;
}

async function fetchFromExternalProvider(baseCurrency: string): Promise<FxRateSnapshot> {
  const base = normalizeCurrencyCode(baseCurrency) || 'USD';
  const { url, providerName } = resolveProviderUrl(base);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const apiKey = (process.env.FX_RATE_API_KEY || '').trim();
    if (apiKey && !url.includes(encodeURIComponent(apiKey))) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const response = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`FX provider responded HTTP ${response.status}`);
    }
    const payload = (await response.json()) as {
      result?: string;
      rates?: Record<string, number>;
      conversion_rates?: Record<string, number>;
      time_last_update_utc?: string;
    };

    const rawRates = payload.rates || payload.conversion_rates;
    const cleanRates = sanitizeRatesMap(rawRates);
    if (Object.keys(cleanRates).length === 0) {
      throw new Error('FX provider returned an empty rate table');
    }

    const nowMs = Date.now();
    const updatedAtIso = payload.time_last_update_utc
      ? new Date(payload.time_last_update_utc).toISOString()
      : new Date(nowMs).toISOString();

    return {
      baseCurrency: base,
      rates: cleanRates,
      providerName,
      updatedAtIso,
      fetchedAtMs: nowMs,
      stale: false,
      source: 'live',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to fetch exchange rates';
    if (memorySnapshot && memorySnapshot.baseCurrency === base) {
      return {
        ...memorySnapshot,
        source: 'cache',
        stale: true,
        error: `Live refresh failed (${message}). Serving last verified snapshot.`,
      };
    }
    return {
      baseCurrency: base,
      rates: {},
      providerName,
      updatedAtIso: '',
      fetchedAtMs: 0,
      stale: true,
      source: 'unavailable',
      error: `Live exchange rates unavailable: ${message}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function persistSnapshotToFirestore(
  ctx: FxRouteContext,
  snapshot: FxRateSnapshot,
): Promise<void> {
  if (snapshot.source !== 'live' || Object.keys(snapshot.rates).length === 0) return;
  const adminToken = await ctx.mintAdminAccessToken().catch(() => null);
  const compactRates: Record<string, { doubleValue: number }> = {};
  for (const code of CORE_CURRENCY_CODES) {
    const val = snapshot.rates[code];
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      compactRates[code] = { doubleValue: val };
    }
  }
  const id = `fx_${snapshot.baseCurrency}_${new Date(snapshot.fetchedAtMs).toISOString().slice(0, 13).replace(/[^0-9]/g, '')}`;
  const entry = {
    id,
    baseCurrency: snapshot.baseCurrency,
    providerName: snapshot.providerName,
    updatedAtIso: snapshot.updatedAtIso,
    fetchedAtMs: snapshot.fetchedAtMs,
    rates: Object.fromEntries(
      CORE_CURRENCY_CODES.filter((c) => typeof snapshot.rates[c] === 'number').map((c) => [c, snapshot.rates[c]]),
    ),
  };
  memoryHistory = [entry, ...memoryHistory.filter((h) => h.id !== id)].slice(0, 40);

  if (!adminToken) return;
  try {
    const url = `${ctx.firestoreBase}/documents/fx_rate_snapshots/${encodeURIComponent(id)}`;
    await fetch(url, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        fields: {
          id: { stringValue: id },
          baseCurrency: { stringValue: snapshot.baseCurrency },
          providerName: { stringValue: snapshot.providerName },
          updatedAtIso: { stringValue: snapshot.updatedAtIso },
          fetchedAtMs: { integerValue: String(snapshot.fetchedAtMs) },
          rates: { mapValue: { fields: compactRates } },
        },
      }),
    });
  } catch {
    // Non-fatal: in-memory cache remains accurate
  }
}

export function getLatestFxSnapshotForAi(): FxRateSnapshot | null {
  if (!memorySnapshot || memorySnapshot.source === 'unavailable') return null;
  return {
    ...memorySnapshot,
    stale: isFxSnapshotStale(memorySnapshot.fetchedAtMs),
  };
}

export function registerFxRoutes(app: Express, ctx: FxRouteContext): void {
  app.get('/api/fx/rates', async (req: Request, res: Response) => {
    const base = normalizeCurrencyCode(req.query.base) || 'USD';
    const force = req.query.force === '1';

    if (
      !force &&
      memorySnapshot &&
      memorySnapshot.baseCurrency === base &&
      memorySnapshot.source !== 'unavailable' &&
      Date.now() - memorySnapshot.fetchedAtMs < MEMORY_CACHE_TTL_MS
    ) {
      res.json({
        ...memorySnapshot,
        stale: isFxSnapshotStale(memorySnapshot.fetchedAtMs, Date.now(), FX_STALE_THRESHOLD_MS),
        source: 'cache',
      });
      return;
    }

    const fresh = await fetchFromExternalProvider(base);
    if (fresh.source === 'live') {
      memorySnapshot = fresh;
      void persistSnapshotToFirestore(ctx, fresh);
    }
    res.status(fresh.source === 'unavailable' ? 503 : 200).json(fresh);
  });

  app.post('/api/fx/refresh', async (req: Request, res: Response) => {
    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Authentication required to refresh exchange rates.' });
      return;
    }
    const account = await ctx.verifyFirebaseIdToken(token);
    if (!account || account.disabled) {
      res.status(401).json({ error: 'Invalid or expired authentication token.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { base?: unknown };
    const base = normalizeCurrencyCode(body.base) || 'USD';
    const fresh = await fetchFromExternalProvider(base);
    if (fresh.source === 'live') {
      memorySnapshot = fresh;
      void persistSnapshotToFirestore(ctx, fresh);
    }
    res.status(fresh.source === 'unavailable' ? 503 : 200).json(fresh);
  });

  app.get('/api/fx/history', async (req: Request, res: Response) => {
    const limitRaw = Number(req.query.limit || 15);
    const limitCount = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.floor(limitRaw), 1), 40) : 15;

    const adminToken = await ctx.mintAdminAccessToken().catch(() => null);
    if (adminToken && memoryHistory.length < limitCount) {
      try {
        const listUrl = `${ctx.firestoreBase}/documents/fx_rate_snapshots?pageSize=${limitCount}`;
        const listRes = await fetch(listUrl, {
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        if (listRes.ok) {
          const json = (await listRes.json()) as {
            documents?: Array<{ fields?: Record<string, Record<string, unknown>> }>;
          };
          const docs = (json.documents || [])
            .map((d) => ctx.decodeFirestoreFields(d.fields))
            .filter((d) => typeof d.baseCurrency === 'string' && typeof d.fetchedAtMs === 'number')
            .sort((a, b) => Number(b.fetchedAtMs || 0) - Number(a.fetchedAtMs || 0))
            .slice(0, limitCount);
          if (docs.length > 0) {
            res.json({ snapshots: docs });
            return;
          }
        }
      } catch {
        // Fall through to in-memory snapshots
      }
    }
    res.json({ snapshots: memoryHistory.slice(0, limitCount) });
  });
}
