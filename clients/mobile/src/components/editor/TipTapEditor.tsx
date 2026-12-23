import { useEditor, EditorContent } from '@tiptap/react'
import { BubbleMenu } from './BubbleMenuWrapper'
import { useTranslation } from 'react-i18next'
import { TextSelection, EditorState } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import CharacterCount from '@tiptap/extension-character-count'
import TextAlign from '@tiptap/extension-text-align'
import { TextStyle } from '@tiptap/extension-text-style'
import Color from '@tiptap/extension-color'
import Underline from '@tiptap/extension-underline'
import { ResizableImageExtension } from '../../extensions/image'
import { RevisionMark } from '../../extensions/RevisionMark'
import Link from '@tiptap/extension-link'
import Mention from '@tiptap/extension-mention'
import { CustomTable } from '../../extensions/customTable'
import TableRow from '@tiptap/extension-table-row'
import TableCell from '@tiptap/extension-table-cell'
import TableHeader from '@tiptap/extension-table-header'
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { all, createLowlight } from 'lowlight'
import { useEffect, useState, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import {
    Bold, Italic, Underline as UnderlineIcon, Strikethrough, List, ListOrdered, Heading1, Heading2, Heading3, Heading4, Heading5, Heading6,
    AlignLeft, AlignCenter, AlignRight, AlignJustify, Image as ImageIcon,
    Quote, Link as LinkIcon, Save, MessageSquare, Maximize, Code,
    Table as TableIcon, Pilcrow, X, Sigma,
    ArrowDown, ArrowRight, Trash2, Merge, Split, Check, Search, Settings,
    Undo2, Redo2, CaseSensitive, Indent, Columns3, Palette, FileCode2, Pen, Layers,
    ChevronLeft, ChevronRight, Clapperboard
} from 'lucide-react'
import { DictationButton } from './DictationButton'
import { AudioRecorderButton } from './AudioRecorderButton'
import { debugLog } from '../../utils/debug'
import { useEntitiesStore } from '../../stores/entities'
import { useProfileStore } from '../../stores/profile'
import { useSnapshotStore } from '../../stores/snapshots'
import { useEditorStore, resolveNodeBackground } from '../../stores/editor'
import { useSaveStatusStore } from '../../stores/saveStatus'
import { WritingToolsPanel } from './WritingToolsPanel'
import type { Entity } from '../../stores/entities'
import { EntityTooltip } from './EntityTooltip'
import { getSuggestionProps } from './mentionSuggestion'
import { EntityModal } from '../EntityModal'
import { LinkModal } from './LinkModal'
import { useCommentsStore } from '../../stores/comments'
import { compressImage } from '../../utils/imageUtils'
import { registerImage } from '../../utils/imageRegistry'
import { MathExtension } from '../../extensions/math'
import { SpellCheck } from '../../extensions/spellCheck'
import { SpellSuggestionsPopup } from './SpellSuggestionsPopup'

import { SearchReplace } from '../../extensions/searchReplace'
import { useSessionStatsStore } from '../../stores/sessionStats'
import { AutoCaps } from '../../extensions/autocaps'
import { PageBreak } from '../../extensions/pageBreak'
import { Screenplay, isScreenplaySelection } from '../../extensions/screenplay'
import { shouldAutoStartScreenplay, projectCharacterNames } from '../../extensions/screenplayContext'
import './screenplay.css'
import { FindReplaceBar } from './FindReplaceBar'
import { HtmlRawEditor } from './HtmlRawEditor'
import { TableStyleModal } from './TableStyleModal'
import './editor.css'

// Create lowlight instance with ALL languages for syntax highlighting
const lowlight = createLowlight(all)

interface TipTapEditorProps {
    content: string
    onChange: (content: string) => void
    isDark: boolean
    placeholder?: string
    projectId?: string
    documentId?: string
    documentTitle?: string
}

export function TipTapEditor({ content, onChange, placeholder = 'Start writing...', projectId, documentId, documentTitle }: TipTapEditorProps) {
    const { t } = useTranslation()
    const [selectedEntity, setSelectedEntity] = useState<Entity | null>(null)
    const [showEntityTooltip, setShowEntityTooltip] = useState(false)
    const [showCreateEntityModal, setShowCreateEntityModal] = useState(false)
    const [createEntityName, setCreateEntityName] = useState('')
    const { getEntitiesByProject, getEntityByName } = useEntitiesStore()
    const { spellCheckEnabled, setSpellCheckEnabled, spellCheckLanguage, setSpellCheckLanguage, autosaveEnabled, autosaveDelaySeconds, autocapsEnabled, setAutocapsEnabled, novelIndentEnabled, setNovelIndentEnabled, editorFont, lineHeight, paragraphWidth, fontSize, pageBreakStyle, editorOpacity, editorBgType, editorBgColor, editorBgImage, editorWidth, setEditorWidth, toolbarScale } = useProfileStore()
    const { createSnapshot } = useSnapshotStore()
    const snapshotSettings = useSnapshotStore(state => state.settings)
    const { setStatus: setSaveStatus } = useSaveStatusStore()
    const addDocumentImage = useEditorStore(s => s.addDocumentImage)
    const setScrivenings = useEditorStore(s => s.setScrivenings)

    // Resolve per-document background with inheritance
    const binder = useEditorStore(state => {
        const proj = state.projects.find(p => p.id === state.currentProjectId)
        return proj?.binder
    })
    const effectiveBg = useMemo(() => {
        if (!binder || !documentId) return { bgType: editorBgType, bgColor: editorBgColor, bgImage: editorBgImage, opacity: editorOpacity }
        return resolveNodeBackground(binder, documentId, {
            bgType: editorBgType,
            bgColor: editorBgColor,
            bgImage: editorBgImage,
            opacity: editorOpacity,
        })
    }, [binder, documentId, editorBgType, editorBgColor, editorBgImage, editorOpacity])

    // Detect if current document is a folder with children → show "View All" button
    const currentFolderNode = useMemo(() => {
        if (!binder || !documentId) return null
        const findNode = (node: any): any => {
            if (node.id === documentId || node.documentId === documentId) {
                if (node.children && node.children.filter((c: any) => c.type !== 'image').length > 0) return node
            }
            if (node.children) {
                for (const child of node.children) {
                    const found = findNode(child)
                    if (found) return found
                }
            }
            return null
        }
        return findNode(binder)
    }, [binder, documentId])

    // Autosave debounce timer ref
    const autosaveTimerRef = useRef<NodeJS.Timeout | null>(null)
    const autosaveDelayMs = (autosaveDelaySeconds || 2) * 1000

    // Snapshot state
    const [showSnapshotModal, setShowSnapshotModal] = useState(false)
    const [snapshotName, setSnapshotName] = useState('')

    // Link state
    const [showLinkModal, setShowLinkModal] = useState(false)
    const [linkUrl, setLinkUrl] = useState('')

    // Comment state
    const [showCommentModal, setShowCommentModal] = useState(false)
    const [commentText, setCommentText] = useState('')
    const [selectedTextForComment, setSelectedTextForComment] = useState('')
    const { addComment } = useCommentsStore()

    // Table modal state
    const [showTableModal, setShowTableModal] = useState(false)
    const [tableRows, setTableRows] = useState(3)
    const [tableCols, setTableCols] = useState(3)
    const [showTableStyleModal, setShowTableStyleModal] = useState(false)

    // Code modal state  
    const [showCodeModal, setShowCodeModal] = useState(false)
    const [selectedCodeLang, setSelectedCodeLang] = useState('javascript')

    // HTML raw mode state
    const [htmlMode, setHtmlMode] = useState(false)

    // Expandable toolbar group states
    const [showHeadingDropdown, setShowHeadingDropdown] = useState(false)
    const [showAlignDropdown, setShowAlignDropdown] = useState(false)

    // Indent size modal state
    const [showIndentModal, setShowIndentModal] = useState(false)
    const [indentSize, setIndentSize] = useState('1.5em')

    // Editor width modal state
    const [showWidthModal, setShowWidthModal] = useState(false)

    // Color picker modal state
    const [showColorPicker, setShowColorPicker] = useState(false)
    const [selectedColor, setSelectedColor] = useState('#000000')
    const [showWritingTools, setShowWritingTools] = useState(false)

    // Paragraph marks toggle (show/hide ¶ symbols like in Word)
    const [showParagraphMarks, setShowParagraphMarks] = useState(false)

    // Close all dropdowns
    const closeAllDropdowns = () => {
        setShowHeadingDropdown(false)
        setShowAlignDropdown(false)
    }

    const editor = useEditor({
        extensions: [
            StarterKit.configure({
                heading: { levels: [1, 2, 3, 4, 5, 6] },
                codeBlock: false, // We use CodeBlockLowlight instead
            }),
            Placeholder.configure({
                placeholder,
            }),
            CharacterCount,
            TextStyle,  // Required for Color extension
            Color,      // Text color support
            Underline,  // Underline text support (⌘+U)
            TextAlign.configure({
                types: ['heading', 'paragraph'],
                alignments: ['left', 'center', 'right', 'justify'],
            }),
            ResizableImageExtension.configure({
                inline: true,
                allowBase64: true,
                HTMLAttributes: {
                    class: 'editor-image',
                },
            }),
            Mention.configure({
                HTMLAttributes: {
                    class: 'mention',
                },
                suggestion: getSuggestionProps(projectId || '', getEntitiesByProject),
            }),
            Link.configure({
                openOnClick: false,
                // Keep Scrivener internal links intact so they survive a round trip
                protocols: ['scrivlnk', 'x-scrivener-item'],
                HTMLAttributes: {
                    class: 'editor-link',
                },
            }),
            // Table extensions
            CustomTable.configure({
                resizable: true,
            }),
            TableRow,
            TableHeader,
            TableCell,
            // Code block with syntax highlighting
            CodeBlockLowlight.configure({
                lowlight,
            }),
            // Math formulas with KaTeX
            MathExtension,
            // Spell Check
            SpellCheck.configure({
                language: spellCheckLanguage,
                enabled: spellCheckEnabled,
                debounceMs: 500,
            }),
            // Search and Replace
            SearchReplace,
            // Auto-capitalize after sentence punctuation
            AutoCaps.configure({}),
            // Page break for chapter/section separation
            PageBreak,
            RevisionMark,
            // Screenplay elements (Final Draft-style Tab/Enter, scene heading detection)
            Screenplay.configure({
                shouldAutoStart: shouldAutoStartScreenplay,
                extraCharacters: projectCharacterNames,
            }),
            // Task list / checklist
            TaskList,
            TaskItem.configure({ nested: true }),
        ],
        content,
        onUpdate: ({ editor }) => {
            // Get HTML content
            const html = editor.getHTML()
            if (html.length === 0 || html === '<p></p>') {
                console.warn('[TipTap] ⚠️ onUpdate emitting BLANK/EMPTY content!', html)
            }
            onChange(html)

            // Autosave with debounce
            if (autosaveEnabled) {
                setSaveStatus('writing')

                // Clear previous timer
                if (autosaveTimerRef.current) {
                    clearTimeout(autosaveTimerRef.current)
                }

                // Set new timer - Zustand persist triggers automatically on state change
                // so we just need to visually indicate the save is complete
                autosaveTimerRef.current = setTimeout(() => {
                    setSaveStatus('saved')
                }, autosaveDelayMs)
            }
        },
        editorProps: {
            attributes: {
                class: 'prose prose-lg mx-auto focus:outline-none mobile-editor-content',
                autocomplete: 'off',
                autocorrect: 'off',
                autocapitalize: 'off',
                // Always disable native browser spellcheck - Rayuela has its own
                spellcheck: 'false',
            },
            handleKeyDown: (_view, event) => {
                // Intercept Tab key to insert tab character instead of leaving editor
                if (event.key === 'Tab') {
                    // In a screenplay line Tab changes the element (Screenplay extension)
                    if (isScreenplaySelection(_view.state)) return false
                    event.preventDefault()
                    editor?.commands.insertContent('\t')
                    return true
                }
                return false
            },
            handleDOMEvents: {
                drop: (view, event) => {
                    const rawData = event.dataTransfer?.getData('application/x-rayuela-node')
                    if (rawData) {
                        try {
                            const nodeData = JSON.parse(rawData)
                            if (nodeData.hasImageData) {
                                event.preventDefault()
                                // Resolve drop position in the ProseMirror document
                                const coords = { left: event.clientX, top: event.clientY }
                                const pos = view.posAtCoords(coords)
                                if (pos) {
                                    editor?.chain()
                                        .focus()
                                        .insertContentAt(pos.pos, {
                                            type: 'image',
                                            attrs: { src: `rayuela-img://${nodeData.id}` },
                                        })
                                        .run()
                                }
                                return true
                            }
                        } catch { /* ignore parse errors */ }
                    }
                    return false
                },
                click: (_view, event) => {
                    const target = event.target as HTMLElement
                    if (target.classList.contains('mention')) {
                        event.preventDefault()
                        handleEntityClick(target.innerText)
                        return true
                    }
                    return false
                },
            },
        },
    })

    // Update content if changed externally (e.g. switching documents)
    const syncedDocumentIdRef = useRef(documentId)
    useEffect(() => {
        if (!editor) return
        if (syncedDocumentIdRef.current !== documentId) {
            // A different document was opened in this same editor instance.
            // Load it silently: emitting an update would "edit" the document just by
            // opening it (bumping updatedAt and counting its words as written), and
            // the undo history must be dropped or Cmd+Z would bring the previous
            // document's content into this one (and save it there).
            syncedDocumentIdRef.current = documentId
            editor.commands.setContent(content, { emitUpdate: false })
            editor.view.updateState(EditorState.create({
                doc: editor.state.doc,
                plugins: editor.state.plugins,
            }))
            return
        }
        if (content !== editor.getHTML()) {
            if (!content || content === '<p></p>') {
                console.warn('[TipTap] ⚠️ useEffect setting BLANK content from prop!', { contentLen: content?.length, editorLen: editor.getHTML().length })
            }
            // The store already holds this content (a sync, a restore, an AI edit): show it
            // without emitting, or the editor's own normalisation would come back as an
            // "edit" made by the writer and be written to disk as one.
            editor.commands.setContent(content, { emitUpdate: false })
        }
    }, [content, editor, documentId])

    // Expose editor instance globally so other components can insert content
    useEffect(() => {
        if (editor) {
            (window as any).__tiptapEditor = editor
        }
        return () => {
            if ((window as any).__tiptapEditor === editor) {
                (window as any).__tiptapEditor = null
            }
        }
    }, [editor])

    // Listen for snapshot-restored event to force content update
    useEffect(() => {
        if (!editor || !documentId) return

        const handleSnapshotRestored = (e: CustomEvent<{ documentId: string; content: string }>) => {
            if (e.detail.documentId === documentId) {
                debugLog('[TipTap] Snapshot restored, forcing content update')
                editor.commands.setContent(e.detail.content)
            }
        }

        window.addEventListener('snapshot-restored', handleSnapshotRestored as EventListener)
        return () => window.removeEventListener('snapshot-restored', handleSnapshotRestored as EventListener)
    }, [editor, documentId])

    // Global search → select matching text in editor (with retry for large docs)
    useEffect(() => {
        if (!editor) return
        let retryTimer: ReturnType<typeof setTimeout> | null = null

        const trySelectMatch = (searchTerm: string, occurrenceIndex: number, cs: boolean, ur: boolean, ww: boolean, attempt: number) => {
            // Build regex from search options
            const flags = cs ? 'g' : 'gi'
            let pattern: string
            try {
                if (ur) {
                    pattern = ww ? `(?<![0-9A-Za-z_\\u00C0-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF])(?:${searchTerm})(?![0-9A-Za-z_\\u00C0-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF])` : searchTerm
                } else {
                    const escaped = searchTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                    pattern = ww ? `(?<![0-9A-Za-z_\\u00C0-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF])${escaped}(?![0-9A-Za-z_\\u00C0-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF])` : escaped
                }
                const regex = new RegExp(pattern, flags)

                // Build flat text with a char-by-char position map to ProseMirror positions
                let textContent = ''
                const posMap: number[] = []
                editor.state.doc.descendants((node, pos) => {
                    if (node.isText && node.text) {
                        for (let i = 0; i < node.text.length; i++) {
                            posMap.push(pos + i)
                            textContent += node.text[i]
                        }
                    } else if (node.isBlock && textContent.length > 0) {
                        posMap.push(-1)
                        textContent += '\n'
                    }
                })

                debugLog(`[GlobalSearch] Attempt ${attempt}: doc has ${textContent.length} chars`)

                // Find all matches
                const matches: { from: number; to: number }[] = []
                let m: RegExpExecArray | null
                regex.lastIndex = 0
                while ((m = regex.exec(textContent)) !== null) {
                    if (m[0].length === 0) {
                        // Zero-length match (e.g. regex "a*"): advance or exec() loops forever
                        regex.lastIndex++
                        continue
                    }
                    const pmFrom = posMap[m.index]
                    const pmTo = posMap[m.index + m[0].length - 1]
                    if (pmFrom >= 0 && pmTo >= 0) {
                        matches.push({ from: pmFrom, to: pmTo + 1 })
                    }
                }

                if (matches.length === 0) {
                    // Doc might not be loaded yet — retry
                    if (attempt < 15) {
                        debugLog(`[GlobalSearch] No matches found, retrying in 500ms (attempt ${attempt + 1})`)
                        retryTimer = setTimeout(() => trySelectMatch(searchTerm, occurrenceIndex, cs, ur, ww, attempt + 1), 500)
                    } else {
                        debugLog('[GlobalSearch] Gave up after 15 attempts')
                    }
                    return
                }

                debugLog(`[GlobalSearch] Found ${matches.length} matches, selecting #${occurrenceIndex}`)

                // Select the Nth occurrence (occurrenceIndex is 0-based)
                const targetMatch = matches[Math.min(occurrenceIndex, matches.length - 1)]

                // Set selection and scroll into view
                const tr = editor.state.tr.setSelection(
                    TextSelection.create(editor.state.doc, targetMatch.from, targetMatch.to)
                )
                tr.scrollIntoView()
                editor.view.dispatch(tr)
                editor.view.focus()

                // For large documents, ProseMirror's scrollIntoView may not work reliably.
                // Force a DOM-level scroll after the browser paints.
                requestAnimationFrame(() => {
                    try {
                        const domAtPos = editor.view.domAtPos(targetMatch.from)
                        const el = domAtPos.node instanceof HTMLElement
                            ? domAtPos.node
                            : domAtPos.node.parentElement
                        el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
                    } catch {
                        // fallback: ignore if DOM position lookup fails
                    }
                })
            } catch (err) {
                debugLog(`[GlobalSearch] Error: ${err}`)
            }
        }

        const handleGlobalSearchSelect = (e: CustomEvent<{
            searchTerm: string
            matchText: string
            occurrenceIndex: number
            caseSensitive: boolean
            useRegex: boolean
            wholeWord: boolean
        }>) => {
            const { searchTerm, occurrenceIndex, caseSensitive: cs, useRegex: ur, wholeWord: ww } = e.detail
            if (!searchTerm) return
            debugLog(`[GlobalSearch] Received event: "${searchTerm}" occurrence #${occurrenceIndex}`)
            // Clear any previous retry
            if (retryTimer) clearTimeout(retryTimer)
            // Start trying immediately
            trySelectMatch(searchTerm, occurrenceIndex, cs, ur, ww, 0)
        }

        window.addEventListener('globalsearch:select', handleGlobalSearchSelect as EventListener)
        return () => {
            window.removeEventListener('globalsearch:select', handleGlobalSearchSelect as EventListener)
            if (retryTimer) clearTimeout(retryTimer)
        }
    }, [editor])

    // Auto-snapshot timer: create automatic snapshots at the configured interval
    useEffect(() => {
        if (!editor || !documentId) return
        if (!snapshotSettings.autoSnapshotEnabled) return

        const intervalMs = snapshotSettings.autoSnapshotIntervalMinutes * 60 * 1000

        const timer = setInterval(() => {
            const html = editor.getHTML()
            // Only create snapshot if there's actual content (not just an empty paragraph)
            if (html && html.length > 20) {
                const time = new Date().toLocaleTimeString()
                createSnapshot(documentId, `Auto ${time}`, html, 'auto', `Auto — ${time}`)
                debugLog(`[TipTap] Auto-snapshot created for ${documentId}`)
            }
        }, intervalMs)

        return () => clearInterval(timer)
    }, [editor, documentId, snapshotSettings.autoSnapshotEnabled, snapshotSettings.autoSnapshotIntervalMinutes, createSnapshot])

    // Session stats tracking: start session on mount, update word count on changes
    useEffect(() => {
        if (!editor) return
        const { startSession, isActive, rebaseWordCount } = useSessionStatsStore.getState()
        const wc = editor.storage.characterCount?.words() || 0
        if (!isActive) {
            startSession(wc)
        } else {
            // Session active from scrivenings or previous doc — rebase to single doc count
            rebaseWordCount(wc)
        }

        const handleUpdate = () => {
            const words = editor.storage.characterCount?.words() || 0
            useSessionStatsStore.getState().updateWordCount(words)
        }

        editor.on('update', handleUpdate)
        return () => { editor.off('update', handleUpdate) }
        // documentId: rebase when another document is loaded into this editor, otherwise
        // the size difference between documents is counted as words written
    }, [editor, documentId])

    // Ensure native browser spellcheck is always disabled (Rayuela has its own)
    useEffect(() => {
        if (editor) {
            const editorElement = editor.view.dom as HTMLElement
            editorElement.setAttribute('spellcheck', 'false')
        }
    }, [editor])

    // Trigger spell check when settings change, or clear when disabled
    useEffect(() => {
        if (!editor) return

        if (spellCheckEnabled) {
            // Dispatch spellcheck:init with current settings to trigger re-check
            const tr = editor.view.state.tr.setMeta('spellcheck:init', {
                enabled: spellCheckEnabled,
                language: spellCheckLanguage
            })
            editor.view.dispatch(tr)
            debugLog('[TipTap] Triggered spell check, enabled:', spellCheckEnabled, 'lang:', spellCheckLanguage)
        } else {
            // Clear decorations when spell check is disabled
            const tr = editor.view.state.tr.setMeta('spellcheck:clear', true)
            editor.view.dispatch(tr)
            debugLog('[TipTap] Cleared spell check decorations')
        }
    }, [editor, spellCheckEnabled, spellCheckLanguage])

    // Entity handling logic
    const handleEntityClick = (name: string) => {
        if (!projectId) return

        const cleanName = name.replace('@', '').trim()
        const entity = getEntityByName(cleanName, projectId)

        if (entity) {
            setSelectedEntity(entity)
            setShowEntityTooltip(true)
        } else {
            setCreateEntityName(cleanName)
            setShowCreateEntityModal(true)
        }
    }

    const setLink = () => {
        if (!editor) return

        const previousUrl = editor.getAttributes('link').href
        setLinkUrl(previousUrl || '')
        setShowLinkModal(true)
    }

    const handleSaveLink = (url: string) => {
        if (!editor) return

        if (url === '') {
            editor.chain().focus().extendMarkRange('link').unsetLink().run()
            return
        }

        editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run()
    }

    const handleRemoveLink = () => {
        if (!editor) return
        editor.chain().focus().extendMarkRange('link').unsetLink().run()
    }

    const handleCreateSnapshot = () => {
        if (!documentId || !editor) return
        // Just generate a default name based on timestamp if user doesn't want to type much
        const timestamp = new Date().toLocaleTimeString()
        setSnapshotName(`Snapshot ${timestamp}`)
        setShowSnapshotModal(true)
    }

    const confirmSnapshot = () => {
        if (!documentId || !editor || !snapshotName.trim()) return

        const html = editor.getHTML()
        // Use proper documentId for snapshots
        createSnapshot(documentId, snapshotName, html, 'manual', snapshotName) // Passing label as snapshotName for now
        setShowSnapshotModal(false)
        setSnapshotName('')
    }

    // Toolbar scroll navigation (arrows like Context panel)
    const toolbarRef = useRef<HTMLDivElement>(null)
    const [canScrollToolbarLeft, setCanScrollToolbarLeft] = useState(false)
    const [canScrollToolbarRight, setCanScrollToolbarRight] = useState(false)

    useEffect(() => {
        const el = toolbarRef.current
        if (!el) return

        const checkOverflow = () => {
            const { scrollLeft, scrollWidth, clientWidth } = el
            setCanScrollToolbarLeft(scrollLeft > 1)
            setCanScrollToolbarRight(scrollLeft + clientWidth < scrollWidth - 1)
        }

        checkOverflow()
        el.addEventListener('scroll', checkOverflow, { passive: true })
        const ro = new ResizeObserver(checkOverflow)
        ro.observe(el)

        return () => {
            el.removeEventListener('scroll', checkOverflow)
            ro.disconnect()
        }
    }, [editor])

    const scrollToolbar = (direction: 'left' | 'right') => {
        toolbarRef.current?.scrollBy({ left: direction === 'left' ? -150 : 150, behavior: 'smooth' })
    }

    if (!editor) return null

    return (
        <div
            className={`tiptap-container toolbar-top toolbar-scale-${toolbarScale} ${novelIndentEnabled ? 'novel-indent' : ''} ${showParagraphMarks ? 'show-paragraph-marks' : ''}`}
            style={{ '--indent-size': indentSize, '--editor-padding': editorWidth } as React.CSSProperties}
        >
            {/* Find & Replace Bar */}
            <FindReplaceBar editor={editor} />

            {/* Bubble Menu for text selection */}
            {editor && (
                <BubbleMenu
                    editor={editor}
                    options={{
                        placement: 'top',
                        offset: { mainAxis: 8 },
                        flip: { fallbackPlacements: ['bottom'] },
                        shift: { padding: 8 },
                    }}
                    shouldShow={({ editor, state }: any) => {
                        if (htmlMode) return false
                        const { selection } = state
                        const isEmptySelection = selection.empty
                        return !isEmptySelection && !editor.isActive('image')
                    }}
                    className="bubble-menu-mobile"
                >
                    <button
                        onClick={() => editor.chain().focus().toggleBold().run()}
                        className={editor.isActive('bold') ? 'is-active' : ''}
                    >
                        <Bold size={16} />
                    </button>
                    <button
                        onClick={() => editor.chain().focus().toggleItalic().run()}
                        className={editor.isActive('italic') ? 'is-active' : ''}
                    >
                        <Italic size={16} />
                    </button>
                    <button
                        onClick={() => editor.chain().focus().toggleUnderline().run()}
                        className={editor.isActive('underline') ? 'is-active' : ''}
                    >
                        <UnderlineIcon size={16} />
                    </button>
                    <button
                        onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
                        className={editor.isActive('heading', { level: 2 }) ? 'is-active' : ''}
                    >
                        <Heading2 size={16} />
                    </button>
                    {documentId && (
                        <button
                            onClick={() => {
                                const { from, to } = editor.state.selection
                                const text = editor.state.doc.textBetween(from, to, ' ')
                                if (text.trim()) {
                                    setSelectedTextForComment(text.trim())
                                    setShowCommentModal(true)
                                }
                            }}
                            title={t('tipTapEditor.addComment')}
                        >
                            <MessageSquare size={16} />
                        </button>
                    )}
                    <button
                        onClick={() => {
                            // Get current color from selection if any
                            const currentColor = editor.getAttributes('textStyle').color || '#000000'
                            setSelectedColor(currentColor)
                            setShowColorPicker(true)
                        }}
                        title={t('tipTapEditor.textColor')}
                        style={{
                            color: editor.getAttributes('textStyle').color || 'inherit'
                        }}
                    >
                        <Palette size={16} />
                    </button>
                </BubbleMenu>
            )}

            {/* Bubble Menu for Images */}
            {editor && (
                <BubbleMenu
                    editor={editor}
                    pluginKey="imageBubbleMenu"
                    options={{
                        placement: 'top',
                        offset: { mainAxis: 8 },
                        flip: { fallbackPlacements: ['bottom'] },
                        shift: { padding: 8 },
                    }}
                    shouldShow={({ editor }: any) => !htmlMode && editor.isActive('image')}
                    className="bubble-menu-mobile bubble-menu-image"
                >
                    <button
                        onClick={() => editor.chain().focus().updateAttributes('image', { width: '15%' }).run()}
                        title={t('tipTapEditor.extraSmall')}
                    >
                        S
                    </button>
                    <button
                        onClick={() => editor.chain().focus().updateAttributes('image', { width: '30%' }).run()}
                        title={t('tipTapEditor.small')}
                    >
                        M
                    </button>
                    <button
                        onClick={() => editor.chain().focus().updateAttributes('image', { width: '50%' }).run()}
                        title={t('tipTapEditor.medium')}
                    >
                        L
                    </button>
                    <button
                        onClick={() => editor.chain().focus().updateAttributes('image', { width: '70%' }).run()}
                        title={t('tipTapEditor.large')}
                    >
                        <Maximize size={16} />
                    </button>
                    <span className="toolbar-divider" />
                    <button
                        onClick={() => editor.chain().focus().updateAttributes('image', { textAlign: 'left' }).run()}
                        className={editor.getAttributes('image').textAlign === 'left' ? 'is-active' : ''}
                        title={t('tipTapEditor.alignLeft')}
                    >
                        <AlignLeft size={16} />
                    </button>
                    <button
                        onClick={() => editor.chain().focus().updateAttributes('image', { textAlign: 'center' }).run()}
                        className={editor.getAttributes('image').textAlign === 'center' ? 'is-active' : ''}
                        title={t('tipTapEditor.alignCenter')}
                    >
                        <AlignCenter size={16} />
                    </button>
                    <button
                        onClick={() => editor.chain().focus().updateAttributes('image', { textAlign: 'right' }).run()}
                        className={editor.getAttributes('image').textAlign === 'right' ? 'is-active' : ''}
                        title={t('tipTapEditor.alignRight')}
                    >
                        <AlignRight size={16} />
                    </button>
                </BubbleMenu>
            )}

            {/* Always render both — toggle with display:none to keep ProseMirror DOM alive for BubbleMenus */}
            {htmlMode && (
                <HtmlRawEditor
                    key={documentId}
                    content={content}
                    onChange={(newHtml) => {
                        editor.commands.setContent(newHtml, { emitUpdate: false })
                        onChange(newHtml)
                    }}
                    isDark={document.documentElement.getAttribute('data-theme') !== 'light'}
                />
            )}
            <EditorContent
                editor={editor}
                className={`editor-scroller font-${editorFont} line-height-${String(lineHeight).replace('.', '-')} paragraph-width-${paragraphWidth} font-size-${fontSize}${pageBreakStyle === 'simple' ? ' page-break-simple' : ''}`}
                style={{
                    ...(htmlMode ? { display: 'none' } : {}),
                    ...(effectiveBg.bgType === 'color' ? {
                        backgroundColor: effectiveBg.bgColor,
                        backgroundImage: 'none',
                    } : effectiveBg.bgType === 'image' && effectiveBg.bgImage ? {
                        backgroundImage: `url(${effectiveBg.bgImage})`,
                        backgroundSize: 'cover',
                        backgroundPosition: 'center',
                        backgroundAttachment: 'fixed',
                    } : {}),
                    ['--editor-paper-opacity' as string]: effectiveBg.opacity,
                }}
            />

            {/* Mobile Fixed Toolbar with Dropdowns */}
            <div className={`editor-toolbar-wrapper ${canScrollToolbarLeft || canScrollToolbarRight ? 'has-overflow' : ''}`}>
                {canScrollToolbarLeft && (
                    <button className="editor-toolbar-scroll-btn scroll-left" onClick={() => scrollToolbar('left')} aria-label="Scroll toolbar left">
                        <ChevronLeft size={18} />
                    </button>
                )}
                <div className="mobile-editor-toolbar" ref={toolbarRef} onClick={(e) => {
                    // Close dropdowns when clicking outside dropdown buttons
                    if (!(e.target as HTMLElement).closest('.toolbar-dropdown')) {
                        closeAllDropdowns()
                    }
                }}>
                    {/* Undo/Redo */}
                    <button
                        onClick={() => editor.chain().focus().undo().run()}
                        disabled={!editor.can().undo()}
                        title={t('tipTapEditor.undo')}
                        style={{ opacity: editor.can().undo() ? 1 : 0.4 }}
                    >
                        <Undo2 size={18} />
                    </button>
                    <button
                        onClick={() => editor.chain().focus().redo().run()}
                        disabled={!editor.can().redo()}
                        title={t('tipTapEditor.redo')}
                        style={{ opacity: editor.can().redo() ? 1 : 0.4 }}
                    >
                        <Redo2 size={18} />
                    </button>

                    <span className="toolbar-divider" />

                    {/* Autocaps Toggle */}
                    <button
                        className={autocapsEnabled ? 'is-active' : ''}
                        title={autocapsEnabled ? t('tipTapEditor.autocapsOn') : t('tipTapEditor.autocapsOff')}
                        onClick={() => setAutocapsEnabled(!autocapsEnabled)}
                    >
                        <CaseSensitive size={18} />
                    </button>

                    {/* Novel Indent Toggle */}
                    <button
                        className={novelIndentEnabled ? 'is-active' : ''}
                        title={novelIndentEnabled ? t('tipTapEditor.novelIndentOn') : t('tipTapEditor.novelIndentOff')}
                        onClick={() => {
                            if (!novelIndentEnabled) {
                                // Opening: show modal to choose indent size
                                setShowIndentModal(true)
                            } else {
                                // Closing: just disable
                                setNovelIndentEnabled(false)
                            }
                        }}
                    >
                        <Indent size={18} />
                    </button>

                    {/* Editor Width Button */}
                    <button
                        title={`Editor Width: ${editorWidth}`}
                        onClick={() => setShowWidthModal(true)}
                    >
                        <Columns3 size={18} />
                    </button>

                    <span className="toolbar-divider" />

                    {/* Text Formatting */}
                    <button
                        onClick={() => editor.chain().focus().toggleBold().run()}
                        className={editor.isActive('bold') ? 'is-active' : ''}
                        title={t('tipTapEditor.bold')}
                    >
                        <Bold size={18} />
                    </button>
                    <button
                        onClick={() => editor.chain().focus().toggleItalic().run()}
                        className={editor.isActive('italic') ? 'is-active' : ''}
                        title="Italic (⌘I)"
                    >
                        <Italic size={18} />
                    </button>
                    <button
                        onClick={() => editor.chain().focus().toggleUnderline().run()}
                        className={editor.isActive('underline') ? 'is-active' : ''}
                        title="Underline (⌘U)"
                    >
                        <UnderlineIcon size={18} />
                    </button>
                    <button
                        onClick={() => editor.chain().focus().toggleStrike().run()}
                        className={editor.isActive('strike') ? 'is-active' : ''}
                        title="Strikethrough (⌘⇧X)"
                    >
                        <Strikethrough size={18} />
                    </button>

                    <span className="toolbar-divider" />

                    {/* Paragraph Marks Toggle (¶) - Show/hide paragraph symbols like Word */}
                    <button
                        onClick={() => setShowParagraphMarks(!showParagraphMarks)}
                        className={showParagraphMarks ? 'is-active' : ''}
                        title={showParagraphMarks ? 'Hide paragraph marks' : 'Show paragraph marks'}
                    >
                        <Pilcrow size={18} />
                    </button>

                    {/* Heading Expandable Group */}
                    <button
                        onClick={(e) => {
                            e.stopPropagation()
                            setShowAlignDropdown(false)
                            setShowHeadingDropdown(!showHeadingDropdown)
                        }}
                        className={`${showHeadingDropdown ? 'is-active' : ''} ${editor.isActive('heading') ? 'is-active' : ''}`}
                        title="Headings"
                        style={{ fontWeight: 700, fontSize: '16px' }}
                    >
                        H
                    </button>
                    {showHeadingDropdown && (
                        <>
                            <button
                                onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
                                className={editor.isActive('heading', { level: 1 }) ? 'is-active' : ''}
                                title="Heading 1"
                            >
                                <Heading1 size={18} />
                            </button>
                            <button
                                onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
                                className={editor.isActive('heading', { level: 2 }) ? 'is-active' : ''}
                                title="Heading 2"
                            >
                                <Heading2 size={18} />
                            </button>
                            <button
                                onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
                                className={editor.isActive('heading', { level: 3 }) ? 'is-active' : ''}
                                title="Heading 3"
                            >
                                <Heading3 size={18} />
                            </button>
                            <button
                                onClick={() => editor.chain().focus().toggleHeading({ level: 4 }).run()}
                                className={editor.isActive('heading', { level: 4 }) ? 'is-active' : ''}
                                title="Heading 4"
                            >
                                <Heading4 size={18} />
                            </button>
                            <button
                                onClick={() => editor.chain().focus().toggleHeading({ level: 5 }).run()}
                                className={editor.isActive('heading', { level: 5 }) ? 'is-active' : ''}
                                title="Heading 5"
                            >
                                <Heading5 size={18} />
                            </button>
                            <button
                                onClick={() => editor.chain().focus().toggleHeading({ level: 6 }).run()}
                                className={editor.isActive('heading', { level: 6 }) ? 'is-active' : ''}
                                title="Heading 6"
                            >
                                <Heading6 size={18} />
                            </button>
                            <button
                                onClick={() => editor.chain().focus().toggleScreenplay().run()}
                                className={isScreenplaySelection(editor.state) ? 'is-active' : ''}
                                title={t('screenplay.toggleFormat', 'Screenplay format')}
                            >
                                <Clapperboard size={18} />
                            </button>
                        </>
                    )}

                    {/* Alignment Expandable Group */}
                    <button
                        onClick={(e) => {
                            e.stopPropagation()
                            setShowHeadingDropdown(false)
                            setShowAlignDropdown(!showAlignDropdown)
                        }}
                        className={showAlignDropdown ? 'is-active' : ''}
                        title="Alignment"
                    >
                        <AlignLeft size={18} />
                    </button>
                    {showAlignDropdown && (
                        <>
                            <button
                                onClick={() => editor.chain().focus().setTextAlign('left').run()}
                                className={editor.isActive({ textAlign: 'left' }) ? 'is-active' : ''}
                                title={t('tipTapEditor.alignLeft')}
                            >
                                <AlignLeft size={18} />
                            </button>
                            <button
                                onClick={() => editor.chain().focus().setTextAlign('center').run()}
                                className={editor.isActive({ textAlign: 'center' }) ? 'is-active' : ''}
                                title={t('tipTapEditor.alignCenter')}
                            >
                                <AlignCenter size={18} />
                            </button>
                            <button
                                onClick={() => editor.chain().focus().setTextAlign('right').run()}
                                className={editor.isActive({ textAlign: 'right' }) ? 'is-active' : ''}
                                title={t('tipTapEditor.alignRight')}
                            >
                                <AlignRight size={18} />
                            </button>
                            <button
                                onClick={() => editor.chain().focus().setTextAlign('justify').run()}
                                className={editor.isActive({ textAlign: 'justify' }) ? 'is-active' : ''}
                                title="Justify"
                            >
                                <AlignJustify size={18} />
                            </button>
                        </>
                    )}

                    <span className="toolbar-divider" />

                    {/* Lists & Quote */}
                    <button
                        onClick={() => editor.chain().focus().toggleBulletList().run()}
                        className={editor.isActive('bulletList') ? 'is-active' : ''}
                        title="Bullet List (⌘⇧8)"
                    >
                        <List size={18} />
                    </button>
                    <button
                        onClick={() => editor.chain().focus().toggleOrderedList().run()}
                        className={editor.isActive('orderedList') ? 'is-active' : ''}
                        title="Numbered List (⌘⇧7)"
                    >
                        <ListOrdered size={18} />
                    </button>
                    <button
                        onClick={() => editor.chain().focus().toggleBlockquote().run()}
                        className={editor.isActive('blockquote') ? 'is-active' : ''}
                        title="Quote (⌘⇧B)"
                    >
                        <Quote size={18} />
                    </button>
                    <button
                        onClick={() => editor.chain().focus().setHorizontalRule().run()}
                        title="Horizontal Rule"
                    >
                        ―
                    </button>

                    <span className="toolbar-divider" />

                    {/* Link */}
                    <button
                        onClick={setLink}
                        className={editor.isActive('link') ? 'is-active' : ''}
                        title="Link (⌘K)"
                    >
                        <LinkIcon size={18} />
                    </button>

                    {/* Table Button - Opens Modal */}
                    <button
                        onClick={(e) => {
                            e.stopPropagation()
                            closeAllDropdowns()
                            setShowTableModal(true)
                        }}
                        className={editor.isActive('table') ? 'is-active' : ''}
                        title="Insert Table"
                    >
                        <TableIcon size={18} />
                    </button>

                    {/* Code Block Button - Opens Modal */}
                    <button
                        onClick={(e) => {
                            e.stopPropagation()
                            closeAllDropdowns()
                            setShowCodeModal(true)
                        }}
                        className={editor.isActive('codeBlock') ? 'is-active' : ''}
                        title="Insert Code Block"
                    >
                        <Code size={18} />
                    </button>

                    {/* HTML Raw Mode Toggle */}
                    <button
                        onClick={() => setHtmlMode(!htmlMode)}
                        className={htmlMode ? 'html-mode-active' : ''}
                        title={htmlMode ? 'Switch to Visual Editor' : 'Edit HTML Source'}
                    >
                        <FileCode2 size={18} />
                    </button>

                    {/* Formula Button - Direct Insert */}
                    <button
                        onClick={() => {
                            editor.chain().focus().insertContent({
                                type: 'mathBlock',
                                attrs: { formula: 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}' }
                            }).run()
                        }}
                        title="Insert Math Formula"
                    >
                        <Sigma size={18} />
                    </button>

                    <span className="toolbar-divider" />

                    {/* Image Upload */}
                    <button
                        onClick={() => {
                            const input = document.createElement('input')
                            input.type = 'file'
                            input.accept = 'image/*'
                            input.onchange = async (e) => {
                                const file = (e.target as HTMLInputElement).files?.[0]
                                if (file) {
                                    try {
                                        const base64 = await compressImage(file)
                                        // Store as binder child and use rayuela-img:// reference
                                        if (projectId && documentId) {
                                            // Pre-generate ID and cache blob URL BEFORE store update
                                            // to avoid timing issues with React re-renders
                                            const imageNodeId = crypto.randomUUID()
                                            registerImage(imageNodeId, base64)
                                            addDocumentImage(projectId, documentId, base64, imageNodeId)
                                            editor.chain().focus().setImage({ src: `rayuela-img://${imageNodeId}` }).run()
                                        } else {
                                            // Fallback for unsaved docs
                                            editor.chain().focus().setImage({ src: base64 }).run()
                                        }
                                    } catch (error) {
                                        console.error('Failed to process image:', error)
                                    }
                                }
                            }
                            input.click()
                        }}
                        title="Insert Image"
                    >
                        <ImageIcon size={18} />
                    </button>

                    {/* Snapshot */}
                    <button
                        onClick={handleCreateSnapshot}
                        title="Create Snapshot"
                    >
                        <Save size={18} />
                    </button>

                    {/* View All — enter Scrivenings mode for this folder */}
                    {currentFolderNode && (
                        <button
                            onClick={() => setScrivenings(currentFolderNode.id, currentFolderNode.name || currentFolderNode.title || 'Untitled')}
                            title="View All Documents"
                            style={{ color: 'var(--color-primary)' }}
                        >
                            <Layers size={18} />
                        </button>
                    )}

                    {/* Writing Tools */}
                    <button
                        className={showWritingTools ? 'is-active' : ''}
                        onClick={() => setShowWritingTools(!showWritingTools)}
                        title="Writing Tools"
                    >
                        <Pen size={18} />
                    </button>

                    {/* Find & Replace */}
                    <button
                        onClick={() => window.dispatchEvent(new CustomEvent('searchreplace:open'))}
                        title="Find & Replace (Ctrl+F)"
                    >
                        <Search size={18} />
                    </button>

                    {/* Dictation */}
                    <DictationButton editor={editor} language={spellCheckLanguage} />

                    {/* Audio Recorder */}
                    <AudioRecorderButton documentId={documentId || null} documentTitle={documentTitle} language={spellCheckLanguage} />

                    {/* Spell Check Toggle + Language Selector */}
                    <span className="toolbar-divider" />
                    <button
                        className={spellCheckEnabled ? 'is-active' : ''}
                        title={spellCheckEnabled ? 'Spell Check: ON' : 'Spell Check: OFF'}
                        style={{ color: spellCheckEnabled ? '#22c55e' : 'var(--color-text-muted)' }}
                        onClick={() => setSpellCheckEnabled(!spellCheckEnabled)}
                    >
                        <Check size={18} />
                    </button>
                    {spellCheckEnabled && (
                        <select
                            value={spellCheckLanguage}
                            onChange={(e) => setSpellCheckLanguage(e.target.value as 'es' | 'en' | 'pt' | 'it')}
                            style={{
                                background: 'var(--color-bg-secondary)',
                                color: 'var(--color-text)',
                                border: '1px solid var(--color-border)',
                                borderRadius: 6,
                                padding: '4px 8px',
                                fontSize: '0.8rem',
                                fontWeight: 600,
                                cursor: 'pointer',
                            }}
                            title="Spell Check Language"
                        >
                            <option value="es">🇪🇸</option>
                            <option value="en">🇬🇧</option>
                            <option value="pt">🇧🇷</option>
                            <option value="it">🇮🇹</option>
                        </select>
                    )}

                </div>
                {canScrollToolbarRight && (
                    <button className="editor-toolbar-scroll-btn scroll-right" onClick={() => scrollToolbar('right')} aria-label="Scroll toolbar right">
                        <ChevronRight size={18} />
                    </button>
                )}
            </div>

            {/* Table Bubble Menu */}
            {editor && (
                <BubbleMenu
                    editor={editor}
                    pluginKey="tableBubbleMenu"
                    options={{
                        placement: 'top',
                        offset: { mainAxis: 8 },
                        flip: { fallbackPlacements: ['bottom'] },
                        shift: { padding: 8 },
                    }}
                    shouldShow={({ editor }: any) => !htmlMode && editor.isActive('table')}
                    className="bubble-menu-mobile bubble-menu-table"
                >
                    <button onClick={() => editor.chain().focus().addColumnAfter().run()} title="Add Column">
                        <ArrowRight size={14} />
                    </button>
                    <button onClick={() => editor.chain().focus().deleteColumn().run()} title="Delete Column">
                        <Trash2 size={14} />
                    </button>
                    <button onClick={() => editor.chain().focus().addRowAfter().run()} title="Add Row">
                        <ArrowDown size={14} />
                    </button>
                    <button onClick={() => editor.chain().focus().deleteRow().run()} title="Delete Row">
                        <Trash2 size={14} />
                    </button>
                    <button onClick={() => editor.chain().focus().mergeCells().run()} title="Merge">
                        <Merge size={14} />
                    </button>
                    <button onClick={() => editor.chain().focus().splitCell().run()} title="Split">
                        <Split size={14} />
                    </button>
                    <button onClick={() => setShowTableStyleModal(true)} title="Table Style">
                        <Settings size={14} />
                    </button>
                    <button onClick={() => editor.chain().focus().deleteTable().run()} title="Delete Table" className="danger">
                        <Trash2 size={14} />
                    </button>
                    <button
                        onClick={() => {
                            // Move cursor outside the table to dismiss the bubble menu
                            const { state } = editor
                            const { $head } = state.selection
                            // Find the table node and move cursor after it
                            let tablePos: number | null = null
                            let tableNodeSize = 0
                            state.doc.nodesBetween(0, state.doc.content.size, (node, pos) => {
                                if (node.type.name === 'table' && pos <= $head.pos && pos + node.nodeSize >= $head.pos) {
                                    tablePos = pos
                                    tableNodeSize = node.nodeSize
                                    return false
                                }
                            })
                            if (tablePos !== null) {
                                const afterTable = tablePos + tableNodeSize
                                const resolvedPos = state.doc.resolve(Math.min(afterTable, state.doc.content.size))
                                editor.view.dispatch(
                                    state.tr.setSelection(TextSelection.near(resolvedPos))
                                )
                                editor.view.focus()
                            }
                        }}
                        title="Close menu"
                        className="close-table-menu"
                    >
                        <X size={14} />
                    </button>
                </BubbleMenu>
            )}

            {/* Entity Tooltip */}
            <EntityTooltip
                entity={selectedEntity}
                isOpen={showEntityTooltip}
                onClose={() => {
                    setShowEntityTooltip(false)
                    setSelectedEntity(null)
                }}
                onEdit={(entity) => {
                    setShowEntityTooltip(false)
                    setCreateEntityName(entity.name)
                    // We'll reuse the create modal for editing, passing the entity properly would be better
                    // but for now let's stick to the request. Wait, EntityModal supports editing.
                    // Ideally we should have a separate 'editEntity' state or pass it.
                    // The request was about click handling.
                    // Let's implement full cycle for robustness.
                    setSelectedEntity(entity)
                    setShowCreateEntityModal(true)
                }}
            />

            {/* Entity Creation/Edit Modal */}
            {projectId && (
                <EntityModal
                    isOpen={showCreateEntityModal}
                    onClose={() => {
                        setShowCreateEntityModal(false)
                        setCreateEntityName('')
                        setSelectedEntity(null) // Clear selection if we were editing
                    }}
                    projectId={projectId}
                    initialName={createEntityName}
                    editEntity={selectedEntity} // Reuse selectedEntity for editing
                />
            )}

            {/* Snapshot Name Modal */}
            {showSnapshotModal && createPortal(
                <div className="modal-overlay-mobile" onClick={() => setShowSnapshotModal(false)}>
                    <div className="entity-tooltip-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header-mobile">
                            <h2>New Snapshot</h2>
                            <button className="close-btn" onClick={() => setShowSnapshotModal(false)}>
                                <Save size={20} />
                            </button>
                        </div>
                        <div className="modal-body-mobile">
                            <div className="form-group-mobile">
                                <label>Snapshot Name</label>
                                <input
                                    type="text"
                                    value={snapshotName}
                                    onChange={e => setSnapshotName(e.target.value)}
                                    className="input-mobile"
                                    autoFocus
                                    placeholder="e.g. Before massive deletion"
                                />
                            </div>
                        </div>
                        <div className="modal-footer-mobile">
                            <button className="btn-cancel" onClick={() => setShowSnapshotModal(false)}>Cancel</button>
                            <button className="btn-save" onClick={confirmSnapshot} disabled={!snapshotName.trim()}>Save Snapshot</button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Indent Size Modal */}
            {showIndentModal && createPortal(
                <div className="modal-overlay-mobile" onClick={() => setShowIndentModal(false)}>
                    <div className="entity-tooltip-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header-mobile">
                            <h2>Indent Size</h2>
                            <button className="close-btn" onClick={() => setShowIndentModal(false)}>
                                <X size={20} />
                            </button>
                        </div>
                        <div className="modal-body-mobile">
                            <div className="form-group-mobile">
                                <label>Choose the first-line indent size:</label>
                                <select
                                    value={['0.5em', '1em', '1.5em', '2em', '2.5em', '3em'].includes(indentSize) ? indentSize : 'custom'}
                                    onChange={(e) => {
                                        if (e.target.value === 'custom') {
                                            setIndentSize('1.7em') // Set a custom value to show input
                                        } else {
                                            setIndentSize(e.target.value)
                                        }
                                    }}
                                    className="input-mobile"
                                    style={{ width: '100%', marginTop: '8px' }}
                                >
                                    <option value="0.5em">0.5em (Small)</option>
                                    <option value="1em">1em</option>
                                    <option value="1.5em">1.5em (Default)</option>
                                    <option value="2em">2em</option>
                                    <option value="2.5em">2.5em</option>
                                    <option value="3em">3em (Large)</option>
                                    <option value="custom">Custom...</option>
                                </select>
                                {!['0.5em', '1em', '1.5em', '2em', '2.5em', '3em'].includes(indentSize) && (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '12px' }}>
                                        <input
                                            type="number"
                                            min="0.1"
                                            max="10"
                                            step="0.1"
                                            value={parseFloat(indentSize) || 1.5}
                                            onChange={(e) => setIndentSize(`${e.target.value}em`)}
                                            className="input-mobile"
                                            style={{ width: '80px', textAlign: 'center' }}
                                        />
                                        <span style={{ fontWeight: 600 }}>em</span>
                                    </div>
                                )}
                            </div>
                        </div>
                        <div className="modal-footer-mobile">
                            <button className="btn-cancel" onClick={() => setShowIndentModal(false)}>Cancel</button>
                            <button
                                className="btn-save"
                                onClick={() => {
                                    setNovelIndentEnabled(true)
                                    setShowIndentModal(false)
                                }}
                            >
                                Apply
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Editor Width Modal */}
            {showWidthModal && createPortal(
                <div className="modal-overlay-mobile" onClick={() => setShowWidthModal(false)}>
                    <div className="entity-tooltip-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header-mobile">
                            <h2>Canvas Width</h2>
                            <button className="close-btn" onClick={() => setShowWidthModal(false)}>
                                <X size={20} />
                            </button>
                        </div>
                        <div className="modal-body-mobile">
                            <div className="form-group-mobile">
                                <label>Choose the writing area width:</label>
                                <select
                                    value={editorWidth}
                                    onChange={(e) => setEditorWidth(e.target.value)}
                                    className="input-mobile"
                                    style={{ width: '100%', marginTop: '8px' }}
                                >
                                    <option value="200px">Narrow</option>
                                    <option value="160px">Compact</option>
                                    <option value="120px">Medium</option>
                                    <option value="80px">Wide</option>
                                    <option value="40px">Very Wide</option>
                                    <option value="20px">Maximum</option>
                                    <option value="25%">25% margins</option>
                                    <option value="20%">20% margins</option>
                                    <option value="15%">15% margins</option>
                                    <option value="0px">✦ Focus (Full Screen)</option>
                                </select>
                            </div>
                        </div>
                        <div className="modal-footer-mobile">
                            <button className="btn-cancel" onClick={() => setShowWidthModal(false)}>Close</button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Link Modal */}
            <LinkModal
                isOpen={showLinkModal}
                onClose={() => setShowLinkModal(false)}
                initialUrl={linkUrl}
                onSave={handleSaveLink}
                onRemove={handleRemoveLink}
            />

            {/* Comment Modal */}
            {showCommentModal && createPortal(
                <div className="modal-overlay-mobile" onClick={() => setShowCommentModal(false)}>
                    <div className="entity-tooltip-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header-mobile">
                            <h2>Add Comment</h2>
                            <button className="close-btn" onClick={() => setShowCommentModal(false)}>
                                ×
                            </button>
                        </div>
                        <div className="modal-body-mobile">
                            <div className="comment-quote-preview">
                                "{selectedTextForComment.length > 60
                                    ? selectedTextForComment.slice(0, 60) + '...'
                                    : selectedTextForComment}"
                            </div>
                            <div className="form-group-mobile">
                                <label>Your Comment</label>
                                <textarea
                                    value={commentText}
                                    onChange={e => setCommentText(e.target.value)}
                                    className="input-mobile textarea-mobile"
                                    autoFocus
                                    placeholder="Add your comment..."
                                    rows={3}
                                />
                            </div>
                        </div>
                        <div className="modal-footer-mobile">
                            <button className="btn-cancel" onClick={() => {
                                setShowCommentModal(false)
                                setCommentText('')
                                setSelectedTextForComment('')
                            }}>Cancel</button>
                            <button
                                className="btn-save"
                                onClick={() => {
                                    if (commentText.trim() && documentId) {
                                        addComment(documentId, selectedTextForComment, commentText.trim())
                                        setShowCommentModal(false)
                                        setCommentText('')
                                        setSelectedTextForComment('')
                                    }
                                }}
                                disabled={!commentText.trim()}
                            >
                                Add Comment
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Table Dimensions Modal */}
            {showTableModal && createPortal(
                <div className="modal-overlay-mobile" onClick={() => setShowTableModal(false)}>
                    <div className="entity-tooltip-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header-mobile">
                            <h2><TableIcon size={20} /> Insert Table</h2>
                            <button className="close-btn" onClick={() => setShowTableModal(false)}>
                                ×
                            </button>
                        </div>
                        <div className="modal-body-mobile">
                            <div className="table-dimensions-container">
                                <div className="dimension-input-group">
                                    <label>Rows</label>
                                    <div className="dimension-stepper">
                                        <button
                                            className="stepper-btn"
                                            onClick={() => setTableRows(Math.max(1, tableRows - 1))}
                                        >−</button>
                                        <span className="dimension-value">{tableRows}</span>
                                        <button
                                            className="stepper-btn"
                                            onClick={() => setTableRows(Math.min(20, tableRows + 1))}
                                        >+</button>
                                    </div>
                                </div>
                                <div className="dimension-separator">×</div>
                                <div className="dimension-input-group">
                                    <label>Columns</label>
                                    <div className="dimension-stepper">
                                        <button
                                            className="stepper-btn"
                                            onClick={() => setTableCols(Math.max(1, tableCols - 1))}
                                        >−</button>
                                        <span className="dimension-value">{tableCols}</span>
                                        <button
                                            className="stepper-btn"
                                            onClick={() => setTableCols(Math.min(10, tableCols + 1))}
                                        >+</button>
                                    </div>
                                </div>
                            </div>
                            <div className="table-preview-hint">
                                {tableRows} × {tableCols} table with header row
                            </div>
                        </div>
                        <div className="modal-footer-mobile">
                            <button className="btn-cancel" onClick={() => setShowTableModal(false)}>
                                Cancel
                            </button>
                            <button
                                className="btn-save"
                                onClick={() => {
                                    editor.chain().focus().insertTable({
                                        rows: tableRows,
                                        cols: tableCols,
                                        withHeaderRow: true
                                    }).run()
                                    setShowTableModal(false)
                                    setTableRows(3)
                                    setTableCols(3)
                                }}
                            >
                                <TableIcon size={16} /> Insert Table
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Table Style Modal */}
            <TableStyleModal
                editor={editor}
                isOpen={showTableStyleModal}
                onClose={() => setShowTableStyleModal(false)}
            />

            {/* Code Block Modal */}
            {showCodeModal && createPortal(
                <div className="modal-overlay-mobile" onClick={() => setShowCodeModal(false)}>
                    <div className="entity-tooltip-modal code-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header-mobile">
                            <h2><Code size={20} /> Insert Code Block</h2>
                            <button className="close-btn" onClick={() => setShowCodeModal(false)}>
                                ×
                            </button>
                        </div>
                        <div className="modal-body-mobile">
                            <div className="code-lang-selector">
                                <label>Select Language</label>
                                <div className="code-lang-grid-modal">
                                    {['javascript', 'typescript', 'python', 'java', 'go', 'rust', 'c', 'cpp', 'html', 'css', 'json', 'bash'].map(lang => (
                                        <button
                                            key={lang}
                                            className={`code-lang-option ${selectedCodeLang === lang ? 'selected' : ''}`}
                                            onClick={() => setSelectedCodeLang(lang)}
                                        >
                                            {lang === 'javascript' ? 'JavaScript' :
                                                lang === 'typescript' ? 'TypeScript' :
                                                    lang === 'python' ? 'Python' :
                                                        lang === 'cpp' ? 'C++' :
                                                            lang.charAt(0).toUpperCase() + lang.slice(1)}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>
                        <div className="modal-footer-mobile">
                            <button className="btn-cancel" onClick={() => setShowCodeModal(false)}>
                                Cancel
                            </button>
                            <button
                                className="btn-save"
                                onClick={() => {
                                    editor.chain().focus().toggleCodeBlock().run()
                                    editor.chain().focus().updateAttributes('codeBlock', { language: selectedCodeLang }).run()
                                    setShowCodeModal(false)
                                }}
                            >
                                <Code size={16} /> Insert Code
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Color Picker Modal */}
            {showColorPicker && createPortal(
                <div className="modal-overlay-mobile" onClick={() => setShowColorPicker(false)}>
                    <div className="entity-tooltip-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '340px' }}>
                        <div className="modal-header-mobile">
                            <h2><Palette size={20} /> Text Color</h2>
                            <button className="close-btn" onClick={() => setShowColorPicker(false)}>
                                ×
                            </button>
                        </div>
                        <div className="modal-body-mobile">
                            <div className="color-presets-grid" style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(6, 1fr)',
                                gap: '8px',
                                marginBottom: '16px'
                            }}>
                                {[
                                    // Neutrals
                                    '#000000', '#4B5563', '#9CA3AF', '#D1D5DB', '#F3F4F6', '#FFFFFF',
                                    // Warm colors
                                    '#EF4444', '#F97316', '#F59E0B', '#EAB308', '#84CC16', '#22C55E',
                                    // Cool colors
                                    '#14B8A6', '#06B6D4', '#0EA5E9', '#3B82F6', '#6366F1', '#8B5CF6',
                                    // Accent colors
                                    '#A855F7', '#D946EF', '#EC4899', '#F43F5E', '#FB7185', '#FDA4AF'
                                ].map(color => (
                                    <button
                                        key={color}
                                        onClick={() => {
                                            editor.chain().focus().setColor(color).run()
                                            setSelectedColor(color)
                                        }}
                                        style={{
                                            width: '36px',
                                            height: '36px',
                                            borderRadius: '8px',
                                            backgroundColor: color,
                                            border: selectedColor === color
                                                ? '3px solid var(--color-primary)'
                                                : color === '#FFFFFF'
                                                    ? '1px solid var(--color-border)'
                                                    : '1px solid transparent',
                                            cursor: 'pointer',
                                            transition: 'transform 0.15s ease',
                                        }}
                                        title={color}
                                        onMouseEnter={e => e.currentTarget.style.transform = 'scale(1.1)'}
                                        onMouseLeave={e => e.currentTarget.style.transform = 'scale(1)'}
                                    />
                                ))}
                            </div>
                            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                <input
                                    type="color"
                                    value={selectedColor}
                                    onChange={e => {
                                        setSelectedColor(e.target.value)
                                        editor.chain().focus().setColor(e.target.value).run()
                                    }}
                                    style={{
                                        width: '48px',
                                        height: '36px',
                                        border: 'none',
                                        borderRadius: '8px',
                                        cursor: 'pointer',
                                        background: 'transparent'
                                    }}
                                    title="Custom color"
                                />
                                <input
                                    type="text"
                                    value={selectedColor}
                                    onChange={e => {
                                        const val = e.target.value
                                        if (/^#[0-9A-Fa-f]{0,6}$/.test(val)) {
                                            setSelectedColor(val)
                                            if (val.length === 7) {
                                                editor.chain().focus().setColor(val).run()
                                            }
                                        }
                                    }}
                                    placeholder="#000000"
                                    style={{
                                        flex: 1,
                                        padding: '8px 12px',
                                        borderRadius: '8px',
                                        border: '1px solid var(--color-border)',
                                        background: 'var(--color-surface)',
                                        color: 'var(--color-text)',
                                        fontFamily: 'monospace',
                                        fontSize: '0.875rem'
                                    }}
                                />
                            </div>
                        </div>
                        <div className="modal-footer-mobile">
                            <button
                                className="btn-cancel"
                                onClick={() => {
                                    editor.chain().focus().unsetColor().run()
                                    setShowColorPicker(false)
                                }}
                            >
                                Remove Color
                            </button>
                            <button
                                className="btn-save"
                                onClick={() => setShowColorPicker(false)}
                            >
                                <Check size={16} /> Done
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Spell Check Suggestions Popup */}
            <SpellSuggestionsPopup editor={editor} />

            {/* Session Statistics Widget - uses Portal to avoid DOM conflicts */}


            {/* Writing Tools Panel */}
            {editor && (
                <WritingToolsPanel
                    editor={editor}
                    isOpen={showWritingTools}
                    onClose={() => setShowWritingTools(false)}
                />
            )}
        </div >
    )
}
