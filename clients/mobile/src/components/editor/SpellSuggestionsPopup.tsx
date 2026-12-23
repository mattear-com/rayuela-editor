/**
 * SpellSuggestionsPopup - Suggestions popup for spell check
 */
import { useState, useEffect, useCallback } from 'react'
import { Check, Plus, X, Wand2 } from 'lucide-react'
import { SpellCheckEvents, ignoreWord } from '../../extensions/spellCheck'
import { addToPersonalDictionary } from '../../services/spellCheckService'
import type { Editor } from '@tiptap/core'
import { trackSpellCheck } from '../../services/telemetry'

interface SuggestionDetail {
    word: string
    suggestions: string[]
    position: { x: number; y: number }
    from: number
    to: number
}

interface SpellSuggestionsPopupProps {
    editor: Editor | null
}

export function SpellSuggestionsPopup({ editor }: SpellSuggestionsPopupProps) {
    const [isOpen, setIsOpen] = useState(false)
    const [detail, setDetail] = useState<SuggestionDetail | null>(null)

    // Listen for show/hide events
    useEffect(() => {
        const handleShow = (e: CustomEvent<SuggestionDetail>) => {
            setDetail(e.detail)
            setIsOpen(true)
        }

        const handleHide = () => {
            setIsOpen(false)
            setDetail(null)
        }

        // Close on click outside
        const handleClickOutside = (e: MouseEvent) => {
            const target = e.target as HTMLElement
            if (!target.closest('.spell-suggestions-popup') && !target.classList.contains('spell-error')) {
                handleHide()
            }
        }

        window.addEventListener(SpellCheckEvents.showSuggestions as any, handleShow as any)
        window.addEventListener(SpellCheckEvents.hideSuggestions as any, handleHide)
        document.addEventListener('click', handleClickOutside)

        return () => {
            window.removeEventListener(SpellCheckEvents.showSuggestions as any, handleShow as any)
            window.removeEventListener(SpellCheckEvents.hideSuggestions as any, handleHide)
            document.removeEventListener('click', handleClickOutside)
        }
    }, [])

    // Replace word with suggestion
    const handleReplace = useCallback((suggestion: string, e: React.MouseEvent) => {
        e.stopPropagation()
        e.preventDefault()
        if (!editor || !detail) return

        editor.chain()
            .focus()
            .command(({ tr }) => {
                tr.replaceWith(detail.from, detail.to, editor.schema.text(suggestion))
                return true
            })
            .run()

        setIsOpen(false)
        setDetail(null)
        trackSpellCheck()
    }, [editor, detail])

    // Add to dictionary
    const handleAddToDictionary = useCallback((e: React.MouseEvent) => {
        e.stopPropagation()
        e.preventDefault()
        if (!detail) return

        addToPersonalDictionary(detail.word)

        // Trigger re-check
        window.dispatchEvent(new CustomEvent('spellcheck:run'))

        setIsOpen(false)
        setDetail(null)
    }, [detail])

    // Ignore word for this session
    const handleIgnore = useCallback((e: React.MouseEvent) => {
        e.stopPropagation()
        e.preventDefault()
        if (!detail) return

        // Add to session-ignored words
        ignoreWord(detail.word)

        // Trigger re-check to update decorations
        window.dispatchEvent(new CustomEvent('spellcheck:run'))

        setIsOpen(false)
        setDetail(null)
    }, [detail])

    if (!isOpen || !detail) return null

    // Calculate position - keep within viewport
    const popupStyle: React.CSSProperties = {
        left: Math.min(detail.position.x, window.innerWidth - 300),
        top: Math.min(detail.position.y, window.innerHeight - 300),
    }

    return (
        <div className="spell-suggestions-popup" style={popupStyle}>
            {/* Header */}
            <div className="spell-popup-header">
                <Wand2 size={16} />
                <span className="spell-popup-word">"{detail.word}"</span>
                <span className="spell-popup-label">misspelled</span>
            </div>

            {/* Suggestions */}
            {detail.suggestions.length > 0 ? (
                <div className="spell-suggestions-list">
                    {detail.suggestions.map((suggestion, idx) => (
                        <button
                            key={idx}
                            className="spell-suggestion-btn"
                            onClick={(e) => handleReplace(suggestion, e)}
                        >
                            <Check size={14} />
                            {suggestion}
                        </button>
                    ))}
                </div>
            ) : (
                <div className="spell-no-suggestions">
                    No suggestions available
                </div>
            )}

            {/* Actions */}
            <div className="spell-popup-actions">
                <button
                    className="spell-action-btn add-dict"
                    onClick={handleAddToDictionary}
                >
                    <Plus size={14} />
                    Add to dictionary
                </button>
                <button
                    className="spell-action-btn"
                    onClick={handleIgnore}
                >
                    <X size={14} />
                    Ignore
                </button>
            </div>
        </div>
    )
}

export default SpellSuggestionsPopup
