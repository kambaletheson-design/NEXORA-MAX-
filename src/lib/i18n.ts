import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { en } from '../locales/en';
import { sw } from '../locales/sw';
import type { SupportedLanguage } from '../types/domain';

export const SUPPORTED_LANGUAGE_CODES: SupportedLanguage[] = [
  'en',
  'sw',
  'fr',
  'ar',
  'es',
  'pt',
  'de',
  'zh',
  'hi',
  'it',
];

const LOCALE_LOADERS: Partial<Record<SupportedLanguage, () => Promise<Record<string, unknown>>>> = {
  fr: () => import('../locales/fr').then((m) => m.fr),
  ar: () => import('../locales/ar').then((m) => m.ar),
  es: () => import('../locales/es').then((m) => m.es),
  pt: () => import('../locales/pt').then((m) => m.pt),
  de: () => import('../locales/de').then((m) => m.de),
  zh: () => import('../locales/zh').then((m) => m.zh),
  hi: () => import('../locales/hi').then((m) => m.hi),
  it: () => import('../locales/it').then((m) => m.it),
};

export function isSupportedLanguage(lang: unknown): lang is SupportedLanguage {
  return typeof lang === 'string' && SUPPORTED_LANGUAGE_CODES.includes(lang as SupportedLanguage);
}

export function syncDocumentDirection(lang: SupportedLanguage) {
  if (typeof document === 'undefined') return;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.documentElement.lang = lang;
}

export async function ensureLanguageLoaded(lang: SupportedLanguage): Promise<void> {
  if (i18n.hasResourceBundle(lang, 'translation')) return;
  const loader = LOCALE_LOADERS[lang];
  if (!loader) return;
  const bundle = await loader();
  i18n.addResourceBundle(lang, 'translation', bundle, true, true);
}

export async function setAppLanguage(lang: SupportedLanguage): Promise<void> {
  syncDocumentDirection(lang);
  await ensureLanguageLoaded(lang);
  await i18n.changeLanguage(lang);
}

const rawSavedLang = typeof window !== 'undefined' ? localStorage.getItem('nexora_lang') : null;
const initialLang: SupportedLanguage = isSupportedLanguage(rawSavedLang) ? rawSavedLang : 'sw';
const syncInitialLang: SupportedLanguage =
  initialLang === 'en' || initialLang === 'sw' ? initialLang : 'en';

syncDocumentDirection(initialLang);

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    sw: { translation: sw },
  },
  lng: syncInitialLang,
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false,
  },
});

if (initialLang !== syncInitialLang) {
  void setAppLanguage(initialLang);
}

export default i18n;
