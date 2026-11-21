const DRAFT_PREFIX = 'nexora_draft_';
const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface StoredFormDraft<T> {
  savedAt: string;
  data: T;
}

export function saveFormDraft<T>(key: string, data: T): void {
  if (typeof window === 'undefined' || !key) return;
  try {
    const payload: StoredFormDraft<T> = {
      savedAt: new Date().toISOString(),
      data,
    };
    window.localStorage.setItem(`${DRAFT_PREFIX}${key}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function loadFormDraft<T>(key: string): StoredFormDraft<T> | null {
  if (typeof window === 'undefined' || !key) return null;
  try {
    const raw = window.localStorage.getItem(`${DRAFT_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredFormDraft<T>;
    if (!parsed || !parsed.savedAt || parsed.data === undefined) return null;
    const ageMs = Date.now() - new Date(parsed.savedAt).getTime();
    if (!Number.isFinite(ageMs) || ageMs > DRAFT_TTL_MS) {
      window.localStorage.removeItem(`${DRAFT_PREFIX}${key}`);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearFormDraft(key: string): void {
  if (typeof window === 'undefined' || !key) return;
  try {
    window.localStorage.removeItem(`${DRAFT_PREFIX}${key}`);
  } catch {
    // Ignore storage failures
  }
}

export function clearAllNexoraDrafts(): void {
  if (typeof window === 'undefined') return;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(DRAFT_PREFIX)) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      window.localStorage.removeItem(k);
    }
    window.localStorage.removeItem('nexora_pending_role');
    window.localStorage.removeItem('nexora_pending_name');
  } catch {
    // Ignore storage failures
  }
}
