import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import {
    Folder, FileText, ChevronRight, ChevronDown,
    MoreHorizontal, Trash2, Edit2, FilePlus, FolderPlus,
    GripVertical, Bookmark, FolderInput, X, FileOutput, BookOpen, Download, FileUp, Clapperboard, Smile, ImagePlus, Images,
    Mic, Sparkles, Loader2, Package, XCircle, Save, RefreshCw, Upload, Search, Globe, Calendar, CheckSquare, Copy, Eye
} from 'lucide-react'
import { debugLog } from '../../utils/debug'
import { useEditorStore, type BinderNode } from '../../stores/editor'
import { useSnapshotStore } from '../../stores/snapshots'
import { useEntitiesStore } from '../../stores/entities'
import { useProfileStore } from '../../stores/profile'
import { exportToMarkdown, exportToText } from '../../services/export'
import { htmlToRTFAsync } from '../../services/htmlToRtf'
import { exportToScrivenerZip } from '../../services/scrivenerExporter'
import { isTauri } from '../../utils/platform'
import { sendChat } from '../../services/ollama'
import { deleteAudioBlob, getAudioUrl } from '../../stores/audioStore'
import { showToast } from '../ui/Toast'
import { useCommentsStore } from '../../stores/comments'
import { ConfirmModal } from '../modals/ConfirmModal'
import { ImportFileModal } from '../modals/ImportFileModal'
import { ScreenplayPreview } from '../modals/ScreenplayPreview'
import { collectScreenplayHtml } from '../../services/screenplayProject'
import { CompilePreviewModal } from '../modals/CompilePreviewModal'
import { BlogPreviewModal } from '../modals/BlogPreviewModal'
import { FolderIconModal } from '../modals/FolderIconModal'
import { FolderImageUploadModal } from '../modals/FolderImageUploadModal'
import { FolderImageViewerModal } from '../modals/FolderImageViewerModal'
import { FloatingImageOverlay } from '../ui/FloatingImageOverlay'
import { registerImage } from '../../utils/imageRegistry'
import { EntityModal } from '../EntityModal'
import { TranslationModal } from '../modals/TranslationModal'
import { DueDateModal } from '../modals/DueDateModal'
import type { FolderImage } from '../../stores/editor'

// Text coming from the AI / speech-to-text is plain text: escape it before wrapping it
// in HTML, otherwise "a < b" is eaten as a tag and markup in it is stored as real HTML.
const escapeHtml = (text: string): string =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

interface BinderPanelProps {
    projectName: string
    onSelectDocument: (name: string) => void
}

export function BinderPanel({ projectName, onSelectDocument }: BinderPanelProps) {
    const {
        projects,
        currentProjectId,
        currentDocumentId,
        scriveningsFolderId,
        setCurrentDocument,
        createDocument,
        renameDocument,
        renameFolder,
        deleteDocument,
        deleteFolder,
        moveDocument,
        moveFolder,
        reorderNode,
        documents,
        updateDocument,
        updateFolderIcon,
        removeDocumentAudio,
        addDocumentAudio,
        closeProject,
        convertNodeType,
        setNodeTodoList,
        setNodeDueDate
    } = useEditorStore()

    // Scrivener: on desktop "sync" writes the changes into the project's .scriv folder;
    // otherwise (and on the web) the project is exported as a zipped package.
    const exportScrivener = async (sync: boolean) => {
        if (!project) return
        showToast(t('binderPanel.exportingScrivener'), 'info')
        try {
            if (sync && isTauri) {
                const { syncWithScrivener } = await import('../../desktop/scrivenerFolder')
                const saved = await syncWithScrivener(project.id, {
                    openInScrivener: t('binderPanel.scrivenerOpenElsewhere'),
                    changedInScrivener: t('binderPanel.scrivenerChangedElsewhere', { list: '{list}', interpolation: { escapeValue: false } }),
                    keepRayuela: t('binderPanel.scrivenerKeepRayuela'),
                    keepScrivener: t('binderPanel.scrivenerKeepScrivener'),
                    cancel: t('binderPanel.scrivenerCancel'),
                })
                if (saved) {
                    if (saved.pulled) showToast(t('binderPanel.scrivenerPulled'), 'success')
                    showToast(saved.written + saved.removed === 0
                        ? t('binderPanel.scrivenerUpToDate')
                        : t('binderPanel.scrivenerSaved', { files: saved.written + saved.removed }), 'success')
                }
                return
            }
            const projectEntities = allEntities.filter(e => e.projectId === project.id)
            const result = await exportToScrivenerZip(
                project,
                documents,
                projectEntities.length > 0 ? projectEntities : undefined,
                useCommentsStore.getState().comments
            )
            const done = () => showToast(t('binderPanel.exportedDocs', { docs: result.documentCount, entities: result.entityCount }), 'success')
            if (isTauri) {
                const { saveScrivenerZipNative } = await import('../../desktop/scrivenerFolder')
                if (await saveScrivenerZipNative(result.blob, result.filename)) done()
                return
            }
            if ('showSaveFilePicker' in window) {
                try {
                    const handle = await (window as any).showSaveFilePicker({
                        suggestedName: result.filename,
                        types: [{ description: 'Scrivener Project ZIP', accept: { 'application/zip': ['.zip'] } }]
                    })
                    const writable = await handle.createWritable()
                    await writable.write(result.blob)
                    await writable.close()
                    done()
                    return
                } catch (err) {
                    if ((err as Error).name === 'AbortError') return
                }
            }
            const a = document.createElement('a')
            a.href = URL.createObjectURL(result.blob)
            a.download = result.filename
            a.click()
            setTimeout(() => URL.revokeObjectURL(a.href), 1000)
            done()
        } catch (err) {
            console.error('Scrivener export failed:', err)
            showToast(`${t('binderPanel.scrivenerExportFailed')}: ${(err as Error).message || err}`, 'error')
        }
    }

    const { bookmarks, toggleBookmark } = useSnapshotStore()
    const aiReady = useProfileStore(s => s.aiEnabled)

    const project = projects.find(p => p.id === currentProjectId)

    // Local state for UI
    const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set())
    const [contextMenuId, setContextMenuId] = useState<string | null>(null)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editingTitle, setEditingTitle] = useState('')
    const [moveItem, setMoveItem] = useState<{ id: string; type: 'document' | 'folder' | 'image'; title: string } | null>(null)
    const [menuPosition, setMenuPosition] = useState<{ top?: number; bottom?: number; left: number; openUpward: boolean; maxHeight: number } | null>(null)
    const [importFolderId, setImportFolderId] = useState<string | null>(null)
    const [screenplayDocId, setScreenplayDocId] = useState<string | null>(null)
    const [compileFolder, setCompileFolder] = useState<BinderNode | null>(null)
    const [iconModalFolder, setIconModalFolder] = useState<{ id: string; name: string; icon?: string } | null>(null)
    const [imageUploadFolder, setImageUploadFolder] = useState<string | null>(null)
    const [imageViewerData, setImageViewerData] = useState<{ folderId: string; image: FolderImage } | null>(null)
    const [floatingImg, setFloatingImg] = useState<{ data: string; hotspots: any[] } | null>(null)
    const [entityToView, setEntityToView] = useState<string | null>(null) // Entity ID to view in modal
    const [aiSummaryLoading, setAiSummaryLoading] = useState<string | null>(null) // node ID being summarized
    const [pendingAudioDeleteId, setPendingAudioDeleteId] = useState<{ docId: string; audioId: string } | null>(null)
    const [pendingNodeDeleteId, setPendingNodeDeleteId] = useState<string | null>(null)
    const [floatingAudio, setFloatingAudio] = useState<{ id: string; name: string; url: string } | null>(null)
    const [showProjectMenu, setShowProjectMenu] = useState(false)
    const [translationNodeId, setTranslationNodeId] = useState<string | null>(null)
    const [translationLoading, setTranslationLoading] = useState(false)
    const [dueDateNodeId, setDueDateNodeId] = useState<string | null>(null)
    const [selectedNodes, setSelectedNodes] = useState<Set<string>>(new Set())
    const [blogPreviewData, setBlogPreviewData] = useState<{ documentId?: string; folder?: BinderNode; title?: string } | null>(null)

    const { entities: allEntities } = useEntitiesStore()
    const { t } = useTranslation()

    // Drag and drop state - use ref for draggedItem to avoid re-render canceling drag
    const draggedItemRef = useRef<{ id: string; type: 'document' | 'folder' | 'image'; parentId: string } | null>(null)
    const [isDragging, setIsDragging] = useState(false) // Only for UI (root zones)
    const [dropTarget, setDropTarget] = useState<{ id: string; position: 'before' | 'inside' | 'after'; parentId: string } | null>(null)
    const dragCounter = useRef(0)

    // Touch drag refs
    const touchStartPos = useRef<{ x: number; y: number } | null>(null)
    const touchLongPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

    // Don't let a pending long-press timer fire after unmount
    useEffect(() => () => {
        if (touchLongPressTimer.current) clearTimeout(touchLongPressTimer.current)
    }, [])

    // Initialize expanded state from project binder
    useEffect(() => {
        if (project) {
            const expanded = new Set<string>()
            const traverse = (node: BinderNode) => {
                // FileGroup-unified: any node with children can be expanded
                if (node.children && node.expanded) {
                    expanded.add(node.id)
                }
                if (node.children) {
                    node.children.forEach(traverse)
                }
            }
            traverse(project.binder)
            setExpandedFolders(expanded)
        }
    }, [project?.id])

    // Listen for open-image-modal events from ResizableImage in TipTap editor
    useEffect(() => {
        const handler = (e: Event) => {
            const { nodeId } = (e as CustomEvent).detail
            if (!project) return
            // Find the image node and its parent in the binder
            const findNodeAndParent = (node: BinderNode, parentId: string | null): { node: BinderNode; parentId: string } | null => {
                if (node.id === nodeId && node.imageData) {
                    return { node, parentId: parentId || node.id }
                }
                if (node.children) {
                    for (const child of node.children) {
                        const found = findNodeAndParent(child, node.id)
                        if (found) return found
                    }
                }
                return null
            }
            const result = findNodeAndParent(project.binder, null)
            if (result) {
                const folderImage: FolderImage = {
                    id: result.node.id,
                    name: result.node.title || result.node.name || 'Untitled',
                    data: result.node.imageData || '',
                    hotspots: result.node.hotspots || [],
                    createdAt: ''
                }
                setImageViewerData({ folderId: result.parentId, image: folderImage })
            }
        }
        window.addEventListener('rayuela:open-image-modal', handler)
        return () => window.removeEventListener('rayuela:open-image-modal', handler)
    }, [project])

    // Listen for audio-recorded events: always create transcript doc + associate audio with it
    useEffect(() => {
        const handler = (e: Event) => {
            const { documentId: docId, audio } = (e as CustomEvent).detail
            console.log('[Binder] audio-recorded received, docId:', docId, 'audio:', audio?.name)
            if (!audio || !project) {
                console.warn('[Binder] Skipped: audio=', !!audio, 'project=', !!project)
                return
            }

            // Find the binder node that holds this documentId
            const findBinderNodeForDoc = (node: BinderNode): string | null => {
                const nodeDocId = node.documentId || (!node.children ? node.id : null)
                if (nodeDocId === docId) return node.id
                if (node.children) {
                    for (const c of node.children) {
                        const found = findBinderNodeForDoc(c)
                        if (found) return found
                    }
                }
                return null
            }
            const binderNodeId = findBinderNodeForDoc(project.binder)
            console.log('[Binder] binderNodeId found:', binderNodeId)
            if (!binderNodeId) {
                console.warn('[Binder] Could not find binder node for docId:', docId)
                return
            }

            try {
                // Always create a transcript document (even if transcript is empty)
                console.log('[Binder] Creating transcript doc under:', binderNodeId)
                const transcriptDocId = createDocument(project.id, binderNodeId, `📝 ${audio.name}`)
                console.log('[Binder] Transcript doc created:', transcriptDocId)
                const transcriptHtml = audio.transcript
                    ? `<p>${escapeHtml(String(audio.transcript))}</p>`
                    : '<p></p>'
                updateDocument(transcriptDocId, transcriptHtml)

                // Associate the audio with the TRANSCRIPT doc (not the parent)
                addDocumentAudio(transcriptDocId, audio)
                console.log('[Binder] Audio associated with transcript doc')

                // Auto-expand so the transcript doc (and its audio child) is visible
                setExpandedFolders(prev => new Set([...prev, binderNodeId, transcriptDocId]))
                console.log('[Binder] Done! Transcript doc + audio created successfully')
            } catch (err) {
                console.error('[Binder] Error creating transcript/audio:', err)
            }
        }
        window.addEventListener('audio-recorded', handler)
        return () => window.removeEventListener('audio-recorded', handler)
    }, [project, createDocument, updateDocument, addDocumentAudio])

    // Listen for TopBar "New Document" event
    useEffect(() => {
        const handler = () => {
            if (!project) return
            const targetFolderId = project.binder.id
            const uniqueName = generateUniqueName('Untitled Document', 'document')
            createDocument(project.id, targetFolderId, uniqueName)
            showToast(`📄 ${t('binderPanel.documentCreated')}`, 'success')
        }
        window.addEventListener('binder:create-document', handler)
        return () => window.removeEventListener('binder:create-document', handler)
    }, [project, createDocument])

    // Listen for binder:reveal-node events to auto-expand tree path
    useEffect(() => {
        const handler = (e: Event) => {
            const nodeId = (e as CustomEvent).detail?.nodeId
            if (!nodeId || !project) return

            // Find all ancestor folder IDs for this node
            const ancestors: string[] = []
            const findPath = (node: BinderNode, path: string[]): boolean => {
                if (node.id === nodeId || node.documentId === nodeId) {
                    ancestors.push(...path)
                    return true
                }
                if (node.children) {
                    for (const child of node.children) {
                        if (findPath(child, [...path, node.id])) return true
                    }
                }
                return false
            }
            findPath(project.binder, [])

            if (ancestors.length > 0) {
                setExpandedFolders(prev => {
                    const next = new Set(prev)
                    ancestors.forEach(id => next.add(id))
                    return next
                })
            }

            // Scroll the node into view after expansion
            requestAnimationFrame(() => {
                setTimeout(() => {
                    const el = document.querySelector(`[data-node-id="${nodeId}"]`)
                    if (el) {
                        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
                    }
                }, 50)
            })
        }
        window.addEventListener('binder:reveal-node', handler)
        return () => window.removeEventListener('binder:reveal-node', handler)
    }, [project])

    if (!project) return (
        <div style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: '20px 16px',
            height: '100%',
        }}>
            <button
                className="menu-option-btn"
                onClick={() => window.dispatchEvent(new Event('rayuela:newProject'))}
            >
                <div className="menu-option-icon">
                    <FolderPlus size={24} />
                </div>
                <div className="menu-option-content">
                    <div className="menu-option-title">{t('projectMenu.newProject')}</div>
                    <div className="menu-option-description">{t('projectMenu.newProjectDesc')}</div>
                </div>
            </button>

            <button
                className="menu-option-btn"
                onClick={() => window.dispatchEvent(new Event('rayuela:openProject'))}
            >
                <div className="menu-option-icon">
                    <Upload size={24} />
                </div>
                <div className="menu-option-content">
                    <div className="menu-option-title">{t('projectMenu.openProject')}</div>
                    <div className="menu-option-description">{t('projectMenu.openProjectDesc')}</div>
                </div>
            </button>

            <style>{`
                .menu-option-btn {
                    width: 100%;
                    display: flex;
                    align-items: center;
                    gap: 16px;
                    padding: 14px 16px;
                    background: var(--color-bg-card);
                    border: 1px solid var(--color-border);
                    border-radius: 12px;
                    cursor: pointer;
                    transition: all 0.2s ease;
                }
                .menu-option-btn:hover {
                    border-color: var(--color-primary);
                    background: rgba(139, 92, 246, 0.06);
                }
                .menu-option-icon {
                    width: 48px;
                    height: 48px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    background: rgba(139, 92, 246, 0.1);
                    border-radius: 12px;
                    flex-shrink: 0;
                }
                .menu-option-icon svg { color: var(--color-primary); }
                .menu-option-icon.cloud { background: rgba(167, 139, 250, 0.12); }
                .menu-option-icon.cloud svg { color: #a78bfa; }
                .menu-option-content { flex: 1; text-align: left; }
                .menu-option-title {
                    font-size: 0.95rem;
                    font-weight: 600;
                    color: var(--color-text);
                }
                .menu-option-description {
                    font-size: 0.8rem;
                    color: var(--color-text-muted);
                    margin-top: 2px;
                }
            `}</style>
        </div>
    )

    // Helper: Generate unique name by appending a number if needed
    const generateUniqueName = (baseName: string, _type: 'document' | 'folder'): string => {
        const allNames = new Set<string>()

        const collectNames = (node: BinderNode) => {
            // FileGroup-unified: collect all names regardless of type
            allNames.add((node.title || node.name || '').toLowerCase())
            node.children?.forEach(collectNames)
        }
        collectNames(project.binder)

        // If base name is unique, use it
        if (!allNames.has(baseName.toLowerCase())) {
            return baseName
        }

        // Find next available number
        let counter = 1
        while (allNames.has(`${baseName.toLowerCase()} ${counter}`)) {
            counter++
        }
        return `${baseName} ${counter}`
    }

    const toggleFolder = (id: string) => {
        const newExpanded = new Set(expandedFolders)
        if (newExpanded.has(id)) {
            newExpanded.delete(id)
        } else {
            newExpanded.add(id)
        }
        setExpandedFolders(newExpanded)
    }

    const handleSelect = (node: BinderNode) => {
        // FileGroup-unified: behavior based on content, not type
        if (node.imageData) {
            // Image node → open image viewer
            const folderImage = {
                id: node.id,
                name: node.title || node.name || 'Untitled',
                data: node.imageData || '',
                hotspots: node.hotspots || [],
                createdAt: ''
            }
            const findParent = (n: BinderNode, targetId: string): string | null => {
                for (const child of n.children || []) {
                    if (child.id === targetId) return n.id
                    const found = findParent(child, targetId)
                    if (found) return found
                }
                return null
            }
            const parentId = project ? findParent(project.binder, node.id) : null
            if (parentId) {
                setImageViewerData({ folderId: parentId, image: folderImage })
            }
        } else if (node.children && node.children.length > 0) {
            // Has children → check default folder view mode
            const folderView = useProfileStore.getState().defaultFolderView
            if (folderView === 'scrivenings') {
                // Open folder in Scrivenings mode (continuous manuscript)
                useEditorStore.getState().setScrivenings(node.id, node.name || node.title || 'Manuscript')
            } else {
                // Open the folder's own document
                const docId = node.documentId || node.id
                setCurrentDocument(docId)
            }
            onSelectDocument(node.name || node.title || 'Untitled')
        } else if (node.documentId) {
            // FileGroup leaf with documentId → open its document
            setCurrentDocument(node.documentId)
            onSelectDocument(node.name || node.title || 'Untitled')
        } else {
            // Leaf node (legacy document) → open by id
            setCurrentDocument(node.id)
            onSelectDocument(node.title || node.name || 'Untitled')
        }
    }

    const startEditing = (node: BinderNode) => {
        setEditingId(node.id)
        setEditingTitle(node.title || node.name || '')
        setContextMenuId(null)
    }

    const finishEditing = () => {
        if (editingId && editingTitle.trim()) {
            const nodeType = findNodeType(project.binder, editingId)
            if (nodeType === 'folder') {
                // renameFolder only sets `name`; a folder that also carries a `title`
                // (e.g. converted from a document) keeps showing the old title, and its
                // companion document keeps the old title too. renameDocument syncs all.
                renameFolder(project.id, editingId, editingTitle.trim())
                renameDocument(project.id, editingId, editingTitle.trim())
            } else if (nodeType) {
                // documents and image nodes (images were silently not renamed)
                renameDocument(project.id, editingId, editingTitle.trim())
            }
        }
        setEditingId(null)
        setEditingTitle('')
    }

    const findNodeType = (node: BinderNode, id: string): 'document' | 'folder' | 'image' | null => {
        if (node.id === id) return node.type
        if (node.children) {
            for (const child of node.children) {
                const found = findNodeType(child, id)
                if (found) return found
            }
        }
        return null
    }

    const handleCreateDocument = (parentId: string | null = null) => {
        // If no parent, add to root (which is the project binder root)
        const targetFolderId = parentId || project.binder.id
        const uniqueName = generateUniqueName('Untitled Document', 'document')
        createDocument(project.id, targetFolderId, uniqueName)
        showToast(`📄 ${t('binderPanel.documentCreated')}`, 'success')
        setContextMenuId(null)
    }


    const handleDelete = (id: string) => {
        // FileGroup-unified: check if node has children to determine delete strategy
        const findNode = (n: BinderNode): BinderNode | null => {
            if (n.id === id) return n
            if (n.children) {
                for (const c of n.children) {
                    const found = findNode(c)
                    if (found) return found
                }
            }
            return null
        }
        const node = findNode(project.binder)
        if (node && node.children) {
            deleteFolder(project.id, id)
        } else {
            deleteDocument(project.id, id)
        }
        setContextMenuId(null)
    }

    const handleToggleBookmark = (node: BinderNode) => {
        toggleBookmark(node.id, node.title || node.name || '', project.id)
        setContextMenuId(null)
    }

    const isBookmarked = (id: string) => bookmarks.some(b => b.id === id)

    // ===== TRASH FOLDER HELPERS =====
    // Find the Trash folder in the binder
    const findTrashFolder = (node: BinderNode): BinderNode | null => {
        // FileGroup-unified: trash is identified by name, not type
        if ((node.name === 'Trash' || node.title === 'Trash') && node.children) {
            return node
        }
        if (node.children) {
            for (const child of node.children) {
                const found = findTrashFolder(child)
                if (found) return found
            }
        }
        return null
    }

    const trashFolder = findTrashFolder(project.binder)

    // Check if a node is the Trash folder itself
    const isTrashFolder = (nodeId: string): boolean => {
        return trashFolder?.id === nodeId
    }

    // Check if a node is inside Trash (is a descendant of Trash folder)
    const isInsideTrash = (nodeId: string): boolean => {
        if (!trashFolder) return false

        const findInNode = (node: BinderNode): boolean => {
            if (node.id === nodeId) return true
            if (node.children) {
                return node.children.some(findInNode)
            }
            return false
        }

        // Check if nodeId is a descendant of trash folder (not the trash itself)
        return trashFolder.children?.some(findInNode) || false
    }

    // Move item to Trash folder
    const handleMoveToTrash = (node: BinderNode) => {
        if (!trashFolder) {
            showToast(t('binderPanel.trashNotFound'), 'error')
            return
        }

        // FileGroup-unified: nodes with children use moveFolder, others use moveDocument
        if (node.children) {
            moveFolder(project.id, node.id, trashFolder.id)
        } else {
            moveDocument(project.id, node.id, trashFolder.id)
        }
        showToast(t('binderPanel.movedToTrash', { name: node.title || node.name }), 'info')
        setContextMenuId(null)
    }

    // Empty Trash — permanently delete all items inside Trash
    const handleEmptyTrash = () => {
        if (!trashFolder || !trashFolder.children?.length) return
        if (!confirm(t('binderPanel.emptyTrashConfirm'))) return
        // Delete each child of trash
        for (const child of [...trashFolder.children]) {
            if (child.children) {
                deleteFolder(project.id, child.id)
            } else {
                deleteDocument(project.id, child.id)
            }
        }
        showToast(t('binderPanel.trashEmptied'), 'info')
        setContextMenuId(null)
    }

    // Get all folders for move modal (excluding the item being moved and its descendants)
    const getAllFolders = (node: BinderNode, excludeId?: string): { id: string; title: string; depth: number }[] => {
        const folders: { id: string; title: string; depth: number }[] = []

        const traverse = (n: BinderNode, depth: number, isDescendant: boolean) => {
            if (n.id === excludeId) {
                // Skip this node and all its descendants
                return
            }
            // FileGroup-unified: any node with children can accept items
            if (n.children) {
                folders.push({ id: n.id, title: n.title || n.name || 'Untitled', depth })
            }
            n.children?.forEach(child => traverse(child, depth + 1, isDescendant || n.id === excludeId))
        }

        traverse(node, 0, false)
        return folders
    }

    const handleMoveTo = (node: BinderNode) => {
        setMoveItem({ id: node.id, type: node.type, title: node.title || node.name || '' })
        setContextMenuId(null)
    }

    const handleMoveSelectedNodes = () => {
        if (selectedNodes.size === 0) return
        setMoveItem({ id: '__multi__', type: 'document', title: `${selectedNodes.size} items` })
    }

    const confirmMove = (targetFolderId: string) => {
        if (!moveItem) return
        // FileGroup-unified: determine move strategy from node content
        const findMoveNode = (n: BinderNode): BinderNode | null => {
            if (n.id === moveItem.id) return n
            if (n.children) {
                for (const c of n.children) {
                    const found = findMoveNode(c)
                    if (found) return found
                }
            }
            return null
        }
        const moveNode = findMoveNode(project.binder)
        if (moveNode && moveNode.children) {
            moveFolder(project.id, moveItem.id, targetFolderId)
        } else {
            moveDocument(project.id, moveItem.id, targetFolderId)
        }
        setMoveItem(null)
    }

    const confirmBatchMove = (targetFolderId: string) => {
        if (!moveItem || moveItem.id !== '__multi__') return
        const findNode = (n: BinderNode, id: string): BinderNode | null => {
            if (n.id === id) return n
            if (n.children) { for (const c of n.children) { const f = findNode(c, id); if (f) return f } }
            return null
        }
        for (const nodeId of selectedNodes) {
            const node = findNode(project.binder, nodeId)
            if (node?.children) {
                moveFolder(project.id, nodeId, targetFolderId)
            } else {
                moveDocument(project.id, nodeId, targetFolderId)
            }
        }
        setSelectedNodes(new Set())
        setMoveItem(null)
        showToast(`Moved ${selectedNodes.size} items`, 'success')
    }

    const handleDeleteSelectedNodes = () => {
        for (const nodeId of selectedNodes) {
            const findNode = (n: BinderNode): BinderNode | null => {
                if (n.id === nodeId) return n
                if (n.children) { for (const c of n.children) { const f = findNode(c); if (f) return f } }
                return null
            }
            const node = findNode(project.binder)
            if (node) handleMoveToTrash(node)
        }
        setSelectedNodes(new Set())
    }

    // Find parent of a node
    const findParentId = (root: BinderNode, targetId: string, parentId: string = root.id): string | null => {
        if (root.children) {
            for (const child of root.children) {
                if (child.id === targetId) return parentId
                const found = findParentId(child, targetId, child.id)
                if (found) return found
            }
        }
        return null
    }

    // Find index of node in parent's children
    const findNodeIndex = (root: BinderNode, nodeId: string): number => {
        const parentId = findParentId(root, nodeId)
        if (!parentId) return -1

        const findNode = (node: BinderNode): BinderNode | null => {
            if (node.id === parentId) return node
            if (node.children) {
                for (const child of node.children) {
                    const found = findNode(child)
                    if (found) return found
                }
            }
            return null
        }

        const parent = findNode(root)
        return parent?.children?.findIndex(c => c.id === nodeId) ?? -1
    }

    // Drag handlers
    const handleDragStart = (e: React.DragEvent, node: BinderNode, parentId: string) => {
        debugLog('🟢 DRAG START:', node.id, node.title || node.name, 'parent:', parentId)
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', node.id)
        // Include node metadata for cross-component drop handling (e.g. TipTap editor)
        e.dataTransfer.setData('application/x-rayuela-node', JSON.stringify({
            id: node.id,
            type: node.type,
            hasImageData: !!node.imageData,
        }))
        // Use ref to avoid re-render that cancels drag
        draggedItemRef.current = { id: node.id, type: node.type, parentId }
        // Delay the state update to after browser starts drag
        setTimeout(() => setIsDragging(true), 0)
    }

    const handleDragEnd = () => {
        debugLog('🔴 DRAG END')
        draggedItemRef.current = null
        setIsDragging(false)
        setDropTarget(null)
        dragCounter.current = 0
    }

    const handleDragOver = (e: React.DragEvent, node: BinderNode, parentId: string) => {
        e.preventDefault()
        e.stopPropagation()
        const draggedItem = draggedItemRef.current
        if (!draggedItem || draggedItem.id === node.id) return

        // Prevent dropping folder into itself or its descendants
        // FileGroup-unified: any node with children can have descendants
        if (draggedItem.type === 'folder' || draggedItem.type === 'document') {
            const isDescendant = (checkNode: BinderNode, targetId: string): boolean => {
                if (checkNode.id === targetId) return true
                if (checkNode.children) {
                    return checkNode.children.some(c => isDescendant(c, targetId))
                }
                return false
            }
            const findFolder = (n: BinderNode): BinderNode | null => {
                if (n.id === draggedItem.id) return n
                if (n.children) {
                    for (const c of n.children) {
                        const found = findFolder(c)
                        if (found) return found
                    }
                }
                return null
            }
            const draggedFolder = findFolder(project.binder)
            if (draggedFolder && isDescendant(draggedFolder, node.id)) return
        }

        const rect = e.currentTarget.getBoundingClientRect()
        const y = e.clientY - rect.top
        const height = rect.height

        let position: 'before' | 'inside' | 'after'
        // FileGroup-unified: ALL nodes can accept 'inside' drops (becomes FileGroup)
        if (y < height * 0.33) {
            position = 'before'
        } else if (y < height * 0.66) {
            position = 'inside'
        } else {
            position = 'after'
        }

        debugLog('🟡 DRAG OVER:', node.id, 'position:', position)
        setDropTarget({ id: node.id, position, parentId })
    }

    const handleDrop = (e: React.DragEvent, targetNode: BinderNode, targetParentId: string) => {
        e.preventDefault()
        e.stopPropagation()
        const draggedItem = draggedItemRef.current
        debugLog('🔵 DROP on:', targetNode.id, 'draggedItem:', draggedItem?.id, 'dropTarget:', dropTarget)
        if (!draggedItem || !dropTarget || draggedItem.id === targetNode.id) {
            debugLog('🔵 DROP cancelled - invalid state')
            handleDragEnd()
            return
        }

        const { position } = dropTarget

        if (position === 'inside') {
            debugLog('🔵 Moving inside node (FileGroup):', targetNode.id)
            reorderNode(project.id, draggedItem.id, targetNode.id, targetNode.children?.length || 0)
            setExpandedFolders(prev => new Set(prev).add(targetNode.id))
        } else {
            const targetIndex = findNodeIndex(project.binder, targetNode.id)
            const insertIndex = position === 'before' ? targetIndex : targetIndex + 1
            debugLog('🔵 Moving to position:', insertIndex, 'in parent:', targetParentId)
            reorderNode(project.id, draggedItem.id, targetParentId, insertIndex)
        }

        handleDragEnd()
    }

    const handleDragEnter = (e: React.DragEvent) => {
        e.preventDefault()
    }

    const handleDragLeave = (e: React.DragEvent) => {
        e.preventDefault()
        // Don't clear dropTarget here - let dragOver and dragEnd handle it
    }

    // Touch handlers for mobile drag and drop
    const handleTouchStart = (e: React.TouchEvent, node: BinderNode, parentId: string) => {
        const touch = e.touches[0]
        touchStartPos.current = { x: touch.clientX, y: touch.clientY }

        // Start long press timer (300ms to start drag)
        touchLongPressTimer.current = setTimeout(() => {
            debugLog('🟢 TOUCH DRAG START:', node.id)
            draggedItemRef.current = { id: node.id, type: node.type, parentId }
            setIsDragging(true)
            // Haptic feedback if available
            if (navigator.vibrate) {
                navigator.vibrate(50)
            }
        }, 300)
    }

    const handleTouchMove = (e: React.TouchEvent) => {
        const touch = e.touches[0]

        // If not dragging yet and moved too much, cancel long press
        if (!isDragging && touchStartPos.current) {
            const dx = Math.abs(touch.clientX - touchStartPos.current.x)
            const dy = Math.abs(touch.clientY - touchStartPos.current.y)
            if (dx > 10 || dy > 10) {
                if (touchLongPressTimer.current) {
                    clearTimeout(touchLongPressTimer.current)
                    touchLongPressTimer.current = null
                }
            }
        }

        // If dragging, find element under touch and update drop target
        if (isDragging && draggedItemRef.current) {
            e.preventDefault() // Prevent scrolling while dragging

            // Find element at touch position
            const elementsAtPoint = document.elementsFromPoint(touch.clientX, touch.clientY)
            const binderItem = elementsAtPoint.find(el => el.classList.contains('binder-item-mobile'))

            if (binderItem) {
                const nodeId = binderItem.getAttribute('data-node-id')
                const nodeParentId = binderItem.getAttribute('data-parent-id') || project.binder.id

                if (nodeId && nodeId !== draggedItemRef.current.id) {
                    const rect = binderItem.getBoundingClientRect()
                    const y = touch.clientY - rect.top
                    const height = rect.height

                    let position: 'before' | 'inside' | 'after'
                    // FileGroup-unified: ALL nodes accept 'inside' drops
                    if (y < height * 0.33) position = 'before'
                    else if (y < height * 0.66) position = 'inside'
                    else position = 'after'

                    setDropTarget({ id: nodeId, position, parentId: nodeParentId })
                }
            } else {
                // Check root zones
                const rootZone = elementsAtPoint.find(el => el.classList.contains('root-drop-zone'))
                if (rootZone) {
                    // Not the label text: it is translated ("arriba", "in cima"...)
                    const isTop = rootZone.getAttribute('data-root-zone') === 'top'
                    setDropTarget({
                        id: isTop ? 'root-top' : 'root-bottom',
                        position: 'inside',
                        parentId: project.binder.id
                    })
                }
            }
        }
    }

    const handleTouchEnd = () => {
        // Clear long press timer
        if (touchLongPressTimer.current) {
            clearTimeout(touchLongPressTimer.current)
            touchLongPressTimer.current = null
        }

        // If we were dragging and have a drop target, perform the drop
        if (isDragging && draggedItemRef.current && dropTarget) {
            debugLog('🔵 TOUCH DROP:', dropTarget)

            if (dropTarget.id === 'root-top') {
                reorderNode(project.id, draggedItemRef.current.id, project.binder.id, 0)
            } else if (dropTarget.id === 'root-bottom') {
                reorderNode(project.id, draggedItemRef.current.id, project.binder.id, project.binder.children?.length || 0)
            } else if (dropTarget.position === 'inside') {
                // Find target node to get its children count
                const findNode = (n: BinderNode): BinderNode | null => {
                    if (n.id === dropTarget.id) return n
                    if (n.children) {
                        for (const c of n.children) {
                            const found = findNode(c)
                            if (found) return found
                        }
                    }
                    return null
                }
                const targetNode = findNode(project.binder)
                if (targetNode) {
                    reorderNode(project.id, draggedItemRef.current.id, targetNode.id, targetNode.children?.length || 0)
                    setExpandedFolders(prev => new Set(prev).add(targetNode.id))
                }
            } else {
                const targetIndex = findNodeIndex(project.binder, dropTarget.id)
                const insertIndex = dropTarget.position === 'before' ? targetIndex : targetIndex + 1
                reorderNode(project.id, draggedItemRef.current.id, dropTarget.parentId, insertIndex)
            }
        }

        // Reset state
        draggedItemRef.current = null
        setIsDragging(false)
        setDropTarget(null)
        touchStartPos.current = null
    }



    // ===== AUDIO & AI SUMMARY HANDLERS =====

    const formatDuration = (seconds: number) => {
        const m = Math.floor(seconds / 60)
        const s2 = seconds % 60
        return `${m}:${s2.toString().padStart(2, '0')}`
    }

    const openFloatingAudio = async (audioId: string, audioName: string) => {
        const url = await getAudioUrl(audioId)
        if (url) {
            setFloatingAudio({ id: audioId, name: audioName, url })
        }
    }

    const handleDeleteAudio = async () => {
        if (!pendingAudioDeleteId) return
        const { docId, audioId } = pendingAudioDeleteId
        await deleteAudioBlob(audioId)
        removeDocumentAudio(docId, audioId)
        setPendingAudioDeleteId(null)
        showToast(t('binderPanel.recordingDeleted'), 'info')
    }

    const handleGenerateAiSummary = async (nodeId: string) => {
        if (!project) return

        // Determine document content to analyze
        // Check if the node has a documentId (FileGroup) or is a leaf document
        let sourceDocId: string | null = null
        let sourceTitle = ''

        const findNodeById = (n: BinderNode): BinderNode | null => {
            if (n.id === nodeId) return n
            if (n.children) {
                for (const c of n.children) {
                    const found = findNodeById(c)
                    if (found) return found
                }
            }
            return null
        }

        const targetNode = findNodeById(project.binder)
        if (!targetNode) return

        sourceTitle = targetNode.title || targetNode.name || 'Untitled'

        // Determine the document ID for the source content
        if (targetNode.documentId) {
            sourceDocId = targetNode.documentId
        } else if (!targetNode.children) {
            sourceDocId = targetNode.id
        }

        if (!sourceDocId) {
            showToast(t('binderPanel.noContentToSummarize'), 'error')
            return
        }

        const doc = documents.get(sourceDocId)
        if (!doc?.content) {
            showToast(t('binderPanel.documentEmpty'), 'error')
            return
        }

        setAiSummaryLoading(nodeId)

        try {
            const { ollamaUrl, apiKey, model, aiSummaryPrompt } = useProfileStore.getState()

            // Strip HTML for plain text content
            const plainText = doc.content.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()

            if (!plainText) {
                showToast(t('binderPanel.noTextContent'), 'error')
                return
            }

            // Get parent context (if this node has a parent with content)
            let parentContext = ''
            const pId = findParentId(project.binder, nodeId)
            if (pId && pId !== project.binder.id) {
                // Find parent node to get its document content
                const findById = (n: BinderNode, targetId: string): BinderNode | null => {
                    if (n.id === targetId) return n
                    if (n.children) {
                        for (const c of n.children) {
                            const found = findById(c, targetId)
                            if (found) return found
                        }
                    }
                    return null
                }
                const pNode = findById(project.binder, pId)
                if (pNode) {
                    const pDocId = pNode.documentId || (!pNode.children ? pNode.id : null)
                    if (pDocId) {
                        const pDoc = documents.get(pDocId)
                        if (pDoc?.content) {
                            parentContext = pDoc.content.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2000)
                        }
                    }
                }
            }

            const userMessage = [
                parentContext ? `## Parent Document Context\n${parentContext}\n` : '',
                `## Document to Analyze: "${sourceTitle}"\n${plainText.slice(0, 6000)}`,
            ].filter(Boolean).join('\n')

            const result = await sendChat(
                [{ role: 'user', content: userMessage }],
                {
                    baseUrl: ollamaUrl,
                    model,
                    systemPrompt: aiSummaryPrompt,
                    apiKey: apiKey || undefined,
                }
            )

            // Create a real child document with the AI summary
            const summaryTitle = `✨ AI Summary — ${sourceTitle}`
            try {
                const newDocId = createDocument(project.id, nodeId, summaryTitle)
                // Convert markdown to TipTap-compatible HTML
                const inlineFmt = (t: string) => escapeHtml(t)
                    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
                    .replace(/\*(.+?)\*/g, '<em>$1</em>')
                    .replace(/`(.+?)`/g, '<code>$1</code>')

                const lines = result.trim().split('\n')
                const htmlParts: string[] = []
                let i = 0
                while (i < lines.length) {
                    const ln = lines[i]
                    if (ln.startsWith('#### ')) { htmlParts.push(`<h4>${inlineFmt(ln.slice(5))}</h4>`); i++ }
                    else if (ln.startsWith('### ')) { htmlParts.push(`<h3>${inlineFmt(ln.slice(4))}</h3>`); i++ }
                    else if (ln.startsWith('## ')) { htmlParts.push(`<h2>${inlineFmt(ln.slice(3))}</h2>`); i++ }
                    else if (ln.startsWith('# ')) { htmlParts.push(`<h1>${inlineFmt(ln.slice(2))}</h1>`); i++ }
                    else if (ln.startsWith('> ')) { htmlParts.push(`<blockquote><p>${inlineFmt(ln.slice(2))}</p></blockquote>`); i++ }
                    else if (/^[-*] /.test(ln)) {
                        const items: string[] = []
                        while (i < lines.length && /^[-*] /.test(lines[i])) { items.push(`<li><p>${inlineFmt(lines[i].slice(2))}</p></li>`); i++ }
                        htmlParts.push(`<ul>${items.join('')}</ul>`)
                    } else if (/^\d+\.\s/.test(ln)) {
                        const items: string[] = []
                        while (i < lines.length && /^\d+\.\s/.test(lines[i])) { items.push(`<li><p>${inlineFmt(lines[i].replace(/^\d+\.\s/, ''))}</p></li>`); i++ }
                        htmlParts.push(`<ol>${items.join('')}</ol>`)
                    } else if (/^\|.+\|$/.test(ln.trim())) {
                        // Markdown table
                        const tableRows: string[][] = []
                        while (i < lines.length && /^\|.+\|$/.test(lines[i].trim())) {
                            const row = lines[i].trim()
                            // Skip separator rows (|---|---|)
                            if (/^\|[\s:-]+\|$/.test(row.replace(/\|/g, m => m).replace(/[\s:-]/g, ''))) { i++; continue }
                            const cells = row.split('|').slice(1, -1).map(c => inlineFmt(c.trim()))
                            tableRows.push(cells)
                            i++
                        }
                        if (tableRows.length > 0) {
                            const headerRow = `<tr>${tableRows[0].map(c => `<th><p>${c}</p></th>`).join('')}</tr>`
                            const bodyRows = tableRows.slice(1).map(r => `<tr>${r.map(c => `<td><p>${c}</p></td>`).join('')}</tr>`).join('')
                            htmlParts.push(`<table><thead>${headerRow}</thead><tbody>${bodyRows}</tbody></table>`)
                        }
                    } else if (ln.trim() === '') { i++ }
                    else { htmlParts.push(`<p>${inlineFmt(ln)}</p>`); i++ }
                }
                const htmlContent = htmlParts.join('')
                updateDocument(newDocId, htmlContent)
                setExpandedFolders(prev => new Set(prev).add(nodeId))
                showToast(t('binderPanel.aiSummaryCreated', { title: sourceTitle }), 'success')
            } catch (error) {
                throw error
            }
        } catch (err) {
            console.error('[BinderPanel] AI Summary failed:', err)
            showToast(t('binderPanel.aiSummaryFailed'), 'error')
        } finally {
            setAiSummaryLoading(null)
        }
    }

    // ─── AI Translation ───
    const handleAiTranslation = async (nodeId: string, _langCode: string, langName: string) => {
        if (!project) return

        const { documents } = useEditorStore.getState()
        const findNodeById = (n: BinderNode): BinderNode | null => {
            if (n.id === nodeId) return n
            if (n.children) {
                for (const c of n.children) {
                    const found = findNodeById(c)
                    if (found) return found
                }
            }
            return null
        }
        const targetNode = findNodeById(project.binder)
        if (!targetNode) return

        const sourceTitle = targetNode.title || targetNode.name || 'Untitled'
        let sourceDocId: string | null = null
        if (targetNode.documentId) {
            sourceDocId = targetNode.documentId
        } else if (!targetNode.children) {
            sourceDocId = targetNode.id
        }

        if (!sourceDocId) {
            showToast('No content to translate', 'error')
            return
        }

        const doc = documents.get(sourceDocId)
        if (!doc?.content) {
            showToast('Document is empty', 'error')
            return
        }

        setTranslationLoading(true)

        try {
            const { ollamaUrl, apiKey, model } = useProfileStore.getState()
            const plainText = doc.content.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()

            if (!plainText) {
                showToast('No text content to translate', 'error')
                return
            }

            const systemPrompt = `You are a professional literary translator. Translate the following text to ${langName}. Preserve the formatting, paragraph structure, literary style, tone, and voice of the original. Do not add explanations, notes, or commentary. Output only the translated text.`

            const result = await sendChat(
                [{ role: 'user', content: plainText.slice(0, 8000) }],
                {
                    baseUrl: ollamaUrl,
                    model,
                    systemPrompt,
                    apiKey: apiKey || undefined,
                }
            )

            // Create child document with translation
            const translationTitle = `🌍 ${langName} — ${sourceTitle}`
            try {
                const newDocId = createDocument(project.id, nodeId, translationTitle)
                // Convert result to HTML paragraphs
                const htmlContent = result.trim().split('\n').filter(l => l.trim())
                    .map(line => `<p>${escapeHtml(line)}</p>`).join('')
                updateDocument(newDocId, htmlContent)
                setExpandedFolders(prev => new Set(prev).add(nodeId))
                showToast(`✅ Translated to ${langName}`, 'success')
            } catch (error) {
                throw error
            }
        } catch (err) {
            console.error('[BinderPanel] AI Translation failed:', err)
            showToast('Translation failed — check AI settings', 'error')
        } finally {
            setTranslationLoading(false)
            setTranslationNodeId(null)
        }
    }

    const renderNode = (node: BinderNode, depth: number = 0, parentId: string = project.binder.id): JSX.Element => {
        // Skip root node for rendering, but render its children at depth 1
        if (depth === 0 && node.id === project.binder.id) {
            return (
                <>
                    {node.children?.map(child => renderNode(child, 1, project.binder.id))}
                </>
            )
        }

        const isExpanded = expandedFolders.has(node.id)
        const isSelected = currentDocumentId === node.id || scriveningsFolderId === node.id
            || (!!node.documentId && currentDocumentId === node.documentId)
        const isEditing = editingId === node.id
        const hasContextMenu = contextMenuId === node.id
        const uiDepth = depth - 1
        const isNodeDragging = draggedItemRef.current?.id === node.id
        const isDropTarget = dropTarget?.id === node.id
        const dropPosition = isDropTarget ? dropTarget.position : null

        // Check if this node has audio files (for virtual audio children)
        const nodeDocId = node.documentId || (!node.children ? node.id : null)
        const nodeDoc = nodeDocId ? documents.get(nodeDocId) : null
        const hasAudioFiles = !!(nodeDoc?.audioFiles?.length)
        const hasExpandableContent = (node.children && node.children.length > 0) || hasAudioFiles

        return (
            <div key={node.id} className={`binder-node ${isNodeDragging ? 'dragging' : ''}`}>
                {isDropTarget && dropPosition === 'before' && (
                    <div className="drop-indicator drop-before" />
                )}
                <div
                    className={`binder-item-mobile ${isSelected ? 'selected' : ''} ${selectedNodes.has(node.id) ? 'multi-selected' : ''} ${node.children ? 'folder' : node.imageData ? 'image' : 'document'} ${isDropTarget && dropPosition === 'inside' ? 'drop-inside' : ''}`}
                    style={{ paddingLeft: `${16 + uiDepth * 20}px` }}
                    data-node-id={node.id}
                    data-parent-id={parentId}
                    data-has-children={!!node.children}
                    onClick={(e) => {
                        if (!isDragging) {
                            // Shift+click = multi-select
                            if (e.shiftKey || e.metaKey) {
                                e.preventDefault()
                                setSelectedNodes(prev => {
                                    const next = new Set(prev)
                                    if (next.has(node.id)) {
                                        next.delete(node.id)
                                    } else {
                                        next.add(node.id)
                                    }
                                    return next
                                })
                                return
                            }
                            // Normal click: clear multi-select
                            if (selectedNodes.size > 0) {
                                setSelectedNodes(new Set())
                            }
                            // Toggle expand if node has children or audio files
                            if (hasExpandableContent) {
                                toggleFolder(node.id)
                            }
                            handleSelect(node)
                        }
                    }}
                    draggable
                    onContextMenu={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        const viewportHeight = window.innerHeight
                        const viewportWidth = window.innerWidth
                        const estimatedMenuHeight = 350
                        const estimatedMenuWidth = 220
                        const spaceBelow = viewportHeight - e.clientY - 8
                        const spaceAbove = e.clientY - 8
                        const openUpward = spaceBelow < estimatedMenuHeight && spaceAbove > spaceBelow
                        const maxHeight = openUpward
                            ? Math.min(spaceAbove, viewportHeight - 32)
                            : Math.min(spaceBelow, viewportHeight - 32)
                        let leftPos = Math.max(16, Math.min(e.clientX, viewportWidth - estimatedMenuWidth - 16))
                        if (openUpward) {
                            setMenuPosition({ bottom: viewportHeight - e.clientY, left: leftPos, openUpward: true, maxHeight })
                        } else {
                            setMenuPosition({ top: e.clientY, left: leftPos, openUpward: false, maxHeight })
                        }
                        setContextMenuId(node.id)
                    }}
                    onDragStart={(e) => handleDragStart(e, node, parentId)}
                    onDragEnd={handleDragEnd}
                    onDragOver={(e) => handleDragOver(e, node, parentId)}
                    onDrop={(e) => handleDrop(e, node, parentId)}
                    onDragEnter={handleDragEnter}
                    onDragLeave={handleDragLeave}
                    onTouchStart={(e) => handleTouchStart(e, node, parentId)}
                    onTouchMove={handleTouchMove}
                    onTouchEnd={handleTouchEnd}
                    onTouchCancel={handleTouchEnd}
                >
                    {/* Drag Handle */}
                    <div className="drag-handle" title={t('binderPanel.dragToReorder')}>
                        <GripVertical size={14} />
                    </div>

                    {/* Expand/Collapse — show when node has children or audio files */}
                    {hasExpandableContent ? (
                        <button className="expand-btn" onClick={(e) => { e.stopPropagation(); toggleFolder(node.id) }}>
                            {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                        </button>
                    ) : (
                        <div className="expand-placeholder" />
                    )}

                    {/* Icon — FileGroup-unified: dynamic based on content */}
                    <div className="node-icon">
                        {isTrashFolder(node.id) ? (
                            <Trash2 size={18} />
                        ) : node.icon ? (
                            <span className="folder-emoji-icon">{node.icon}</span>
                        ) : node.imageData ? (
                            <Images size={18} style={{ color: '#8b5cf6' }} />
                        ) : node.children && node.children.length > 0 ? (
                            <Folder size={18} style={{ color: '#8b5cf6' }} />
                        ) : (
                            <FileText size={18} style={{ color: '#8b5cf6' }} />
                        )}
                    </div>

                    {/* Title */}
                    {isEditing ? (
                        <input
                            className="edit-input"
                            value={editingTitle}
                            onChange={(e) => setEditingTitle(e.target.value)}
                            onBlur={finishEditing}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') finishEditing()
                                if (e.key === 'Escape') { setEditingId(null); setEditingTitle('') }
                            }}
                            autoFocus
                            onClick={(e) => e.stopPropagation()}
                        />
                    ) : (
                        <>
                            <span className="node-title">{node.title || node.name}</span>
                            {node.isTodoList && <CheckSquare size={11} style={{ marginLeft: 4, color: '#8b5cf6', opacity: 0.8, flexShrink: 0 }} />}
                            {node.dueDate && (() => {
                                const target = node.dueDate.includes('T') ? new Date(node.dueDate).getTime() : new Date(`${node.dueDate}T23:59:59`).getTime()
                                const diffH = (target - Date.now()) / 3600000
                                const color = diffH <= 0 ? '#ef4444' : diffH <= 24 ? '#f59e0b' : diffH <= 72 ? '#f59e0b' : '#22c55e'
                                return <span title={`Due: ${node.dueDate}`} style={{ marginLeft: 4, width: 6, height: 6, borderRadius: '50%', background: color, display: 'inline-block', flexShrink: 0 }} />
                            })()}
                        </>
                    )}

                    {/* Active document indicator */}
                    {(isSelected || (node.documentId && currentDocumentId === node.documentId)) && (
                        <span className="active-doc-dot" />
                    )}

                    {/* Bookmark indicator */}
                    {/* Bookmark — FileGroup-unified: check documentId first, then node.id */}
                    {(node.documentId ? isBookmarked(node.documentId) : isBookmarked(node.id)) && (
                        <Bookmark size={12} className="bookmark-indicator" />
                    )}

                    {/* More actions */}
                    <button
                        className="more-btn"
                        onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                            e.stopPropagation()
                            if (hasContextMenu) {
                                setContextMenuId(null)
                                setMenuPosition(null)
                            } else {
                                const rect = e.currentTarget.getBoundingClientRect()
                                const viewportHeight = window.innerHeight
                                const viewportWidth = window.innerWidth
                                const spaceBelow = viewportHeight - rect.bottom - 8 // 8px margin from bottom
                                const spaceAbove = rect.top - 8 // 8px margin from top
                                // Estimated menu height - use 350px as a safe estimation for the full menu
                                const estimatedMenuHeight = 350
                                const estimatedMenuWidth = 220 // Estimated menu width
                                const openUpward = spaceBelow < estimatedMenuHeight && spaceAbove > spaceBelow

                                // Calculate max height based on available space
                                const maxHeight = openUpward
                                    ? Math.min(spaceAbove, viewportHeight - 32)
                                    : Math.min(spaceBelow, viewportHeight - 32)

                                // Calculate left position - ensure menu stays within viewport
                                // Use the button's left edge minus menu width, but constrain to viewport
                                let leftPos = rect.left - estimatedMenuWidth + rect.width
                                // Constrain to viewport (16px margin on each side)
                                leftPos = Math.max(16, Math.min(leftPos, viewportWidth - estimatedMenuWidth - 16))

                                if (openUpward) {
                                    setMenuPosition({
                                        bottom: viewportHeight - rect.top + 4,
                                        left: leftPos,
                                        openUpward: true,
                                        maxHeight
                                    })
                                } else {
                                    setMenuPosition({
                                        top: rect.bottom + 4,
                                        left: leftPos,
                                        openUpward: false,
                                        maxHeight
                                    })
                                }
                                setContextMenuId(node.id)
                            }
                        }}
                    >
                        <MoreHorizontal size={18} />
                    </button>
                </div>

                {/* Context Menu */}
                {hasContextMenu && menuPosition && (
                    <>
                        <div className="context-overlay" onClick={() => { setContextMenuId(null); setMenuPosition(null) }} onContextMenu={(e) => { e.preventDefault(); setContextMenuId(null); setMenuPosition(null) }} />
                        <div
                            className={`context-menu-mobile ${menuPosition.openUpward ? 'open-upward' : ''}`}
                            style={menuPosition.openUpward
                                ? { bottom: menuPosition.bottom, left: menuPosition.left, maxHeight: menuPosition.maxHeight }
                                : { top: menuPosition.top, left: menuPosition.left, maxHeight: menuPosition.maxHeight }
                            }
                        >
                            {/* Container actions — FileGroup-unified: show for nodes with children */}
                            {node.children && (
                                <>
                                    <button onClick={() => handleCreateDocument(node.id)}>
                                        <FilePlus size={16} /> {t('binderPanel.addDocument')}
                                    </button>
                                    <button onClick={() => {
                                        debugLog('[BinderPanel] Import File button clicked, node.id:', node.id)
                                        setContextMenuId(null)
                                        setMenuPosition(null)
                                        setImportFolderId(node.id)
                                        debugLog('[BinderPanel] setImportFolderId called with:', node.id)
                                    }}>
                                        <FileUp size={16} /> {t('binderPanel.importFile')}
                                    </button>
                                    <div className="menu-divider" />
                                    <button onClick={() => {
                                        setContextMenuId(null)
                                        setMenuPosition(null)
                                        setCompileFolder(node)
                                    }}>
                                        <FileOutput size={16} /> {t('binderPanel.compileToPdf')}
                                    </button>
                                    <button onClick={() => {
                                        setContextMenuId(null)
                                        // Dispatch event to open EPUB preview with this folder
                                        const event = new CustomEvent('open-epub-preview', { detail: { folderId: node.id } })
                                        window.dispatchEvent(event)
                                    }}>
                                        <BookOpen size={16} /> {t('binderPanel.previewEpub')}
                                    </button>
                                    <button onClick={async () => {
                                        setContextMenuId(null)
                                        setMenuPosition(null)
                                        await exportScrivener(false)
                                    }}>
                                        <Package size={16} /> {t('binderPanel.exportToScrivenerBeta')}
                                    </button>
                                    <button onClick={() => {
                                        setContextMenuId(null)
                                        setMenuPosition(null)
                                        setBlogPreviewData({ folder: node, title: node.name || node.title })
                                    }}>
                                        <Eye size={16} /> {t('binderPanel.blogPreview', 'Blog Preview')}
                                    </button>
                                    <button onClick={() => {
                                        setContextMenuId(null)
                                        setMenuPosition(null)
                                        setIconModalFolder({ id: node.id, name: node.name || node.title || 'Folder', icon: node.icon })
                                    }}>
                                        <Smile size={16} /> {t('binderPanel.changeIcon')}
                                    </button>
                                    <button onClick={() => {
                                        setContextMenuId(null)
                                        setMenuPosition(null)
                                        setImageUploadFolder(node.id)
                                    }}>
                                        <ImagePlus size={16} /> {t('binderPanel.addImage')}
                                    </button>
                                    {node.images && node.images.length > 0 && (
                                        <button onClick={() => {
                                            setContextMenuId(null)
                                            setMenuPosition(null)
                                            // Open the first image, user can navigate from there
                                            setImageViewerData({ folderId: node.id, image: node.images![0] })
                                        }}>
                                            <Images size={16} /> {t('binderPanel.viewImages', { count: node.images.length })}
                                        </button>
                                    )}
                                    <div className="menu-divider" />
                                </>
                            )}
                            {/* Document submenu for filegroup folders */}
                            {/* Document actions — FileGroup-unified: show for any node with documentId + children */}
                            {node.documentId && node.children && (
                                <>
                                    <div style={{ padding: '4px 12px', fontSize: '11px', color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                        <FileText size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} /> {t('binderPanel.document')}
                                    </div>
                                    <button onClick={() => handleToggleBookmark({ ...node, id: node.documentId!, title: node.name || node.title || 'Untitled' })}>
                                        <Bookmark size={16} /> {isBookmarked(node.documentId) ? t('binderPanel.removeBookmark') : t('binderPanel.bookmark')}
                                    </button>
                                    <button onClick={async () => {
                                        setContextMenuId(null)
                                        const doc = documents.get(node.documentId!)
                                        if (doc) {
                                            const markdown = await exportToMarkdown(doc.content)
                                            const blob = new Blob([markdown], { type: 'text/markdown' })
                                            const filename = `${node.title || node.name || 'document'}.md`

                                            if ('showSaveFilePicker' in window) {
                                                try {
                                                    const handle = await (window as any).showSaveFilePicker({
                                                        suggestedName: filename,
                                                        types: [{ description: 'Markdown File', accept: { 'text/markdown': ['.md'] } }]
                                                    })
                                                    const writable = await handle.createWritable()
                                                    await writable.write(blob)
                                                    await writable.close()
                                                    return
                                                } catch (err) {
                                                    if ((err as Error).name === 'AbortError') return
                                                }
                                            }

                                            const a = document.createElement('a')
                                            a.href = URL.createObjectURL(blob)
                                            a.download = filename
                                            a.click()
                                        }
                                    }}>
                                        <Download size={16} /> {t('binderPanel.exportAsMd')}
                                    </button>
                                    <button onClick={async () => {
                                        setContextMenuId(null)
                                        const doc = documents.get(node.documentId!)
                                        if (doc) {
                                            const text = await exportToText(doc.content)
                                            const blob = new Blob([text], { type: 'text/plain' })
                                            const filename = `${node.title || node.name || 'document'}.txt`

                                            if ('showSaveFilePicker' in window) {
                                                try {
                                                    const handle = await (window as any).showSaveFilePicker({
                                                        suggestedName: filename,
                                                        types: [{ description: 'Text File', accept: { 'text/plain': ['.txt'] } }]
                                                    })
                                                    const writable = await handle.createWritable()
                                                    await writable.write(blob)
                                                    await writable.close()
                                                    return
                                                } catch (err) {
                                                    if ((err as Error).name === 'AbortError') return
                                                }
                                            }

                                            const a = document.createElement('a')
                                            a.href = URL.createObjectURL(blob)
                                            a.download = filename
                                            a.click()
                                        }
                                    }}>
                                        <Download size={16} /> {t('binderPanel.exportAsTxt')}
                                    </button>
                                    <button onClick={async () => {
                                        setContextMenuId(null)
                                        const doc = documents.get(node.documentId!)
                                        if (doc) {
                                            const rtf = await htmlToRTFAsync(doc.content)
                                            const blob = new Blob([rtf], { type: 'application/rtf' })
                                            const filename = `${node.title || node.name || 'document'}.rtf`

                                            if ('showSaveFilePicker' in window) {
                                                try {
                                                    const handle = await (window as any).showSaveFilePicker({
                                                        suggestedName: filename,
                                                        types: [{ description: 'RTF File', accept: { 'application/rtf': ['.rtf'] } }]
                                                    })
                                                    const writable = await handle.createWritable()
                                                    await writable.write(blob)
                                                    await writable.close()
                                                    return
                                                } catch (err) {
                                                    if ((err as Error).name === 'AbortError') return
                                                }
                                            }

                                            const a = document.createElement('a')
                                            a.href = URL.createObjectURL(blob)
                                            a.download = filename
                                            a.click()
                                        }
                                    }}>
                                        <Download size={16} /> {t('binderPanel.exportAsRtf')}
                                    </button>
                                    <button onClick={() => {
                                        setContextMenuId(null)
                                        setMenuPosition(null)
                                        setScreenplayDocId(node.documentId!)
                                    }}>
                                        <Clapperboard size={16} /> {t('binderPanel.previewScreenplay')}
                                    </button>
                                    <button onClick={() => {
                                        setContextMenuId(null)
                                        setMenuPosition(null)
                                        setBlogPreviewData({ documentId: node.documentId!, title: node.name || node.title })
                                    }}>
                                        <Eye size={16} /> {t('binderPanel.blogPreview', 'Blog Preview')}
                                    </button>
                                    <button onClick={() => {
                                        setContextMenuId(null)
                                        setMenuPosition(null)
                                        const event = new CustomEvent('open-teleprompter', { detail: { docId: node.documentId! } })
                                        window.dispatchEvent(event)
                                    }}>
                                        <Mic size={16} /> {t('binderPanel.teleprompter')}
                                    </button>
                                    <div className="menu-divider" />
                                </>
                            )}
                            <button onClick={() => startEditing(node)}>
                                <Edit2 size={16} /> {t('binderPanel.rename')}
                            </button>
                            {/* Convert between folder and document */}
                            {!isTrashFolder(node.id) && node.id !== project.binder.id && !node.imageData && (
                                <button onClick={() => {
                                    convertNodeType(project.id, node.id)
                                    setContextMenuId(null)
                                    setMenuPosition(null)
                                }}>
                                    <RefreshCw size={16} /> {node.children ? t('binderPanel.convertToDocument') : t('binderPanel.convertToFolder')}
                                </button>
                            )}
                            {/* AI Summary — visible when AI is enabled */}
                            {aiReady && !node.imageData && (
                                <>
                                    <button
                                        onClick={() => {
                                            setContextMenuId(null)
                                            setMenuPosition(null)
                                            handleGenerateAiSummary(node.id)
                                        }}
                                        disabled={aiSummaryLoading === node.id}
                                    >
                                        {aiSummaryLoading === node.id
                                            ? <><Loader2 size={16} className="spin" /> {t('binderPanel.generating')}</>
                                            : <><Sparkles size={16} /> {t('binderPanel.generateAiSummary')}</>}
                                    </button>
                                    <button
                                        onClick={() => {
                                            setContextMenuId(null)
                                            setMenuPosition(null)
                                            setTranslationNodeId(node.id)
                                        }}
                                        disabled={translationLoading}
                                    >
                                        {translationLoading
                                            ? <><Loader2 size={16} className="spin" /> Translating...</>
                                            : <><Globe size={16} /> Translate with AI</>}
                                    </button>
                                </>
                            )}
                            {/* Todo List Toggle — always available */}
                            {!node.imageData && (
                                <>
                                    <div className="menu-divider" />
                                    <button onClick={() => {
                                        setNodeTodoList(project.id, node.id, !node.isTodoList)
                                        setContextMenuId(null)
                                        setMenuPosition(null)
                                    }}>
                                        <CheckSquare size={16} /> {node.isTodoList ? 'Disable Checklist' : 'Enable Checklist'}
                                    </button>
                                </>
                            )}
                            {/* Due Date — always available */}
                            {!node.imageData && (
                                <button onClick={() => {
                                    setDueDateNodeId(node.id)
                                    setContextMenuId(null)
                                    setMenuPosition(null)
                                }}>
                                    <Calendar size={16} /> {node.dueDate ? `Due: ${node.dueDate}` : 'Set Due Date'}
                                </button>
                            )}
                            {/* Leaf document actions — FileGroup-unified: show for nodes without children */}
                            {!node.children && !node.imageData && (
                                <>
                                    {/* A leaf can keep a separate documentId (folder converted to document) */}
                                    <button onClick={() => handleToggleBookmark({ ...node, id: node.documentId || node.id })}>
                                        <Bookmark size={16} /> {isBookmarked(node.documentId || node.id) ? t('binderPanel.removeBookmark') : t('binderPanel.bookmark')}
                                    </button>
                                    <div className="menu-divider" />
                                    <button onClick={async () => {
                                        setContextMenuId(null)
                                        const doc = documents.get(node.documentId || node.id)
                                        if (doc) {
                                            const markdown = await exportToMarkdown(doc.content)
                                            const blob = new Blob([markdown], { type: 'text/markdown' })
                                            const filename = `${node.title || 'document'}.md`



                                            // Try File System Access API
                                            if ('showSaveFilePicker' in window) {
                                                try {
                                                    const handle = await (window as any).showSaveFilePicker({
                                                        suggestedName: filename,
                                                        types: [{ description: 'Markdown File', accept: { 'text/markdown': ['.md'] } }]
                                                    })
                                                    const writable = await handle.createWritable()
                                                    await writable.write(blob)
                                                    await writable.close()
                                                    return
                                                } catch (err) {
                                                    if ((err as Error).name === 'AbortError') return
                                                }
                                            }

                                            // Fallback: download link
                                            const a = document.createElement('a')
                                            a.href = URL.createObjectURL(blob)
                                            a.download = filename
                                            a.click()
                                        }
                                    }}>
                                        <Download size={16} /> {t('binderPanel.exportAsMd')}
                                    </button>
                                    <button onClick={async () => {
                                        setContextMenuId(null)
                                        const doc = documents.get(node.documentId || node.id)
                                        if (doc) {
                                            const text = await exportToText(doc.content)
                                            const blob = new Blob([text], { type: 'text/plain' })
                                            const filename = `${node.title || 'document'}.txt`



                                            // Try File System Access API
                                            if ('showSaveFilePicker' in window) {
                                                try {
                                                    const handle = await (window as any).showSaveFilePicker({
                                                        suggestedName: filename,
                                                        types: [{ description: 'Text File', accept: { 'text/plain': ['.txt'] } }]
                                                    })
                                                    const writable = await handle.createWritable()
                                                    await writable.write(blob)
                                                    await writable.close()
                                                    return
                                                } catch (err) {
                                                    if ((err as Error).name === 'AbortError') return
                                                }
                                            }

                                            // Fallback: download link
                                            const a = document.createElement('a')
                                            a.href = URL.createObjectURL(blob)
                                            a.download = filename
                                            a.click()
                                        }
                                    }}>
                                        <Download size={16} /> {t('binderPanel.exportAsTxt')}
                                    </button>
                                    <button onClick={async () => {
                                        setContextMenuId(null)
                                        const doc = documents.get(node.documentId || node.id)
                                        if (doc) {
                                            const rtf = await htmlToRTFAsync(doc.content)
                                            const blob = new Blob([rtf], { type: 'application/rtf' })
                                            const filename = `${node.title || 'document'}.rtf`

                                            if ('showSaveFilePicker' in window) {
                                                try {
                                                    const handle = await (window as any).showSaveFilePicker({
                                                        suggestedName: filename,
                                                        types: [{ description: 'RTF File', accept: { 'application/rtf': ['.rtf'] } }]
                                                    })
                                                    const writable = await handle.createWritable()
                                                    await writable.write(blob)
                                                    await writable.close()
                                                    return
                                                } catch (err) {
                                                    if ((err as Error).name === 'AbortError') return
                                                }
                                            }

                                            const a = document.createElement('a')
                                            a.href = URL.createObjectURL(blob)
                                            a.download = filename
                                            a.click()
                                        }
                                    }}>
                                        <Download size={16} /> {t('binderPanel.exportAsRtf')}
                                    </button>
                                    <div className="menu-divider" />
                                    <button onClick={() => {
                                        debugLog('[BinderPanel] Preview Screenplay clicked, node.id:', node.id)
                                        setContextMenuId(null)
                                        setMenuPosition(null)
                                        setScreenplayDocId(node.documentId || node.id)
                                        debugLog('[BinderPanel] setScreenplayDocId called with:', node.id)
                                    }}>
                                        <Clapperboard size={16} /> {t('binderPanel.previewScreenplay')}
                                    </button>
                                    <button onClick={() => {
                                        setContextMenuId(null)
                                        setMenuPosition(null)
                                        setBlogPreviewData({ documentId: node.documentId || node.id, title: node.title || node.name })
                                    }}>
                                        <Eye size={16} /> {t('binderPanel.blogPreview', 'Blog Preview')}
                                    </button>
                                    <button onClick={() => {
                                        setContextMenuId(null)
                                        setMenuPosition(null)
                                        const event = new CustomEvent('open-teleprompter', { detail: { docId: node.documentId || node.id } })
                                        window.dispatchEvent(event)
                                    }}>
                                        <Mic size={16} /> {t('binderPanel.teleprompter')}
                                    </button>
                                </>
                            )}
                            <button onClick={() => handleMoveTo(node)}>
                                <FolderInput size={16} /> {t('binderPanel.moveTo')}
                            </button>
                            {/* Empty Trash — only shown for the Trash folder */}
                            {isTrashFolder(node.id) && trashFolder?.children && trashFolder.children.length > 0 && (
                                <>
                                    <div className="menu-divider" />
                                    <button className="danger" onClick={() => {
                                        setContextMenuId(null)
                                        setMenuPosition(null)
                                        handleEmptyTrash()
                                    }}>
                                        <Trash2 size={16} /> {t('binderPanel.emptyTrash')}
                                    </button>
                                </>
                            )}
                            {/* Delete / Move to Trash - Trash folder itself cannot be deleted */}
                            {!isTrashFolder(node.id) && (
                                <>
                                    <div className="menu-divider" />
                                    {isInsideTrash(node.id) ? (
                                        <button className="danger" onClick={() => {
                                            setPendingNodeDeleteId(node.id)
                                            setContextMenuId(null)
                                        }}>
                                            <Trash2 size={16} /> Delete Permanently
                                        </button>
                                    ) : (
                                        <button onClick={() => handleMoveToTrash(node)}>
                                            <Trash2 size={16} /> {t('binderPanel.moveToTrash')}
                                        </button>
                                    )}
                                </>
                            )}
                        </div>
                    </>
                )}

                {isDropTarget && dropPosition === 'after' && (
                    <div className="drop-indicator drop-after" />
                )}

                {/* Children */}
                {/* Children — FileGroup-unified */}
                {node.children && isExpanded && (
                    <div className="binder-children">
                        {node.children.map(child => renderNode(child, depth + 1, node.id))}
                        {node.children.length === 0 && (
                            <div className="empty-folder" style={{ paddingLeft: `${16 + (uiDepth + 1) * 20}px` }}>
                                Empty folder
                            </div>
                        )}
                    </div>
                )}

                {/* Virtual audio file nodes — click to open floating player */}
                {isExpanded && (() => {
                    const docId = node.documentId || (!node.children ? node.id : null)
                    if (!docId) return null
                    const doc = documents.get(docId)
                    if (!doc?.audioFiles?.length) return null

                    return (
                        <div className="binder-children">
                            {doc.audioFiles.map(af => (
                                <div key={af.id} className="binder-node audio-tree-node">
                                    <div
                                        className={`binder-item-mobile audio-item ${floatingAudio?.id === af.id ? 'selected' : ''}`}
                                        style={{ paddingLeft: `${16 + (uiDepth + 1) * 20}px` }}
                                        onClick={() => openFloatingAudio(af.id, af.name)}
                                    >
                                        <div className="expand-placeholder" />
                                        <div className="node-icon">
                                            <Mic size={16} style={{ color: '#ef4444' }} />
                                        </div>
                                        <span className="node-title audio-node-title">{af.name}</span>
                                        <span className="audio-duration-badge">{formatDuration(af.duration)}</span>
                                        <button
                                            className="audio-tree-delete"
                                            onClick={(e) => {
                                                e.stopPropagation()
                                                setPendingAudioDeleteId({ docId, audioId: af.id })
                                            }}
                                            title={t('binderPanel.deleteRecording')}
                                        >
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )
                })()}
            </div>
        )
    }

    return (
        <div className="binder-panel-full">


            {/* Project Root Node */}
            <div
                className="binder-root-node"
                onClick={() => {
                    window.dispatchEvent(new CustomEvent('context:open-tab', { detail: { tab: 'notes' } }))
                }}
                onContextMenu={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setShowProjectMenu(true)
                }}
                title={t('binderPanel.viewProjectCards')}
            >
                <BookOpen size={16} className="binder-root-icon" />
                <span className="binder-root-name">{projectName || t('binderPanel.untitledProject')}</span>
                <button
                    className="binder-root-more"
                    onClick={(e) => {
                        e.stopPropagation()
                        setShowProjectMenu(!showProjectMenu)
                    }}
                    onContextMenu={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        setShowProjectMenu(true)
                    }}
                    title={t('binderPanel.projectActions')}
                >
                    <MoreHorizontal size={16} />
                </button>
            </div>

            {/* Project-level context menu */}
            {showProjectMenu && (
                <>
                    <div className="context-overlay" onClick={() => setShowProjectMenu(false)} onContextMenu={(e) => { e.preventDefault(); setShowProjectMenu(false) }} />
                    <div className="binder-project-menu">
                        <button onClick={() => {
                            setShowProjectMenu(false)
                            handleCreateDocument(null)
                        }}>
                            <FilePlus size={16} /> {t('binderPanel.addDocument')}
                        </button>
                        <button onClick={() => {
                            setShowProjectMenu(false)
                            window.dispatchEvent(new CustomEvent('globalsearch:toggle'))
                        }}>
                            <Search size={16} /> {t('topBar.search')}
                        </button>
                        <button onClick={() => {
                            setShowProjectMenu(false)
                            window.dispatchEvent(new CustomEvent('project:download-ray'))
                        }}>
                            <Save size={16} /> {t('binderPanel.saveRay')}
                        </button>
                        <button onClick={async () => {
                            setShowProjectMenu(false)
                            await exportScrivener(false)
                        }}>
                            <Package size={16} /> {t('binderPanel.exportToScrivener')}
                        </button>
                        {isTauri && (
                            <button onClick={async () => {
                                setShowProjectMenu(false)
                                await exportScrivener(true)
                            }}>
                                <Package size={16} /> {project?.scrivener?.folderPath ? t('binderPanel.saveToScrivener') : t('binderPanel.saveAsScrivener')}
                            </button>
                        )}
                        <div className="menu-divider" />
                        <button className="danger" onClick={() => {
                            setShowProjectMenu(false)
                            closeProject()
                            showToast(t('binderPanel.projectClosed'), 'info')
                        }}>
                            <XCircle size={16} /> {t('binderPanel.closeProject')}
                        </button>
                    </div>
                </>
            )}

            {/* Tree */}
            <div
                className="binder-tree-scroll"

            >
                {/* Root drop zone - top */}
                {isDragging && (
                    <div
                        className={`root-drop-zone ${dropTarget?.id === 'root-top' ? 'active' : ''}`}
                        data-root-zone="top"
                        onDragOver={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            setDropTarget({ id: 'root-top', position: 'inside', parentId: project.binder.id })
                        }}
                        onDrop={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            const draggedItem = draggedItemRef.current
                            if (draggedItem) {
                                reorderNode(project.id, draggedItem.id, project.binder.id, 0)
                            }
                            handleDragEnd()
                        }}

                    >
                        <span>{t('binderPanel.dropToTop')}</span>
                    </div>
                )}

                {renderNode(project.binder)}

                {/* Root drop zone - bottom */}
                {isDragging && (
                    <div
                        className={`root-drop-zone ${dropTarget?.id === 'root-bottom' ? 'active' : ''}`}
                        data-root-zone="bottom"
                        onDragOver={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            setDropTarget({ id: 'root-bottom', position: 'inside', parentId: project.binder.id })
                        }}
                        onDrop={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            const draggedItem = draggedItemRef.current
                            if (draggedItem) {
                                reorderNode(project.id, draggedItem.id, project.binder.id, project.binder.children?.length || 0)
                            }
                            handleDragEnd()
                        }}

                    >
                        <span>{t('binderPanel.dropToBottom')}</span>
                    </div>
                )}
            </div>

            {/* Document/Folder Stats Footer */}
            {(() => {
                // Compute stats for the selected node (document or folder)
                const selectedId = scriveningsFolderId || currentDocumentId
                if (!selectedId || !project?.binder) return null

                // Find the selected binder node
                const findNode = (nodes: BinderNode[]): BinderNode | null => {
                    for (const n of nodes) {
                        // currentDocumentId is the documentId for file groups / converted folders
                        if (n.id === selectedId || n.documentId === selectedId) return n
                        if (n.children) {
                            const found = findNode(n.children)
                            if (found) return found
                        }
                    }
                    return null
                }
                const node = findNode(project.binder.children || [])
                if (!node) return null

                // Sum word counts recursively for folders
                let totalWords = 0
                let docCount = 0
                let latestUpdate = ''
                const sumNode = (n: BinderNode) => {
                    const docId = n.documentId || ((!n.children || n.children.length === 0) ? n.id : null)
                    if (docId) {
                        const doc = documents.get(docId)
                        if (doc) {
                            totalWords += doc.wordCount || 0
                            docCount++
                            if (doc.updatedAt && doc.updatedAt > latestUpdate) latestUpdate = doc.updatedAt
                        }
                    }
                    if (n.children) n.children.forEach(sumNode)
                }
                sumNode(node)

                // Reading time (~200 wpm)
                const readMinutes = Math.max(1, Math.round(totalWords / 200))
                const readTime = readMinutes < 60 ? `${readMinutes}m` : `${Math.floor(readMinutes / 60)}h${readMinutes % 60}m`

                // Relative time
                let lastEdited = ''
                if (latestUpdate) {
                    const diff = Date.now() - new Date(latestUpdate).getTime()
                    const mins = Math.floor(diff / 60000)
                    if (mins < 1) lastEdited = t('stats.justNow', 'just now')
                    else if (mins < 60) lastEdited = `${mins}m ago`
                    else if (mins < 1440) lastEdited = `${Math.floor(mins / 60)}h ago`
                    else lastEdited = `${Math.floor(mins / 1440)}d ago`
                }

                const isFolder = node.children && node.children.length > 0
                const title = node.title || node.name || 'Untitled'

                return (
                    <div className="binder-stats" style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        padding: '6px 12px',
                        fontSize: '0.72rem',
                        color: 'var(--color-text-muted)',
                        borderTop: '1px solid var(--color-border)',
                        flexWrap: 'wrap',
                    }}>
                        <span title={title} style={{ maxWidth: 80, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {title}
                        </span>
                        <span style={{ opacity: 0.3 }}>·</span>
                        <span title={t('stats.totalWords', 'Total words')}>{totalWords.toLocaleString()} {t('stats.wordsShort', 'words')}</span>
                        <span style={{ opacity: 0.3 }}>·</span>
                        <span title={t('stats.readingTime', 'Estimated reading time')}>{readTime}</span>
                        {isFolder && (
                            <>
                                <span style={{ opacity: 0.3 }}>·</span>
                                <span title={t('stats.docCount', 'Documents')}>{docCount} docs</span>
                            </>
                        )}
                        {lastEdited && (
                            <>
                                <span style={{ opacity: 0.3 }}>·</span>
                                <span title={t('stats.lastEdited', 'Last edited')}>{lastEdited}</span>
                            </>
                        )}
                    </div>
                )
            })()}

            {/* Multi-Select Action Bar — portaled to body so it's always visible */}
            {selectedNodes.size > 0 && createPortal(
                <div style={{
                    position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 9998,
                    background: 'var(--color-bg)',
                    borderTop: '1px solid var(--color-border)',
                    padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 10,
                    boxShadow: '0 -8px 24px rgba(0,0,0,0.25)',
                }}>
                    <div style={{
                        display: 'flex', alignItems: 'center', gap: 6,
                        fontSize: '0.82rem', fontWeight: 600, color: 'var(--color-primary)', flex: 1,
                    }}>
                        <Copy size={14} />
                        {selectedNodes.size} selected
                    </div>
                    <button
                        onClick={handleMoveSelectedNodes}
                        style={{
                            padding: '8px 16px', borderRadius: 10, border: 'none',
                            background: 'linear-gradient(135deg, #8b5cf6, #7c3aed)',
                            color: 'white', fontSize: '0.82rem', fontWeight: 600,
                            cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6,
                        }}
                    >
                        <FolderInput size={14} /> Move
                    </button>
                    <button
                        onClick={handleDeleteSelectedNodes}
                        style={{
                            padding: '8px 16px', borderRadius: 10,
                            border: '1px solid rgba(239,68,68,0.2)',
                            background: 'rgba(239,68,68,0.06)',
                            color: '#ef4444', fontSize: '0.82rem', fontWeight: 600,
                            cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6,
                        }}
                    >
                        <Trash2 size={14} /> Delete
                    </button>
                    <button
                        onClick={() => setSelectedNodes(new Set())}
                        style={{
                            padding: '8px', borderRadius: 8, border: 'none',
                            background: 'transparent', color: 'var(--color-text-muted)',
                            cursor: 'pointer',
                        }}
                    >
                        <X size={16} />
                    </button>
                </div>,
                document.body
            )}

            {/* Move To Modal */}
            {moveItem && createPortal(
                <div className="modal-overlay-mobile" onClick={() => setMoveItem(null)}>
                    <div className="modal-mobile" onClick={(e) => e.stopPropagation()} style={{ maxHeight: '70vh' }}>
                        <div className="modal-header-mobile">
                            <h2>{moveItem.id === '__multi__' ? `Move ${moveItem.title}` : `Move "${moveItem.title}"`}</h2>
                            <button className="close-btn" onClick={() => setMoveItem(null)}>
                                <X size={20} />
                            </button>
                        </div>
                        <div className="modal-body-mobile">
                            <p style={{ fontSize: '0.875rem', color: 'var(--color-text-muted)', marginBottom: '16px' }}>
                                Select destination folder:
                            </p>
                            <div className="move-folder-list">
                                {getAllFolders(project.binder, moveItem.type === 'folder' || (moveItem.type === 'document' && !!findNodeType(project.binder, moveItem.id)) ? moveItem.id : undefined).map(folder => (
                                    <button
                                        key={folder.id}
                                        className="move-folder-item"
                                        style={{ paddingLeft: `${12 + folder.depth * 16}px` }}
                                        onClick={() => moveItem.id === '__multi__' ? confirmBatchMove(folder.id) : confirmMove(folder.id)}
                                    >
                                        <Folder size={16} />
                                        <span>{folder.title}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="modal-footer-mobile">
                            <button className="btn-cancel" onClick={() => setMoveItem(null)}>
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Import File Modal */}
            {(debugLog('[BinderPanel] Checking import modal:', { importFolderId, should_render: !!importFolderId }), null)}
            {importFolderId && (
                <ImportFileModal
                    isOpen={!!importFolderId}
                    onClose={() => {
                        debugLog('[BinderPanel] ImportFileModal onClose called')
                        setImportFolderId(null)
                    }}
                    onImport={(title, html, extras) => {
                        debugLog('[BinderPanel] onImport called with title:', title, 'html length:', html.length)
                        try {
                            // Create a new document with the imported content
                            const newDocId = createDocument(project.id, importFolderId, title)
                            // Set the document content to the imported HTML
                            if (newDocId) {
                                updateDocument(newDocId, html)
                                // Comments of a Word file become comments of the new document
                                if (extras?.comments?.length) {
                                    const now = new Date().toISOString()
                                    const validDate = (value?: string) => (value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : now)
                                    useCommentsStore.getState().setDocumentComments(newDocId, extras.comments.map(c => {
                                        const id = crypto.randomUUID()
                                        return {
                                            id,
                                            documentId: newDocId,
                                            selectedText: c.selectedText,
                                            highlightId: `comment-${id}`,
                                            content: c.content,
                                            author: c.author || 'Word',
                                            createdAt: validDate(c.date),
                                            updatedAt: validDate(c.date),
                                            resolved: false,
                                            replies: []
                                        }
                                    }))
                                }
                            }
                            // A file split into chapters reports once, when the last one is in
                            if (extras?.batch) {
                                if (extras.batch.index === extras.batch.total - 1) {
                                    showToast(`✅ ${t('docx.import.chaptersImported', 'Imported {{count}} chapters from “{{title}}”', { count: extras.batch.total, title: extras.batch.sourceTitle })}`, 'success')
                                }
                            } else {
                                showToast(`✅ Imported "${title}"`, 'success')
                            }
                        } catch {
                            showToast(t('binderPanel.failedImport'), 'error')
                        }
                        setImportFolderId(null)
                    }}
                    folderName={
                        // Find the folder name
                        (() => {
                            const findNode = (node: BinderNode): BinderNode | undefined => {
                                if (node.id === importFolderId) return node
                                if (node.children) {
                                    for (const child of node.children) {
                                        const found = findNode(child)
                                        if (found) return found
                                    }
                                }
                                return undefined
                            }
                            const folder = findNode(project.binder)
                            return folder?.title || folder?.name || ''
                        })()
                    }
                />
            )}

            {/* Screenplay Preview Modal */}
            {(debugLog('[BinderPanel] Checking screenplay modal:', { screenplayDocId, should_render: !!screenplayDocId }), null)}
            {screenplayDocId && (() => {
                debugLog('[BinderPanel] Rendering ScreenplayPreview for docId:', screenplayDocId)
                const doc = documents.get(screenplayDocId)
                debugLog('[BinderPanel] doc found:', !!doc, 'content length:', doc?.content?.length || 0)
                const findNode = (node: BinderNode): BinderNode | undefined => {
                    if (node.id === screenplayDocId || node.documentId === screenplayDocId) return node
                    if (node.children) {
                        for (const child of node.children) {
                            const found = findNode(child)
                            if (found) return found
                        }
                    }
                    return undefined
                }
                const node = findNode(project.binder)
                debugLog('[BinderPanel] node found:', !!node, 'title:', node?.title)

                return (
                    <ScreenplayPreview
                        isOpen={true}
                        onClose={() => { debugLog('[BinderPanel] ScreenplayPreview onClose called'); setScreenplayDocId(null) }}
                        html={collectScreenplayHtml(node, documents) || doc?.content || ''}
                        title={node?.title || node?.name || 'Screenplay'}
                        author={project?.metadata?.author}
                    />
                )
            })()}

            {/* Compile Preview Modal */}
            {compileFolder && (
                <CompilePreviewModal
                    isOpen={true}
                    onClose={() => setCompileFolder(null)}
                    folder={compileFolder}
                    documents={documents}
                    projectMetadata={{
                        title: project?.metadata?.title,
                        author: project?.metadata?.author
                    }}
                />
            )}

            {/* Blog Preview Modal */}
            {blogPreviewData && (
                <BlogPreviewModal
                    isOpen={true}
                    onClose={() => setBlogPreviewData(null)}
                    documentId={blogPreviewData.documentId}
                    folder={blogPreviewData.folder}
                    documents={documents}
                    title={blogPreviewData.title}
                />
            )}

            {/* Folder Icon Modal */}
            {iconModalFolder && (
                <FolderIconModal
                    isOpen={true}
                    onClose={() => setIconModalFolder(null)}
                    onSelectIcon={(icon) => {
                        if (project) {
                            updateFolderIcon(project.id, iconModalFolder.id, icon)
                        }
                    }}
                    currentIcon={iconModalFolder.icon}
                    folderName={iconModalFolder.name}
                />
            )}

            {/* Folder Image Upload Modal */}
            {imageUploadFolder && project && (
                <FolderImageUploadModal
                    isOpen={true}
                    onClose={() => setImageUploadFolder(null)}
                    folderId={imageUploadFolder}
                    projectId={project.id}
                />
            )}

            {/* Folder Image Viewer Modal */}
            {imageViewerData && project && (
                <FolderImageViewerModal
                    isOpen={true}
                    onClose={() => setImageViewerData(null)}
                    image={imageViewerData.image}
                    folderId={imageViewerData.folderId}
                    projectId={project.id}
                    onNavigateToDocument={(docId) => {
                        setCurrentDocument(docId)
                        onSelectDocument(docId)
                    }}
                    onNavigateToEntity={(entityId, _entityType) => {
                        setImageViewerData(null)
                        setEntityToView(entityId)
                    }}
                    onCopyToChapter={(imgData) => {
                        const editor = (window as any).__tiptapEditor
                        if (editor && imageViewerData) {
                            // Reference the existing image node — don't create a duplicate
                            const existingNodeId = imageViewerData.image.id
                            registerImage(existingNodeId, imgData)
                            editor.chain().focus().setImage({ src: `rayuela-img://${existingNodeId}` }).run()
                        }
                    }}
                    onFloat={(imgData, hotspots) => {
                        setFloatingImg({ data: imgData, hotspots })
                    }}
                />
            )}

            {/* Entity Viewer Modal - opened from hotspot click */}
            {entityToView && project && (() => {
                const entity = allEntities.find(e => e.id === entityToView)
                if (!entity) {
                    setEntityToView(null)
                    return null
                }
                return (
                    <EntityModal
                        isOpen={true}
                        onClose={() => setEntityToView(null)}
                        projectId={project.id}
                        editEntity={entity}
                    />
                )
            })()}

            {/* Translation Modal */}
            {translationNodeId && (() => {
                const findNode = (n: BinderNode): BinderNode | null => {
                    if (n.id === translationNodeId) return n
                    if (n.children) { for (const c of n.children) { const f = findNode(c); if (f) return f } }
                    return null
                }
                const node = findNode(project.binder)
                return (
                    <TranslationModal
                        isOpen={true}
                        onClose={() => setTranslationNodeId(null)}
                        onTranslate={(langCode, langName) => handleAiTranslation(translationNodeId, langCode, langName)}
                        isLoading={translationLoading}
                        sourceTitle={node?.title || node?.name || 'Untitled'}
                    />
                )
            })()}

            {/* Due Date Modal */}
            {dueDateNodeId && (() => {
                const findNode = (n: BinderNode): BinderNode | null => {
                    if (n.id === dueDateNodeId) return n
                    if (n.children) { for (const c of n.children) { const f = findNode(c); if (f) return f } }
                    return null
                }
                const node = findNode(project.binder)
                return (
                    <DueDateModal
                        isOpen={true}
                        onClose={() => setDueDateNodeId(null)}
                        onSave={(date) => setNodeDueDate(project.id, dueDateNodeId, date)}
                        currentDate={node?.dueDate}
                        nodeTitle={node?.title || node?.name || 'Untitled'}
                    />
                )
            })()}

            {/* Floating Audio Player — portaled to body so it's always visible */}
            {floatingAudio && createPortal(
                <div className="floating-audio-player">
                    <div className="floating-audio-header">
                        <Mic size={14} style={{ color: '#ef4444' }} />
                        <span className="floating-audio-name">{floatingAudio.name}</span>
                        <button className="floating-audio-close" onClick={() => setFloatingAudio(null)}>
                            <X size={16} />
                        </button>
                    </div>
                    <audio controls autoPlay src={floatingAudio.url} className="floating-audio-element" />
                </div>,
                document.body
            )}
            {/* Audio delete confirm */}
            <ConfirmModal
                isOpen={!!pendingAudioDeleteId}
                title={t('binderPanel.deleteRecordingTitle')}
                message={t('binderPanel.deleteRecordingMsg')}
                confirmLabel={t('binderPanel.delete')}
                cancelLabel={t('binderPanel.cancel')}
                variant="danger"
                onConfirm={handleDeleteAudio}
                onCancel={() => setPendingAudioDeleteId(null)}
            />
            {/* Node permanent delete confirm */}
            <ConfirmModal
                isOpen={!!pendingNodeDeleteId}
                title={t('binderPanel.deletePermanentlyTitle')}
                message={t('binderPanel.deletePermanentlyMsg')}
                confirmLabel={t('binderPanel.deleteForeverBtn')}
                cancelLabel={t('binderPanel.cancel')}
                variant="danger"
                onConfirm={() => {
                    if (pendingNodeDeleteId) {
                        handleDelete(pendingNodeDeleteId)
                        showToast(t('binderPanel.permanentlyDeleted'), 'info')
                    }
                    setPendingNodeDeleteId(null)
                }}
                onCancel={() => setPendingNodeDeleteId(null)}
            />

            {/* Floating Image Overlay */}
            {floatingImg && (
                <FloatingImageOverlay
                    isOpen={true}
                    onClose={() => setFloatingImg(null)}
                    imageData={floatingImg.data}
                    hotspots={floatingImg.hotspots}
                    onNavigateToDocument={(docId) => {
                        setCurrentDocument(docId)
                        onSelectDocument(docId)
                    }}
                />
            )}
        </div>
    )
}
