import { useState, useMemo, useCallback, useEffect, memo } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Clock, Search, AlignLeft, Plus, Minus, GripVertical, Folder, FolderTree, FolderOpen, Tag, Palette, ExternalLink, Trash2, Images, Image as ImageIcon } from 'lucide-react'
import { useEditorStore, createEmptyCorkboard, BinderNode } from '../../stores/editor'
import { registerImage } from '../../utils/imageRegistry'
import { ThumbnailViewerModal } from '../modals/ThumbnailViewerModal'
import { FloatingImageOverlay } from '../ui/FloatingImageOverlay'
import '../../mobile-views.css'
import { debugLog } from '../../utils/debug'
import {
    DndContext, DragOverlay, closestCorners,
    PointerSensor, TouchSensor,
    useSensor, useSensors,
    type DragStartEvent, type DragEndEvent, type DragOverEvent,
    AutoScrollActivator,
} from '@dnd-kit/core'
import {
    SortableContext, useSortable, rectSwappingStrategy, verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

interface CardsViewProps {
    onCardClick: (docId: string) => void
}

// --- SortableCardItem: individual card with dnd-kit sortable ---
interface SortableCardItemProps {
    doc: any
    plainText: string
    hasContent: boolean
    pathString: string
    isInTrash: boolean
    binderNode: BinderNode | undefined
    isBinderRoot: boolean
    isSelected: boolean
    isActiveDrag: boolean
    isDropTarget: boolean
    filegroupDocIds: Set<string>
    imageDragOverId: string | null
    editingSynopsisId: string | null
    synopsisText: string
    currentProjectId: string | null
    onCardClick: (docId: string) => void
    onSetCurrentDocument: (docId: string) => void
    onSetImageDragOverId: (id: string | null) => void
    onSetThumbModal: (modal: { nodeId: string; data: string; title: string } | null) => void
    onSetEditingSynopsisId: (id: string | null) => void
    onSetSynopsisText: (text: string) => void
    onUpdateDocumentSynopsis: (docId: string, text: string) => void
    onUpdateNodeThumbnail: (projectId: string, docId: string, data: string) => void
    onSetSelectedFolderId: (id: string) => void
    onSetConfirmDeleteId: (id: string | null) => void
    findBinderInfoForDocId: (docId: string) => { nodeId: string; parentId: string; indexInParent: number } | null
    getPlainText: (html: string) => string
    formatRelativeTime: (dateStr: string) => string
}

const SortableCardItem = memo(function SortableCardItem({
    doc, plainText, hasContent, pathString, isInTrash, binderNode, isBinderRoot,
    isSelected, isActiveDrag: _isActiveDrag, isDropTarget, filegroupDocIds, imageDragOverId,
    editingSynopsisId, synopsisText, currentProjectId,
    onCardClick, onSetCurrentDocument, onSetImageDragOverId, onSetThumbModal,
    onSetEditingSynopsisId, onSetSynopsisText, onUpdateDocumentSynopsis,
    onUpdateNodeThumbnail, onSetSelectedFolderId, onSetConfirmDeleteId,
    findBinderInfoForDocId, getPlainText: _getPlainText, formatRelativeTime,
}: SortableCardItemProps) {
    const { t } = useTranslation()
    const {
        attributes, listeners, setNodeRef, transform, transition, isDragging,
    } = useSortable({
        id: doc.id,
        animateLayoutChanges: () => false,  // prevent cards from shifting around
    })

    // Only apply transform to the card being dragged — others stay put
    const style: React.CSSProperties = {
        transform: isDragging ? CSS.Transform.toString(transform) : undefined,
        transition: isDragging ? transition : undefined,
        opacity: isDragging ? 0.4 : 1,
        zIndex: isDragging ? 50 : undefined,
        touchAction: 'manipulation',
        willChange: isDragging ? 'transform' : undefined,  // GPU acceleration for Safari
    }

    return (
        <div
            ref={setNodeRef}
            style={style}
            className={`grid-card-wrapper ${isDragging ? 'dragging' : ''} ${isDropTarget ? 'drop-target' : ''}`}
        >
            <div
                className="card-drag-handle"
                {...attributes}
                {...listeners}
            >
                <GripVertical size={16} />
            </div>
            <div
                className={`doc-card-rich grid-card ${isSelected ? 'selected' : ''}`}
                onClick={() => onSetCurrentDocument(doc.id)}
                onDoubleClick={() => onCardClick(doc.id)}
                title={t('cardsView.doubleClickOpen')}
                onDragOver={(e) => {
                    if (e.dataTransfer.types.includes('Files')) {
                        e.preventDefault()
                        e.stopPropagation()
                        onSetImageDragOverId(doc.id)
                    }
                }}
                onDragLeave={(e) => {
                    e.stopPropagation()
                    onSetImageDragOverId(null)
                }}
                onDrop={(e) => {
                    if (e.dataTransfer.files.length > 0) {
                        const file = e.dataTransfer.files[0]
                        if (file.type.startsWith('image/')) {
                            e.preventDefault()
                            e.stopPropagation()
                            const reader = new FileReader()
                            reader.onload = () => {
                                if (currentProjectId) {
                                    onUpdateNodeThumbnail(currentProjectId, doc.id, reader.result as string)
                                }
                            }
                            reader.readAsDataURL(file)
                        }
                    }
                    onSetImageDragOverId(null)
                }}
                style={{
                    ...(doc.cardColor ? {
                        borderLeft: `4px solid ${doc.cardColor}`,
                        background: `linear-gradient(135deg, ${doc.cardColor}18, var(--color-bg-card))`,
                    } : {}),
                    ...(imageDragOverId === doc.id ? {
                        boxShadow: '0 0 0 2px #8b5cf6, 0 0 12px rgba(139, 92, 246, 0.4)',
                    } : {}),
                }}
            >
                {/* Action buttons - visible on hover (hidden for binder root) */}
                {!isBinderRoot && (
                    <div className="card-edit-btn" style={{ display: 'flex', gap: '2px', alignItems: 'center' }}>
                        <button
                            onClick={(e) => { e.stopPropagation(); onCardClick(doc.id) }}
                            title={t('cardsView.openInEditor')}
                            style={{ display: 'flex', alignItems: 'center', gap: '4px', background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: '3px 8px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 600 }}
                        >
                            <ExternalLink size={12} />
                            <span>{t('cardsView.edit')}</span>
                        </button>
                        {binderNode?.thumbnail && (
                            <>
                                <span style={{ width: '1px', height: '14px', background: 'rgba(255,255,255,0.3)', alignSelf: 'center' }} />
                                <button
                                    onClick={(e) => { e.stopPropagation(); onSetThumbModal({ nodeId: binderNode.id, data: binderNode.thumbnail!, title: doc.title }) }}
                                    title={t('cardsView.openThumbnail')}
                                    style={{ display: 'flex', alignItems: 'center', gap: '4px', background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: '3px 8px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 600 }}
                                >
                                    <ImageIcon size={12} />
                                    <span>{t('cardsView.open')}</span>
                                </button>
                            </>
                        )}
                        {filegroupDocIds.has(doc.id) && (
                            <>
                                <span style={{ width: '1px', height: '14px', background: 'rgba(255,255,255,0.3)', alignSelf: 'center' }} />
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation()
                                        const info = findBinderInfoForDocId(doc.id)
                                        if (info) onSetSelectedFolderId(info.nodeId)
                                    }}
                                    title={t('cardsView.openFolder')}
                                    style={{ display: 'flex', alignItems: 'center', gap: '4px', background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: '3px 8px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 600 }}
                                >
                                    <FolderOpen size={12} />
                                    <span>{t('cardsView.open')}</span>
                                </button>
                            </>
                        )}
                        {!isInTrash && (
                            <>
                                <span style={{ width: '1px', height: '14px', background: 'rgba(255,255,255,0.3)', alignSelf: 'center', marginLeft: '2px' }} />
                                <button
                                    onClick={(e) => { e.stopPropagation(); onSetConfirmDeleteId(doc.id) }}
                                    title={t('cardsView.sendToTrash')}
                                    style={{ display: 'flex', alignItems: 'center', background: 'none', border: 'none', color: 'rgba(255,255,255,0.85)', cursor: 'pointer', padding: '3px 6px', borderRadius: '4px' }}
                                >
                                    <Trash2 size={13} />
                                </button>
                            </>
                        )}
                    </div>
                )}
                <div className="doc-card-header" style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
                    {/* Thumbnail square */}
                    {binderNode?.thumbnail ? (
                        <div
                            style={{
                                width: '48px', height: '48px', minWidth: '48px',
                                borderRadius: '6px', overflow: 'hidden',
                                border: '1px solid var(--color-border)',
                            }}
                        >
                            <img src={binderNode.thumbnail} alt=""
                                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                        </div>
                    ) : (
                        <div className="doc-icon-gradient">
                            {binderNode?.icon ? (
                                <span style={{ fontSize: '20px' }}>{binderNode.icon}</span>
                            ) : isInTrash && binderNode?.name === 'Trash' ? (
                                <Trash2 size={20} />
                            ) : binderNode?.imageData ? (
                                <Images size={20} />
                            ) : binderNode?.children && binderNode.children.length > 0 ? (
                                <Folder size={20} />
                            ) : (
                                <FileText size={20} />
                            )}
                        </div>
                    )}
                    <div className="doc-info">
                        <div className="doc-title-rich">{doc.title}</div>
                        <div className="doc-subtitle-rich">{doc.scrivenerMeta?.sectionType || t('cardsView.manuscript')}</div>
                        {pathString && (
                            <div style={{
                                fontSize: '0.7rem', color: 'var(--color-text-muted)', opacity: 0.7,
                                marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap', maxWidth: '100%',
                            }} title={pathString}>
                                📁 {pathString}
                            </div>
                        )}
                    </div>
                </div>

                {/* Synopsis or Content Preview */}
                <div className="doc-content-preview-rich grid-preview">
                    {editingSynopsisId === doc.id ? (
                        <textarea
                            autoFocus
                            value={synopsisText}
                            onChange={(e) => onSetSynopsisText(e.target.value)}
                            onBlur={() => {
                                onUpdateDocumentSynopsis(doc.id, synopsisText)
                                onSetEditingSynopsisId(null)
                            }}
                            onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                    onSetEditingSynopsisId(null)
                                } else if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault()
                                    onUpdateDocumentSynopsis(doc.id, synopsisText)
                                    onSetEditingSynopsisId(null)
                                }
                            }}
                            onClick={(e) => e.stopPropagation()}
                            style={{
                                width: '100%', minHeight: '60px', resize: 'vertical',
                                background: 'var(--color-bg-secondary)', color: 'var(--color-text)',
                                border: '1px solid var(--color-primary)', borderRadius: '6px',
                                padding: '8px', fontSize: '0.82rem', fontFamily: 'inherit',
                                lineHeight: 1.4, outline: 'none',
                            }}
                            placeholder="Write a synopsis..."
                        />
                    ) : (
                        <div
                            onClick={(e) => {
                                e.stopPropagation()
                                onSetEditingSynopsisId(doc.id)
                                onSetSynopsisText(doc.synopsis || '')
                            }}
                            title={t('cardsView.clickEditSynopsis')}
                            style={{ cursor: 'text', minHeight: '24px' }}
                        >
                            {doc.synopsis ? (
                                <em className="synopsis-text">{doc.synopsis}</em>
                            ) : hasContent ? (
                                <span>{plainText}</span>
                            ) : (
                                <span style={{ color: 'var(--color-text-muted)', opacity: 0.5, fontStyle: 'italic' }}>Click to add synopsis...</span>
                            )}
                        </div>
                    )}
                </div>

                {/* Metadata Indicators */}
                {(doc.notes || doc.comments?.length || doc.relatedDocuments?.length) && (
                    <div className="doc-meta-indicators">
                        {doc.notes && (
                            <span className="meta-indicator notes" title="Has notes">📝</span>
                        )}
                        {doc.comments && doc.comments.length > 0 && (
                            <span className="meta-indicator comments" title={`${doc.comments.length} comments`}>
                                💬 {doc.comments.length}
                            </span>
                        )}
                        {doc.relatedDocuments && doc.relatedDocuments.length > 0 && (
                            <span className="meta-indicator links" title={`${doc.relatedDocuments.length} linked docs`}>
                                🔗 {doc.relatedDocuments.length}
                            </span>
                        )}
                    </div>
                )}

                <div className="doc-footer-rich">
                    <div className="doc-footer-stats">
                        <div className="doc-stat-item">
                            <AlignLeft size={12} />
                            <span>{doc.wordCount}</span>
                        </div>
                        <div className="doc-stat-item">
                            <Clock size={12} />
                            <span>{formatRelativeTime(doc.updatedAt)}</span>
                        </div>
                    </div>
                    <div className={`status-badge ${doc.status === 'Done' ? '' : doc.status === 'Final Draft' ? '' : !hasContent ? 'empty' : ''}`}>
                        {doc.status && doc.status !== 'None' ? doc.status : (hasContent ? t('cardsView.draft') : t('cardsView.empty'))}
                    </div>
                </div>
            </div>
        </div>
    )
})
export function CardsView({ onCardClick }: CardsViewProps) {
    const { t } = useTranslation()
    const { documents, currentProjectId, currentDocumentId, projects, updateCardsColumns, setCurrentDocument, reorderNode, swapNodes, createDocument, updateDocumentSynopsis, updateNodeThumbnail } = useEditorStore()
    const [searchQuery, setSearchQuery] = useState('')
    const [showSearch, setShowSearch] = useState(false)
    const [activeDragId, setActiveDragId] = useState<string | null>(null)
    const [overTargetId, setOverTargetId] = useState<string | null>(null)

    // Synopsis editing state
    const [editingSynopsisId, setEditingSynopsisId] = useState<string | null>(null)
    const [synopsisText, setSynopsisText] = useState('')
    // Delete confirmation state
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

    // Folder filter state
    const [selectedFolderId, setSelectedFolderId] = useState<string>('root')
    // Image drag overlay state
    const [imageDragOverId, setImageDragOverId] = useState<string | null>(null)

    // Thumbnail modal + floating overlay state
    const [thumbModal, setThumbModal] = useState<{ nodeId: string; data: string; title: string } | null>(null)
    const [floatingImg, setFloatingImg] = useState<{ data: string; hotspots: any[]; nodeId: string } | null>(null)
    const [includeChildren, setIncludeChildren] = useState(true)
    const [showFoldersOnly, setShowFoldersOnly] = useState<'all' | 'documents' | 'filegroups'>('all')
    const [filterColor, setFilterColor] = useState('')
    const [filterStatus, setFilterStatus] = useState('')
    const [pendingSwap, setPendingSwap] = useState<{
        draggedNodeId: string; targetNodeId: string
        draggedTitle: string; targetTitle: string
        draggedFolder: string; targetFolder: string
        targetParentId: string; targetIndexInParent: number
        targetChildrenCount: number
        canSwap: boolean
        isTrashInvolved: boolean
        targetIsLeaf: boolean
        targetIsCurrentParent: boolean
        draggedIsAncestorOfTarget: boolean
    } | null>(null)

    const project = projects.find(p => p.id === currentProjectId)
    const corkboard = project?.corkboard || createEmptyCorkboard()
    const columns = corkboard.cardsColumns || 2

    // Detect mobile vertical mode — matches the CSS breakpoint in responsive.css
    // that controls .panel-indicator visibility (the three dots)
    const [isMobileLayout, setIsMobileLayout] = useState(() =>
        !window.matchMedia('(min-width: 768px)').matches
    )
    useEffect(() => {
        const mql = window.matchMedia('(min-width: 768px)')
        const handler = (e: MediaQueryListEvent) => setIsMobileLayout(!e.matches)
        mql.addEventListener('change', handler)
        return () => mql.removeEventListener('change', handler)
    }, [])
    const effectiveColumns = isMobileLayout ? 1 : columns

    // Helper: Get all folders from binder (for dropdown)
    const getAllFolders = (node: BinderNode, path: string = ''): { id: string, name: string, path: string }[] => {
        const folders: { id: string, name: string, path: string }[] = []

        // FileGroup-unified: any node with children acts as folder
        if (node.children) {
            const currentPath = path ? `${path} / ${node.name || node.title}` : (node.name || node.title || 'Root')
            folders.push({
                id: node.id,
                name: node.name || node.title || 'Folder',
                path: currentPath
            })

            node.children.forEach(child => {
                folders.push(...getAllFolders(child, currentPath))
            })
        }

        return folders
    }

    // Helper: Get document path in binder
    const getDocumentPath = (node: BinderNode, docId: string, path: string[] = []): string[] | null => {
        // FileGroup-unified: check documentId first, fallback to node.id for leaf nodes
        if (node.documentId === docId) {
            return path
        }
        if ((!node.children || node.children.length === 0) && node.id === docId) {
            return path
        }

        if (node.children) {
            for (const child of node.children) {
                const childPath = node.children
                    ? [...path, node.name || node.title || '']
                    : path
                const result = getDocumentPath(child, docId, childPath)
                if (result) return result
            }
        }

        return null
    }

    // Helper: Get document IDs from a specific folder (with optional children)
    const getDocsInFolder = (node: BinderNode, folderId: string, includeSubfolders: boolean): string[] => {
        // Find the target folder first
        const findFolder = (n: BinderNode): BinderNode | null => {
            if (n.id === folderId) return n
            if (n.children) {
                for (const child of n.children) {
                    const found = findFolder(child)
                    if (found) return found
                }
            }
            return null
        }

        const targetFolder = folderId === 'root' ? node : findFolder(node)
        if (!targetFolder) return []

        // Collect doc IDs from this folder - only direct children when shouldRecurse is false
        const collectDocIds = (n: BinderNode, shouldRecurse: boolean, depth: number = 0): string[] => {
            const ids: string[] = []

            // FileGroup-unified: include node's own documentId
            if (n.documentId) {
                ids.push(n.documentId)
            }

            if (n.children) {
                n.children.forEach(child => {
                    debugLog(`[getDocsInFolder] depth=${depth} shouldRecurse=${shouldRecurse} child.type=${child.type} child.name=${child.name || child.title}`)

                    if (child.documentId) {
                        // Node with documentId — always add
                        ids.push(child.documentId)
                        if (child.children && shouldRecurse) {
                            ids.push(...collectDocIds(child, true, depth + 1))
                        }
                    } else if (!child.children || child.children.length === 0) {
                        // Leaf node (legacy document) — always add
                        if (!child.imageData) ids.push(child.id)
                    } else if (child.children && shouldRecurse) {
                        // Container with children — recurse if allowed
                        ids.push(...collectDocIds(child, true, depth + 1))
                    }
                })
            }

            return ids
        }

        debugLog(`[getDocsInFolder] Starting for folder=${folderId} includeSubfolders=${includeSubfolders} targetType=${targetFolder.type}`)
        // Start with includeSubfolders as the recursion flag
        return collectDocIds(targetFolder, includeSubfolders)
    }

    // Helper: Resolve a docId to its binder node and parent info
    // Returns { nodeId, parentId, indexInParent } or null if not found
    const findBinderInfoForDocId = (node: BinderNode, docId: string): { nodeId: string; parentId: string; indexInParent: number } | null => {
        // Check this node's children
        if (node.children) {
            for (let i = 0; i < node.children.length; i++) {
                const child = node.children[i]
                // Match by documentId (FileGroup) or by node.id (legacy leaf)
                const childDocId = child.documentId || (!child.children ? child.id : null)
                if (childDocId === docId) {
                    return { nodeId: child.id, parentId: node.id, indexInParent: i }
                }
                // Recurse into children
                const found = findBinderInfoForDocId(child, docId)
                if (found) return found
            }
        }
        return null
    }

    if (!project) {
        return (
            <div className="panel-content">
                <div className="empty-state">
                    <div className="empty-state-icon">📇</div>
                    <h3 className="empty-state-title">{t('cardsView.noProjectSelected')}</h3>
                    <p className="empty-state-description">
                        Select a project to see your documents
                    </p>
                </div>
            </div>
        )
    }

    // Get all folders for the dropdown
    const allFolders = useMemo(() => {
        return [
            { id: 'root', name: t('cardsView.allDocuments'), path: t('cardsView.root') },
            ...getAllFolders(project.binder)
        ]
    }, [project.binder])

    // Collect all valid document IDs from the binder (respecting folder filter)
    const getProjectDocIds = (node: BinderNode): string[] => {
        const ids: string[] = []
        // FileGroup-unified: check documentId first, fallback to node.id for leaf nodes
        if (node.documentId) {
            ids.push(node.documentId)
        } else if (!node.children || node.children.length === 0) {
            if (!node.imageData) ids.push(node.id)
        }
        // Always recurse into children
        if (node.children) {
            node.children.forEach((child: BinderNode) => {
                ids.push(...getProjectDocIds(child))
            })
        }
        return ids
    }

    // Get filtered doc IDs based on folder selection
    const filteredFolderDocIds = useMemo(() => {
        if (selectedFolderId === 'root') {
            return new Set(getProjectDocIds(project.binder))
        }
        return new Set(getDocsInFolder(project.binder, selectedFolderId, includeChildren))
    }, [project.binder, selectedFolderId, includeChildren])

    // Collect all filegroup documentIds (folders with documentId)
    const filegroupDocIds = useMemo(() => {
        const ids = new Set<string>()
        const collect = (node: BinderNode) => {
            // FileGroup-unified: any node with documentId + children is a filegroup
            if (node.documentId && node.children) {
                ids.add(node.documentId)
            }
            if (node.children) node.children.forEach(collect)
        }
        if (project) collect(project.binder)
        return ids
    }, [project?.binder])

    // Map docId → BinderNode for icon sync
    const docIdToBinderNode = useMemo(() => {
        const map = new Map<string, BinderNode>()
        const collect = (node: BinderNode) => {
            if (node.documentId) map.set(node.documentId, node)
            if (node.children) node.children.forEach(collect)
        }
        if (project) collect(project.binder)
        return map
    }, [project?.binder])

    // Collect all documents that are in the binder AND match folder filter
    const allDocs = Array.from(documents.values()).filter(
        doc => filteredFolderDocIds.has(doc.id)
    )

    // Filter by search + type toggle
    const filteredDocs = allDocs.filter(doc => {
        // Type filter
        if (showFoldersOnly === 'documents' && filegroupDocIds.has(doc.id)) return false
        if (showFoldersOnly === 'filegroups' && !filegroupDocIds.has(doc.id)) return false
        // Color filter
        if (filterColor && (doc.cardColor || '') !== filterColor) return false
        // Status filter
        if (filterStatus && (doc.status || 'None') !== filterStatus) return false
        return doc.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
            getPlainText(doc.content).toLowerCase().includes(searchQuery.toLowerCase())
    })

    // Get doc IDs in binder tree traversal order — this is the single source of truth
    const binderOrderedIds = useMemo(() => {
        if (!project) return []
        if (selectedFolderId === 'root') {
            return getProjectDocIds(project.binder)
        }
        return getDocsInFolder(project.binder, selectedFolderId, includeChildren)
    }, [project?.binder, selectedFolderId, includeChildren])

    // Sort docs by binder tree order (bidirectional: Binder ↔ Cards)
    const sortedDocs = useMemo(() => {
        return [...filteredDocs].sort((a, b) => {
            const aIndex = binderOrderedIds.indexOf(a.id)
            const bIndex = binderOrderedIds.indexOf(b.id)
            if (aIndex === -1) return 1
            if (bIndex === -1) return -1
            return aIndex - bIndex
        })
    }, [filteredDocs, binderOrderedIds])

    // Extract plain text
    function getPlainText(html: string) {
        // <template> content is inert: no image fetches, no inline handlers run
        const tpl = document.createElement('template')
        tpl.innerHTML = html
        return tpl.content.textContent || ''
    }

    // Format relative time
    const formatRelativeTime = (dateStr: string) => {
        const diffMs = Date.now() - new Date(dateStr).getTime()
        const diffMins = Math.floor(diffMs / 60000)
        const diffHours = Math.floor(diffMs / 3600000)

        if (diffMins < 1) return t('cardsView.justNow')
        if (diffMins < 60) return `${diffMins}m ago`
        if (diffHours < 24) return `${diffHours}h ago`
        return new Date(dateStr).toLocaleDateString()
    }


    // --- dnd-kit sensors ---
    const pointerSensor = useSensor(PointerSensor, {
        activationConstraint: { distance: 8 },
    })
    const touchSensor = useSensor(TouchSensor, {
        activationConstraint: { delay: 250, tolerance: 5 },
    })
    const sensors = useSensors(pointerSensor, touchSensor)

    // --- dnd-kit handlers ---
    const handleDndStart = useCallback((event: DragStartEvent) => {
        setActiveDragId(event.active.id as string)
        // Vibration feedback (Android)
        if (navigator.vibrate) navigator.vibrate(50)
        debugLog('[Cards] dnd-kit drag started', event.active.id)
    }, [])

    const handleDndEnd = useCallback((event: DragEndEvent) => {
        const { active, over } = event
        setActiveDragId(null)
        setOverTargetId(null)

        if (!over || active.id === over.id || !project) return

        const draggedId = active.id as string
        const targetId = over.id as string

        // Resolve both doc IDs to their binder tree positions
        const draggedInfo = findBinderInfoForDocId(project.binder, draggedId)
        const targetInfo = findBinderInfoForDocId(project.binder, targetId)

        if (!draggedInfo || !targetInfo) return

        // Helper: build path from root to a node
        const getNodePath = (root: BinderNode, nodeId: string, path: string[] = []): string[] | null => {
            if (root.id === nodeId) return [...path, root.name || root.title || '']
            if (root.children) {
                for (const child of root.children) {
                    const found = getNodePath(child, nodeId, [...path, root.name || root.title || ''])
                    if (found) return found
                }
            }
            return null
        }

        // Check if either node is in Trash
        const draggedPath = getNodePath(project.binder, draggedInfo.nodeId) || []
        const targetPath = getNodePath(project.binder, targetInfo.nodeId) || []
        const isTrashInvolved = draggedPath.some(p => p === 'Trash') || targetPath.some(p => p === 'Trash')

        if (draggedInfo.parentId === targetInfo.parentId) {
            // Same parent → reorder in the binder tree
            if (isTrashInvolved) {
                // Block D&D within Trash — show modal
                setPendingSwap({
                    draggedNodeId: draggedInfo.nodeId,
                    targetNodeId: targetInfo.nodeId,
                    draggedTitle: documents.get(draggedId)?.title || 'Document',
                    targetTitle: documents.get(targetId)?.title || 'Document',
                    draggedFolder: '', targetFolder: '',
                    targetParentId: targetInfo.parentId,
                    targetIndexInParent: targetInfo.indexInParent,
                    targetChildrenCount: 0,
                    canSwap: false, isTrashInvolved: true,
                    targetIsLeaf: false, targetIsCurrentParent: false,
                    draggedIsAncestorOfTarget: false,
                })
                return
            }
            const draggedVisualIndex = sortedDocs.findIndex(d => d.id === draggedId)
            const targetVisualIndex = sortedDocs.findIndex(d => d.id === targetId)
            const insertIndex = targetVisualIndex > draggedVisualIndex
                ? targetInfo.indexInParent + 1
                : targetInfo.indexInParent
            reorderNode(project.id, draggedInfo.nodeId, draggedInfo.parentId, insertIndex)
            if (navigator.vibrate) navigator.vibrate(30)  // haptic: drop confirmed
            debugLog('🔀 Cards D&D: reordered node', draggedInfo.nodeId, 'to index', insertIndex, 'in parent', draggedInfo.parentId)
        } else {
            // Different parents → check for invalid ancestor→descendant moves
            const findNode = (node: BinderNode, id: string): BinderNode | null => {
                if (node.id === id) return node
                if (node.children) {
                    for (const child of node.children) {
                        const found = findNode(child, id)
                        if (found) return found
                    }
                }
                return null
            }
            const isDescendantOf = (root: BinderNode, nodeId: string, ancestorId: string): boolean => {
                const ancestor = findNode(root, ancestorId)
                if (!ancestor || !ancestor.children) return false
                const search = (node: BinderNode): boolean => {
                    if (node.id === nodeId) return true
                    if (node.children) {
                        for (const child of node.children) {
                            if (search(child)) return true
                        }
                    }
                    return false
                }
                return ancestor.children.some(child => search(child))
            }

            // Compute all safety flags
            const draggedIsAncestorOfTarget = isDescendantOf(project.binder, targetInfo.nodeId, draggedInfo.nodeId)
            const targetIsAncestorOfDragged = isDescendantOf(project.binder, draggedInfo.nodeId, targetInfo.nodeId)
            const canSwap = !draggedIsAncestorOfTarget && !targetIsAncestorOfDragged
            const targetNode = findNode(project.binder, targetInfo.nodeId)
            const targetIsLeaf = !targetNode?.children || targetNode.children.length === 0
            const targetIsCurrentParent = targetInfo.nodeId === draggedInfo.parentId

            const draggedDoc = documents.get(draggedId)
            const targetDoc = documents.get(targetId)
            const findFolderName = (node: BinderNode, folderId: string): string => {
                if (node.id === folderId) return node.name || node.title || 'Root'
                if (node.children) {
                    for (const child of node.children) {
                        const found = findFolderName(child, folderId)
                        if (found) return found
                    }
                }
                return ''
            }
            setPendingSwap({
                draggedNodeId: draggedInfo.nodeId,
                targetNodeId: targetInfo.nodeId,
                draggedTitle: draggedDoc?.title || 'Document',
                targetTitle: targetDoc?.title || 'Document',
                draggedFolder: findFolderName(project.binder, draggedInfo.parentId),
                targetFolder: findFolderName(project.binder, targetInfo.parentId),
                targetParentId: targetInfo.parentId,
                targetIndexInParent: targetInfo.indexInParent + 1,
                targetChildrenCount: targetNode?.children?.length || 0,
                canSwap: canSwap && !isTrashInvolved,
                isTrashInvolved,
                targetIsLeaf,
                targetIsCurrentParent,
                draggedIsAncestorOfTarget,
            })
        }
        debugLog('[Cards] dnd-kit drag ended', active.id, '→', over.id)
    }, [project, sortedDocs, documents, findBinderInfoForDocId, reorderNode])

    const adjustColumns = (delta: number) => {
        const newColumns = Math.max(1, Math.min(4, columns + delta))
        if (currentProjectId && newColumns !== columns) {
            updateCardsColumns(currentProjectId, newColumns)
        }
    }

    return (
        <div className="cards-view-mobile" style={{ height: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            {/* ── Unified Filter Toolbar ──────────────────── */}
            <div className="cards-toolbar">
                {/* Search toggle */}
                <button
                    className={`cards-filter-toggle ${showSearch || searchQuery ? 'active' : ''}`}
                    onClick={() => { setShowSearch(v => !v); if (showSearch) setSearchQuery('') }}
                    title={t('cardsView.toggleSearch')}
                >
                    <Search size={13} />
                </button>

                <span className="cards-toolbar-sep" />
                {/* Folder selector */}
                <div className="cards-toolbar-group">
                    <Folder size={14} />
                    <select
                        className="cards-filter-select"
                        value={selectedFolderId}
                        onChange={(e) => setSelectedFolderId(e.target.value)}
                        title={t('cardsView.filterByFolder')}
                    >
                        {allFolders.map(folder => (
                            <option key={folder.id} value={folder.id}>
                                {folder.id === 'root' ? '📁 All Documents' : `📂 ${folder.name}`}
                            </option>
                        ))}
                    </select>
                    {selectedFolderId !== 'root' && (
                        <button
                            className={`cards-filter-toggle ${includeChildren ? 'active' : ''}`}
                            onClick={() => setIncludeChildren(!includeChildren)}
                            title={includeChildren ? t('cardsView.showingSubfolders') : t('cardsView.onlyDirectChildren')}
                        >
                            <FolderTree size={13} />
                            {includeChildren ? t('cardsView.subs') : t('cardsView.direct')}
                        </button>
                    )}
                </div>

                <span className="cards-toolbar-sep" />

                {/* Type toggles */}
                <div className="cards-toolbar-group">
                    <button
                        className={`cards-filter-toggle ${showFoldersOnly === 'documents' ? 'active' : ''}`}
                        onClick={() => setShowFoldersOnly(showFoldersOnly === 'documents' ? 'all' : 'documents')}
                        title={t('cardsView.showDocuments')}
                    >
                        <FileText size={13} />
                        Docs
                    </button>
                    <button
                        className={`cards-filter-toggle ${showFoldersOnly === 'filegroups' ? 'active' : ''}`}
                        onClick={() => setShowFoldersOnly(showFoldersOnly === 'filegroups' ? 'all' : 'filegroups')}
                        title={t('cardsView.showFilegroups')}
                    >
                        <FolderOpen size={13} />
                        Filegroups
                    </button>
                </div>

                <span className="cards-toolbar-sep" />

                {/* Color & Status filters */}
                <div className="cards-toolbar-group">
                    <Palette size={13} />
                    <select
                        className="cards-filter-select"
                        value={filterColor}
                        onChange={(e) => setFilterColor(e.target.value)}
                    >
                        <option value="">{t('cardsView.allColors')}</option>
                        <option value="#ef4444">🔴 Red</option>
                        <option value="#f97316">🟠 Orange</option>
                        <option value="#eab308">🟡 Yellow</option>
                        <option value="#22c55e">🟢 Green</option>
                        <option value="#06b6d4">🔵 Cyan</option>
                        <option value="#3b82f6">🔵 Blue</option>
                        <option value="#8b5cf6">🟣 Purple</option>
                        <option value="#ec4899">💗 Pink</option>
                        <option value="#78716c">⚫ Gray</option>
                    </select>
                    <Tag size={13} />
                    <select
                        className="cards-filter-select"
                        value={filterStatus}
                        onChange={(e) => setFilterStatus(e.target.value)}
                    >
                        <option value="">{t('cardsView.allStatuses')}</option>
                        <option value="None">{t('cardsView.none')}</option>
                        <option value="To Do">{t('cardsView.toDo')}</option>
                        <option value="In Progress">{t('cardsView.inProgress')}</option>
                        <option value="First Draft">{t('cardsView.firstDraft')}</option>
                        <option value="Revised Draft">{t('cardsView.revisedDraft')}</option>
                        <option value="Final Draft">{t('cardsView.finalDraft')}</option>
                        <option value="Done">{t('cardsView.done')}</option>
                    </select>
                </div>

                <span className="cards-toolbar-sep" />

                {/* Doc count */}
                <span className="cards-doc-count">
                    {filteredDocs.length} doc{filteredDocs.length !== 1 ? 's' : ''}
                </span>
            </div>

            {/* Collapsible Search Bar */}
            {showSearch && (
                <div className="cards-search-container cards-search-compact">
                    <Search className="cards-search-icon" size={16} />
                    <input
                        type="text"
                        className="cards-search-input"
                        placeholder="Search documents..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        autoFocus
                    />
                </div>
            )}

            <DndContext
                sensors={sensors}
                collisionDetection={closestCorners}
                autoScroll={{
                    enabled: true,
                    activator: AutoScrollActivator.DraggableRect,
                    threshold: { x: 0.15, y: 0.15 },
                    acceleration: 15,
                    interval: 5,
                    layoutShiftCompensation: false,
                }}
                onDragStart={handleDndStart}
                onDragOver={(event: DragOverEvent) => setOverTargetId(event.over?.id as string ?? null)}
                onDragEnd={handleDndEnd}
            >
                <div
                    style={{
                        flex: 1,
                        overflowY: 'auto',
                        overflowX: 'hidden',
                        padding: '16px',
                        WebkitOverflowScrolling: 'touch',
                        overscrollBehavior: 'contain',
                    }}
                >
                    {filteredDocs.length === 0 ? (
                        <div className="empty-state-small">
                            <Search size={32} />
                            <p>{t('cardsView.noDocumentsFound')}</p>
                            <span>{t('cardsView.tryDifferentSearch')}</span>
                        </div>
                    ) : (
                        <SortableContext
                            items={sortedDocs.map(d => d.id)}
                            strategy={effectiveColumns === 1 ? verticalListSortingStrategy : rectSwappingStrategy}
                        >
                            <div
                                className="cards-grid"
                                style={{
                                    display: 'grid',
                                    gridTemplateColumns: `repeat(${effectiveColumns}, minmax(0, 1fr))`,
                                    gap: effectiveColumns >= 4 ? '10px' : effectiveColumns >= 3 ? '12px' : '16px',
                                }}
                            >
                                {/* Add Document Card */}
                                {currentProjectId && (
                                    <div
                                        className="grid-card-wrapper"
                                        style={{ cursor: 'pointer' }}
                                        onClick={() => {
                                            const folderId = selectedFolderId === 'root'
                                                ? project?.binder?.id || 'root'
                                                : selectedFolderId
                                            if (currentProjectId) {
                                                const newId = createDocument(currentProjectId, folderId, t('cardsView.newDocument'))
                                                if (newId) setCurrentDocument(newId)
                                            }
                                        }}
                                    >
                                        <div
                                            className="doc-card-rich grid-card"
                                            style={{
                                                border: '2px dashed var(--color-border)',
                                                background: 'transparent',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                minHeight: '160px',
                                                opacity: 0.6,
                                                transition: 'all 0.2s',
                                            }}
                                            onMouseEnter={e => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.borderColor = 'var(--color-primary)' }}
                                            onMouseLeave={e => { e.currentTarget.style.opacity = '0.6'; e.currentTarget.style.borderColor = 'var(--color-border)' }}
                                        >
                                            <div style={{ textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                                <Plus size={32} style={{ marginBottom: '8px' }} />
                                                <div style={{ fontSize: '0.85rem' }}>{t('cardsView.addDocument')}</div>
                                            </div>
                                        </div>
                                    </div>
                                )}
                                {sortedDocs.map((doc) => {
                                    const plainText = getPlainText(doc.content)
                                    const hasContent = plainText.trim().length > 0

                                    // Get the document's folder path
                                    const docPath = getDocumentPath(project.binder, doc.id) || []
                                    const pathString = docPath.filter(p => p && p !== 'Root').join(' › ')
                                    const isInTrash = docPath.includes('Trash')
                                    // Lookup binder node for icon sync
                                    const binderNode = docIdToBinderNode.get(doc.id)
                                    const isBinderRoot = project?.binder?.documentId === doc.id

                                    return (
                                        <SortableCardItem
                                            key={doc.id}
                                            doc={doc}
                                            plainText={plainText}
                                            hasContent={hasContent}
                                            pathString={pathString}
                                            isInTrash={isInTrash}
                                            binderNode={binderNode}
                                            isBinderRoot={isBinderRoot}
                                            isSelected={doc.id === currentDocumentId}
                                            isActiveDrag={doc.id === activeDragId}
                                            isDropTarget={doc.id === overTargetId && doc.id !== activeDragId}
                                            filegroupDocIds={filegroupDocIds}
                                            imageDragOverId={imageDragOverId}
                                            editingSynopsisId={editingSynopsisId}
                                            synopsisText={synopsisText}
                                            currentProjectId={currentProjectId}
                                            onCardClick={onCardClick}
                                            onSetCurrentDocument={setCurrentDocument}
                                            onSetImageDragOverId={setImageDragOverId}
                                            onSetThumbModal={setThumbModal}
                                            onSetEditingSynopsisId={setEditingSynopsisId}
                                            onSetSynopsisText={setSynopsisText}
                                            onUpdateDocumentSynopsis={updateDocumentSynopsis}
                                            onUpdateNodeThumbnail={updateNodeThumbnail}
                                            onSetSelectedFolderId={setSelectedFolderId}
                                            onSetConfirmDeleteId={setConfirmDeleteId}
                                            findBinderInfoForDocId={(docId: string) => findBinderInfoForDocId(project!.binder, docId)}
                                            getPlainText={getPlainText}
                                            formatRelativeTime={formatRelativeTime}
                                        />
                                    )
                                })}
                            </div>
                        </SortableContext>
                    )}
                </div>

                {/* DragOverlay — floating card preview that follows the finger */}
                <DragOverlay dropAnimation={null}>
                    {activeDragId ? (() => {
                        const doc = documents.get(activeDragId)
                        if (!doc) return null
                        const binderNode = docIdToBinderNode.get(activeDragId)
                        return (
                            <div className="grid-card-wrapper drag-overlay-card" style={{ opacity: 0.9 }}>
                                <div
                                    className="doc-card-rich grid-card"
                                    style={{
                                        boxShadow: '0 12px 40px rgba(0,0,0,0.35), 0 0 0 2px var(--color-primary)',
                                        ...(doc.cardColor ? {
                                            borderLeft: `4px solid ${doc.cardColor}`,
                                            background: `linear-gradient(135deg, ${doc.cardColor}18, var(--color-bg-card))`,
                                        } : {}),
                                    }}
                                >
                                    <div className="doc-card-header" style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
                                        {binderNode?.thumbnail ? (
                                            <div style={{ width: '48px', height: '48px', minWidth: '48px', borderRadius: '6px', overflow: 'hidden', border: '1px solid var(--color-border)' }}>
                                                <img src={binderNode.thumbnail} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                                            </div>
                                        ) : (
                                            <div className="doc-icon-gradient">
                                                <FileText size={20} />
                                            </div>
                                        )}
                                        <div className="doc-info">
                                            <div className="doc-title-rich">{doc.title}</div>
                                            <div className="doc-subtitle-rich">{doc.scrivenerMeta?.sectionType || t('cardsView.manuscript')}</div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )
                    })() : null}
                </DragOverlay>
            </DndContext>

            {/* Floating Column Controls — hidden in portrait (locked to 1 col) */}
            {!isMobileLayout && (
                <div className="column-controls">
                    <button
                        className="column-btn"
                        onClick={() => adjustColumns(-1)}
                        disabled={columns <= 1}
                        title={t('cardsView.fewerColumns')}
                    >
                        <Minus size={18} />
                    </button>
                    <span className="column-count">{effectiveColumns}</span>
                    <button
                        className="column-btn"
                        onClick={() => adjustColumns(1)}
                        disabled={columns >= 4}
                        title={t('cardsView.moreColumns')}
                    >
                        <Plus size={18} />
                    </button>
                </div>
            )}

            {/* Cross-Parent Action Modal */}
            {pendingSwap && (
                <div style={{
                    position: 'fixed', inset: 0, zIndex: 9999,
                    background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                }} onClick={() => setPendingSwap(null)}>
                    <div onClick={e => e.stopPropagation()} style={{
                        background: 'var(--color-bg)', border: '1px solid var(--color-border)',
                        borderRadius: '12px', padding: '24px', maxWidth: '460px', width: '92%',
                        boxShadow: '0 20px 60px rgba(0,0,0,0.4)',
                    }}>

                        {/* === Trash-involved: all operations blocked === */}
                        {pendingSwap.isTrashInvolved ? (
                            <>
                                <div style={{ textAlign: 'center', marginBottom: '12px' }}>
                                    <span style={{ fontSize: '2.5rem' }}>🗑️</span>
                                </div>
                                <h3 style={{ margin: '0 0 8px', fontSize: '1.1rem', color: 'var(--color-text)', textAlign: 'center' }}>
                                    Cannot move Trash items
                                </h3>
                                <p style={{ margin: '0 0 20px', fontSize: '0.85rem', color: 'var(--color-text-muted)', lineHeight: 1.5, textAlign: 'center' }}>
                                    Items in the Trash cannot be reordered, swapped, or moved via drag & drop. To restore an item, use the right-click menu or the Project panel.
                                </p>
                                <button
                                    onClick={() => setPendingSwap(null)}
                                    style={{
                                        width: '100%', padding: '12px 16px', borderRadius: '10px', cursor: 'pointer',
                                        background: 'var(--color-primary)', border: 'none',
                                        color: '#fff', fontWeight: 600, fontSize: '0.95rem',
                                    }}
                                >
                                    Got it
                                </button>
                            </>
                        ) : (
                            <>
                                <h3 style={{ margin: '0 0 8px', fontSize: '1.1rem', color: 'var(--color-text)' }}>
                                    📁 Cards in different folders
                                </h3>
                                <p style={{ margin: '0 0 16px', fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>
                                    Choose how to handle this:
                                </p>

                                {/* Option 1: Swap — hidden when ancestor↔descendant */}
                                {pendingSwap.canSwap && (
                                    <button onClick={() => {
                                        if (project) {
                                            swapNodes(project.id, pendingSwap.draggedNodeId, pendingSwap.targetNodeId)
                                            debugLog('🔀 Cards D&D: swapped', pendingSwap.draggedNodeId, '↔', pendingSwap.targetNodeId)
                                        }
                                        setPendingSwap(null)
                                    }} style={{
                                        width: '100%', padding: '14px 16px', borderRadius: '10px', cursor: 'pointer',
                                        background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)',
                                        marginBottom: '10px', textAlign: 'left', transition: 'all 0.2s',
                                    }}
                                        onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--color-primary)'; e.currentTarget.style.background = 'var(--color-bg-hover, var(--color-bg-secondary))' }}
                                        onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--color-border)'; e.currentTarget.style.background = 'var(--color-bg-secondary)' }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                            <span style={{ fontSize: '1.5rem', color: 'var(--color-text)' }}>⇄</span>
                                            <div style={{ flex: 1 }}>
                                                <div style={{ fontWeight: 600, color: 'var(--color-text)', fontSize: '0.95rem', marginBottom: '4px' }}>
                                                    Swap positions
                                                </div>
                                                <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', lineHeight: 1.4 }}>
                                                    <strong>{pendingSwap.draggedTitle}</strong>
                                                    <span style={{ opacity: 0.6 }}> ({pendingSwap.draggedFolder})</span>
                                                    {' ↔ '}
                                                    <strong>{pendingSwap.targetTitle}</strong>
                                                    <span style={{ opacity: 0.6 }}> ({pendingSwap.targetFolder})</span>
                                                </div>
                                            </div>
                                        </div>
                                    </button>
                                )}
                                {!pendingSwap.canSwap && !pendingSwap.isTrashInvolved && (
                                    <div style={{
                                        padding: '10px 14px', borderRadius: '8px', marginBottom: '10px', fontSize: '0.8rem',
                                        background: 'rgba(234, 179, 8, 0.08)', border: '1px solid rgba(234, 179, 8, 0.2)', color: 'var(--color-text-muted)', lineHeight: 1.5
                                    }}>
                                        ⚠️ <strong>Swap unavailable</strong> — these items are in a parent-child relationship. Swapping would cause data loss.
                                    </div>
                                )}

                                {/* When dragged is ancestor of target: block ALL moves */}
                                {pendingSwap.draggedIsAncestorOfTarget ? (
                                    <div style={{
                                        padding: '14px', borderRadius: '8px', marginBottom: '10px', fontSize: '0.85rem',
                                        background: 'rgba(239, 68, 68, 0.08)', border: '1px solid rgba(239, 68, 68, 0.25)',
                                        color: 'var(--color-text-muted)', lineHeight: 1.6, textAlign: 'center',
                                    }}>
                                        <div style={{ fontSize: '2rem', marginBottom: '8px' }}>⚠️</div>
                                        <strong style={{ color: 'var(--color-text)' }}>Cannot move here</strong><br />
                                        <strong>"{pendingSwap.draggedTitle}"</strong> contains <strong>"{pendingSwap.targetTitle}"</strong> as a descendant.
                                        Moving a parent into its own child would remove the entire branch and cause <strong>data loss</strong>.
                                        <br /><br />
                                        <span style={{ opacity: 0.7 }}>To reorganize, move the children out first, then move the parent.</span>
                                    </div>
                                ) : (
                                    <>
                                        {/* Option 2: Move to folder */}
                                        <button onClick={() => {
                                            if (project) {
                                                // The option is labelled "after <target>" → insert at the slot following it
                                                reorderNode(project.id, pendingSwap.draggedNodeId, pendingSwap.targetParentId, pendingSwap.targetIndexInParent + 1)
                                                debugLog('➡️ Cards D&D: moved', pendingSwap.draggedNodeId, 'to', pendingSwap.targetFolder, 'at index', pendingSwap.targetIndexInParent)
                                            }
                                            setPendingSwap(null)
                                        }} style={{
                                            width: '100%', padding: '14px 16px', borderRadius: '10px', cursor: 'pointer',
                                            background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)',
                                            marginBottom: '10px', textAlign: 'left', transition: 'all 0.2s',
                                        }}
                                            onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--color-primary)'; e.currentTarget.style.background = 'var(--color-bg-hover, var(--color-bg-secondary))' }}
                                            onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--color-border)'; e.currentTarget.style.background = 'var(--color-bg-secondary)' }}
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                                <span style={{ fontSize: '1.5rem', color: 'var(--color-text)' }}>→</span>
                                                <div style={{ flex: 1 }}>
                                                    <div style={{ fontWeight: 600, color: 'var(--color-text)', fontSize: '0.95rem', marginBottom: '4px' }}>
                                                        Move to folder
                                                    </div>
                                                    <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', lineHeight: 1.4 }}>
                                                        Move <strong>{pendingSwap.draggedTitle}</strong>
                                                        {' → 📂 '}
                                                        <strong>{pendingSwap.targetFolder}</strong>
                                                        <span style={{ opacity: 0.6 }}> (after {pendingSwap.targetTitle})</span>
                                                    </div>
                                                </div>
                                            </div>
                                        </button>

                                        {/* Option 3: Move Inside — hidden when target is leaf or current parent */}
                                        {!pendingSwap.targetIsLeaf && !pendingSwap.targetIsCurrentParent && (
                                            <button onClick={() => {
                                                if (project) {
                                                    reorderNode(project.id, pendingSwap.draggedNodeId, pendingSwap.targetNodeId, pendingSwap.targetChildrenCount)
                                                    debugLog('📥 Cards D&D: moved into', pendingSwap.draggedNodeId, 'inside', pendingSwap.targetNodeId, 'as last child')
                                                }
                                                setPendingSwap(null)
                                            }} style={{
                                                width: '100%', padding: '14px 16px', borderRadius: '10px', cursor: 'pointer',
                                                background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)',
                                                marginBottom: '10px', textAlign: 'left', transition: 'all 0.2s',
                                            }}
                                                onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--color-primary)'; e.currentTarget.style.background = 'var(--color-bg-hover, var(--color-bg-secondary))' }}
                                                onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--color-border)'; e.currentTarget.style.background = 'var(--color-bg-secondary)' }}
                                            >
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                                    <span style={{ fontSize: '1.5rem' }}>📥</span>
                                                    <div style={{ flex: 1 }}>
                                                        <div style={{ fontWeight: 600, color: 'var(--color-text)', fontSize: '0.95rem', marginBottom: '4px' }}>
                                                            Move inside
                                                        </div>
                                                        <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', lineHeight: 1.4 }}>
                                                            Move <strong>{pendingSwap.draggedTitle}</strong>
                                                            {' → inside '}
                                                            <strong>{pendingSwap.targetTitle}</strong>
                                                            <span style={{ opacity: 0.6 }}> (as last child)</span>
                                                        </div>
                                                    </div>
                                                </div>
                                            </button>
                                        )}
                                        {pendingSwap.targetIsLeaf && (
                                            <div style={{
                                                padding: '10px 14px', borderRadius: '8px', marginBottom: '10px', fontSize: '0.8rem',
                                                background: 'rgba(234, 179, 8, 0.08)', border: '1px solid rgba(234, 179, 8, 0.2)', color: 'var(--color-text-muted)', lineHeight: 1.5
                                            }}>
                                                ℹ️ <strong>Move inside unavailable</strong> — "{pendingSwap.targetTitle}" is a document, not a folder. Moving items inside it would convert it into a folder.
                                            </div>
                                        )}
                                        {pendingSwap.targetIsCurrentParent && !pendingSwap.targetIsLeaf && (
                                            <div style={{
                                                padding: '10px 14px', borderRadius: '8px', marginBottom: '10px', fontSize: '0.8rem',
                                                background: 'rgba(234, 179, 8, 0.08)', border: '1px solid rgba(234, 179, 8, 0.2)', color: 'var(--color-text-muted)', lineHeight: 1.5
                                            }}>
                                                ℹ️ <strong>Move inside unavailable</strong> — "{pendingSwap.draggedTitle}" is already inside "{pendingSwap.targetTitle}".
                                            </div>
                                        )}
                                    </>
                                )}

                                <button onClick={() => setPendingSwap(null)} style={{
                                    width: '100%', padding: '10px', borderRadius: '8px', cursor: 'pointer',
                                    background: 'transparent', color: 'var(--color-text-muted)',
                                    border: '1px solid var(--color-border)', fontSize: '0.9rem',
                                    marginTop: '6px',
                                }}>{t('cardsView.cancel')}</button>
                            </>
                        )}
                    </div>
                </div>
            )}

            {/* Send to Trash Confirmation Modal */}
            {confirmDeleteId && (() => {
                const docToDelete = documents.get(confirmDeleteId)
                // Find Trash folder in the binder
                const findTrashNode = (node: BinderNode): BinderNode | null => {
                    if (node.name === 'Trash' && node.type === 'folder') return node
                    if (node.children) {
                        for (const c of node.children) {
                            const found = findTrashNode(c)
                            if (found) return found
                        }
                    }
                    return null
                }
                const trashNode = project ? findTrashNode(project.binder) : null
                // Find binder node ID for the doc
                const docBinderInfo = project ? findBinderInfoForDocId(project.binder, confirmDeleteId) : null
                return (
                    <div style={{
                        position: 'fixed', inset: 0, zIndex: 9999,
                        background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }} onClick={() => setConfirmDeleteId(null)}>
                        <div onClick={e => e.stopPropagation()} style={{
                            background: 'var(--color-bg)', border: '1px solid var(--color-border)',
                            borderRadius: '12px', padding: '24px', maxWidth: '400px', width: '90%',
                            boxShadow: '0 20px 60px rgba(0,0,0,0.4)',
                        }}>
                            <h3 style={{ margin: '0 0 8px', fontSize: '1.1rem', color: 'var(--color-text)' }}>
                                🗑️ Send to Trash?
                            </h3>
                            <p style={{ margin: '0 0 6px', fontSize: '0.85rem', color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
                                <strong style={{ color: 'var(--color-text)' }}>{docToDelete?.title || 'This document'}</strong> and all its children will be moved to the <strong style={{ color: 'var(--color-text)' }}>Trash</strong> folder.
                            </p>
                            <p style={{ margin: '0 0 16px', fontSize: '0.8rem', color: 'var(--color-text-muted)', opacity: 0.7, lineHeight: 1.4 }}>
                                Nothing will be permanently deleted. You can restore it from Trash at any time.
                            </p>
                            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                                <button onClick={() => setConfirmDeleteId(null)} style={{
                                    padding: '8px 20px', borderRadius: '8px', cursor: 'pointer',
                                    background: 'var(--color-bg-secondary)', color: 'var(--color-text)',
                                    border: '1px solid var(--color-border)', fontSize: '0.9rem',
                                }}>{t('cardsView.cancel')}</button>
                                <button onClick={() => {
                                    if (trashNode && docBinderInfo) {
                                        reorderNode(currentProjectId!, docBinderInfo.nodeId, trashNode.id, trashNode.children?.length || 0)
                                        debugLog('🗑️ Cards: moved to trash', confirmDeleteId, docToDelete?.title)
                                    }
                                    setConfirmDeleteId(null)
                                }} style={{
                                    padding: '8px 20px', borderRadius: '8px', cursor: 'pointer',
                                    background: '#e67e22', color: 'white',
                                    border: 'none', fontSize: '0.9rem', fontWeight: 600,
                                }}>{t('cardsView.sendToTrash')}</button>
                            </div>
                        </div>
                    </div>
                )
            })()}

            {/* Thumbnail Viewer Modal */}
            {thumbModal && (
                <ThumbnailViewerModal
                    isOpen={true}
                    onClose={() => setThumbModal(null)}
                    thumbnailData={thumbModal.data}
                    nodeId={thumbModal.nodeId}
                    projectId={currentProjectId!}
                    documentTitle={thumbModal.title}
                    onNavigateToDocument={(docId) => { setCurrentDocument(docId); onCardClick(docId) }}
                    onCopyToChapter={(imgData) => {
                        const editor = (window as any).__tiptapEditor
                        if (editor && thumbModal) {
                            // Reference the existing node — don't create a duplicate child
                            const existingNodeId = thumbModal.nodeId
                            registerImage(existingNodeId, imgData)
                            editor.chain().focus().setImage({ src: `rayuela-img://${existingNodeId}` }).run()
                        }
                    }}
                    onFloat={(imgData, hotspots, nodeId) => {
                        setFloatingImg({ data: imgData, hotspots, nodeId })
                    }}
                />
            )}

            {/* Floating Image Overlay */}
            {floatingImg && (
                <FloatingImageOverlay
                    isOpen={true}
                    onClose={() => setFloatingImg(null)}
                    imageData={floatingImg.data}
                    hotspots={floatingImg.hotspots}
                    onNavigateToDocument={(docId) => { setCurrentDocument(docId); onCardClick(docId) }}
                />
            )}
        </div>
    )
}
