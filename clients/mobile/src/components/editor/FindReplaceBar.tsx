/**
 * Find & Replace Bar
 * Minimal UI for searching and replacing text
 * Uses React Portal to avoid DOM conflicts with ProseMirror
 */
import { useState, useEffect, useRef, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { Search, X, ChevronUp, ChevronDown, Replace } from 'lucide-react'
import { SearchReplaceEvents } from '../../extensions/searchReplace'
import type { Editor } from '@tiptap/core'
import './editor.css'
import { trackSearch } from '../../services/telemetry'

interface FindReplaceBarProps {
    editor: Editor | null
}

export function FindReplaceBar({ editor }: FindReplaceBarProps) {
    const [isOpen, setIsOpen] = useState(false)
    const [searchTerm, setSearchTerm] = useState('')
    const { t } = useTranslation()
    const [replaceTerm, setReplaceTerm] = useState('')
    const [caseSensitive, setCaseSensitive] = useState(false)
    const [resultCount, setResultCount] = useState(0)
    const [currentIndex, setCurrentIndex] = useState(-1)
    const [showReplace, setShowReplace] = useState(false)

    const searchInputRef = useRef<HTMLInputElement>(null)

    // Listen for open/close events
    useEffect(() => {
        const handleOpen = () => {
            setIsOpen(true)
            trackSearch('find_replace')
            setTimeout(() => searchInputRef.current?.focus(), 100)
        }

        const handleClose = () => {
            setIsOpen(false)
            setSearchTerm('')
            setReplaceTerm('')
            setResultCount(0)
            setCurrentIndex(-1)
        }

        const handleResults = (e: CustomEvent) => {
            setResultCount(e.detail.count)
            setCurrentIndex(e.detail.currentIndex)
        }

        window.addEventListener('searchreplace:open', handleOpen)
        window.addEventListener('searchreplace:close', handleClose)
        window.addEventListener(SearchReplaceEvents.resultsUpdated as any, handleResults as any)

        return () => {
            window.removeEventListener('searchreplace:open', handleOpen)
            window.removeEventListener('searchreplace:close', handleClose)
            window.removeEventListener(SearchReplaceEvents.resultsUpdated as any, handleResults as any)
        }
    }, [])

    // Update search on term change
    useEffect(() => {
        if (!editor) return
        editor.commands.setSearchTerm(searchTerm)
    }, [searchTerm, editor])

    // Update case sensitivity
    useEffect(() => {
        if (!editor) return
        editor.commands.setCaseSensitive(caseSensitive)
    }, [caseSensitive, editor])

    const handleClose = useCallback(() => {
        if (!editor) return
        editor.commands.clearSearch()
        setIsOpen(false)
        setSearchTerm('')
        setReplaceTerm('')
        editor.commands.focus()
    }, [editor])

    const handleFindNext = useCallback(() => {
        editor?.commands.findNext()
    }, [editor])

    const handleFindPrevious = useCallback(() => {
        editor?.commands.findPrevious()
    }, [editor])

    const handleReplace = useCallback(() => {
        if (!editor) return
        editor.commands.setReplaceTerm(replaceTerm)
        editor.commands.replaceCurrentResult()
    }, [editor, replaceTerm])

    const handleReplaceAll = useCallback(() => {
        if (!editor) return
        editor.commands.setReplaceTerm(replaceTerm)
        editor.commands.replaceAll()
    }, [editor, replaceTerm])

    const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
            e.preventDefault()
            if (e.shiftKey) {
                handleFindPrevious()
            } else {
                handleFindNext()
            }
        } else if (e.key === 'Escape') {
            handleClose()
        }
    }, [handleFindNext, handleFindPrevious, handleClose])

    if (!isOpen) return null

    // Use portal to render outside TipTap container, avoiding DOM conflicts
    return createPortal(
        <div className="find-replace-bar find-replace-portal">
            <div className="find-replace-row">
                {/* Search Icon */}
                <Search size={16} className="find-replace-icon" />

                {/* Search Input */}
                <input
                    ref={searchInputRef}
                    type="text"
                    className="find-replace-input"
                    placeholder={t('findReplace.find')}
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    onKeyDown={handleKeyDown}
                />

                {/* Case Sensitive Toggle */}
                <button
                    className={`find-replace-toggle ${caseSensitive ? 'active' : ''}`}
                    onClick={() => setCaseSensitive(!caseSensitive)}
                    title={t('findReplace.caseSensitive')}
                >
                    Aa
                </button>

                {/* Results Counter */}
                {searchTerm && (
                    <span className="find-replace-count">
                        {resultCount > 0 ? `${currentIndex + 1}/${resultCount}` : '0'}
                    </span>
                )}

                {/* Navigation */}
                <button
                    className="find-replace-nav"
                    onClick={handleFindPrevious}
                    disabled={resultCount === 0}
                    title={t('findReplace.previous')}
                >
                    <ChevronUp size={16} />
                </button>
                <button
                    className="find-replace-nav"
                    onClick={handleFindNext}
                    disabled={resultCount === 0}
                    title={t('findReplace.next')}
                >
                    <ChevronDown size={16} />
                </button>

                {/* Toggle Replace */}
                <button
                    className={`find-replace-toggle ${showReplace ? 'active' : ''}`}
                    onClick={() => setShowReplace(!showReplace)}
                    title={t('findReplace.showReplace')}
                >
                    <Replace size={14} />
                </button>

                {/* Close */}
                <button className="find-replace-close" onClick={handleClose} title="Close (Esc)">
                    <X size={16} />
                </button>
            </div>

            {/* Replace Row */}
            {showReplace && (
                <div className="find-replace-row replace-row">
                    <Replace size={16} className="find-replace-icon" />
                    <input
                        type="text"
                        className="find-replace-input"
                        placeholder={t('findReplace.replace')}
                        value={replaceTerm}
                        onChange={(e) => setReplaceTerm(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault()
                                handleReplace()
                            } else if (e.key === 'Escape') {
                                handleClose()
                            }
                        }}
                    />
                    <button
                        className="find-replace-action"
                        onClick={handleReplace}
                        disabled={resultCount === 0}
                    >
                        Replace
                    </button>
                    <button
                        className="find-replace-action primary"
                        onClick={handleReplaceAll}
                        disabled={resultCount === 0}
                    >
                        All
                    </button>
                </div>
            )}
        </div>,
        document.body
    )
}

export default FindReplaceBar
