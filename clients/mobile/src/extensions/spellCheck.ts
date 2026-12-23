/**
 * SpellCheck Extension for TipTap
 * Offline spellcheck with custom decorations and suggestions popup
 */
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import {
    checkWord,
    getSuggestions,
    addToPersonalDictionary,
    type SpellCheckLanguage
} from '../services/spellCheckService'
import { debugLog } from '../utils/debug'

export interface SpellCheckOptions {
    language: SpellCheckLanguage
    enabled: boolean
    debounceMs: number
}

export interface SpellError {
    word: string
    from: number
    to: number
    suggestions: string[]
}

// Plugin key for accessing state
export const spellCheckPluginKey = new PluginKey<{
    decorations: DecorationSet
    errors: SpellError[]
}>('spellCheck')

// Event for showing suggestions popup
export const SpellCheckEvents = {
    showSuggestions: 'spellcheck:show-suggestions',
    hideSuggestions: 'spellcheck:hide-suggestions',
    runCheck: 'spellcheck:run',
    ignoreWord: 'spellcheck:ignore-word',
}

// Ignored words - persisted in localStorage
const IGNORED_WORDS_KEY = 'rayuela-ignored-words'
const ignoredWords: Set<string> = new Set()

// Load ignored words from localStorage on init
function loadIgnoredWords(): void {
    try {
        const saved = localStorage.getItem(IGNORED_WORDS_KEY)
        debugLog('[SpellCheck] Loading ignored words from localStorage:', saved)
        if (saved) {
            const words = JSON.parse(saved) as string[]
            words.forEach(w => ignoredWords.add(w.toLowerCase()))
            debugLog('[SpellCheck] Loaded ignored words:', [...ignoredWords])
        }
    } catch (e) {
        console.warn('[SpellCheck] Failed to load ignored words:', e)
    }
}

// Save ignored words to localStorage
function saveIgnoredWords(): void {
    try {
        localStorage.setItem(IGNORED_WORDS_KEY, JSON.stringify([...ignoredWords]))
        debugLog('[SpellCheck] Saved ignored words:', [...ignoredWords])
    } catch (e) {
        console.warn('[SpellCheck] Failed to save ignored words:', e)
    }
}

// Initialize on module load
loadIgnoredWords()

// Export function to check if word is ignored
export function isWordIgnored(word: string): boolean {
    const isIgnored = ignoredWords.has(word.toLowerCase())
    if (isIgnored) {
        debugLog('[SpellCheck] Word is ignored:', word)
    }
    return isIgnored
}

// Export function to ignore a word (persisted to localStorage)
export function ignoreWord(word: string): void {
    const lowerWord = word.toLowerCase()
    ignoredWords.add(lowerWord)
    saveIgnoredWords()
    debugLog('[SpellCheck] Added to ignored words:', lowerWord)
}

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        spellCheck: {
            runSpellCheck: () => ReturnType
            replaceWord: (from: number, to: number, replacement: string) => ReturnType
            addToDictionary: (word: string) => ReturnType
        }
    }
}

export const SpellCheck = Extension.create<SpellCheckOptions>({
    name: 'spellCheck',

    addOptions() {
        return {
            language: 'en' as SpellCheckLanguage,
            enabled: true,
            debounceMs: 500,
        }
    },

    onCreate() {
        const editor = this.editor

        // Listen for spellcheck:run events to force a re-check
        const handleRunCheck = () => {
            const { view } = editor
            if (view && this.options.enabled) {
                const tr = view.state.tr.setMeta('spellcheck:init', {
                    enabled: this.options.enabled,
                    language: this.options.language
                })
                view.dispatch(tr)
            }
        }

        window.addEventListener(SpellCheckEvents.runCheck, handleRunCheck)

            // Store cleanup function
            ; (this as any)._cleanupListeners = () => {
                window.removeEventListener(SpellCheckEvents.runCheck, handleRunCheck)
            }

        // Trigger initial spell check after editor is created
        if (this.options.enabled) {
            setTimeout(() => {
                // Force a transaction to trigger spell check
                if (editor.isDestroyed) return
                const { view } = editor
                if (view) {
                    const tr = view.state.tr.setMeta('spellcheck:init', true)
                    view.dispatch(tr)
                }
            }, 500)
        }
    },

    onDestroy() {
        // Cleanup listeners
        if ((this as any)._cleanupListeners) {
            (this as any)._cleanupListeners()
        }
    },

    addCommands() {
        return {
            runSpellCheck: () => () => {
                const event = new CustomEvent('spellcheck:run')
                window.dispatchEvent(event)
                return true
            },
            replaceWord: (from: number, to: number, replacement: string) => ({ tr, dispatch }) => {
                if (dispatch) {
                    tr.replaceWith(from, to, this.editor.schema.text(replacement))
                    dispatch(tr)
                }
                return true
            },
            addToDictionary: (word: string) => () => {
                addToPersonalDictionary(word)
                const event = new CustomEvent('spellcheck:run')
                window.dispatchEvent(event)
                return true
            },
        }
    },

    addProseMirrorPlugins() {
        const extension = this
        let debounceTimer: ReturnType<typeof setTimeout> | null = null
        let currentErrors: SpellError[] = []

        // Note: checkDocument logic is now inlined in apply() to use dynamic language from meta

        return [
            new Plugin({
                key: spellCheckPluginKey,
                state: {
                    init() {
                        return {
                            decorations: DecorationSet.empty,
                            errors: []
                        }
                    },
                    apply(tr, value, _oldState, _newState) {
                        // Map decorations through document changes
                        let decorations = value.decorations.map(tr.mapping, tr.doc)

                        // Check for init trigger (may include settings) or document change
                        const initMeta = tr.getMeta('spellcheck:init')
                        const isInit = !!initMeta

                        // Get current settings from meta (if available) or fall back to extension options
                        // The settings meta is the only way the editor tells us the user changed
                        // them (options are fixed at creation). Remember them, otherwise later
                        // edits re-check with the creation-time values: underlines come back after
                        // turning spell check off, or the previous language is used.
                        if (initMeta && typeof initMeta === 'object') {
                            extension.options.enabled = initMeta.enabled
                            extension.options.language = initMeta.language
                        }
                        if (tr.getMeta('spellcheck:clear')) {
                            extension.options.enabled = false
                        }
                        const currentEnabled = extension.options.enabled
                        const currentLanguage = extension.options.language

                        // If document changed OR init triggered, schedule spell check
                        if ((tr.docChanged || isInit) && currentEnabled) {
                            if (debounceTimer) clearTimeout(debounceTimer)

                            // Capture the language for use in the async callback
                            const langToUse = currentLanguage

                            debounceTimer = setTimeout(async () => {
                                if (extension.editor.isDestroyed) return
                                const { view } = extension.editor
                                if (!view) return

                                // Use CURRENT doc for checking (not the stale newState.doc)
                                const currentDoc = view.state.doc

                                // Run spell check with the captured language
                                debugLog('[SpellCheck] Running check with lang:', langToUse)
                                const errors: SpellError[] = []
                                const promises: Promise<void>[] = []

                                currentDoc.descendants((node: any, pos: number) => {
                                    if (node.isText) {
                                        const nodeText = node.text || ''
                                        // Match words including contractions (e.g. wouldn't, it's, they're)
                                        // Apostrophes (straight ' and curly ') are treated as part of the word
                                        const localRegex = /[a-záéíóúüñàèìòùâêîôûäëïöüç]+(?:['''][a-záéíóúüñàèìòùâêîôûäëïöüç]+)*/gi
                                        let localMatch: RegExpExecArray | null

                                        while ((localMatch = localRegex.exec(nodeText)) !== null) {
                                            const word = localMatch[0]
                                            const from = pos + localMatch.index
                                            const to = from + word.length

                                            // Skip very short words (single letters)
                                            if (word.length < 2) continue

                                            // Skip if word is ignored for this session
                                            if (isWordIgnored(word)) {
                                                continue
                                            }

                                            const promise = (async () => {
                                                const isCorrect = await checkWord(word, langToUse)
                                                if (!isCorrect) {
                                                    const suggestions = await getSuggestions(word, langToUse)
                                                    errors.push({ word, from, to, suggestions })
                                                }
                                            })()

                                            promises.push(promise)
                                        }
                                    }
                                    return true
                                })

                                await Promise.all(promises)

                                // The check is async: bail out if the editor went away, spell check was
                                // turned off, or the doc changed meanwhile (positions would be wrong;
                                // that change already scheduled a fresh check).
                                if (extension.editor.isDestroyed || !extension.options.enabled) return
                                if (view.state.doc !== currentDoc) return

                                currentErrors = errors

                                debugLog('[SpellCheck] Found', errors.length, 'errors:', errors.map(e => e.word))

                                // Create decorations for errors with validated positions
                                const decos: Decoration[] = []
                                for (const error of errors) {
                                    // Validate positions are still valid in current doc
                                    if (error.from >= 0 && error.to <= currentDoc.content.size) {
                                        decos.push(Decoration.inline(error.from, error.to, {
                                            class: 'spell-error',
                                            'data-word': error.word,
                                            'data-suggestions': error.suggestions.join(','),
                                        }))
                                    }
                                }

                                debugLog('[SpellCheck] Dispatching', decos.length, 'decorations')

                                // Dispatch transaction to update decorations
                                const updateTr = view.state.tr.setMeta(spellCheckPluginKey, {
                                    decorations: DecorationSet.create(currentDoc, decos),
                                    errors
                                })
                                view.dispatch(updateTr)
                            }, extension.options.debounceMs)
                        }

                        // Check for clear command (when spell check is disabled)
                        const clearMeta = tr.getMeta('spellcheck:clear')
                        if (clearMeta) {
                            if (debounceTimer) clearTimeout(debounceTimer)
                            currentErrors = []
                            debugLog('[SpellCheck] Cleared decorations')
                            return {
                                decorations: DecorationSet.empty,
                                errors: []
                            }
                        }

                        // Check for meta updates
                        const meta = tr.getMeta(spellCheckPluginKey)
                        if (meta) {
                            return meta
                        }

                        return { decorations, errors: currentErrors }
                    }
                },
                props: {
                    decorations(state) {
                        return this.getState(state)?.decorations ?? DecorationSet.empty
                    },
                    handleClick(view, pos, event) {
                        const target = event.target as HTMLElement

                        // Ignore clicks on links/anchors - let them navigate normally
                        if (target.tagName === 'A' || target.closest('a')) {
                            return false
                        }

                        if (target.classList.contains('spell-error')) {
                            const word = target.getAttribute('data-word') || ''
                            const suggestions = (target.getAttribute('data-suggestions') || '').split(',').filter(Boolean)
                            const rect = target.getBoundingClientRect()

                            // Find the from/to positions
                            // Use the decoration under the click: it is mapped through edits and
                            // identifies THIS occurrence (looking the word up in the error list
                            // returned the first occurrence, so the wrong one got replaced).
                            const state = spellCheckPluginKey.getState(view.state)
                            const deco = state?.decorations.find(pos, pos)
                                .find(d => view.state.doc.textBetween(d.from, d.to) === word)
                            const error = deco ?? state?.errors.find(e => e.word === word)

                            // Dispatch custom event for popup
                            window.dispatchEvent(new CustomEvent(SpellCheckEvents.showSuggestions, {
                                detail: {
                                    word,
                                    suggestions,
                                    position: { x: rect.left, y: rect.bottom + 4 },
                                    from: error?.from ?? pos,
                                    to: error?.to ?? pos + word.length
                                }
                            }))

                            return true
                        }
                        return false
                    }
                }
            })
        ]
    },
})

export default SpellCheck
