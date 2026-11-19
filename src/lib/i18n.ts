import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { en } from '../locales/en';
import { sw } from '../locales/sw';
import { fr } from '../locales/fr';
import { ar } from '../locales/ar';
import { es } from '../locales/es';
import { pt } from '../locales/pt';
import { de } from '../locales/de';
import { zh } from '../locales/zh';
import { hi } from '../locales/hi';
import { it } from '../locales/it';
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

export function isSupportedLanguage(lang: unknown): lang is SupportedLanguage {
  return typeof lang === 'string' && SUPPORTED_LANGUAGE_CODES.includes(lang as SupportedLanguage);
}

export function syncDocumentDirection(lang: SupportedLanguage) {
  if (typeof document === 'undefined') return;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.documentElement.lang = lang;
}

const resources = {
  en: { translation: en },
  sw: { translation: sw },
  fr: { translation: fr },
  ar: { translation: ar },
  es: { translation: es },
  pt: { translation: pt },
  de: { translation: de },
  zh: { translation: zh },
  hi: { translation: hi },
  it: { translation: it },
};

const rawSavedLang = typeof window !== 'undefined' ? localStorage.getItem('nexora_lang') : null;
const initialLang: SupportedLanguage = isSupportedLanguage(rawSavedLang) ? rawSavedLang : 'sw';

syncDocumentDirection(initialLang);

void i18n.use(initReactI18next).init({
  resources,
  lng: initialLang,
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false,
  },
});

export default i18n;
