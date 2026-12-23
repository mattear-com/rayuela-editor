/**
 * Writing Tools Panel
 * 
 * Writing features panel for novelists:
 * - Revision Mode: track edits by colored revision layers
 * - Linguistic Focus: isolate dialogue vs narration visually
 * 
 * Triggered by a single toolbar button, opens as a compact floating panel.
 */
import { useState, useRef, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/react'
import { REVISION_COLORS } from '../../extensions/RevisionMark'
import {
    Layers, Eye, EyeOff, X,
    Eraser, MessageCircle, BookOpen, Pen, AlertTriangle
} from 'lucide-react'
import './WritingToolsPanel.css'
import { trackWritingTools } from '../../services/telemetry'

interface WritingToolsPanelProps {
    editor: Editor
    isOpen: boolean
    onClose: () => void
}

type LinguisticMode = 'all' | 'dialogue' | 'narration'

/** Detect dialogue: text between any common quote marks or starting with em-dash */
function hasQuotedText(text: string): boolean {
    const t = text.trim()
    // Straight double quotes
    if (/"/.test(t)) return true
    // Guillemets «»
    if (/[«»]/.test(t)) return true
    // Smart/curly double quotes ""
    if (/[\u201c\u201d]/.test(t)) return true
    // Smart/curly single quotes ''
    if (/[\u2018\u2019]/.test(t)) return true
    // CJK brackets 「」『』
    if (/[\u300c\u300d\u300e\u300f]/.test(t)) return true
    // Em-dash — often used in Spanish dialogue at start
    if (t.startsWith('\u2014') || t.startsWith('—')) return true
    return false
}

const STYLE_TAG_ID = 'rayuela-linguistic-focus'

export function WritingToolsPanel({ editor, isOpen, onClose }: WritingToolsPanelProps) {
    const [activeRevision, setActiveRevision] = useState<number | null>(null)
    const [showRevisions, setShowRevisions] = useState(true)
    const { t } = useTranslation()
    const [linguisticMode, setLinguisticMode] = useState<LinguisticMode>('all')
    const [showClearConfirm, setShowClearConfirm] = useState(false)
    const panelRef = useRef<HTMLDivElement>(null)

    // Close on click outside
    useEffect(() => {
        if (!isOpen) return
        trackWritingTools('panel_open')
        const handleClick = (e: MouseEvent) => {
            if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
                onClose()
            }
        }
        const timer = setTimeout(() => {
            document.addEventListener('mousedown', handleClick)
        }, 100)
        return () => {
            clearTimeout(timer)
            document.removeEventListener('mousedown', handleClick)
        }
    }, [isOpen, onClose])

    // ─── Linguistic Focus via dynamic <style> injection ───
    // ProseMirror controls the DOM and overwrites inline styles + data attributes,
    // so we inject CSS rules with :nth-child() selectors into a <style> tag in <head>.
    useEffect(() => {
        // Get or create the style tag
        let styleEl = document.getElementById(STYLE_TAG_ID) as HTMLStyleElement | null
        if (!styleEl) {
            styleEl = document.createElement('style')
            styleEl.id = STYLE_TAG_ID
            document.head.appendChild(styleEl)
        }

        // If mode is 'all', clear everything
        if (linguisticMode === 'all') {
            styleEl.textContent = ''
            return () => {
                const el = document.getElementById(STYLE_TAG_ID)
                if (el) el.textContent = ''
            }
        }

        const generateStyles = () => {
            const el = document.getElementById(STYLE_TAG_ID) as HTMLStyleElement | null
            if (!el) return

            let dom: HTMLElement
            try {
                dom = editor.view.dom as HTMLElement
            } catch {
                return
            }
            if (!dom) return

            // Get all direct children of ProseMirror (p, h1, h2, ul, ol, blockquote, etc.)
            const children = dom.children
            const rules: string[] = []

            // Add the transition rule once
            rules.push(`.ProseMirror > * { transition: opacity 0.3s ease; }`)

            for (let i = 0; i < children.length; i++) {
                const child = children[i] as HTMLElement
                const text = child.textContent || ''
                const isDialogue = hasQuotedText(text)
                const shouldDim =
                    (linguisticMode === 'dialogue' && !isDialogue) ||
                    (linguisticMode === 'narration' && isDialogue)

                if (shouldDim) {
                    rules.push(`.ProseMirror > :nth-child(${i + 1}) { opacity: 0.15 !important; }`)
                }
            }

            // Hover/focus restore
            rules.push(`.ProseMirror > *:hover { opacity: 1 !important; }`)

            el.textContent = rules.join('\n')
        }

        // Apply immediately
        generateStyles()

        // Re-apply periodically to catch typing changes
        const interval = setInterval(generateStyles, 800)

        return () => {
            clearInterval(interval)
            const el = document.getElementById(STYLE_TAG_ID)
            if (el) el.textContent = ''
        }
    }, [linguisticMode, editor])

    // Toggle revision mode
    const toggleRevision = (level: number) => {
        if (activeRevision === level) {
            setActiveRevision(null)
            editor.commands.unsetRevisionMark()
        } else {
            setActiveRevision(level)
            editor.commands.setRevisionMark(level)
        }
    }

    // Show/hide all revision highlights
    const toggleRevisionVisibility = () => {
        setShowRevisions(!showRevisions)
        const pmDom = editor.view.dom as HTMLElement
        const container = pmDom?.closest('.tiptap-container') || pmDom?.parentElement
        if (container) {
            container.classList.toggle('hide-revisions', showRevisions)
        }
    }

    // Remove all revision marks (called after modal confirmation)
    const confirmClearRevisions = () => {
        editor.chain()
            .selectAll()
            .unsetMark('revisionMark')
            .run()
        setActiveRevision(null)
        setShowClearConfirm(false)
    }

    if (!isOpen) return null

    return (
        <div className="writing-tools-panel" ref={panelRef}>
            <div className="writing-tools-header">
                <Pen size={14} />
                <span>{t('writingTools.title')}</span>
                <button className="writing-tools-close" onClick={onClose}>
                    <X size={14} />
                </button>
            </div>

            {/* Revision Mode Section */}
            <div className="writing-tools-section">
                <div className="writing-tools-section-title">
                    <Layers size={13} />
                    <span>{t('writingTools.revisionMode')}</span>
                    <div className="writing-tools-section-actions">
                        <button
                            className="wt-mini-btn"
                            onClick={toggleRevisionVisibility}
                            title={showRevisions ? t('writingTools.hideRevisions') : t('writingTools.showRevisions')}
                        >
                            {showRevisions ? <Eye size={12} /> : <EyeOff size={12} />}
                        </button>
                        <button
                            className="wt-mini-btn danger"
                            onClick={() => setShowClearConfirm(true)}
                            title={t('writingTools.removeAll')}
                        >
                            <Eraser size={12} />
                        </button>
                    </div>
                </div>
                <div className="revision-buttons">
                    {[1, 2, 3, 4, 5].map(level => {
                        const color = REVISION_COLORS[level]
                        return (
                            <button
                                key={level}
                                className={`revision-btn ${activeRevision === level ? 'active' : ''}`}
                                onClick={() => toggleRevision(level)}
                                title={color.label}
                                style={{
                                    '--rev-color': color.dot,
                                    '--rev-bg': color.bg,
                                } as React.CSSProperties}
                            >
                                <span className="revision-dot" style={{ background: color.dot }} />
                                <span className="revision-label">Rev {level}</span>
                            </button>
                        )
                    })}
                </div>
                {activeRevision && (
                    <p className="writing-tools-hint">
                        ✍️ Writing in <strong>{REVISION_COLORS[activeRevision].label}</strong> — new text will be marked
                    </p>
                )}
            </div>

            {/* Linguistic Focus Section */}
            <div className="writing-tools-section">
                <div className="writing-tools-section-title">
                    <BookOpen size={13} />
                    <span>{t('writingTools.linguisticFocus')}</span>
                </div>
                <div className="linguistic-buttons">
                    <button
                        className={`linguistic-btn ${linguisticMode === 'all' ? 'active' : ''}`}
                        onClick={() => setLinguisticMode('all')}
                    >
                        <Eye size={14} />
                        <span>{t('writingTools.showAll')}</span>
                    </button>
                    <button
                        className={`linguistic-btn ${linguisticMode === 'dialogue' ? 'active' : ''}`}
                        onClick={() => setLinguisticMode('dialogue')}
                    >
                        <MessageCircle size={14} />
                        <span>{t('writingTools.dialogue')}</span>
                    </button>
                    <button
                        className={`linguistic-btn ${linguisticMode === 'narration' ? 'active' : ''}`}
                        onClick={() => setLinguisticMode('narration')}
                    >
                        <BookOpen size={14} />
                        <span>{t('writingTools.narration')}</span>
                    </button>
                </div>
                {linguisticMode !== 'all' && (
                    <p className="writing-tools-hint">
                        {linguisticMode === 'dialogue'
                            ? '💬 Highlighting dialogue — narration is dimmed'
                            : '📖 Highlighting narration — dialogue is dimmed'}
                    </p>
                )}
            </div>

            {/* Confirm Modal */}
            {showClearConfirm && (
                <div className="wt-confirm-overlay" onClick={() => setShowClearConfirm(false)}>
                    <div className="wt-confirm-modal" onClick={e => e.stopPropagation()}>
                        <div className="wt-confirm-icon">
                            <AlertTriangle size={28} />
                        </div>
                        <h4>Clear All Revisions?</h4>
                        <p>This will remove all revision marks from the current document. This action cannot be undone.</p>
                        <div className="wt-confirm-actions">
                            <button
                                className="wt-confirm-btn cancel"
                                onClick={() => setShowClearConfirm(false)}
                            >
                                Cancel
                            </button>
                            <button
                                className="wt-confirm-btn confirm"
                                onClick={confirmClearRevisions}
                            >
                                Clear All
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
