import { debugLog } from '../utils/debug'
/**
 * Spell Check Service - Uses Web Worker for non-blocking spell checking
 * Supports: ES, EN, PT, IT
 */

export type SpellCheckLanguage = 'es' | 'en' | 'pt' | 'it'

// Create worker instance
let worker: Worker | null = null
let messageId = 0
const pendingRequests = new Map<number, { resolve: (value: any) => void; reject: (error: any) => void }>()

// Personal dictionary (kept in main thread for localStorage access)
const personalDictionary: Set<string> = new Set()

// Load personal dictionary from localStorage
function loadPersonalDictionary(): void {
    try {
        const saved = localStorage.getItem('rayuela-personal-dictionary')
        debugLog('[SpellCheck] Loading personal dictionary from localStorage:', saved)
        if (saved) {
            const words = JSON.parse(saved) as string[]
            words.forEach(w => personalDictionary.add(w.toLowerCase()))
            debugLog('[SpellCheck] Loaded personal dictionary:', [...personalDictionary])
        }
    } catch (e) {
        console.warn('[SpellCheck] Failed to load personal dictionary:', e)
    }
}

// Save personal dictionary to localStorage
function savePersonalDictionary(): void {
    try {
        localStorage.setItem('rayuela-personal-dictionary', JSON.stringify([...personalDictionary]))
    } catch {
        console.warn('[SpellCheck] Failed to save personal dictionary')
    }
}

// Initialize personal dictionary
loadPersonalDictionary()

/**
 * Initialize the spell check worker
 */
export function initSpellCheckWorker(): void {
    if (worker) return

    // Create worker using Vite's worker import syntax
    worker = new Worker(new URL('../workers/spellCheckWorker.ts', import.meta.url), { type: 'module' })

    worker.onmessage = (event) => {
        const { id, success, data, error } = event.data
        const pending = pendingRequests.get(id)

        if (pending) {
            pendingRequests.delete(id)
            if (success) {
                pending.resolve(data)
            } else {
                pending.reject(new Error(error))
            }
        }
    }

    worker.onerror = (error) => {
        console.error('[SpellCheck] Worker error:', error)
    }

    // Send personal dictionary to worker
    if (personalDictionary.size > 0) {
        sendMessage('loadPersonal', { words: [...personalDictionary] })
    }

    debugLog('[SpellCheck] Worker initialized')
}

/**
 * Send a message to the worker and get a promise for the response
 */
function sendMessage<T = any>(type: string, payload: any): Promise<T> {
    if (!worker) {
        initSpellCheckWorker()
    }

    return new Promise((resolve, reject) => {
        const id = ++messageId
        pendingRequests.set(id, { resolve, reject })
        worker!.postMessage({ id, type, payload })
    })
}

/**
 * Load a dictionary for a specific language
 */
const loadedDictionaries: Set<SpellCheckLanguage> = new Set()
const loadingPromises: Map<SpellCheckLanguage, Promise<void>> = new Map()

export async function loadDictionary(lang: SpellCheckLanguage): Promise<void> {
    // Already loaded
    if (loadedDictionaries.has(lang)) return

    // Already loading - wait for it
    if (loadingPromises.has(lang)) {
        return loadingPromises.get(lang)
    }

    // Start loading
    const promise = sendMessage('loadDictionary', { lang }).then(() => {
        loadedDictionaries.add(lang)
        loadingPromises.delete(lang)
        debugLog(`[SpellCheck] Dictionary loaded: ${lang}`)
    }, (error) => {
        // Don't cache the failure: otherwise one failed fetch disables this language until reload
        loadingPromises.delete(lang)
        throw error
    })

    loadingPromises.set(lang, promise)
    return promise
}

/**
 * Check if a word is spelled correctly
 */
export async function checkWord(word: string, lang: SpellCheckLanguage): Promise<boolean> {
    // Quick filters in main thread to avoid worker overhead
    if (word.length < 2) return true
    if (/^\d+$/.test(word)) return true
    if (/^https?:\/\//.test(word)) return true
    if (/^@\w+/.test(word)) return true

    // Check personal dictionary in main thread
    if (personalDictionary.has(word.toLowerCase())) return true

    // Ensure dictionary is loaded
    await loadDictionary(lang)

    const result = await sendMessage<{ isCorrect: boolean }>('checkWord', { word, lang })
    return result.isCorrect
}

/**
 * Check multiple words at once (more efficient for bulk checking)
 */
export async function checkWords(
    words: { word: string; from: number; to: number }[],
    lang: SpellCheckLanguage
): Promise<{ word: string; from: number; to: number; isCorrect: boolean }[]> {
    // Filter words in main thread first
    const filtered = words.filter(({ word }) => {
        if (word.length < 2) return false
        if (/^\d+$/.test(word)) return false
        if (/^https?:\/\//.test(word)) return false
        if (/^@\w+/.test(word)) return false
        if (personalDictionary.has(word.toLowerCase())) return false
        return true
    })

    if (filtered.length === 0) {
        return words.map(w => ({ ...w, isCorrect: true }))
    }

    const result = await sendMessage<{ results: { word: string; from: number; to: number; isCorrect: boolean }[] }>(
        'checkWords',
        { words: filtered, lang }
    )

    // Merge results with skipped words
    const resultMap = new Map(result.results.map(r => [`${r.from}-${r.to}`, r]))

    return words.map(w => {
        const key = `${w.from}-${w.to}`
        return resultMap.get(key) || { ...w, isCorrect: true }
    })
}

/**
 * Get spelling suggestions for a word
 */
export async function getSuggestions(word: string, lang: SpellCheckLanguage): Promise<string[]> {
    const result = await sendMessage<{ suggestions: string[] }>('getSuggestions', { word, lang, limit: 5 })
    return result.suggestions
}

/**
 * Add word to personal dictionary
 */
export function addToPersonalDictionary(word: string): void {
    const lowerWord = word.toLowerCase()
    personalDictionary.add(lowerWord)
    savePersonalDictionary()
    debugLog('[SpellCheck] Added to personal dictionary:', lowerWord, 'Total:', [...personalDictionary])

    // Notify worker
    sendMessage('addToPersonal', { word }).catch(() => { /* worker unavailable */ })
}

/**
 * Remove word from personal dictionary
 */
export function removeFromPersonalDictionary(word: string): void {
    personalDictionary.delete(word.toLowerCase())
    savePersonalDictionary()

    // Keep the worker's copy in sync — it checks its own personal dictionary first,
    // so the removed word would otherwise keep passing as correct until reload
    sendMessage('loadPersonal', { words: [...personalDictionary] }).catch(() => { /* worker unavailable */ })
}

/**
 * Get all words in personal dictionary
 */
export function getPersonalDictionary(): string[] {
    return [...personalDictionary]
}

/**
 * Check if worker is ready
 */
export function isWorkerReady(): boolean {
    return worker !== null
}

// Auto-initialize on import
initSpellCheckWorker()
