import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'

import en from './locales/en.json'
import es from './locales/es.json'
import it from './locales/it.json'
import pt from './locales/pt.json'

// Language resources
const resources = {
    en: { translation: en },
    es: { translation: es },
    it: { translation: it },
    pt: { translation: pt },
}

// Custom detector: read from zustand-persisted profile store FIRST
const profileStoreDetector = {
    name: 'profileStore',
    lookup(): string | undefined {
        try {
            const raw = localStorage.getItem('rayuela-profile')
            if (raw) {
                const parsed = JSON.parse(raw)
                const lang = parsed?.state?.language
                if (lang && lang !== 'default') {
                    return lang
                }
            }
        } catch { /* ignore */ }
        return undefined
    },
    cacheUserLanguage(): void { /* no-op, profile store handles persistence */ },
}

const languageDetector = new LanguageDetector()
languageDetector.addDetector(profileStoreDetector)

i18n
    .use(languageDetector)
    .use(initReactI18next)
    .init({
        resources,
        fallbackLng: 'en',
        debug: import.meta.env.DEV,
        interpolation: {
            escapeValue: false, // React already escapes
        },
        detection: {
            order: ['profileStore', 'localStorage', 'navigator'],
            lookupLocalStorage: 'rayuela-language',
            caches: ['localStorage'],
        },
    })

/**
 * Change the current language
 * @param lang - Language code or 'default' to use browser detection
 */
export const changeLanguage = (lang: string) => {
    if (lang === 'default') {
        // Remove stored preference to fall back to browser detection
        localStorage.removeItem('rayuela-language')
        // Detect browser language
        const browserLang = navigator.language.split('-')[0]
        const supportedLang = ['en', 'es', 'it', 'pt'].includes(browserLang) ? browserLang : 'en'
        i18n.changeLanguage(supportedLang)
    } else {
        localStorage.setItem('rayuela-language', lang)
        i18n.changeLanguage(lang)
    }
}

/**
 * Get current language setting
 * @returns 'default' if using browser detection, otherwise the language code
 */
export const getLanguageSetting = (): string => {
    return localStorage.getItem('rayuela-language') || 'default'
}

export default i18n
