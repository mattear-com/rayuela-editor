/**
 * SpellCheck Web Worker
 * Runs Typo.js in a background thread for non-blocking spell checking
 */
import Typo from 'typo-js'
import { debugLog } from '../utils/debug'

export type SpellCheckLanguage = 'es' | 'en' | 'pt' | 'it'

// Cached dictionaries
const dictionaries: Map<SpellCheckLanguage, Typo> = new Map()
const wordCache: Map<string, boolean> = new Map()

// Personal dictionary
let personalDictionary: Set<string> = new Set()

// Message types
interface WorkerMessage {
    id: number
    type: 'loadDictionary' | 'checkWord' | 'checkWords' | 'getSuggestions' | 'addToPersonal' | 'loadPersonal'
    payload: any
}

interface WorkerResponse {
    id: number
    type: string
    success: boolean
    data?: any
    error?: string
}

/**
 * Load a dictionary for a specific language
 */
async function loadDictionary(lang: SpellCheckLanguage): Promise<boolean> {
    if (dictionaries.has(lang)) {
        return true
    }

    debugLog(`[SpellCheck Worker] Loading dictionary: ${lang}`)

    try {
        // Respect Vite's base URL (the web build is served under /app/, where "/dictionaries" 404s)
        const base = import.meta.env.BASE_URL || '/'
        const [affResponse, dicResponse] = await Promise.all([
            fetch(`${base}dictionaries/${lang}.aff`),
            fetch(`${base}dictionaries/${lang}.dic`)
        ])

        if (!affResponse.ok || !dicResponse.ok) {
            throw new Error(`Failed to fetch dictionary files for ${lang}`)
        }

        const affData = await affResponse.text()
        const dicData = await dicResponse.text()

        const typo = new Typo(lang, affData, dicData)
        dictionaries.set(lang, typo)

        debugLog(`[SpellCheck Worker] Dictionary loaded: ${lang}`)
        return true
    } catch (error) {
        console.error(`[SpellCheck Worker] Failed to load dictionary ${lang}:`, error)
        throw error
    }
}

/**
 * Check if a word is spelled correctly
 */
function checkWord(word: string, lang: SpellCheckLanguage): boolean {
    // Skip very short words, numbers, URLs, etc.
    if (word.length < 2) return true
    if (/^\d+$/.test(word)) return true
    if (/^https?:\/\//.test(word)) return true
    if (/^@\w+/.test(word)) return true

    const lowerWord = word.toLowerCase()

    // Check personal dictionary first
    if (personalDictionary.has(lowerWord)) return true

    // Check cache — keyed by the exact word: spelling is case-sensitive ("maría" is wrong,
    // "María" is right), so a lowercase key let one casing poison the verdict for the other
    const cacheKey = `${lang}:${word}`
    if (wordCache.has(cacheKey)) {
        return wordCache.get(cacheKey)!
    }

    // Check with Typo.js
    const typo = dictionaries.get(lang)
    if (!typo) {
        console.warn(`[SpellCheck Worker] Dictionary not loaded for ${lang}`)
        return true
    }

    const isCorrect = typo.check(word)
    wordCache.set(cacheKey, isCorrect)

    // Limit cache size
    if (wordCache.size > 5000) {
        const firstKey = wordCache.keys().next().value
        if (firstKey) wordCache.delete(firstKey)
    }

    return isCorrect
}

/**
 * Check multiple words at once (batch)
 */
function checkWords(words: { word: string; from: number; to: number }[], lang: SpellCheckLanguage): { word: string; from: number; to: number; isCorrect: boolean }[] {
    return words.map(({ word, from, to }) => ({
        word,
        from,
        to,
        isCorrect: checkWord(word, lang)
    }))
}

/**
 * Get spelling suggestions for a word
 */
function getSuggestions(word: string, lang: SpellCheckLanguage, limit: number = 5): string[] {
    const typo = dictionaries.get(lang)
    if (!typo) return []

    try {
        const suggestions = typo.suggest(word)
        return suggestions.slice(0, limit)
    } catch {
        return []
    }
}

// Handle incoming messages
self.onmessage = async (event: MessageEvent<WorkerMessage>) => {
    const { id, type, payload } = event.data

    const respond = (success: boolean, data?: any, error?: string) => {
        const response: WorkerResponse = { id, type, success, data, error }
        self.postMessage(response)
    }

    try {
        switch (type) {
            case 'loadDictionary': {
                await loadDictionary(payload.lang)
                respond(true)
                break
            }

            case 'checkWord': {
                const isCorrect = checkWord(payload.word, payload.lang)
                respond(true, { isCorrect })
                break
            }

            case 'checkWords': {
                const results = checkWords(payload.words, payload.lang)
                respond(true, { results })
                break
            }

            case 'getSuggestions': {
                const suggestions = getSuggestions(payload.word, payload.lang, payload.limit)
                respond(true, { suggestions })
                break
            }

            case 'addToPersonal': {
                personalDictionary.add(payload.word.toLowerCase())
                // Clear cache for this word (any casing)
                {
                    const lower = payload.word.toLowerCase()
                    for (const key of [...wordCache.keys()]) {
                        if (key.slice(key.indexOf(':') + 1).toLowerCase() === lower) wordCache.delete(key)
                    }
                }
                respond(true)
                break
            }

            case 'loadPersonal': {
                personalDictionary = new Set(payload.words.map((w: string) => w.toLowerCase()))
                respond(true)
                break
            }

            default:
                respond(false, undefined, `Unknown message type: ${type}`)
        }
    } catch (error) {
        respond(false, undefined, error instanceof Error ? error.message : 'Unknown error')
    }
}

debugLog('[SpellCheck Worker] Initialized')
