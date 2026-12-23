import { useState, useMemo, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
    FileText, StickyNote, User, Bookmark, MessageSquare,
    History, Clipboard, Bot, Search, Plus, Trash2, Edit2,
    Info, Image, Upload, Building, Calendar, Tag,
    MapPin, Clock, Package, ChevronLeft, ChevronRight, RotateCcw, Check,
    Reply, Send, Hash, X, Star, Copy, ChevronDown, Layers, BookOpen, AlertTriangle,
    Sparkles, Loader2, GraduationCap, Users, LayoutGrid, BarChart3
} from 'lucide-react'
import { useEditorStore, type ProjectMetadata } from '../../stores/editor'
import { useEntitiesStore, type Entity, type EntityType } from '../../stores/entities'
import { SnapshotHistoryPanel } from '../editor/SnapshotHistoryPanel'
import { CustomMetadataEditor } from '../editor/CustomMetadataEditor'
import { CollectionsPanel } from '../editor/CollectionsPanel'
import { useCommentsStore } from '../../stores/comments'
import { useSnapshotStore } from '../../stores/snapshots'
import { useClipboardStore, formatRelativeTime } from '../../stores/clipboard'
import { trackFeature } from '../../services/telemetry'
import { EntityModal } from '../EntityModal'
import { CharacterGeneratorModal } from '../modals/CharacterGeneratorModal'
import { TipTapEditor } from '../editor/TipTapEditor'
import { AIChatPanel } from '../AIChatPanel'
import { EpubPreviewPanel } from './EpubPreviewPanel'
import { CorkboardView } from '../views/CorkboardView'
import { CardsView } from '../views/CardsView'
import { StatsPanel } from './StatsPanel'
import { showToast } from '../ui/Toast'
import { DocumentInfoPanel } from '../editor/DocumentInfoPanel'
import { useProfileStore } from '../../stores/profile'
import { streamChat, sendChat, shouldBlockConnection } from '../../services/ollama'
import { extractEntities, type ExtractionProgress } from '../../services/entityExtractor'
import { useTranslation } from 'react-i18next'

type ContextTab = 'info' | 'document' | 'notes' | 'entities' | 'bookmarks' | 'comments' | 'history' | 'clipboard' | 'ai' | 'preview' | 'corkboard' | 'cards' | 'stats'
type EntityFilter = 'all' | EntityType

interface ContextPanelProps {
    onNavigate?: () => void
    requestedTab?: ContextTab | null
    /** Bumps on every request so asking for the same tab twice still switches to it */
    requestedTabSeq?: number
}

export function ContextPanel({ onNavigate, requestedTab, requestedTabSeq }: ContextPanelProps) {
    const { t } = useTranslation()
    const [activeTab, setActiveTab] = useState<ContextTab>('info')

    // Scroll navigation for tabs
    const tabsRef = useRef<HTMLDivElement>(null)
    const [canScrollLeft, setCanScrollLeft] = useState(false)
    const [canScrollRight, setCanScrollRight] = useState(false)

    // React to external tab requests (e.g. keyboard shortcuts)
    useEffect(() => {
        if (requestedTab) {
            setActiveTab(requestedTab)
        }
    }, [requestedTab, requestedTabSeq])

    // Listen for external tab open events (e.g. Binder root node → Cards)
    useEffect(() => {
        const handler = (e: CustomEvent<{ tab: ContextTab }>) => {
            if (e.detail?.tab) {
                setActiveTab(e.detail.tab)
            }
        }
        window.addEventListener('context:open-tab', handler as EventListener)
        return () => window.removeEventListener('context:open-tab', handler as EventListener)
    }, [])
    const [searchTerm, setSearchTerm] = useState('')
    const [expandedEntity, setExpandedEntity] = useState<string | null>(null)
    const [showResolved, setShowResolved] = useState(false)
    const [replyingTo, setReplyingTo] = useState<string | null>(null)
    const [replyText, setReplyText] = useState('')

    // Entity CRUD
    const [showEntityModal, setShowEntityModal] = useState(false)
    const [showCharacterGenerator, setShowCharacterGenerator] = useState(false)
    const [editingEntity, setEditingEntity] = useState<Entity | null>(null)
    const [deleteConfirmEntity, setDeleteConfirmEntity] = useState<Entity | null>(null)

    // Entity type filter
    const [typeFilter, setTypeFilter] = useState<EntityFilter>('all')
    const [showFilterDropdown, setShowFilterDropdown] = useState(false)
    const filterDropdownRef = useRef<HTMLDivElement>(null)

    // Reference Documents view
    const [referenceDocId, setReferenceDocId] = useState<string | null>(null)
    const [docSearchTerm, setDocSearchTerm] = useState('')

    // Cover image file input ref
    const coverImageRef = useRef<HTMLInputElement>(null)

    // Snapshot restore confirmation modal
    const [restoreConfirmSnapshot, setRestoreConfirmSnapshot] = useState<{ id: string; label?: string; content: string } | null>(null)

    // AI Critique state
    const [isCritiquing, setIsCritiquing] = useState(false)
    const [critiqueProgress, setCritiqueProgress] = useState('')
    const [aiReplyingTo, setAiReplyingTo] = useState<string | null>(null)

    // AI Entity extraction state
    const [isExtracting, setIsExtracting] = useState(false)
    const [extractionProgress, setExtractionProgress] = useState<ExtractionProgress | null>(null)


    // Real Stores
    const { currentProjectId, currentDocumentId, projects, updateProject, updateProjectMetadata, documents, updateDocument, theme, setCurrentDocument } = useEditorStore()
    const { entities: allEntities, deleteEntity } = useEntitiesStore()
    const { bookmarks, toggleBookmark } = useSnapshotStore()
    const { getComments, resolveComment, reopenComment, deleteComment, addReply } = useCommentsStore()
    const { addComment } = useCommentsStore()
    const { ollamaUrl, model, criticPrompt, editorPrompt, academicPrompt, partnerPrompt, systemPrompt, apiKey, aiProvider } = useProfileStore()
    // aiReady = AI toggle on
    const aiReady = useProfileStore(s => s.aiEnabled)
    const { addItem: addClipboardItem, removeItem: removeClipboardItem, toggleStar: toggleClipboardStar, clearAll: clearClipboard, getFilteredItems, searchQuery: clipboardSearch, setSearchQuery: setClipboardSearch } = useClipboardStore()

    // Listen for copy events to capture clipboard history
    useEffect(() => {
        const handleCopy = (e: ClipboardEvent) => {
            const text = e.clipboardData?.getData('text/plain')
            if (text) {
                addClipboardItem(text)
            }
        }

        document.addEventListener('copy', handleCopy)
        return () => document.removeEventListener('copy', handleCopy)
    }, [addClipboardItem])

    const clipboardItems = getFilteredItems()

    const project = projects.find(p => p.id === currentProjectId)
    const currentDoc = currentDocumentId ? documents.get(currentDocumentId) : null

    // Derived state
    const entities = useMemo(() => {
        return currentProjectId ? allEntities.filter(e => e.projectId === currentProjectId) : []
    }, [allEntities, currentProjectId])

    const groupedEntities = useMemo(() => {
        return entities.reduce((acc, entity) => {
            if (!acc[entity.type]) acc[entity.type] = []
            // Apply search filter
            const matchesSearch = !searchTerm || entity.name.toLowerCase().includes(searchTerm.toLowerCase())
            // Apply type filter
            const matchesType = typeFilter === 'all' || entity.type === typeFilter
            if (matchesSearch && matchesType) {
                acc[entity.type].push(entity)
            }
            return acc
        }, {} as Record<EntityType, Entity[]>)
    }, [entities, searchTerm, typeFilter])

    const comments = currentDocumentId ? getComments(currentDocumentId) : []
    const filteredComments = showResolved ? comments : comments.filter(c => !c.resolved)

    // Get plain text from HTML
    const getPlainText = (html: string) => {
        // <template> content is inert: no image fetches, no inline handlers run
        const tpl = document.createElement('template')
        tpl.innerHTML = html
        return tpl.content.textContent || ''
    }

    // AI Critique handler
    const handleAICritique = async (mode: 'critic' | 'editor' | 'academic' | 'partner') => {
        if (!currentDocumentId || !currentDoc?.content || isCritiquing) return
        if (!aiReady) {
            showToast('Enable AI in Settings first', 'info')
            return
        }

        const blockReason = shouldBlockConnection(ollamaUrl)
        if (blockReason) {
            showToast('AI connection blocked on mobile with localhost', 'error')
            return
        }

        const plainText = getPlainText(currentDoc.content)
        if (plainText.trim().length < 50) {
            showToast('Document too short for critique — write more first', 'info')
            return
        }

        setIsCritiquing(true)
        const progressMessages: Record<string, string> = {
            critic: 'Analyzing as literary critic...',
            editor: 'Reviewing as editor...',
            academic: 'Evaluating as academic reviewer...',
            partner: 'Reading as writing partner...'
        }
        setCritiqueProgress(progressMessages[mode] || 'Analyzing...')

        try {
            const promptMap: Record<string, string> = {
                critic: criticPrompt,
                editor: editorPrompt,
                academic: academicPrompt,
                partner: partnerPrompt
            }
            const systemPrompt = promptMap[mode] || criticPrompt
            const userPrompt = `Analyze this text:\n\n${plainText.substring(0, 4000)}\n\nIMPORTANT: The text above is the manuscript. You MUST write ALL your feedback (COMMENT sections) in the SAME LANGUAGE as the manuscript text above. If the manuscript is in English, write your comments in English. If it is in Spanish, write in Spanish. Match the language of the text exactly. When in doubt, default to English.`

            const config = {
                baseUrl: ollamaUrl,
                model,
                systemPrompt,
                apiKey: aiProvider === 'cloud' ? apiKey : undefined
            }

            const result = await sendChat(
                [{ role: 'user', content: userPrompt }],
                config
            )

            // Parse CITA/COMENTARIO blocks from AI response
            const authorNames: Record<string, string> = {
                critic: t('ai.authorCritic'),
                editor: t('ai.authorEditor'),
                academic: t('ai.authorAcademic'),
                partner: t('ai.authorPartner')
            }
            const authorName = authorNames[mode] || '🤖 AI'
            let created = 0

            // Split on QUOTE: or CITA: markers (each starts a new comment block)
            const citaBlocks = result.split(/(?=(?:QUOTE|CITA):)/i).filter(b => b.trim())

            for (const block of citaBlocks) {
                const citaMatch = block.match(/(?:QUOTE|CITA):\s*(.+?)(?:\n|$)/i)
                const comentarioMatch = block.match(/(?:COMMENT|COMENTARIO):\s*([\s\S]*?)(?=\n(?:QUOTE|CITA):|$)/i)

                if (citaMatch && comentarioMatch && comentarioMatch[1].trim()) {
                    const selectedText = citaMatch[1].trim().replace(/^[\["«»]|[\]"«»]$/g, '').substring(0, 60)
                    // Clean the comment: remove trailing --- or extra markers
                    const comment = comentarioMatch[1].trim().replace(/\n*-{3,}\s*$/g, '').trim()
                    if (selectedText && comment) {
                        addComment(currentDocumentId, selectedText, comment, authorName)
                        created++
                    }
                }
            }

            // Fallback if CITA/COMENTARIO format not found
            if (created === 0 && result.trim().length > 20) {
                // Try splitting by --- or double newlines as last resort
                const fallbackBlocks = result.split(/\n-{3,}\n|\n\n\n/).filter(b => b.trim().length > 20)
                if (fallbackBlocks.length > 1) {
                    for (const block of fallbackBlocks) {
                        const lines = block.trim().split('\n').filter(l => l.trim())
                        if (lines.length >= 1) {
                            addComment(currentDocumentId, lines[0].substring(0, 50), block.trim(), authorName)
                            created++
                        }
                    }
                } else {
                    // Single block: create one comment
                    addComment(currentDocumentId, plainText.substring(0, 40), result.trim(), authorName)
                    created = 1
                }
            }

            showToast(`${authorName}: ${created} comentario${created !== 1 ? 's' : ''}`, 'success')
        } catch (error) {
            showToast('AI critique failed. Check your AI settings.', 'error')
        } finally {
            setIsCritiquing(false)
            setCritiqueProgress('')
        }
    }

    // AI Reply to comment thread
    const handleAIReply = async (commentId: string) => {
        if (!currentDocumentId || !currentDoc?.content || aiReplyingTo) return
        if (!aiReady) {
            showToast('Enable AI in Settings first', 'info')
            return
        }

        const comment = comments.find(c => c.id === commentId)
        if (!comment) return

        setAiReplyingTo(commentId)

        try {
            // Build conversation context from the comment thread
            const threadMessages: Array<{ role: 'user' | 'assistant'; content: string }> = []

            // The original critique comment as assistant
            threadMessages.push({ role: 'assistant', content: comment.content })

            // All replies as alternating user/assistant
            if (comment.replies) {
                for (const reply of comment.replies) {
                    const isAI = reply.author.includes('Critic') || reply.author.includes('Crítico') || reply.author.includes('Editor') || reply.author.includes('Cortázar') || reply.author.includes('Academic') || reply.author.includes('Académico') || reply.author.includes('Partner')
                    threadMessages.push({ role: isAI ? 'assistant' : 'user', content: reply.content })
                }
            }

            // Add document context
            const plainText = getPlainText(currentDoc.content)
            const contextPrompt = `You are continuing a critique of a literary work. ` +
                `The discussion is about this specific passage: "${comment.selectedText}". ` +
                `Here is the full document for context (may be truncated):\n\n${plainText.substring(0, 3000)}\n\n` +
                `Continue the conversation naturally. Be helpful and specific.`

            const config = {
                baseUrl: ollamaUrl,
                model,
                systemPrompt: contextPrompt,
                apiKey: aiProvider === 'cloud' ? apiKey : undefined
            }

            const authorName = (comment.author.includes('Critic') || comment.author.includes('Crítico')) ? t('ai.authorCritic')
                : (comment.author.includes('Academic') || comment.author.includes('Académico')) ? t('ai.authorAcademic')
                    : comment.author.includes('Partner') ? t('ai.authorPartner')
                        : t('ai.authorEditor')

            // Stream the response
            let fullResponse = ''
            for await (const chunk of streamChat(threadMessages, config)) {
                fullResponse += chunk
            }

            addReply(currentDocumentId, commentId, fullResponse.trim(), authorName)
            showToast('AI replied to your comment', 'success')
        } catch (error) {
            showToast('AI reply failed. Check your AI settings.', 'error')
        } finally {
            setAiReplyingTo(null)
        }
    }

    // Highlight text in editor matching a comment's selectedText
    // Must survive re-renders, otherwise the highlight class is never removed on leave
    const highlightedElRef = useRef<HTMLElement | null>(null)

    const cleanSearchText = (selectedText: string): string => {
        return selectedText
            .replace(/\.\.\.$/g, '')
            .replace(/^["'«»\[\]""—–-]+|["'«»\[\]""—–-]+$/g, '')
            .trim()
            .toLowerCase()
    }

    const findBlockInEditor = (selectedText: string): HTMLElement | null => {
        const editorEl = document.querySelector('.tiptap.ProseMirror') || document.querySelector('.ProseMirror')
        if (!editorEl) return null

        const searchText = cleanSearchText(selectedText)
        if (searchText.length < 3) return null

        const words = searchText.split(/\s+/)
        const attempts = [searchText]
        if (words.length > 5) attempts.push(words.slice(0, 5).join(' '))
        if (words.length > 3) attempts.push(words.slice(0, 3).join(' '))

        const blocks = editorEl.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th, .ProseMirror > div')

        for (const attempt of attempts) {
            for (const block of blocks) {
                const blockText = (block.textContent || '').toLowerCase()
                if (blockText.indexOf(attempt) >= 0) {
                    return block as HTMLElement
                }
            }
        }

        // Fallback: search all direct children
        for (const attempt of attempts) {
            const allChildren = editorEl.children
            for (let i = 0; i < allChildren.length; i++) {
                const child = allChildren[i] as HTMLElement
                if ((child.textContent || '').toLowerCase().indexOf(attempt) >= 0) {
                    return child
                }
            }
        }

        return null
    }

    // Select the exact text in the editor using the Selection API
    const selectTextInEditor = (selectedText: string): boolean => {
        const editorEl = document.querySelector('.tiptap.ProseMirror') || document.querySelector('.ProseMirror')
        if (!editorEl) return false

        const searchText = cleanSearchText(selectedText)
        if (searchText.length < 3) return false

        // Build the full text of the editor by walking text nodes, tracking positions
        const textNodes: { node: Text; start: number; end: number }[] = []
        const walker = document.createTreeWalker(editorEl, NodeFilter.SHOW_TEXT)
        let totalLen = 0

        while (walker.nextNode()) {
            const node = walker.currentNode as Text
            const len = (node.textContent || '').length
            textNodes.push({ node, start: totalLen, end: totalLen + len })
            totalLen += len
        }

        // Concatenate all text and find the match
        const fullText = textNodes.map(t => t.node.textContent || '').join('').toLowerCase()

        // Try full text, then shorter prefixes
        const words = searchText.split(/\s+/)
        const attempts = [searchText]
        if (words.length > 5) attempts.push(words.slice(0, 5).join(' '))
        if (words.length > 3) attempts.push(words.slice(0, 3).join(' '))

        for (const attempt of attempts) {
            const matchIdx = fullText.indexOf(attempt)
            if (matchIdx >= 0) {
                const matchEnd = matchIdx + attempt.length

                // Find the start text node and offset
                let startNode: Text | null = null
                let startOffset = 0
                let endNode: Text | null = null
                let endOffset = 0

                for (const tn of textNodes) {
                    if (!startNode && tn.end > matchIdx) {
                        startNode = tn.node
                        startOffset = matchIdx - tn.start
                    }
                    if (tn.end >= matchEnd) {
                        endNode = tn.node
                        endOffset = matchEnd - tn.start
                        break
                    }
                }

                if (startNode && endNode) {
                    const selection = window.getSelection()
                    if (selection) {
                        const range = document.createRange()
                        range.setStart(startNode, startOffset)
                        range.setEnd(endNode, endOffset)
                        selection.removeAllRanges()
                        selection.addRange(range)
                        return true
                    }
                }
            }
        }

        return false
    }

    const handleCommentHover = (selectedText: string) => {
        handleCommentLeave()
        const el = findBlockInEditor(selectedText)
        if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' })
            el.classList.add('comment-highlight-active')
            highlightedElRef.current = el
        }
    }

    const handleCommentLeave = () => {
        if (highlightedElRef.current) {
            highlightedElRef.current.classList.remove('comment-highlight-active')
            highlightedElRef.current = null
        }
    }

    const handleCommentClick = (selectedText: string) => {
        const el = findBlockInEditor(selectedText)
        if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' })
            // Select the exact text in the editor
            selectTextInEditor(selectedText)
        } else {
            showToast('Texto no encontrado en el documento', 'info')
        }
    }



    // Get all documents from binder (flattened)
    const getAllDocuments = useMemo(() => {
        if (!project) return []
        const docs: { id: string; title: string; path: string }[] = []

        const traverse = (node: typeof project.binder, path: string = '') => {
            // FileGroup-unified: check documentId first, fallback to node.id for leaf nodes
            if (node.documentId) {
                docs.push({
                    id: node.documentId,
                    title: node.name || node.title || 'Untitled',
                    path: path
                })
            } else if (!node.children || node.children.length === 0) {
                // Leaf node (legacy document) — use its own id
                docs.push({
                    id: node.id,
                    title: node.title || node.name || 'Untitled',
                    path: path
                })
            }
            if (node.children) {
                const folderPath = path ? `${path}/${node.name || node.title || ''}` : (node.name || node.title || '')
                node.children.forEach(child => traverse(child, node.id === project.binder.id ? '' : folderPath))
            }
        }

        traverse(project.binder)
        return docs
    }, [project])

    // Filter documents by search
    const filteredDocs = useMemo(() => {
        if (!docSearchTerm) return getAllDocuments
        const term = docSearchTerm.toLowerCase()
        return getAllDocuments.filter(d =>
            d.title.toLowerCase().includes(term) ||
            d.path.toLowerCase().includes(term)
        )
    }, [getAllDocuments, docSearchTerm])

    // Reference document content
    const referenceDoc = referenceDocId ? documents.get(referenceDocId) : null

    // Helpers
    const tabs: { id: ContextTab; icon: React.ReactNode; label: string; tooltip: string }[] = [
        { id: 'info', icon: <Info size={18} />, label: 'Info', tooltip: 'Document metadata & statistics' },
        { id: 'stats', icon: <BarChart3 size={18} />, label: 'Stats', tooltip: 'Document & folder statistics' },
        { id: 'document', icon: <FileText size={18} />, label: 'Docs', tooltip: 'Reference documents' },
        { id: 'notes', icon: <BookOpen size={18} />, label: 'Project', tooltip: 'Project notes & settings' },
        { id: 'entities', icon: <User size={18} />, label: 'Entities', tooltip: 'Characters, places & objects' },
        { id: 'bookmarks', icon: <Bookmark size={18} />, label: 'Marks', tooltip: 'Bookmarked documents' },
        { id: 'comments', icon: <MessageSquare size={18} />, label: 'Comments', tooltip: 'Document comments & annotations' },
        { id: 'history', icon: <History size={18} />, label: 'History', tooltip: 'Version history & snapshots' },
        { id: 'clipboard', icon: <Clipboard size={18} />, label: 'Clips', tooltip: 'Saved text clips & snippets' },
        { id: 'ai', icon: <Bot size={18} />, label: 'AI', tooltip: 'AI writing assistant' },
        { id: 'preview', icon: <BookOpen size={18} />, label: 'Preview', tooltip: 'EPUB book preview' },
        { id: 'corkboard', icon: <LayoutGrid size={18} />, label: 'Corkboard', tooltip: 'Visual corkboard with cards' },
        { id: 'cards', icon: <Layers size={18} />, label: 'Cards', tooltip: 'Index cards view' },
    ]

    const getEntityIcon = (type: EntityType) => {
        switch (type) {
            case 'character': return <User size={18} />
            case 'place': return <MapPin size={18} />
            case 'memory': return <Clock size={18} />
            case 'thing': return <Package size={18} />
        }
    }

    const getEntityTypeLabel = (type: EntityType) => {
        switch (type) {
            case 'character': return 'Characters'
            case 'place': return 'Places'
            case 'memory': return 'Memories'
            case 'thing': return 'Things'
        }
    }

    // Entity filter options
    const filterOptions: { value: EntityFilter; icon: React.ReactNode }[] = [
        { value: 'all', icon: <Layers size={16} /> },
        { value: 'character', icon: <User size={16} /> },
        { value: 'place', icon: <MapPin size={16} /> },
        { value: 'thing', icon: <Package size={16} /> },
        { value: 'memory', icon: <Clock size={16} /> },
    ]

    const getFilterIcon = (filter: EntityFilter) => {
        const option = filterOptions.find(o => o.value === filter)
        return option?.icon || <Layers size={16} />
    }

    // Close dropdown when clicking outside
    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (filterDropdownRef.current && !filterDropdownRef.current.contains(e.target as Node)) {
                setShowFilterDropdown(false)
            }
        }
        document.addEventListener('mousedown', handleClickOutside)
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [])

    // Detect tab bar overflow for scroll arrows
    useEffect(() => {
        const el = tabsRef.current
        if (!el) return

        const checkOverflow = () => {
            const { scrollLeft, scrollWidth, clientWidth } = el
            setCanScrollLeft(scrollLeft > 1)
            setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 1)
        }

        checkOverflow()
        el.addEventListener('scroll', checkOverflow, { passive: true })
        const ro = new ResizeObserver(checkOverflow)
        ro.observe(el)

        return () => {
            el.removeEventListener('scroll', checkOverflow)
            ro.disconnect()
        }
    }, [])

    const scrollTabs = (direction: 'left' | 'right') => {
        tabsRef.current?.scrollBy({ left: direction === 'left' ? -150 : 150, behavior: 'smooth' })
    }

    // Listen for open-epub-preview event to switch to preview tab
    useEffect(() => {
        const handleOpenPreview = (e: CustomEvent<{ folderId: string }>) => {
            setActiveTab('preview')
            // Store the folder ID in localStorage so EpubPreviewPanel can read it on mount
            if (e.detail?.folderId) {
                localStorage.setItem('rayuela-epub-pending-folder', e.detail.folderId)
            }
        }
        window.addEventListener('open-epub-preview', handleOpenPreview as EventListener)
        return () => window.removeEventListener('open-epub-preview', handleOpenPreview as EventListener)
    }, [])

    const formatDate = (dateStr: string) => {
        const diffMs = Date.now() - new Date(dateStr).getTime()
        const diffMins = Math.floor(diffMs / 60000)
        if (diffMins < 1) return 'Just now'
        if (diffMins < 60) return `${diffMins}m ago`
        const diffHours = Math.floor(diffMs / 3600000)
        if (diffHours < 24) return `${diffHours}h ago`
        const diffDays = Math.floor(diffMs / 86400000)
        if (diffDays < 7) return `${diffDays}d ago`
        return new Date(dateStr).toLocaleDateString()
    }

    const handleUpdateProjectNotes = (notes: string) => {
        if (currentProjectId) {
            updateProject(currentProjectId, { projectNotes: notes })
        }
    }

    // Genre options for the dropdown
    const GENRES = [
        { value: 'fiction', label: 'Fiction' },
        { value: 'non_fiction', label: 'Non-Fiction' },
        { value: 'poetry', label: 'Poetry' },
        { value: 'drama', label: 'Drama' },
        { value: 'mystery', label: 'Mystery' },
        { value: 'romance', label: 'Romance' },
        { value: 'science_fiction', label: 'Science Fiction' },
        { value: 'fantasy', label: 'Fantasy' },
        { value: 'thriller', label: 'Thriller' },
        { value: 'horror', label: 'Horror' },
        { value: 'biography', label: 'Biography' },
        { value: 'history', label: 'History' },
        { value: 'self_help', label: 'Self Help' },
        { value: 'children', label: 'Children' },
        { value: 'young_adult', label: 'Young Adult' },
        { value: 'other', label: 'Other' }
    ]

    const handleMetadataChange = (field: keyof ProjectMetadata, value: string | boolean) => {
        if (currentProjectId) {
            updateProjectMetadata(currentProjectId, { [field]: value })
        }
    }

    const handleCoverImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        if (file) {
            const reader = new FileReader()
            reader.onload = (event) => {
                const base64 = event.target?.result as string
                handleMetadataChange('coverImage', base64)
            }
            reader.readAsDataURL(file)
        }
    }

    const handleRemoveCoverImage = () => {
        handleMetadataChange('coverImage', '')
        if (coverImageRef.current) {
            coverImageRef.current.value = ''
        }
    }

    const handleDeleteEntity = (entity: Entity) => {
        setDeleteConfirmEntity(entity)
    }

    const confirmDeleteEntity = () => {
        if (deleteConfirmEntity) {
            deleteEntity(deleteConfirmEntity.id)
            setDeleteConfirmEntity(null)
        }
    }

    const handleAddEntity = () => {
        setEditingEntity(null)
        setShowEntityModal(true)
    }

    const handleEditEntity = (entity: Entity) => {
        setEditingEntity(entity)
        setShowEntityModal(true)
    }

    const handleExtractEntities = async () => {
        if (!currentProjectId || isExtracting) return

        if (!aiReady) {
            showToast('⚙️ Enable AI in Settings first (Ollama URL + Model)', 'error')
            return
        }

        setIsExtracting(true)
        setExtractionProgress({ phase: 'collecting', message: 'Iniciando...', percent: 0 })

        try {
            const result = await extractEntities(
                currentProjectId,
                { baseUrl: ollamaUrl, model, systemPrompt: systemPrompt || '', apiKey },
                (progress) => setExtractionProgress(progress)
            )

            // Keep final message visible for 2 seconds then close
            setTimeout(() => {
                setExtractionProgress(null)
                setIsExtracting(false)
            }, 2000)

            const count = result.entities.length
            if (count > 0) {
                const types = result.entities.reduce((acc, e) => {
                    acc[e.type] = (acc[e.type] || 0) + 1
                    return acc
                }, {} as Record<string, number>)
                const breakdown = Object.entries(types).map(([t, c]) => `${c} ${t}`).join(', ')
                showToast(`✨ ${count} entidades: ${breakdown}`, 'success')
            }
        } catch (error: any) {
            setExtractionProgress({ phase: 'error', message: error.message || 'Error', percent: 0 })
            showToast(`❌ ${error.message || 'Entity extraction failed'}`, 'error')
            setTimeout(() => {
                setExtractionProgress(null)
                setIsExtracting(false)
            }, 2000)
        }
    }

    return (
        <div className="panel-content context-full">
            {/* Tab Bar - Horizontal Scroll with navigation arrows */}
            <div className={`context-tabs-wrapper ${canScrollLeft || canScrollRight ? 'has-overflow' : ''}`}>
                {canScrollLeft && (
                    <button className="context-tabs-scroll-btn scroll-left" onClick={() => scrollTabs('left')} aria-label="Scroll tabs left">
                        <ChevronLeft size={18} />
                    </button>
                )}
                <div className="context-tabs-mobile" ref={tabsRef}>
                    {tabs.map(tab => (
                        <button
                            key={tab.id}
                            className={`context-tab-mobile ${activeTab === tab.id ? 'active' : ''}`}
                            onClick={() => {
                                setActiveTab(tab.id); trackFeature(`context:${tab.id}`)
                            }}
                            title={tab.tooltip}
                            aria-label={tab.tooltip}
                        >
                            {tab.icon}
                            <span className="context-tab-label">{tab.label}</span>
                        </button>
                    ))}
                </div>
                {canScrollRight && (
                    <button className="context-tabs-scroll-btn scroll-right" onClick={() => scrollTabs('right')} aria-label="Scroll tabs right">
                        <ChevronRight size={18} />
                    </button>
                )}
            </div>

            {/* Search Bar with Filter (for entities tab) */}
            {['entities'].includes(activeTab) && (
                <div className="context-search">
                    <Search size={16} />
                    <input
                        type="text"
                        placeholder={`Search ${activeTab}...`}
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                    />
                    {/* Entity Type Filter Dropdown */}
                    <div className="entity-filter-dropdown" ref={filterDropdownRef}>
                        <button
                            className={`entity-filter-btn ${typeFilter !== 'all' ? 'active' : ''}`}
                            onClick={() => setShowFilterDropdown(!showFilterDropdown)}
                            title="Filter by type"
                        >
                            {getFilterIcon(typeFilter)}
                            <ChevronDown size={12} className={showFilterDropdown ? 'rotated' : ''} />
                        </button>
                        {showFilterDropdown && (
                            <div className="entity-filter-menu">
                                {filterOptions.map(option => (
                                    <button
                                        key={option.value}
                                        className={`entity-filter-option ${typeFilter === option.value ? 'selected' : ''}`}
                                        onClick={() => {
                                            setTypeFilter(option.value)
                                            setShowFilterDropdown(false)
                                        }}
                                        title={option.value === 'all' ? 'All' : getEntityTypeLabel(option.value as EntityType)}
                                    >
                                        {option.icon}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Tab Content */}
            <div className="context-content-scroll">

                {/* Document Info Panel */}
                {activeTab === 'info' && (
                    <>
                        <div className="context-section">
                            {currentDocumentId ? (
                                <DocumentInfoPanel
                                    documentId={currentDocumentId}
                                    inline
                                />
                            ) : (
                                <div className="empty-state-small" style={{ padding: '32px 16px', textAlign: 'center' }}>
                                    <Info size={32} style={{ color: 'var(--color-text-muted)', marginBottom: '8px' }} />
                                    <p style={{ color: 'var(--color-text-muted)', fontSize: '0.9rem' }}>Select a document to view its info</p>
                                </div>
                            )}
                        </div>
                        {/* Custom Metadata: Labels, Keywords, Custom Fields */}
                        {currentDocumentId && currentProjectId && (
                            <div className="context-section">
                                <CustomMetadataEditor
                                    documentId={currentDocumentId}
                                    projectId={currentProjectId}
                                />
                            </div>
                        )}
                    </>
                )}

                {activeTab === 'stats' && (
                    <div className="context-section">
                        <StatsPanel />
                    </div>
                )}

                {/* Reference Documents & Collections */}
                {activeTab === 'document' && (
                    <>
                        {/* Collections (Smart Folders) */}
                        {currentProjectId && (
                            <div className="context-section">
                                <CollectionsPanel
                                    projectId={currentProjectId}
                                    onSelectDocument={(docId) => setCurrentDocument(docId)}
                                />
                            </div>
                        )}
                        <div className="context-section reference-docs-section">
                            {!referenceDocId ? (
                                // Document List View
                                <>
                                    <div className="section-header">
                                        <h3>Reference Documents</h3>
                                    </div>
                                    <p className="section-hint">Select a document to view alongside your editor</p>

                                    {/* Search */}
                                    <div className="doc-search-wrapper">
                                        <Search size={16} />
                                        <input
                                            type="text"
                                            placeholder="Search documents..."
                                            value={docSearchTerm}
                                            onChange={(e) => setDocSearchTerm(e.target.value)}
                                            className="doc-search-input"
                                        />
                                        {docSearchTerm && (
                                            <button className="clear-search" onClick={() => setDocSearchTerm('')}>
                                                <X size={14} />
                                            </button>
                                        )}
                                    </div>

                                    {/* Document List */}
                                    <div className="doc-list-mobile">
                                        {filteredDocs.length === 0 ? (
                                            <div className="empty-state-small">
                                                <FileText size={32} />
                                                <p>{docSearchTerm ? 'No documents match your search' : 'No documents yet'}</p>
                                            </div>
                                        ) : (
                                            filteredDocs.map(doc => (
                                                <button
                                                    key={doc.id}
                                                    className={`doc-list-item ${doc.id === currentDocumentId ? 'current' : ''}`}
                                                    onClick={() => setReferenceDocId(doc.id)}
                                                    disabled={doc.id === currentDocumentId}
                                                >
                                                    <FileText size={16} />
                                                    <div className="doc-info">
                                                        <span className="doc-title">{doc.title}</span>
                                                        {doc.path && <span className="doc-path">{doc.path}</span>}
                                                    </div>
                                                    {doc.id === currentDocumentId && (
                                                        <span className="current-badge">Current</span>
                                                    )}
                                                    <ChevronRight size={16} className="doc-arrow" />
                                                </button>
                                            ))
                                        )}
                                    </div>
                                </>
                            ) : (
                                // Reference Editor View
                                <>
                                    <div className="section-header">
                                        <button className="back-btn" onClick={() => setReferenceDocId(null)}>
                                            <ChevronRight size={18} style={{ transform: 'rotate(180deg)' }} />
                                        </button>
                                        <h3 className="ref-doc-title">{referenceDoc?.title || 'Reference'}</h3>
                                    </div>

                                    {referenceDoc && (
                                        <div className="reference-editor-container">
                                            <TipTapEditor
                                                content={referenceDoc.content}
                                                onChange={(newContent) => {
                                                    updateDocument(referenceDocId!, newContent)
                                                }}
                                                isDark={theme === 'dark'}
                                                projectId={currentProjectId || undefined}
                                                documentId={referenceDocId || undefined}
                                                placeholder="Start writing..."
                                            />
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    </>
                )}

                {/* Project Settings & Notes */}
                {activeTab === 'notes' && project && (
                    <div className="context-section notes-section">
                        <div className="section-header">
                            <h3>Project</h3>
                        </div>

                        {/* Cover Image */}
                        <div className="metadata-section">
                            <label className="metadata-label">
                                <Image size={16} /> Cover Image
                            </label>
                            <div className="cover-image-container">
                                {project.metadata?.coverImage ? (
                                    <div className="cover-image-preview">
                                        <img src={project.metadata.coverImage} alt="Cover" />
                                        <button
                                            className="remove-cover-btn"
                                            onClick={handleRemoveCoverImage}
                                        >
                                            <X size={16} />
                                        </button>
                                        <button
                                            className="change-cover-btn"
                                            onClick={() => coverImageRef.current?.click()}
                                        >
                                            Change
                                        </button>
                                    </div>
                                ) : (
                                    <div
                                        className="cover-upload-placeholder"
                                        onClick={() => coverImageRef.current?.click()}
                                    >
                                        <Upload size={32} />
                                        <span>Tap to upload cover</span>
                                    </div>
                                )}
                            </div>
                            <input
                                ref={coverImageRef}
                                type="file"
                                accept="image/*"
                                onChange={handleCoverImageUpload}
                                style={{ display: 'none' }}
                            />
                        </div>

                        {/* Book Title */}
                        <div className="metadata-section">
                            <label className="metadata-label">
                                <BookOpen size={16} /> Book Title
                            </label>
                            <input
                                type="text"
                                className="metadata-input"
                                value={project.metadata?.title || ''}
                                onChange={(e) => handleMetadataChange('title', e.target.value)}
                                placeholder="Enter book title..."
                            />
                        </div>

                        {/* Author */}
                        <div className="metadata-section">
                            <label className="metadata-label">
                                <User size={16} /> Author
                            </label>
                            <input
                                type="text"
                                className="metadata-input"
                                value={project.metadata?.author || ''}
                                onChange={(e) => handleMetadataChange('author', e.target.value)}
                                placeholder="Author name..."
                            />
                        </div>

                        {/* Description */}
                        <div className="metadata-section">
                            <label className="metadata-label">
                                <FileText size={16} /> Description
                            </label>
                            <textarea
                                className="metadata-textarea"
                                value={project.metadata?.description || ''}
                                onChange={(e) => handleMetadataChange('description', e.target.value)}
                                placeholder="Book synopsis or description..."
                                rows={3}
                            />
                        </div>

                        {/* ISBN & Publisher Grid */}
                        <div className="metadata-grid">
                            <div className="metadata-section">
                                <label className="metadata-label">
                                    <Hash size={16} /> ISBN
                                </label>
                                <input
                                    type="text"
                                    className="metadata-input"
                                    value={project.metadata?.isbn || ''}
                                    onChange={(e) => handleMetadataChange('isbn', e.target.value)}
                                    placeholder="978-0-00-000000-0"
                                    maxLength={17}
                                />
                            </div>
                            <div className="metadata-section">
                                <label className="metadata-label">
                                    <Building size={16} /> Publisher
                                </label>
                                <input
                                    type="text"
                                    className="metadata-input"
                                    value={project.metadata?.publisher || ''}
                                    onChange={(e) => handleMetadataChange('publisher', e.target.value)}
                                    placeholder="Publisher name..."
                                />
                            </div>
                        </div>

                        {/* Date & Genre Grid */}
                        <div className="metadata-grid">
                            <div className="metadata-section">
                                <label className="metadata-label">
                                    <Calendar size={16} /> Publication Date
                                </label>
                                <input
                                    type="date"
                                    className="metadata-input"
                                    value={project.metadata?.publicationDate || ''}
                                    onChange={(e) => handleMetadataChange('publicationDate', e.target.value)}
                                />
                            </div>
                            <div className="metadata-section">
                                <label className="metadata-label">
                                    <Tag size={16} /> Genre
                                </label>
                                <select
                                    className="metadata-select"
                                    value={project.metadata?.genre || ''}
                                    onChange={(e) => handleMetadataChange('genre', e.target.value)}
                                >
                                    <option value="">Select genre...</option>
                                    {GENRES.map(g => (
                                        <option key={g.value} value={g.value}>{g.label}</option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        {/* Hide Branding Toggle */}
                        <div className="metadata-section branding-toggle-section">
                            <div className="branding-toggle-row">
                                <label className="branding-toggle-label">
                                    Hide "Rayuela Editor" branding from exports
                                </label>
                                <div
                                    className={`toggle-switch ${project.metadata?.hideBranding ? 'active' : ''}`}
                                    onClick={() => handleMetadataChange('hideBranding', !project.metadata?.hideBranding)}
                                >
                                    <div className="toggle-knob" />
                                </div>
                            </div>
                        </div>

                        {/* Divider */}
                        <hr style={{ border: 'none', borderTop: '1px solid var(--color-border, #333)', margin: '16px 0' }} />

                        {/* Project Notes */}
                        <div className="section-header">
                            <h3><StickyNote size={16} /> Notes</h3>
                            <span className="section-badge">Global</span>
                        </div>
                        <textarea
                            className="notes-textarea-mobile"
                            placeholder="Write project-wide notes here... Ideas, research, todo lists..."
                            value={project.projectNotes || ''}
                            onChange={(e) => handleUpdateProjectNotes(e.target.value)}
                        />
                    </div>
                )}

                {/* Entities */}
                {activeTab === 'entities' && (
                    <div className="context-section">
                        <div className="section-header">
                            <h3>World Building</h3>
                            <div style={{ display: 'flex', gap: '4px' }}>
                                <button
                                    className="add-btn"
                                    onClick={handleExtractEntities}
                                    disabled={isExtracting}
                                    title="Auto-extract entities from text using AI"
                                    style={{ opacity: isExtracting ? 0.6 : 1 }}
                                >
                                    {isExtracting ? <Loader2 size={18} className="spin" /> : <Sparkles size={18} />}
                                </button>
                                {aiReady && (
                                    <button
                                        className="add-btn"
                                        onClick={() => setShowCharacterGenerator(true)}
                                        title={t('characterGenerator.title', 'Generate Characters with AI')}
                                        style={{ display: 'flex', alignItems: 'center', gap: 2 }}
                                    >
                                        <Users size={16} /><Sparkles size={10} />
                                    </button>
                                )}
                                <button className="add-btn" onClick={handleAddEntity}>
                                    <Plus size={18} />
                                </button>
                            </div>
                        </div>

                        {(['character', 'place', 'memory', 'thing'] as EntityType[]).map(type => {
                            const typeEntities = groupedEntities[type] || []
                            if (typeEntities.length === 0) return null

                            return (
                                <div key={type} className="entity-group-mobile">
                                    <div className="entity-group-header">
                                        {getEntityIcon(type)}
                                        <span>{getEntityTypeLabel(type)}</span>
                                        <span className="entity-count">{typeEntities.length}</span>
                                    </div>

                                    {typeEntities.map(entity => (
                                        <div
                                            key={entity.id}
                                            className={`entity-card ${expandedEntity === entity.id ? 'expanded' : ''}`}
                                            onClick={() => setExpandedEntity(expandedEntity === entity.id ? null : entity.id)}
                                        >
                                            <div className="entity-card-header">
                                                <div className="entity-avatar">
                                                    {entity.name.charAt ? entity.name.charAt(0).toUpperCase() : '?'}
                                                </div>
                                                <div className="entity-info">
                                                    <div className="entity-name">{entity.name}</div>
                                                    {entity.description && (
                                                        <div className="entity-desc">{entity.description}</div>
                                                    )}
                                                </div>
                                                <div className="entity-actions-mobile">
                                                    <button onClick={(e) => { e.stopPropagation(); handleEditEntity(entity) }}><Edit2 size={16} /></button>
                                                    <button className="danger" onClick={(e) => { e.stopPropagation(); handleDeleteEntity(entity) }}><Trash2 size={16} /></button>
                                                </div>
                                            </div>

                                            {expandedEntity === entity.id && (
                                                <div className="entity-expanded">
                                                    {entity.notes && (
                                                        <div className="entity-notes">{entity.notes}</div>
                                                    )}
                                                    {entity.tags && entity.tags.length > 0 && (
                                                        <div className="entity-tags-mobile">
                                                            {entity.tags.map((tag, i) => (
                                                                <span key={i} className="entity-tag-mobile">
                                                                    <Hash size={10} /> {tag}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )
                        })}
                        {entities.length === 0 && (
                            <div className="empty-state-small">
                                <User size={32} />
                                <p>No Entities</p>
                                <span>Add characters, places, and more</span>
                            </div>
                        )}
                    </div>
                )}

                {/* Bookmarks */}
                {activeTab === 'bookmarks' && (
                    <div className="context-section">
                        <div className="section-header">
                            <h3>Bookmarks</h3>
                        </div>
                        {bookmarks.length === 0 ? (
                            <div className="empty-state-small">
                                <Bookmark size={32} />
                                <p>No bookmarks yet</p>
                                <span>Bookmark documents from the Binder panel</span>
                            </div>
                        ) : (
                            <div className="bookmark-list-mobile">
                                {bookmarks.map(bookmark => (
                                    <div key={bookmark.id} className="bookmark-card" onClick={() => { setCurrentDocument(bookmark.id); onNavigate?.() }} style={{ cursor: 'pointer' }}>
                                        <Bookmark size={16} className="bookmark-icon-filled" />
                                        <span className="bookmark-title">{bookmark.title || 'Untitled'}</span>
                                        <button className="bookmark-remove" onClick={(e) => { e.stopPropagation(); toggleBookmark(bookmark.id, bookmark.title, bookmark.projectId) }}>
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {/* Comments */}
                {activeTab === 'comments' && (
                    <div className="context-section">
                        <div className="section-header">
                            <h3>Comments</h3>
                            <div className="comment-header-actions">
                                {aiReady && (
                                    <div className="ai-critique-buttons">
                                        <button
                                            className="ai-critique-btn critic"
                                            onClick={() => handleAICritique('critic')}
                                            disabled={isCritiquing || !currentDoc?.content}
                                            title="AI Literary Critic — analyzes prose quality, imagery, and narrative voice"
                                        >
                                            {isCritiquing ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                                            Critic
                                        </button>
                                        <button
                                            className="ai-critique-btn editor"
                                            onClick={() => handleAICritique('editor')}
                                            disabled={isCritiquing || !currentDoc?.content}
                                            title="AI Editor — reviews structure, clarity, and word choice"
                                        >
                                            {isCritiquing ? <Loader2 size={14} className="spin" /> : <BookOpen size={14} />}
                                            Editor
                                        </button>
                                        <button
                                            className="ai-critique-btn academic"
                                            onClick={() => handleAICritique('academic')}
                                            disabled={isCritiquing || !currentDoc?.content}
                                            title="AI Academic — evaluates argumentation, structure, citations, and academic rigor"
                                        >
                                            {isCritiquing ? <Loader2 size={14} className="spin" /> : <GraduationCap size={14} />}
                                            Academic
                                        </button>
                                        <button
                                            className="ai-critique-btn partner"
                                            onClick={() => handleAICritique('partner')}
                                            disabled={isCritiquing || !currentDoc?.content}
                                            title="AI Partner — supportive co-writer feedback on flow, ideas, and engagement"
                                        >
                                            {isCritiquing ? <Loader2 size={14} className="spin" /> : <Users size={14} />}
                                            Partner
                                        </button>
                                    </div>
                                )}
                                <div className="comment-filter">
                                    <button
                                        className={!showResolved ? 'active' : ''}
                                        onClick={() => setShowResolved(false)}
                                    >
                                        Open
                                    </button>
                                    <button
                                        className={showResolved ? 'active' : ''}
                                        onClick={() => setShowResolved(true)}
                                    >
                                        All
                                    </button>
                                </div>
                            </div>
                        </div>

                        {isCritiquing && (
                            <div className="ai-critique-progress">
                                <Loader2 size={16} className="spin" />
                                <span>{critiqueProgress}</span>
                            </div>
                        )}

                        {filteredComments.length === 0 ? (
                            <div className="empty-state-small">
                                <MessageSquare size={32} />
                                <p>No comments yet</p>
                                <span>Select text in the editor to add a comment</span>
                            </div>
                        ) : (
                            <div className="comments-list-mobile">
                                {filteredComments.map(comment => (
                                    <div
                                        key={comment.id}
                                        className={`comment-card ${comment.resolved ? 'resolved' : ''}`}
                                        onMouseEnter={() => handleCommentHover(comment.selectedText)}
                                        onMouseLeave={handleCommentLeave}
                                    >
                                        <div
                                            className="comment-quote clickable"
                                            onClick={() => handleCommentClick(comment.selectedText)}
                                            title="Click to find in text"
                                        >
                                            "{comment.selectedText.slice(0, 50)}..."
                                        </div>
                                        <div className="comment-body">
                                            <div className="comment-author-row">
                                                <div className="comment-avatar">{comment.author.charAt(0)}</div>
                                                <div className="comment-meta">
                                                    <span className="comment-author-name">{comment.author}</span>
                                                    <span className="comment-time">{formatDate(comment.createdAt)}</span>
                                                </div>
                                                <div className="comment-actions-mobile">
                                                    {comment.resolved ? (
                                                        <button onClick={() => reopenComment(currentDocumentId!, comment.id)} title="Reopen"><RotateCcw size={14} /></button>
                                                    ) : (
                                                        <button onClick={() => resolveComment(currentDocumentId!, comment.id)} title="Resolve"><Check size={14} /></button>
                                                    )}
                                                    <button className="danger" onClick={() => deleteComment(currentDocumentId!, comment.id)} title="Delete"><Trash2 size={14} /></button>
                                                </div>
                                            </div>
                                            <p className="comment-text">{comment.content}</p>
                                        </div>

                                        {/* Existing Replies */}
                                        {comment.replies && comment.replies.length > 0 && (
                                            <div className="comment-replies-mobile">
                                                {comment.replies.map((reply: { id: string; author: string; content: string; createdAt: string }) => (
                                                    <div key={reply.id} className="comment-reply-mobile">
                                                        <div className="reply-avatar">{reply.author.charAt(0)}</div>
                                                        <div className="reply-content">
                                                            <div className="reply-header">
                                                                <span className="reply-author">{reply.author}</span>
                                                                <span className="reply-time">{formatDate(reply.createdAt)}</span>
                                                            </div>
                                                            <p className="reply-text">{reply.content}</p>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        {/* Reply Section */}
                                        {!comment.resolved && (
                                            <div className="comment-reply-section">
                                                {replyingTo === comment.id ? (
                                                    <div className="reply-input-container">
                                                        <textarea
                                                            className="reply-input"
                                                            placeholder="Write a reply..."
                                                            value={replyText}
                                                            onChange={(e) => setReplyText(e.target.value)}
                                                            rows={2}
                                                        />
                                                        <div className="reply-actions">
                                                            <button
                                                                className="reply-cancel"
                                                                onClick={() => {
                                                                    setReplyingTo(null)
                                                                    setReplyText('')
                                                                }}
                                                            >
                                                                Cancel
                                                            </button>
                                                            <button
                                                                className="reply-submit"
                                                                onClick={() => {
                                                                    if (replyText.trim()) {
                                                                        addReply(currentDocumentId!, comment.id, replyText.trim())
                                                                        setReplyText('')
                                                                        setReplyingTo(null)
                                                                    }
                                                                }}
                                                                disabled={!replyText.trim()}
                                                            >
                                                                <Send size={14} />
                                                                Reply
                                                            </button>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="reply-buttons-row">
                                                        <button
                                                            className="reply-trigger"
                                                            onClick={() => setReplyingTo(comment.id)}
                                                        >
                                                            <Reply size={14} />
                                                            Reply
                                                        </button>
                                                        {aiReady && (comment.author.includes('Critic') || comment.author.includes('Crítico') || comment.author.includes('Editor')) && (
                                                            <button
                                                                className="ai-reply-btn"
                                                                onClick={() => handleAIReply(comment.id)}
                                                                disabled={aiReplyingTo === comment.id}
                                                                title="Let AI continue the discussion with context from the marked text"
                                                            >
                                                                {aiReplyingTo === comment.id ? (
                                                                    <><Loader2 size={14} className="spin" /> {t('ai.thinking')}</>
                                                                ) : (
                                                                    <><Bot size={14} /> {t('ai.aiReply')}</>
                                                                )}
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {/* History / Snapshots */}
                {activeTab === 'history' && (
                    <div className="context-section">
                        <SnapshotHistoryPanel
                            documentId={currentDocumentId}
                            currentContent={currentDoc?.content || ''}
                            onRestore={(content) => {
                                if (currentDocumentId) {
                                    updateDocument(currentDocumentId, content)
                                }
                            }}
                        />
                    </div>
                )}

                {/* AI Chat Panel */}
                {activeTab === 'ai' && (
                    <AIChatPanel
                        documentTitle={currentDoc?.title}
                        documentContent={currentDoc?.content?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()}
                    />
                )}
                {activeTab === 'clipboard' && (
                    <div className="context-section">
                        <div className="section-header">
                            <h3>Clipboard History</h3>
                            {clipboardItems.length > 0 && (
                                <button className="add-btn danger" onClick={clearClipboard} title="Clear all">
                                    <Trash2 size={16} />
                                </button>
                            )}
                        </div>

                        {/* Search */}
                        <div className="context-search" style={{ marginBottom: '12px' }}>
                            <Search size={16} />
                            <input
                                type="text"
                                placeholder="Search clips..."
                                value={clipboardSearch}
                                onChange={(e) => setClipboardSearch(e.target.value)}
                            />
                            {clipboardSearch && (
                                <button className="clear-search" onClick={() => setClipboardSearch('')}>
                                    <X size={14} />
                                </button>
                            )}
                        </div>

                        {clipboardItems.length === 0 ? (
                            <div className="empty-state-small">
                                <Clipboard size={32} />
                                <p>No clips yet</p>
                                <span>Copy text to add to history</span>
                            </div>
                        ) : (
                            <div className="clipboard-list-mobile">
                                {clipboardItems.map(item => (
                                    <div key={item.id} className={`clipboard-item-mobile ${item.starred ? 'starred' : ''}`}>
                                        <div className="clip-content" onClick={async () => {
                                            try {
                                                await navigator.clipboard.writeText(item.content)
                                            } catch (err) {
                                                console.error('Failed to copy:', err)
                                            }
                                        }}>
                                            <div className="clip-preview">{item.preview}</div>
                                            <div className="clip-time">{formatRelativeTime(item.timestamp)}</div>
                                        </div>
                                        <div className="clip-actions">
                                            <button
                                                className={`star-btn ${item.starred ? 'active' : ''}`}
                                                onClick={() => toggleClipboardStar(item.id)}
                                                title={item.starred ? 'Unstar' : 'Star'}
                                            >
                                                <Star size={14} fill={item.starred ? 'currentColor' : 'none'} />
                                            </button>
                                            <button
                                                onClick={async () => {
                                                    try {
                                                        await navigator.clipboard.writeText(item.content)
                                                    } catch (err) {
                                                        console.error('Failed to copy:', err)
                                                    }
                                                }}
                                                title="Copy"
                                            >
                                                <Copy size={14} />
                                            </button>
                                            <button
                                                className="danger"
                                                onClick={() => removeClipboardItem(item.id)}
                                                title="Delete"
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}

                        {clipboardItems.length > 0 && (
                            <div className="clip-footer">
                                <span>{clipboardItems.length} clip{clipboardItems.length !== 1 ? 's' : ''}</span>
                            </div>
                        )}
                    </div>
                )}

                {/* EPUB Preview Panel */}
                {activeTab === 'preview' && (
                    <EpubPreviewPanel />
                )}

                {activeTab === 'corkboard' && (
                    <CorkboardView onCardClick={(docId) => {
                        setCurrentDocument(docId)
                        onNavigate?.()
                    }} />
                )}

                {activeTab === 'cards' && (
                    <CardsView onCardClick={(docId) => {
                        setCurrentDocument(docId)
                        onNavigate?.()
                    }} />
                )}

            </div>

            {/* Entity Modal */}
            {project && (
                <EntityModal
                    isOpen={showEntityModal}
                    onClose={() => setShowEntityModal(false)}
                    projectId={project.id}
                    editEntity={editingEntity}
                />
            )}

            {/* Character Generator Modal */}
            {project && (
                <CharacterGeneratorModal
                    isOpen={showCharacterGenerator}
                    onClose={() => setShowCharacterGenerator(false)}
                    documentContent={currentDoc?.content || ''}
                    documentTitle={currentDoc?.title || ''}
                    projectId={project.id}
                    existingEntities={entities}
                />
            )}

            {/* Snapshot Restore Confirmation Modal */}
            {restoreConfirmSnapshot && createPortal(
                <div className="modal-overlay-mobile" onClick={() => setRestoreConfirmSnapshot(null)}>
                    <div className="modal-mobile" style={{ maxWidth: '400px' }} onClick={e => e.stopPropagation()}>
                        <div className="modal-header-mobile">
                            <h2 style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <AlertTriangle size={22} style={{ color: 'var(--color-warning, #f59e0b)' }} />
                                Restore Snapshot
                            </h2>
                            <button className="close-btn" onClick={() => setRestoreConfirmSnapshot(null)}>
                                <X size={20} />
                            </button>
                        </div>
                        <div className="modal-body-mobile">
                            <p style={{ color: 'var(--color-text)', marginBottom: '12px', fontSize: '0.9375rem' }}>
                                Are you sure you want to restore <strong>"{restoreConfirmSnapshot.label || 'this snapshot'}"</strong>?
                            </p>
                            <p style={{ color: 'var(--color-text-muted)', fontSize: '0.875rem' }}>
                                Your current content will be replaced. This action cannot be undone.
                            </p>
                        </div>
                        <div className="modal-footer-mobile" style={{ justifyContent: 'flex-end' }}>
                            <button
                                className="btn-secondary"
                                style={{
                                    padding: '12px 24px',
                                    borderRadius: '12px',
                                    border: '1px solid var(--color-border)',
                                    background: 'transparent',
                                    color: 'var(--color-text)',
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                }}
                                onClick={() => setRestoreConfirmSnapshot(null)}
                            >
                                Cancel
                            </button>
                            <button
                                className="btn-primary"
                                style={{
                                    padding: '12px 24px',
                                    borderRadius: '12px',
                                    border: 'none',
                                    background: 'var(--color-primary)',
                                    color: 'white',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px'
                                }}
                                onClick={() => {
                                    const docId = currentDocumentId!
                                    useEditorStore.getState().updateDocument(docId, restoreConfirmSnapshot.content)
                                    window.dispatchEvent(new CustomEvent('snapshot-restored', {
                                        detail: { documentId: docId, content: restoreConfirmSnapshot.content }
                                    }))
                                    showToast(`✅ Restored: "${restoreConfirmSnapshot.label || 'Snapshot'}"`, 'success')
                                    setRestoreConfirmSnapshot(null)
                                }}
                            >
                                <RotateCcw size={16} />
                                Restore
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Entity extraction floating widget */}
            {extractionProgress && createPortal(
                <div style={{
                    position: 'fixed',
                    bottom: '20px', right: '20px',
                    width: '320px',
                    background: 'var(--bg-secondary, #1e1e2e)',
                    border: '1px solid var(--border-color, #333)',
                    borderRadius: '14px',
                    padding: '16px',
                    boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
                    zIndex: 10001,
                    fontFamily: 'inherit',
                }}>
                    {/* Header: icon + title + close */}
                    <div style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        marginBottom: '10px',
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontSize: '18px' }}>
                                {extractionProgress.phase === 'collecting' && '📖'}
                                {extractionProgress.phase === 'analyzing' && '🤖'}
                                {extractionProgress.phase === 'creating' && '✨'}
                                {extractionProgress.phase === 'done' && '✅'}
                                {extractionProgress.phase === 'error' && '❌'}
                            </span>
                            <span style={{
                                fontSize: '13px', fontWeight: 600,
                                color: 'var(--text-primary, #eee)',
                            }}>
                                Entity Extraction
                            </span>
                        </div>
                        <button
                            onClick={() => {
                                setExtractionProgress(null)
                                setIsExtracting(false)
                            }}
                            style={{
                                background: 'none', border: 'none',
                                color: 'var(--text-secondary, #888)',
                                cursor: 'pointer', fontSize: '16px',
                                padding: '2px 6px', lineHeight: 1,
                            }}
                            title={extractionProgress.phase === 'done' || extractionProgress.phase === 'error' ? t('ai.closeBtn') : t('ai.cancelBtn')}
                        >
                            ✕
                        </button>
                    </div>

                    {/* Progress bar */}
                    <div style={{
                        width: '100%', height: '6px',
                        background: 'var(--bg-primary, #111)',
                        borderRadius: '3px', overflow: 'hidden',
                        marginBottom: '8px',
                    }}>
                        <div style={{
                            width: `${extractionProgress.percent}%`,
                            height: '100%',
                            background: extractionProgress.phase === 'error'
                                ? '#ef4444'
                                : extractionProgress.phase === 'done'
                                    ? '#22c55e'
                                    : 'linear-gradient(90deg, #8b5cf6, #6366f1)',
                            borderRadius: '3px',
                            transition: 'width 0.3s ease',
                        }} />
                    </div>

                    {/* Stats row: percent | batch | ETA */}
                    <div style={{
                        display: 'flex', justifyContent: 'space-between',
                        fontSize: '11px', color: 'var(--text-secondary, #888)',
                        marginBottom: '6px',
                    }}>
                        <span>{extractionProgress.percent}%</span>
                        {extractionProgress.batchInfo && <span>{extractionProgress.batchInfo}</span>}
                        {extractionProgress.etaSeconds !== undefined && extractionProgress.etaSeconds > 0 && (
                            <span>
                                ~{extractionProgress.etaSeconds >= 60
                                    ? `${Math.floor(extractionProgress.etaSeconds / 60)}m ${extractionProgress.etaSeconds % 60}s`
                                    : `${extractionProgress.etaSeconds}s`
                                }
                            </span>
                        )}
                    </div>

                    {/* Status message */}
                    <p style={{
                        margin: '0 0 4px 0', fontSize: '12px',
                        color: 'var(--text-primary, #ccc)',
                        lineHeight: 1.3,
                        overflow: 'hidden', textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                    }}>
                        {extractionProgress.message}
                    </p>

                    {/* Entities found counter */}
                    {extractionProgress.entitiesFound !== undefined && extractionProgress.entitiesFound > 0 && (
                        <div style={{
                            fontSize: '11px', color: '#8b5cf6',
                            fontWeight: 500,
                        }}>
                            {t('ai.entitiesFound', { count: extractionProgress.entitiesFound })}
                        </div>
                    )}

                    {/* AI response preview (compact) */}
                    {extractionProgress.aiResponseSoFar !== undefined && extractionProgress.aiResponseSoFar.length > 0 && (
                        <div style={{
                            marginTop: '8px', padding: '6px 8px',
                            background: 'var(--bg-primary, #111)',
                            borderRadius: '6px',
                            maxHeight: '60px', overflowY: 'auto',
                            fontSize: '10px', fontFamily: 'monospace',
                            color: 'var(--text-secondary, #777)',
                            lineHeight: 1.2, wordBreak: 'break-word',
                        }}>
                            {extractionProgress.aiResponseSoFar.substring(
                                Math.max(0, extractionProgress.aiResponseSoFar.length - 200)
                            )}
                        </div>
                    )}
                </div>,
                document.body
            )}

            {/* Delete entity confirmation modal */}
            {deleteConfirmEntity && createPortal(
                <div style={{
                    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                    background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    zIndex: 10000,
                }}>
                    <div style={{
                        background: 'var(--bg-secondary, #1e1e2e)',
                        border: '1px solid var(--border-color, #333)',
                        borderRadius: '16px',
                        padding: '28px',
                        maxWidth: '380px',
                        width: '90%',
                        boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
                    }}>
                        <div style={{ textAlign: 'center', marginBottom: '16px' }}>
                            <div style={{ fontSize: '32px', marginBottom: '8px' }}>
                                <Trash2 size={32} style={{ color: '#ef4444' }} />
                            </div>
                            <h3 style={{
                                margin: '0 0 8px 0',
                                fontSize: '17px',
                                fontWeight: 600,
                                color: 'var(--text-primary, #fff)',
                            }}>
                                Delete Entity?
                            </h3>
                            <p style={{
                                margin: 0,
                                fontSize: '14px',
                                color: 'var(--text-secondary, #999)',
                                lineHeight: 1.4,
                            }}>
                                <strong>"{deleteConfirmEntity.name}"</strong> will be permanently deleted.
                            </p>
                        </div>
                        <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
                            <button
                                style={{
                                    flex: 1, padding: '10px',
                                    borderRadius: '10px', border: '1px solid var(--border-color, #444)',
                                    background: 'transparent',
                                    color: 'var(--text-primary, #ccc)',
                                    fontWeight: 500, cursor: 'pointer',
                                    fontSize: '14px',
                                }}
                                onClick={() => setDeleteConfirmEntity(null)}
                            >
                                Cancel
                            </button>
                            <button
                                style={{
                                    flex: 1, padding: '10px',
                                    borderRadius: '10px', border: 'none',
                                    background: '#ef4444',
                                    color: 'white',
                                    fontWeight: 600, cursor: 'pointer',
                                    fontSize: '14px',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    gap: '6px',
                                }}
                                onClick={confirmDeleteEntity}
                            >
                                <Trash2 size={14} />
                                Delete
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Basic styles included in index.css */}
        </div>
    )
}
