/**
 * Search and Replace Extension for TipTap
 * Custom implementation with ProseMirror decorations
 */
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export interface SearchReplaceOptions {
    searchTerm: string
    replaceTerm: string
    caseSensitive: boolean
    useRegex: boolean
}

export interface SearchReplaceStorage {
    results: { from: number; to: number }[]
    currentIndex: number
}

const searchReplacePluginKey = new PluginKey('searchReplace')

// Bring a match into view. ProseMirror's own scrollIntoView does nothing while the
// focus is in the find bar (the DOM selection is outside the editor), so scroll the DOM.
function scrollResultIntoView(editor: { view: { domAtPos: (pos: number) => { node: Node } } }, pos: number) {
    try {
        const { node } = editor.view.domAtPos(pos)
        const el = node instanceof HTMLElement ? node : node.parentElement
        el?.scrollIntoView({ block: 'center' })
    } catch {
        // position not rendered — ignore
    }
}

// Events for communication with UI
export const SearchReplaceEvents = {
    resultsUpdated: 'searchreplace:results',
}

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        searchReplace: {
            setSearchTerm: (term: string) => ReturnType
            setReplaceTerm: (term: string) => ReturnType
            setCaseSensitive: (enabled: boolean) => ReturnType
            setUseRegex: (enabled: boolean) => ReturnType
            findNext: () => ReturnType
            findPrevious: () => ReturnType
            replaceCurrentResult: () => ReturnType
            replaceAll: () => ReturnType
            clearSearch: () => ReturnType
        }
    }
}

export const SearchReplace = Extension.create<SearchReplaceOptions, SearchReplaceStorage>({
    name: 'searchReplace',

    addOptions() {
        return {
            searchTerm: '',
            replaceTerm: '',
            caseSensitive: false,
            useRegex: false,
        }
    },

    addStorage() {
        return {
            results: [],
            currentIndex: -1,
        }
    },

    addCommands() {
        return {
            setSearchTerm: (term: string) => ({ editor }) => {
                this.options.searchTerm = term
                const tr = editor.view.state.tr.setMeta(searchReplacePluginKey, { type: 'search' })
                editor.view.dispatch(tr)
                return true
            },

            setReplaceTerm: (term: string) => () => {
                this.options.replaceTerm = term
                return true
            },

            setCaseSensitive: (enabled: boolean) => ({ editor }) => {
                this.options.caseSensitive = enabled
                const tr = editor.view.state.tr.setMeta(searchReplacePluginKey, { type: 'search' })
                editor.view.dispatch(tr)
                return true
            },

            setUseRegex: (enabled: boolean) => ({ editor }) => {
                this.options.useRegex = enabled
                const tr = editor.view.state.tr.setMeta(searchReplacePluginKey, { type: 'search' })
                editor.view.dispatch(tr)
                return true
            },

            findNext: () => ({ editor }) => {
                const { results, currentIndex } = this.storage
                if (results.length === 0) return false

                const newIndex = currentIndex < results.length - 1 ? currentIndex + 1 : 0
                this.storage.currentIndex = newIndex

                // Scroll to result
                const result = results[newIndex]
                editor.commands.setTextSelection({ from: result.from, to: result.to })

                // Update decorations
                const tr = editor.view.state.tr.setMeta(searchReplacePluginKey, { type: 'navigate' })
                editor.view.dispatch(tr)
                scrollResultIntoView(editor, result.from)

                return true
            },

            findPrevious: () => ({ editor }) => {
                const { results, currentIndex } = this.storage
                if (results.length === 0) return false

                const newIndex = currentIndex > 0 ? currentIndex - 1 : results.length - 1
                this.storage.currentIndex = newIndex

                // Scroll to result
                const result = results[newIndex]
                editor.commands.setTextSelection({ from: result.from, to: result.to })

                // Update decorations
                const tr = editor.view.state.tr.setMeta(searchReplacePluginKey, { type: 'navigate' })
                editor.view.dispatch(tr)
                scrollResultIntoView(editor, result.from)

                return true
            },

            replaceCurrentResult: () => ({ editor }) => {
                const { results, currentIndex } = this.storage
                if (results.length === 0 || currentIndex < 0) return false

                const result = results[currentIndex]
                const { tr } = editor.view.state
                tr.insertText(this.options.replaceTerm, result.from, result.to)
                // The plugin re-runs the search on every doc change, so results are refreshed
                editor.view.dispatch(tr)

                return true
            },

            replaceAll: () => ({ editor }) => {
                const { results } = this.storage
                if (results.length === 0) return false

                // Replace from end to start to preserve positions
                const sortedResults = [...results].sort((a, b) => b.from - a.from)

                const { tr } = editor.view.state
                for (const result of sortedResults) {
                    tr.insertText(this.options.replaceTerm, result.from, result.to)
                }
                // The plugin re-runs the search on this doc change, which refreshes
                // results, decorations and the counter shown in the UI
                editor.view.dispatch(tr)

                return true
            },

            clearSearch: () => ({ editor }) => {
                this.options.searchTerm = ''
                this.storage.results = []
                this.storage.currentIndex = -1

                const tr = editor.view.state.tr.setMeta(searchReplacePluginKey, { type: 'clear' })
                editor.view.dispatch(tr)

                return true
            },
        }
    },

    addProseMirrorPlugins() {
        const extension = this

        return [
            new Plugin({
                key: searchReplacePluginKey,
                state: {
                    init() {
                        return DecorationSet.empty
                    },
                    apply(tr, decorationSet, _oldState, newState) {
                        const meta = tr.getMeta(searchReplacePluginKey)

                        if (meta?.type === 'clear') {
                            extension.storage.results = []
                            extension.storage.currentIndex = -1
                            return DecorationSet.empty
                        }

                        // Re-search on doc changes too: stored result positions would otherwise go
                        // stale and "Replace" would overwrite whatever now sits at the old offsets
                        if (meta?.type === 'search' || meta?.type === 'navigate' || (tr.docChanged && extension.options.searchTerm)) {
                            const searchTerm = extension.options.searchTerm

                            if (!searchTerm) {
                                extension.storage.results = []
                                extension.storage.currentIndex = -1
                                return DecorationSet.empty
                            }

                            // Find all matches
                            const results: { from: number; to: number }[] = []
                            const doc = newState.doc

                            let searchPattern: RegExp | null = null
                            try {
                                if (extension.options.useRegex) {
                                    searchPattern = new RegExp(
                                        searchTerm,
                                        extension.options.caseSensitive ? 'g' : 'gi'
                                    )
                                } else {
                                    const escaped = searchTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                                    searchPattern = new RegExp(
                                        escaped,
                                        extension.options.caseSensitive ? 'g' : 'gi'
                                    )
                                }
                            } catch (e) {
                                searchPattern = null
                            }

                            if (searchPattern) {
                                const pattern = searchPattern
                                doc.descendants((node, pos) => {
                                    if (!node.isTextblock) return true

                                    // Search runs of adjacent text nodes together, not each text node:
                                    // a word that is partly bold/italic/linked is split across several
                                    // text nodes and would never match otherwise.
                                    const searchRun = (runText: string, runStart: number) => {
                                        pattern.lastIndex = 0
                                        let match
                                        while ((match = pattern.exec(runText)) !== null) {
                                            if (match[0].length === 0) {
                                                // Zero-length match (regex like "a*"): advance or loop forever
                                                pattern.lastIndex++
                                                continue
                                            }
                                            results.push({
                                                from: runStart + match.index,
                                                to: runStart + match.index + match[0].length,
                                            })
                                        }
                                    }

                                    let runText = ''
                                    let runStart = 0
                                    node.forEach((child, offset) => {
                                        if (child.isText && child.text) {
                                            if (!runText) runStart = pos + 1 + offset
                                            runText += child.text
                                        } else if (runText) {
                                            searchRun(runText, runStart)
                                            runText = ''
                                        }
                                    })
                                    if (runText) searchRun(runText, runStart)
                                    return false
                                })
                            }

                            extension.storage.results = results

                            // Keep current index valid
                            if (extension.storage.currentIndex >= results.length) {
                                extension.storage.currentIndex = results.length - 1
                            }
                            if (extension.storage.currentIndex < 0 && results.length > 0) {
                                extension.storage.currentIndex = 0
                            }

                            // Emit event for UI
                            window.dispatchEvent(new CustomEvent(SearchReplaceEvents.resultsUpdated, {
                                detail: {
                                    count: results.length,
                                    currentIndex: extension.storage.currentIndex,
                                }
                            }))

                            // Create decorations
                            const decorations: Decoration[] = results.map((result, index) => {
                                const isCurrent = index === extension.storage.currentIndex
                                return Decoration.inline(result.from, result.to, {
                                    class: isCurrent ? 'search-result current' : 'search-result',
                                })
                            })

                            return DecorationSet.create(doc, decorations)
                        }

                        // Map through document changes
                        if (tr.docChanged) {
                            return decorationSet.map(tr.mapping, tr.doc)
                        }

                        return decorationSet
                    },
                },
                props: {
                    decorations(state) {
                        return this.getState(state)
                    },
                },
            }),
        ]
    },

    addKeyboardShortcuts() {
        return {
            'Mod-f': () => {
                window.dispatchEvent(new CustomEvent('searchreplace:open'))
                return true
            },
            'Escape': () => {
                if (this.options.searchTerm) {
                    this.editor.commands.clearSearch()
                    window.dispatchEvent(new CustomEvent('searchreplace:close'))
                    return true
                }
                return false
            },
        }
    },
})
