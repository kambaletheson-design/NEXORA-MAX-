import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { en } from '../locales/en';
import { sw } from '../locales/sw';
import {
  detectDeviceLanguage,
  getLanguageDirection,
  SUPPORTED_LANGUAGES,
  tryParseSupportedLanguage,
  type SupportedLanguage,
} from '../types/domain';

export const SUPPORTED_LANGUAGE_CODES: SupportedLanguage[] = [...SUPPORTED_LANGUAGES];

const LOCALE_LOADERS: Partial<Record<SupportedLanguage, () => Promise<Record<string, unknown>>>> = {
  fr: () => import('../locales/fr').then((m) => m.fr),
  ar: () => import('../locales/ar').then((m) => m.ar),
  es: () => import('../locales/es').then((m) => m.es),
  pt: () => import('../locales/pt').then((m) => m.pt),
  de: () => import('../locales/de').then((m) => m.de),
  zh: () => import('../locales/zh').then((m) => m.zh),
  ja: () => import('../locales/ja').then((m) => m.ja),
  hi: () => import('../locales/hi').then((m) => m.hi),
  it: () => import('../locales/it').then((m) => m.it),
  ru: () => import('../locales/ru').then((m) => m.ru),
  tr: () => import('../locales/tr').then((m) => m.tr),
  id: () => import('../locales/id').then((m) => m.id),
  ko: () => import('../locales/ko').then((m) => m.ko),
};

const inFlightLocaleLoads = new Map<SupportedLanguage, Promise<void>>();

export function isSupportedLanguage(lang: unknown): lang is SupportedLanguage {
  return typeof lang === 'string' && SUPPORTED_LANGUAGE_CODES.includes(lang as SupportedLanguage);
}

export function syncDocumentDirection(lang: SupportedLanguage) {
  if (typeof document === 'undefined') return;
  document.documentElement.dir = getLanguageDirection(lang);
  document.documentElement.lang = lang;
}

export async function ensureLanguageLoaded(lang: SupportedLanguage): Promise<void> {
  if (i18n.hasResourceBundle(lang, 'translation')) return;
  const loader = LOCALE_LOADERS[lang];
  if (!loader) return;
  const existing = inFlightLocaleLoads.get(lang);
  if (existing) {
    await existing;
    return;
  }
  const loadPromise = loader()
    .then((bundle) => {
      i18n.addResourceBundle(lang, 'translation', bundle, true, true);
    })
    .finally(() => {
      inFlightLocaleLoads.delete(lang);
    });
  inFlightLocaleLoads.set(lang, loadPromise);
  await loadPromise;
}

export async function setAppLanguage(lang: SupportedLanguage): Promise<void> {
  const normalized = tryParseSupportedLanguage(lang) ?? 'en';
  syncDocumentDirection(normalized);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem('nexora_lang', normalized);
    } catch {
      // Ignore storage access errors in restricted iframes
    }
  }
  await ensureLanguageLoaded(normalized);
  await i18n.changeLanguage(normalized);
}

/**
 * Prevents raw dotted translation keys (e.g. "logistics.nx.liveMapTitle") from ever displaying in the UI.
 */
export function humanizeFallbackKey(key: string, defaultValue?: string): string {
  if (typeof defaultValue === 'string' && defaultValue.trim()) {
    return defaultValue;
  }
  const leaf = (key || '').split('.').pop() || key;
  const spaced = leaf
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!spaced) return '';
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const rawSavedLang = typeof window !== 'undefined' ? localStorage.getItem('nexora_lang') : null;
const parsedSavedLang = tryParseSupportedLanguage(rawSavedLang);
const initialLang: SupportedLanguage = parsedSavedLang ?? detectDeviceLanguage('sw');
const syncInitialLang: SupportedLanguage =
  initialLang === 'en' || initialLang === 'sw' ? initialLang : 'en';

syncDocumentDirection(initialLang);

const initPromise = i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    sw: { translation: sw },
  },
  lng: syncInitialLang,
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false,
  },
  parseMissingKeyHandler: (key, defaultValue) => humanizeFallbackKey(key, defaultValue),
});

export const initialLanguageReady: Promise<void> =
  initialLang !== syncInitialLang
    ? initPromise
        .then(() => setAppLanguage(initialLang))
        .catch(() => {
          syncDocumentDirection(syncInitialLang);
        })
    : initPromise.then(() => undefined);

export default i18n;
