/**
 * Global Search & Replace Panel
 * Search across all project documents with grouped results,
 * breadcrumb paths, context highlighting, and multi-level replace.
 * Uses Web Worker for off-thread search performance.
 * Activated with Cmd+Shift+F
 */
import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import {
    Search, X, Replace, CaseSensitive, WholeWord, Regex,
    ChevronDown, ChevronRight, FileText, FolderOpen
} from 'lucide-react'
import { useEditorStore } from '../../stores/editor'
import type { BinderNode } from '../../stores/editor'
import './GlobalSearchPanel.css'
import { trackSearch } from '../../services/telemetry'

interface SearchMatch {
    index: number
    matchText: string
    contextBefore: string
    contextAfter: string
}

interface DocResult {
    docId: string
    docTitle: string
    breadcrumb: string
    matches: SearchMatch[]
}

interface GlobalSearchPanelProps {
    isOpen: boolean
    onClose: () => void
    onNavigate: (docId: string) => void
}

export function GlobalSearchPanel({ isOpen, onClose, onNavigate }: GlobalSearchPanelProps) {
    const [searchTerm, setSearchTerm] = useState('')
    const { t } = useTranslation()
    const [replaceTerm, setReplaceTerm] = useState('')
    const [caseSensitive, setCaseSensitive] = useState(false)
    const [wholeWord, setWholeWord] = useState(false)
    const [useRegex, setUseRegex] = useState(false)
    const [showReplace, setShowReplace] = useState(false)
    const [collapsedDocs, setCollapsedDocs] = useState<Set<string>>(new Set())
    const [activeMatchDocId, setActiveMatchDocId] = useState<string | null>(null)
    const [results, setResults] = useState<DocResult[]>([])
    const [totalMatches, setTotalMatches] = useState(0)
    const [searchError, setSearchError] = useState<string | null>(null)
    const [isSearching, setIsSearching] = useState(false)

    const searchInputRef = useRef<HTMLInputElement>(null)
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const workerRef = useRef<Worker | null>(null)
    const [debouncedTerm, setDebouncedTerm] = useState('')

    const { documents, currentProjectId, projects, updateDocument, setCurrentDocument } = useEditorStore()

    // Initialize Web Worker
    useEffect(() => {
        workerRef.current = new Worker(
            new URL('../../workers/globalSearchWorker.ts', import.meta.url),
            { type: 'module' }
        )

        workerRef.current.onmessage = (e) => {
            const { results: workerResults, totalMatches: total, error } = e.data
            if (error) {
                setSearchError(error)
                setResults([])
                setTotalMatches(0)
            } else {
                setSearchError(null)
                // Attach breadcrumbs on main thread (needs DOM access for project data)
                setResults(workerResults)
                setTotalMatches(total)
            }
            setIsSearching(false)
            if (!error && total > 0) trackSearch('global')
        }

        return () => {
            workerRef.current?.terminate()
            workerRef.current = null
        }
    }, [])

    // Focus input when opened
    useEffect(() => {
        if (isOpen) {
            setTimeout(() => searchInputRef.current?.focus(), 150)
        }
    }, [isOpen])

    // Debounce search
    useEffect(() => {
        if (debounceRef.current) clearTimeout(debounceRef.current)
        debounceRef.current = setTimeout(() => {
            setDebouncedTerm(searchTerm)
        }, 300)
        return () => {
            if (debounceRef.current) clearTimeout(debounceRef.current)
        }
    }, [searchTerm])

    // Build breadcrumb path for a document
    const getBreadcrumb = useCallback((docId: string): string => {
        if (!currentProjectId) return ''
        const project = projects.find(p => p.id === currentProjectId)
        if (!project) return ''

        const path: string[] = []
        const findPath = (node: BinderNode, trail: string[]): boolean => {
            const name = node.title || node.name || ''
            if (node.id === docId || node.documentId === docId) {
                path.push(...trail)
                return true
            }
            if (node.children) {
                for (const child of node.children) {
                    if (findPath(child, [...trail, name])) return true
                }
            }
            return false
        }

        if (project.binder?.children) {
            for (const child of project.binder.children) {
                if (findPath(child, [])) break
            }
        }
        return path.filter(Boolean).join(' / ')
    }, [currentProjectId, projects])

    // Send search to Web Worker
    useEffect(() => {
        if (!debouncedTerm || debouncedTerm.length < 2) {
            setResults([])
            setTotalMatches(0)
            setSearchError(null)
            return
        }

        if (!workerRef.current) return

        // Prepare documents array for worker
        const docsArray: Array<{ docId: string; docTitle: string; content: string }> = []
        documents.forEach((doc, docId) => {
            docsArray.push({ docId, docTitle: doc.title, content: doc.content })
        })

        setIsSearching(true)
        workerRef.current.postMessage({
            type: 'search',
            documents: docsArray,
            searchTerm: debouncedTerm,
            caseSensitive,
            wholeWord,
            useRegex,
        })
    }, [debouncedTerm, caseSensitive, wholeWord, useRegex, documents])

    // Add breadcrumbs to results (needs main thread for store access)
    const resultsWithBreadcrumbs: DocResult[] = useMemo(() => {
        return results.map(r => ({
            ...r,
            breadcrumb: getBreadcrumb(r.docId),
        }))
    }, [results, getBreadcrumb])

    const totalDocs = resultsWithBreadcrumbs.length

    // Build regex for replace (on main thread)
    const buildReplaceRegex = useCallback((): RegExp | null => {
        if (!debouncedTerm) return null
        const flags = caseSensitive ? 'g' : 'gi'
        try {
            let pattern: string
            if (useRegex) {
                pattern = wholeWord ? `(?<![0-9A-Za-z_\\u00C0-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF])(?:${debouncedTerm})(?![0-9A-Za-z_\\u00C0-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF])` : debouncedTerm
            } else {
                const escaped = debouncedTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                pattern = wholeWord ? `(?<![0-9A-Za-z_\\u00C0-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF])${escaped}(?![0-9A-Za-z_\\u00C0-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF])` : escaped
            }
            return new RegExp(pattern, flags)
        } catch {
            return null
        }
    }, [debouncedTerm, caseSensitive, wholeWord, useRegex])

    // Replace in a single document's HTML content
    const replaceInDoc = useCallback((docId: string, replaceAll: boolean) => {
        const doc = documents.get(docId)
        if (!doc || !debouncedTerm) return

        const regex = buildReplaceRegex()
        if (!regex) return

        try {
            // <template> is inert: parsing the document doesn't re-fetch its images
            const div = document.createElement('template')
            div.innerHTML = doc.content

            const walker = document.createTreeWalker(div.content, NodeFilter.SHOW_TEXT)
            const textNodes: Text[] = []
            let node: Text | null
            while ((node = walker.nextNode() as Text | null)) {
                textNodes.push(node)
            }

            let replacementCount = 0
            for (const textNode of textNodes) {
                const text = textNode.textContent || ''
                regex.lastIndex = 0
                if (regex.test(text)) {
                    regex.lastIndex = 0
                    if (replaceAll) {
                        // Literal mode: "$&", "$1", "$$" in the replacement are inserted as typed
                        textNode.textContent = useRegex
                            ? text.replace(regex, replaceTerm)
                            : text.replace(regex, () => replaceTerm)
                        replacementCount++
                    } else if (replacementCount === 0) {
                        textNode.textContent = text.replace(regex, (matched) => {
                            if (replacementCount === 0) {
                                replacementCount++
                                return replaceTerm
                            }
                            return matched
                        })
                        if (replacementCount > 0) break
                    }
                }
            }

            if (replacementCount > 0) {
                updateDocument(docId, div.innerHTML)
            }
        } catch {
            // Invalid regex, ignore
        }
    }, [documents, debouncedTerm, buildReplaceRegex, replaceTerm, useRegex, updateDocument])

    // Replace all across all documents
    const handleReplaceAll = useCallback(() => {
        for (const result of resultsWithBreadcrumbs) {
            replaceInDoc(result.docId, true)
        }
    }, [resultsWithBreadcrumbs, replaceInDoc])

    // Replace all in a single document
    const handleReplaceInDoc = useCallback((docId: string) => {
        replaceInDoc(docId, true)
    }, [replaceInDoc])

    // Replace one
    const handleReplaceOne = useCallback(() => {
        if (resultsWithBreadcrumbs.length > 0) {
            const targetDoc = activeMatchDocId
                ? resultsWithBreadcrumbs.find(r => r.docId === activeMatchDocId)
                : resultsWithBreadcrumbs[0]
            if (targetDoc) {
                replaceInDoc(targetDoc.docId, false)
            }
        }
    }, [resultsWithBreadcrumbs, activeMatchDocId, replaceInDoc])

    // Toggle collapsed doc
    const toggleCollapsed = useCallback((docId: string) => {
        setCollapsedDocs(prev => {
            const next = new Set(prev)
            if (next.has(docId)) {
                next.delete(docId)
            } else {
                next.add(docId)
            }
            return next
        })
    }, [])

    // Navigate to match and select text in editor
    const handleMatchClick = useCallback((docId: string, match: SearchMatch, occurrenceIndex: number) => {
        setActiveMatchDocId(docId)
        setCurrentDocument(docId)
        onNavigate(docId)
        // Dispatch event for TipTap to find and select the match
        console.log('[GlobalSearch] Dispatching select event:', { searchTerm: debouncedTerm, occurrenceIndex, matchText: match.matchText })
        setTimeout(() => {
            console.log('[GlobalSearch] Firing globalsearch:select event now')
            window.dispatchEvent(new CustomEvent('globalsearch:select', {
                detail: {
                    searchTerm: debouncedTerm,
                    matchText: match.matchText,
                    occurrenceIndex, // Nth match (0-based) in this document
                    caseSensitive,
                    useRegex,
                    wholeWord,
                }
            }))
        }, 500) // Delay to let the editor load the new document
    }, [setCurrentDocument, onNavigate, debouncedTerm, caseSensitive, useRegex, wholeWord])

    // Keyboard handler
    const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
        if (e.key === 'Escape') {
            onClose()
        }
    }, [onClose])

    if (!isOpen) return null

    return createPortal(
        <div className="global-search-overlay" onKeyDown={handleKeyDown}>
            <div className="global-search-panel">
                {/* Header */}
                <div className="global-search-header">
                    <Search size={16} className="global-search-header-icon" />
                    <span className="global-search-title">Search & Replace</span>
                    <button className="global-search-close" onClick={onClose} title="Close (Esc)">
                        <X size={16} />
                    </button>
                </div>

                {/* Search Input Row */}
                <div className="global-search-inputs">
                    <div className="global-search-row">
                        <Search size={14} className="global-search-input-icon" />
                        <input
                            ref={searchInputRef}
                            type="text"
                            className="global-search-input"
                            placeholder={useRegex ? t('globalSearch.regexPlaceholder') : t('globalSearch.searchPlaceholder')}
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            onKeyDown={handleKeyDown}
                        />
                        <button
                            className={`global-search-toggle ${caseSensitive ? 'active' : ''}`}
                            onClick={() => setCaseSensitive(!caseSensitive)}
                            title={t('globalSearch.caseSensitive')}
                        >
                            <CaseSensitive size={14} />
                        </button>
                        <button
                            className={`global-search-toggle ${wholeWord ? 'active' : ''}`}
                            onClick={() => setWholeWord(!wholeWord)}
                            title={t('globalSearch.wholeWord')}
                        >
                            <WholeWord size={14} />
                        </button>
                        <button
                            className={`global-search-toggle ${useRegex ? 'active' : ''}`}
                            onClick={() => setUseRegex(!useRegex)}
                            title={t('globalSearch.regex')}
                        >
                            <Regex size={14} />
                        </button>
                        <button
                            className={`global-search-toggle ${showReplace ? 'active' : ''}`}
                            onClick={() => setShowReplace(!showReplace)}
                            title={t('globalSearch.toggleReplace')}
                        >
                            <Replace size={14} />
                        </button>
                    </div>

                    {/* Replace Row */}
                    {showReplace && (
                        <div className="global-search-row replace-row">
                            <Replace size={14} className="global-search-input-icon" />
                            <input
                                type="text"
                                className="global-search-input"
                                placeholder={t('globalSearch.replaceWith')}
                                value={replaceTerm}
                                onChange={(e) => setReplaceTerm(e.target.value)}
                                onKeyDown={handleKeyDown}
                            />
                            <button
                                className="global-search-action"
                                onClick={handleReplaceOne}
                                disabled={totalMatches === 0 || !replaceTerm}
                                title={t('globalSearch.replaceCurrent')}
                            >
                                1
                            </button>
                            <button
                                className="global-search-action primary"
                                onClick={handleReplaceAll}
                                disabled={totalMatches === 0 || !replaceTerm}
                                title={t('globalSearch.replaceAll')}
                            >
                                All
                            </button>
                        </div>
                    )}
                </div>

                {/* Results Counter */}
                {debouncedTerm.length >= 2 && (
                    <div className="global-search-counter">
                        {searchError ? (
                            <span className="search-error">⚠ {searchError}</span>
                        ) : isSearching ? (
                            <span className="searching">Searching...</span>
                        ) : totalMatches > 0 ? (
                            <span>
                                <strong>{totalMatches}</strong> {totalMatches === 1 ? 'result' : 'results'} in <strong>{totalDocs}</strong> {totalDocs === 1 ? 'document' : 'documents'}
                            </span>
                        ) : (
                            <span className="no-results">No results found</span>
                        )}
                    </div>
                )}

                {/* Results List */}
                <div className="global-search-results">
                    {resultsWithBreadcrumbs.map((docResult) => (
                        <div key={docResult.docId} className="global-search-doc-group">
                            {/* Document Header */}
                            <div
                                className={`global-search-doc-header ${activeMatchDocId === docResult.docId ? 'active' : ''}`}
                                onClick={() => toggleCollapsed(docResult.docId)}
                            >
                                {collapsedDocs.has(docResult.docId) ? (
                                    <ChevronRight size={14} className="collapse-icon" />
                                ) : (
                                    <ChevronDown size={14} className="collapse-icon" />
                                )}
                                <FileText size={14} className="doc-icon" />
                                <span className="doc-title">{docResult.docTitle}</span>
                                <span className="match-count">{docResult.matches.length}</span>
                                {showReplace && replaceTerm && (
                                    <button
                                        className="replace-doc-btn"
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            handleReplaceInDoc(docResult.docId)
                                        }}
                                        title={t('globalSearch.replaceAllDoc')}
                                    >
                                        Doc
                                    </button>
                                )}
                            </div>

                            {/* Breadcrumb */}
                            {docResult.breadcrumb && (
                                <div className="global-search-breadcrumb">
                                    <FolderOpen size={10} />
                                    {docResult.breadcrumb}
                                </div>
                            )}

                            {/* Matches */}
                            {!collapsedDocs.has(docResult.docId) && (
                                <div className="global-search-matches">
                                    {docResult.matches.map((match, idx) => (
                                        <div
                                            key={idx}
                                            className="global-search-match"
                                            onClick={() => handleMatchClick(docResult.docId, match, idx)}
                                            title={t('globalSearch.clickNavigate')}
                                        >
                                            <span className="match-context">
                                                {match.contextBefore}
                                                <mark>{match.matchText}</mark>
                                                {match.contextAfter}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            </div>
        </div>,
        document.body
    )
}
