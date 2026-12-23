import { useState, useRef, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { X, Plus, Trash2, Edit2, MapPin, FileText, Users, Save, Copy, Maximize2, RefreshCw } from 'lucide-react'
import { useEditorStore, type FolderImage, type Hotspot, type BinderNode } from '../../stores/editor'
import { useEntitiesStore } from '../../stores/entities'
import { compressImage } from '../../utils/imageUtils'
import { registerImage, revokeImage } from '../../utils/imageRegistry'

interface FolderImageViewerModalProps {
    isOpen: boolean
    onClose: () => void
    image: FolderImage | null
    folderId: string
    projectId: string
    onNavigateToDocument?: (docId: string) => void
    onNavigateToEntity?: (entityId: string, entityType: string) => void
    onCopyToChapter?: (imageData: string) => void
    onFloat?: (imageData: string, hotspots: Hotspot[]) => void
}

interface HotspotEditorProps {
    hotspot: Hotspot | null
    position: { x: number; y: number } | null
    onSave: (label: string, targetType: 'document' | 'entity', targetId: string, targetName: string) => void
    onCancel: () => void
    onDelete?: () => void
    documents: { id: string; title: string }[]
    entities: { id: string; name: string; type: string }[]
}

function HotspotEditor({ hotspot, position, onSave, onCancel, onDelete, documents, entities }: HotspotEditorProps) {
    const { t } = useTranslation()
    const [label, setLabel] = useState(hotspot?.label || '')
    const [targetType, setTargetType] = useState<'document' | 'entity'>(hotspot?.targetType || 'document')
    const [targetId, setTargetId] = useState(hotspot?.targetId || '')

    const targets = targetType === 'document'
        ? documents.map(d => ({ id: d.id, name: d.title }))
        : entities.map(e => ({ id: e.id, name: `${e.type}: ${e.name}` }))

    const selectedTarget = targets.find(t => t.id === targetId)

    return (
        <div
            style={{
                position: 'absolute',
                left: position ? `${position.x}%` : '50%',
                top: position ? `${position.y + 5}%` : '50%',
                transform: 'translateX(-50%)',
                background: 'var(--color-bg-card, #1e1e2e)',
                border: '1px solid var(--color-border)',
                borderRadius: 12,
                padding: 16,
                minWidth: 280,
                boxShadow: '0 8px 32px rgba(0,0,0,0.3)',
                zIndex: 1000
            }}
            onClick={(e) => e.stopPropagation()}
        >
            <div style={{ marginBottom: 12 }}>
                <label style={{ fontSize: '0.8rem', color: 'var(--color-text-secondary)', display: 'block', marginBottom: 4 }}>Label</label>
                <input
                    type="text"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder={t('imageViewer.hotspotLabel')}
                    autoFocus
                    style={{
                        width: '100%',
                        padding: '8px 12px',
                        borderRadius: 6,
                        border: '1px solid var(--color-border)',
                        background: 'var(--color-bg)',
                        color: 'var(--color-text)',
                        fontSize: '0.9rem'
                    }}
                />
            </div>

            <div style={{ marginBottom: 12 }}>
                <label style={{ fontSize: '0.8rem', color: 'var(--color-text-secondary)', display: 'block', marginBottom: 4 }}>Link to</label>
                <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                    <button
                        onClick={() => { setTargetType('document'); setTargetId('') }}
                        style={{
                            flex: 1,
                            padding: '8px',
                            borderRadius: 6,
                            border: targetType === 'document' ? '2px solid #8b5cf6' : '1px solid var(--color-border)',
                            background: targetType === 'document' ? 'rgba(139, 92, 246, 0.3)' : 'var(--color-bg)',
                            color: 'var(--color-text)',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 6
                        }}
                    >
                        <FileText size={14} /> Document
                    </button>
                    <button
                        onClick={() => { setTargetType('entity'); setTargetId('') }}
                        style={{
                            flex: 1,
                            padding: '8px',
                            borderRadius: 6,
                            border: targetType === 'entity' ? '2px solid #8b5cf6' : '1px solid var(--color-border)',
                            background: targetType === 'entity' ? 'rgba(139, 92, 246, 0.3)' : 'var(--color-bg)',
                            color: 'var(--color-text)',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 6
                        }}
                    >
                        <Users size={14} /> Entity
                    </button>
                </div>
                <select
                    value={targetId}
                    onChange={(e) => setTargetId(e.target.value)}
                    style={{
                        width: '100%',
                        padding: '8px 12px',
                        borderRadius: 6,
                        border: '1px solid var(--color-border)',
                        background: 'var(--color-bg)',
                        color: 'var(--color-text)',
                        fontSize: '0.9rem'
                    }}
                >
                    <option value="">Select {targetType}...</option>
                    {targets.map(t => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                </select>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
                {onDelete && (
                    <button
                        onClick={onDelete}
                        style={{
                            padding: '8px 12px',
                            borderRadius: 6,
                            border: '1px solid #ef4444',
                            background: 'rgba(239, 68, 68, 0.1)',
                            color: '#ef4444',
                            cursor: 'pointer'
                        }}
                    >
                        <Trash2 size={14} />
                    </button>
                )}
                <button
                    onClick={onCancel}
                    style={{
                        flex: 1,
                        padding: '8px 12px',
                        borderRadius: 6,
                        border: '1px solid var(--color-border)',
                        background: 'var(--color-bg)',
                        color: 'var(--color-text)',
                        cursor: 'pointer'
                    }}
                >
                    Cancel
                </button>
                <button
                    onClick={() => onSave(label, targetType, targetId, selectedTarget?.name || '')}
                    disabled={!label || !targetId}
                    style={{
                        flex: 1,
                        padding: '8px 12px',
                        borderRadius: 6,
                        border: 'none',
                        background: !label || !targetId ? 'rgba(139, 92, 246, 0.3)' : '#8b5cf6',
                        color: 'white',
                        cursor: !label || !targetId ? 'not-allowed' : 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6
                    }}
                >
                    <Save size={14} /> Save
                </button>
            </div>
        </div>
    )
}

export function FolderImageViewerModal({
    isOpen,
    onClose,
    image,
    folderId,
    projectId,
    onNavigateToDocument,
    onNavigateToEntity,
    onCopyToChapter,
    onFloat
}: FolderImageViewerModalProps) {
    const [isEditMode, setIsEditMode] = useState(false)
    const [editingHotspot, setEditingHotspot] = useState<Hotspot | null>(null)
    const [newHotspotPos, setNewHotspotPos] = useState<{ x: number; y: number } | null>(null)
    const imageRef = useRef<HTMLImageElement>(null)

    const { addHotspot, updateHotspot, removeHotspot, updateImageData, documents } = useEditorStore()
    const { getEntitiesByProject } = useEntitiesStore()

    // Subscribe to hotspots specifically - this will trigger re-render when hotspots change
    const currentHotspots = useEditorStore((state) => {
        if (!image) return []
        const project = state.projects.find(p => p.id === projectId)
        if (!project) return []

        // Helper to find hotspots in binder
        const findHotspots = (node: BinderNode): Hotspot[] | null => {
            // FileGroup-unified: check imageData for image nodes
            if (node.imageData && node.id === image.id) {
                return node.hotspots || []
            }
            // Also check folder images array
            if (node.images) {
                const foundImg = node.images.find(img => img.id === image.id)
                if (foundImg) return foundImg.hotspots || []
            }
            if (node.children) {
                for (const child of node.children) {
                    const found = findHotspots(child)
                    if (found) return found
                }
            }
            return null
        }

        return findHotspots(project.binder) || []
    })

    // Reset edit state when modal closes
    useEffect(() => {
        if (!isOpen) {
            setIsEditMode(false)
            setEditingHotspot(null)
            setNewHotspotPos(null)
        }
    }, [isOpen])

    if (!isOpen || !image) return null

    // Get the project for other data (not hotspots - those come from selector above)
    const projects = useEditorStore((state) => state.projects)
    const project = projects.find(p => p.id === projectId)

    // Read live image data from binder (so Replace updates reactively)
    const liveImageData = useMemo(() => {
        if (!project) return image.data
        const findData = (node: BinderNode): string | null => {
            if (node.id === image.id && node.imageData) return node.imageData
            if (node.children) {
                for (const child of node.children) {
                    const found = findData(child)
                    if (found) return found
                }
            }
            return null
        }
        return findData(project.binder) || image.data
    }, [project, image.id, image.data])

    // Build currentImageData using the reactive hotspots from selector
    const currentImageData: FolderImage = useMemo(() => {
        return {
            id: image.id,
            name: image.name,
            data: liveImageData,
            hotspots: currentHotspots,
            createdAt: image.createdAt
        }
    }, [image, liveImageData, currentHotspots])

    // Get all documents from the project's binder
    const allDocuments: { id: string; title: string }[] = []

    const collectDocs = (node: BinderNode) => {
        // FileGroup-unified: check documentId first, fallback to node.id for leaf nodes
        if (node.documentId) {
            const doc = documents.get(node.documentId)
            allDocuments.push({ id: node.documentId, title: doc?.title || node.name || node.title || 'Untitled' })
        } else if (!node.children || node.children.length === 0) {
            if (!node.imageData) { // Skip image-only nodes
                const doc = documents.get(node.id)
                allDocuments.push({ id: node.id, title: doc?.title || node.title || 'Untitled' })
            }
        }
        node.children?.forEach(collectDocs)
    }
    if (project) collectDocs(project.binder)

    // Get all entities from the project using getEntitiesByProject
    const projectEntities = getEntitiesByProject(projectId)
    const allEntities = projectEntities.map(e => ({
        id: e.id,
        name: e.name,
        type: e.type.charAt(0).toUpperCase() + e.type.slice(1) // Capitalize type
    }))

    const handleImageClick = (e: React.MouseEvent<HTMLImageElement>) => {
        if (!isEditMode || editingHotspot) return

        const rect = e.currentTarget.getBoundingClientRect()
        const x = ((e.clientX - rect.left) / rect.width) * 100
        const y = ((e.clientY - rect.top) / rect.height) * 100

        setNewHotspotPos({ x, y })
    }

    const handleHotspotClick = (hotspot: Hotspot, e: React.MouseEvent) => {
        e.stopPropagation()

        if (isEditMode) {
            setEditingHotspot(hotspot)
            setNewHotspotPos(null)
        } else {
            // Navigate to target
            if (hotspot.targetType === 'document' && onNavigateToDocument) {
                onNavigateToDocument(hotspot.targetId)
                onClose()
            } else if (hotspot.targetType === 'entity' && onNavigateToEntity) {
                const entity = allEntities.find(e => e.id === hotspot.targetId)
                if (entity) {
                    onNavigateToEntity(hotspot.targetId, entity.type)
                    onClose()
                }
            }
        }
    }

    const handleSaveHotspot = (label: string, targetType: 'document' | 'entity', targetId: string, targetName: string) => {
        if (editingHotspot) {
            // Update existing
            updateHotspot(projectId, folderId, image.id, editingHotspot.id, {
                label,
                targetType,
                targetId,
                targetName
            })
            setEditingHotspot(null)
        } else if (newHotspotPos) {
            // Create new
            const hotspot: Hotspot = {
                id: crypto.randomUUID(),
                x: newHotspotPos.x,
                y: newHotspotPos.y,
                label,
                targetType,
                targetId,
                targetName
            }
            addHotspot(projectId, folderId, image.id, hotspot)
            setNewHotspotPos(null)
        }
    }

    const handleDeleteHotspot = () => {
        if (editingHotspot) {
            removeHotspot(projectId, folderId, image.id, editingHotspot.id)
            setEditingHotspot(null)
        }
    }

    return createPortal(
        <div className="modal-backdrop-mobile" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <div
                className="modal-content-mobile"
                style={{
                    maxWidth: '90vw',
                    maxHeight: '90vh',
                    width: 'auto',
                    height: 'auto'
                }}
            >
                <div className="modal-header-mobile" style={{ justifyContent: 'space-between' }}>
                    <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <MapPin size={20} /> {image.name}
                        <span style={{
                            marginLeft: 8,
                            padding: '2px 6px',
                            fontSize: '0.65rem',
                            fontWeight: 600,
                            background: 'rgba(139, 92, 246, 0.2)',
                            color: '#a78bfa',
                            borderRadius: 4,
                            textTransform: 'uppercase',
                            letterSpacing: '0.5px'
                        }}>Beta</span>
                    </h2>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        {onCopyToChapter && (
                            <button onClick={() => { onCopyToChapter(liveImageData); onClose() }}
                                style={{
                                    padding: '6px 12px', borderRadius: 6, border: '1px solid var(--color-border)',
                                    background: 'transparent', color: 'var(--color-text)', cursor: 'pointer',
                                    display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem'
                                }}>
                                <Copy size={14} /> Copy
                            </button>
                        )}
                        <button onClick={() => {
                            const input = document.createElement('input')
                            input.type = 'file'
                            input.accept = 'image/*'
                            input.onchange = async (e) => {
                                const file = (e.target as HTMLInputElement).files?.[0]
                                if (file && image) {
                                    try {
                                        const base64 = await compressImage(file)
                                        // Update image data in binder node (keeps same UUID)
                                        updateImageData(projectId, image.id, base64)
                                        // Revoke old blob URL and register the new one
                                        revokeImage(image.id)
                                        registerImage(image.id, base64)
                                        // Notify editor to refresh this image in TipTap
                                        window.dispatchEvent(new CustomEvent('rayuela:image-replaced', { detail: { nodeId: image.id } }))
                                    } catch (error) {
                                        console.error('Failed to replace image:', error)
                                    }
                                }
                            }
                            input.click()
                        }}
                            style={{
                                padding: '6px 12px', borderRadius: 6, border: '1px solid var(--color-border)',
                                background: 'transparent', color: 'var(--color-text)', cursor: 'pointer',
                                display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem'
                            }}>
                            <RefreshCw size={14} /> Replace
                        </button>
                        {onFloat && (
                            <button onClick={() => { onFloat(liveImageData, currentHotspots); onClose() }}
                                style={{
                                    padding: '6px 12px', borderRadius: 6, border: '1px solid var(--color-border)',
                                    background: 'transparent', color: 'var(--color-text)', cursor: 'pointer',
                                    display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem'
                                }}>
                                <Maximize2 size={14} /> Float
                            </button>
                        )}
                        <button
                            onClick={() => setIsEditMode(!isEditMode)}
                            style={{
                                padding: '6px 12px',
                                borderRadius: 6,
                                border: isEditMode ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                                background: isEditMode ? 'rgba(139, 92, 246, 0.15)' : 'transparent',
                                color: 'var(--color-text)',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                fontSize: '0.85rem'
                            }}
                        >
                            {isEditMode ? <><Edit2 size={14} /> Editing</> : <><Plus size={14} /> Add Hotspots</>}
                        </button>
                        <button className="modal-close-btn" onClick={onClose}>
                            <X size={20} />
                        </button>
                    </div>
                </div>

                <div
                    className="modal-body-mobile"
                    style={{
                        padding: 0,
                        overflow: 'auto',
                        position: 'relative',
                        display: 'flex',
                        justifyContent: 'center',
                        alignItems: 'center',
                        background: '#1a1a1a'
                    }}
                >
                    <div style={{ position: 'relative', display: 'inline-block' }}>
                        <img
                            ref={imageRef}
                            src={currentImageData.data}
                            alt={currentImageData.name}
                            onClick={handleImageClick}
                            style={{
                                maxWidth: '85vw',
                                maxHeight: '75vh',
                                objectFit: 'contain',
                                cursor: isEditMode ? 'crosshair' : 'default'
                            }}
                        />

                        {/* Render hotspots */}
                        {currentImageData.hotspots.map((hotspot) => (
                            <div
                                key={hotspot.id}
                                onClick={(e) => handleHotspotClick(hotspot, e)}
                                style={{
                                    position: 'absolute',
                                    left: `${hotspot.x}%`,
                                    top: `${hotspot.y}%`,
                                    transform: 'translate(-50%, -50%)',
                                    width: 40,
                                    height: 40,
                                    borderRadius: '50%',
                                    background: editingHotspot?.id === hotspot.id
                                        ? 'var(--color-primary)'
                                        : 'rgba(139, 92, 246, 0.9)',
                                    border: '3px solid white',
                                    boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: 'white',
                                    fontSize: '0.8rem',
                                    fontWeight: 600,
                                    transition: 'transform 0.2s'
                                }}
                                title={`${hotspot.label} → ${hotspot.targetName || hotspot.targetId}`}
                                onMouseEnter={(e) => (e.currentTarget.style.transform = 'translate(-50%, -50%) scale(1.15)')}
                                onMouseLeave={(e) => (e.currentTarget.style.transform = 'translate(-50%, -50%) scale(1)')}
                            >
                                {hotspot.targetType === 'document' ? <FileText size={18} /> : <Users size={18} />}
                            </div>
                        ))}

                        {/* New hotspot marker */}
                        {newHotspotPos && (
                            <div
                                style={{
                                    position: 'absolute',
                                    left: `${newHotspotPos.x}%`,
                                    top: `${newHotspotPos.y}%`,
                                    transform: 'translate(-50%, -50%)',
                                    width: 40,
                                    height: 40,
                                    borderRadius: '50%',
                                    background: '#22c55e',
                                    border: '3px solid white',
                                    boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center'
                                }}
                            >
                                <Plus size={20} color="white" />
                            </div>
                        )}

                        {/* Hotspot editor popup */}
                        {(editingHotspot || newHotspotPos) && (
                            <HotspotEditor
                                key={editingHotspot?.id || 'new'}
                                hotspot={editingHotspot}
                                position={editingHotspot ? { x: editingHotspot.x, y: editingHotspot.y } : newHotspotPos}
                                onSave={handleSaveHotspot}
                                onCancel={() => { setEditingHotspot(null); setNewHotspotPos(null) }}
                                onDelete={editingHotspot ? handleDeleteHotspot : undefined}
                                documents={allDocuments}
                                entities={allEntities}
                            />
                        )}
                    </div>
                </div>

                {isEditMode && (
                    <div style={{
                        padding: '12px 16px',
                        background: 'rgba(139, 92, 246, 0.1)',
                        borderTop: '1px solid var(--color-border)',
                        textAlign: 'center',
                        fontSize: '0.85rem',
                        color: 'var(--color-text-secondary)'
                    }}>
                        Click on the image to add a hotspot • Click existing hotspots to edit
                    </div>
                )}
            </div>
        </div>,
        document.body
    )
}
