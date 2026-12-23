/**
 * Scrivenings View
 * Shows all documents in a folder as a continuous, scrollable writing surface.
 * Each document section has its own lightweight TipTap editor instance,
 * sharing a single floating toolbar. The user experiences it as one 
 * continuous manuscript, but each section saves independently.
 */
import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import CharacterCount from '@tiptap/extension-character-count'
import { TextStyle } from '@tiptap/extension-text-style'
import Color from '@tiptap/extension-color'
import TextAlign from '@tiptap/extension-text-align'
import Link from '@tiptap/extension-link'
import { CustomTable } from '../../extensions/customTable'
import TableRow from '@tiptap/extension-table-row'
import TableHeader from '@tiptap/extension-table-header'
import TableCell from '@tiptap/extension-table-cell'
import { FileText, ChevronUp, Eye, EyeOff } from 'lucide-react'
import { useEditorStore } from '../../stores/editor'
import { useSessionStatsStore } from '../../stores/sessionStats'
import type { BinderNode } from '../../stores/editor'
import './ScrivenigsView.css'

interface ScrivenigsSection {
    docId: string
    title: string
    content: string
    wordCount: number
}

interface ScrivenigsViewProps {
    folderId: string
    folderName: string
    onNavigateToDoc: (docId: string) => void
}

// Lightweight section editor component
function SectionEditor({
    section,
    isActive,
    onFocus,
    onContentChange,
    onNavigate,
    onWordCountChange,
    showSeparators,
}: {
    section: ScrivenigsSection
    isActive: boolean
    onFocus: () => void
    onContentChange: (docId: string, content: string) => void
    onNavigate: (docId: string) => void
    onWordCountChange: (docId: string, words: number) => void
    showSeparators: boolean
}) {
    const { t } = useTranslation()
    const editor = useEditor({
        extensions: [
            StarterKit.configure({
                heading: { levels: [1, 2, 3, 4] },
            }),
            CharacterCount,
            TextStyle,
            Color,
            TextAlign.configure({
                types: ['heading', 'paragraph'],
                alignments: ['left', 'center', 'right', 'justify'],
            }),
            Link.configure({ openOnClick: false }),
            CustomTable.configure({ resizable: true }),
            TableRow,
            TableHeader,
            TableCell,
        ],
        content: section.content,
        onCreate: ({ editor: ed }) => {
            // Record true initial word count — count directly from doc text
            // (CharacterCount extension returns stale values in scrivenings)
            const text = ed.state.doc.textContent
            const words = text.split(/\s+/).filter(w => w.length > 0).length
            onWordCountChange(section.docId, words)
        },
        onUpdate: ({ editor: ed }) => {
            onContentChange(section.docId, ed.getHTML())
            // Count words directly from doc text (CharacterCount is unreliable here)
            const text = ed.state.doc.textContent
            const words = text.split(/\s+/).filter(w => w.length > 0).length
            onWordCountChange(section.docId, words)
        },
        onFocus: () => onFocus(),
        editorProps: {
            attributes: {
                class: 'scrivenings-editor-content',
            },
        },
    })

    // Update content when section changes externally
    useEffect(() => {
        if (editor && !editor.isFocused) {
            const currentContent = editor.getHTML()
            if (currentContent !== section.content) {
                editor.commands.setContent(section.content, { emitUpdate: false })
            }
        }
    }, [section.content, editor])

    if (!editor) return null

    return (
        <div className={`scrivenings-section ${isActive ? 'active' : ''}`}>
            {showSeparators && (
                <div className="scrivenings-separator">
                    <div className="scrivenings-separator-line" />
                    <button
                        className="scrivenings-separator-label"
                        onClick={() => onNavigate(section.docId)}
                        title={t('scrivenigsView.clickToOpen')}
                    >
                        <FileText size={12} />
                        <span>{section.title}</span>
                        <span className="scrivenings-word-count">{section.wordCount.toLocaleString()} words</span>
                    </button>
                    <div className="scrivenings-separator-line" />
                </div>
            )}
            <EditorContent editor={editor} />
        </div>
    )
}

export function ScrivenigsView({ folderId, folderName, onNavigateToDoc }: ScrivenigsViewProps) {
    const { documents, projects, currentProjectId, updateDocument } = useEditorStore()
    const [activeDocId, setActiveDocId] = useState<string | null>(null)
    const { t } = useTranslation()
    const [showSeparators, setShowSeparators] = useState(true)
    const scrollRef = useRef<HTMLDivElement>(null)

    // Collect all document children of this folder recursively
    const sections: ScrivenigsSection[] = useMemo(() => {
        const project = projects.find(p => p.id === currentProjectId)
        if (!project?.binder) return []

        const result: ScrivenigsSection[] = []

        const collectDocs = (nodes: BinderNode[]) => {
            for (const node of nodes) {
                // FileGroup-unified: check documentId first, fallback to node.id for leaf nodes
                const docId = node.documentId || ((!node.children || node.children.length === 0) ? node.id : null)
                if (docId) {
                    const doc = documents.get(docId)
                    if (doc) {
                        result.push({
                            docId,
                            title: doc.title || node.title || node.name || 'Untitled',
                            content: doc.content,
                            wordCount: doc.wordCount,
                        })
                    }
                }
                // Always recurse into children
                if (node.children) {
                    collectDocs(node.children)
                }
            }
        }

        // Find the folder node
        const findFolder = (nodes: BinderNode[]): BinderNode | null => {
            for (const node of nodes) {
                if (node.id === folderId) return node
                if (node.children) {
                    const found = findFolder(node.children)
                    if (found) return found
                }
            }
            return null
        }

        const folder = findFolder(project.binder.children || [])
        if (folder) {
            // If the folder itself is a filegroup, include its own document first
            if (folder.documentId) {
                const doc = documents.get(folder.documentId)
                if (doc) {
                    result.push({
                        docId: folder.documentId,
                        title: doc.title || folder.title || folder.name || 'Untitled',
                        content: doc.content,
                        wordCount: doc.wordCount,
                    })
                }
            }
            // Then collect all child documents
            if (folder.children) {
                collectDocs(folder.children)
            }
        }

        return result
    }, [folderId, documents, projects, currentProjectId])

    // Total word count
    const totalWords = useMemo(() => sections.reduce((sum, s) => sum + s.wordCount, 0), [sections])

    // Delta-based session word tracking for scrivenings
    // Each editor reports its word count via onCreate (baseline) and onUpdate (changes)
    // We only count the DIFFERENCE as session words — immune to stored vs TipTap mismatches
    const editorWordCounts = useRef<Record<string, number>>({})

    // Ensure session is active
    useEffect(() => {
        const { isActive, startSession } = useSessionStatsStore.getState()
        if (!isActive) {
            startSession(0) // Start with 0, we'll track deltas only
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    const handleWordCountChange = useCallback((docId: string, words: number) => {
        const prev = editorWordCounts.current[docId]
        editorWordCounts.current[docId] = words

        // First report for this editor (from onCreate) — just record baseline, no session update
        if (prev === undefined) return

        // Only count actual changes (new words typed)
        const delta = words - prev
        if (delta === 0) return

        const store = useSessionStatsStore.getState()
        if (!store.isActive || !store.sessionStartTime) return

        // Add delta to current word count — only real keystrokes count
        store.updateWordCount(store.currentWordCount + delta)
    }, [])

    // Handle content change with debounce
    const handleContentChange = useCallback((docId: string, content: string) => {
        updateDocument(docId, content)
    }, [updateDocument])

    // Scroll to top
    const scrollToTop = useCallback(() => {
        scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    }, [])

    if (sections.length === 0) {
        return (
            <div className="scrivenings-empty">
                <FileText size={48} strokeWidth={1} />
                <h3>{t('scrivenigsView.noDocuments')}</h3>
                <p>Add documents to "{folderName}" to use Scrivenings mode</p>
            </div>
        )
    }

    return (
        <div className="scrivenings-container">
            {/* Floating Header */}
            <div className="scrivenings-header">
                <div className="scrivenings-header-info">
                    <FileText size={16} />
                    <span className="scrivenings-folder-name">{folderName}</span>
                    <span className="scrivenings-stats">
                        {sections.length} documents • {totalWords.toLocaleString()} words
                    </span>
                </div>
                <div className="scrivenings-header-actions">
                    <button
                        className={`scrivenings-toggle ${showSeparators ? 'active' : ''}`}
                        onClick={() => setShowSeparators(!showSeparators)}
                        title={showSeparators ? t('scrivenigsView.hideSeparators') : t('scrivenigsView.showSeparators')}
                    >
                        {showSeparators ? <Eye size={14} /> : <EyeOff size={14} />}
                    </button>
                    <button
                        className="scrivenings-toggle"
                        onClick={scrollToTop}
                        title={t('scrivenigsView.scrollTop')}
                    >
                        <ChevronUp size={14} />
                    </button>
                </div>
            </div>

            {/* Continuous document surface */}
            <div className="scrivenings-scroll" ref={scrollRef}>
                <div className="scrivenings-manuscript">
                    {sections.map((section, idx) => (
                        <SectionEditor
                            key={section.docId}
                            section={section}
                            isActive={activeDocId === section.docId}
                            onFocus={() => setActiveDocId(section.docId)}
                            onContentChange={handleContentChange}
                            onNavigate={onNavigateToDoc}
                            onWordCountChange={handleWordCountChange}
                            showSeparators={idx > 0 || showSeparators}
                        />
                    ))}
                </div>
            </div>
        </div>
    )
}
