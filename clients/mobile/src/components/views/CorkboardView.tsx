import { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Clock, Search, User, MapPin, Package, ZoomIn, ZoomOut, Maximize2, Link2, X, Trash2, FolderOpen, LayoutGrid, Filter, ExternalLink, MoreVertical, Tag, Palette, Waypoints } from 'lucide-react'
import { useEditorStore, createEmptyCorkboard, type CorkboardConnection, type BinderNode } from '../../stores/editor'
import { useEntitiesStore, type Entity, type EntityType } from '../../stores/entities'
import { EntityModal } from '../EntityModal'
import { showToast } from '../ui/Toast'
import '../../mobile-views.css'

interface CorkboardViewProps {
    onCardClick: (docId: string) => void
}

type CorkItem =
    | { type: 'document'; id: string; title: string; content: string; synopsis?: string; status?: string; cardColor?: string; wordCount: number; updatedAt: string }
    | { type: 'filegroup'; id: string; title: string; content: string; synopsis?: string; status?: string; cardColor?: string; wordCount: number; updatedAt: string }
    | { type: 'entity'; id: string; title: string; content: string; entityType: EntityType; updatedAt: string; data: Entity }

const CARD_WIDTH = 180
const CARD_HEIGHT = 52
const GRID_SIZE = 24

export function CorkboardView({ onCardClick }: CorkboardViewProps) {
    const { t } = useTranslation()
    const {
        documents, currentProjectId, projects, createDocument,
        updateCardPosition, addConnection, removeConnection, updateCorkboardView,
        setCurrentDocument
    } = useEditorStore()
    const { getEntitiesByProject } = useEntitiesStore()

    const [searchQuery, setSearchQuery] = useState('')
    const [showSearch, setShowSearch] = useState(false)
    // Filter state: Set of visible types (all enabled by default)
    const [activeFilters, setActiveFilters] = useState<Set<string>>(
        new Set(['document', 'filegroup', 'character', 'place', 'thing', 'memory'])
    )
    const [filterColor, setFilterColor] = useState('')
    const [filterStatus, setFilterStatus] = useState('')

    const toggleFilter = (type: string) => {
        setActiveFilters(prev => {
            const newSet = new Set(prev)
            if (newSet.has(type)) {
                newSet.delete(type)
            } else {
                newSet.add(type)
            }
            return newSet
        })
    }
    const [editingEntity, setEditingEntity] = useState<Entity | null>(null)
    const [showEntityModal, setShowEntityModal] = useState(false)

    // Canvas state
    const canvasRef = useRef<HTMLDivElement>(null)
    const [isPanning, setIsPanning] = useState(false)
    const [panStart, setPanStart] = useState({ x: 0, y: 0 })
    const [draggedCard, setDraggedCard] = useState<string | null>(null)
    // Performance: refs for direct DOM manipulation during drag
    const draggedCardRef = useRef<string | null>(null)
    const dragOffsetRef = useRef({ x: 0, y: 0 })
    const dragContainerRectRef = useRef<DOMRect | null>(null)
    const dragElementRef = useRef<HTMLElement | null>(null)
    const rafIdRef = useRef<number>(0)
    const [connectingFrom, setConnectingFrom] = useState<string | null>(null)
    const [mousePos, setMousePos] = useState({ x: 0, y: 0 })

    // Pinch zoom state
    const [initialPinchDistance, setInitialPinchDistance] = useState<number | null>(null)
    const [initialPinchZoom, setInitialPinchZoom] = useState<number>(1)

    // Connection editing
    const [editingConnection, setEditingConnection] = useState<CorkboardConnection | null>(null)
    const [connectionLabel, setConnectionLabel] = useState('')

    // Bubble menu state
    const [selectedCard, setSelectedCard] = useState<string | null>(null)
    const [dropdownPos, setDropdownPos] = useState<{ x: number, y: number }>({ x: 0, y: 0 })
    const selectedItemRef = useRef<CorkItem | null>(null)
    // Isolated view: show only this card + its connected cards
    const [isolatedCardId, setIsolatedCardId] = useState<string | null>(null)

    const project = projects.find(p => p.id === currentProjectId)
    const corkboard = project?.corkboard || createEmptyCorkboard()

    // Local view state (synced on changes)
    const [viewOffset, setViewOffset] = useState(corkboard.viewOffset)
    const [zoom, setZoom] = useState(corkboard.zoom)

    // Sync view state when project changes
    useEffect(() => {
        if (project?.corkboard) {
            setViewOffset(project.corkboard.viewOffset)
            setZoom(project.corkboard.zoom)
        }
    }, [project?.id])

    if (!project) {
        return (
            <div className="panel-content">
                <div className="empty-state">
                    <div className="empty-state-icon">📌</div>
                    <h3 className="empty-state-title">No Project Selected</h3>
                    <p className="empty-state-description">
                        Select a project to see your documents
                    </p>
                </div>
            </div>
        )
    }

    // Collect all valid document IDs from the binder (docs + filegroup folders)
    const filegroupDocIds = new Set<string>()
    const getProjectDocIds = (node: BinderNode): string[] => {
        const ids: string[] = []
        // FileGroup-unified: check documentId first, fallback to node.id for leaf nodes
        if (node.documentId) {
            ids.push(node.documentId)
            if (node.children) filegroupDocIds.add(node.documentId)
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

    const projectDocIds = new Set(getProjectDocIds(project.binder))
    const projectDocs = Array.from(documents.values()).filter(doc => projectDocIds.has(doc.id))
    const projectEntities = currentProjectId ? getEntitiesByProject(currentProjectId) : []

    // Combine items
    const allItems: CorkItem[] = useMemo(() => [
        ...projectDocs.map(doc => ({
            type: (filegroupDocIds.has(doc.id) ? 'filegroup' : 'document') as 'document' | 'filegroup',
            id: doc.id,
            title: doc.title,
            content: doc.content,
            synopsis: doc.synopsis,
            status: doc.status,
            cardColor: doc.cardColor,
            wordCount: doc.wordCount,
            updatedAt: doc.updatedAt
        })),
        ...projectEntities.map(entity => ({
            type: 'entity' as const,
            id: entity.id,
            title: entity.name,
            content: entity.description || entity.notes || '',
            entityType: entity.type,
            updatedAt: entity.updatedAt,
            data: entity
        }))
    ], [projectDocs, projectEntities])

    const getPlainText = (html: string) => {
        // <template> content is inert: no image fetches, no inline handlers run
        const tpl = document.createElement('template')
        tpl.innerHTML = html
        return tpl.content.textContent || ''
    }

    // Filter items by search query and type filter
    const filteredItems = useMemo(() => {
        return allItems.filter(item => {
            // Isolation filter: only show this card + connected
            if (isolatedCardId) {
                if (item.id === isolatedCardId) return true
                const isConnected = corkboard.connections.some(
                    c => (c.fromId === isolatedCardId && c.toId === item.id) ||
                        (c.toId === isolatedCardId && c.fromId === item.id)
                )
                return isConnected
            }

            // Type filter - check if item type/entityType is in activeFilters
            if (item.type === 'document') {
                if (!activeFilters.has('document')) return false
            } else if (item.type === 'filegroup') {
                if (!activeFilters.has('filegroup')) return false
            } else if (item.type === 'entity') {
                if (!activeFilters.has(item.entityType || '')) return false
            }

            const contentText = (item.type === 'document' || item.type === 'filegroup') ? getPlainText(item.content) : item.content
            const searchLower = searchQuery.toLowerCase()
            const matchesSearch = item.title.toLowerCase().includes(searchLower) || contentText.toLowerCase().includes(searchLower)
            if (!matchesSearch) return false

            // Color filter
            if (filterColor && (item.type === 'document' || item.type === 'filegroup')) {
                if ((item.cardColor || '') !== filterColor) return false
            }

            // Status filter
            if (filterStatus && (item.type === 'document' || item.type === 'filegroup')) {
                if ((item.status || 'None') !== filterStatus) return false
            }

            return true
        })
    }, [allItems, searchQuery, activeFilters, filterColor, filterStatus])

    // Simple position lookup - ONLY from store
    // Items without saved positions appear at a default location until user drags them
    const getCardPosition = (itemId: string): { x: number; y: number } => {
        const saved = corkboard.cardPositions.find(p => p.id === itemId)
        if (saved) {
            return { x: saved.x, y: saved.y }
        }
        // Default position - items stack here until user positions them
        // Use item's string hashcode for slight offset to avoid perfect overlap
        let hash = 0
        for (let i = 0; i < itemId.length; i++) {
            hash = ((hash << 5) - hash) + itemId.charCodeAt(i)
            hash = hash & hash
        }
        const offset = Math.abs(hash) % 100
        return { x: 300 + offset, y: 150 + offset }
    }

    const handleCreateCard = () => {
        if (currentProjectId) {
            createDocument(currentProjectId, project.binder.id, t('corkboardView.newCard'))
        }
    }

    const handleItemClick = (item: CorkItem) => {
        if (connectingFrom) {
            // Create connection
            if (connectingFrom !== item.id) {
                addConnection(currentProjectId!, connectingFrom, item.id)
                showToast('Connection created!', 'success')
            }
            setConnectingFrom(null)
            return
        }
        // Toggle selection. The dropdown menu is only opened by the ⋯ button, which
        // sets selectedItemRef + its position; clear the ref here so a stale item
        // from a previous menu doesn't pop up (at the old position, acting on the
        // wrong card) and swallow the second click of a double-click.
        selectedItemRef.current = null
        setSelectedCard(prev => prev === item.id ? null : item.id)
        // Set current document for info panel
        if (item.type === 'document' || item.type === 'filegroup') {
            setCurrentDocument(item.id)
        }
    }

    const handleItemDoubleClick = (item: CorkItem) => {
        // Double click opens the item
        if (item.type === 'document' || item.type === 'filegroup') {
            onCardClick(item.id)
        } else if (item.type === 'entity') {
            setEditingEntity(item.data)
            setShowEntityModal(true)
        }
    }

    const getEntityIcon = (type: EntityType) => {
        switch (type) {
            case 'character': return <User size={16} />
            case 'place': return <MapPin size={16} />
            case 'memory': return <Clock size={16} />
            case 'thing': return <Package size={16} />
        }
    }

    // Pan handlers
    const handleCanvasMouseDown = (e: React.MouseEvent) => {
        if (e.target === canvasRef.current || (e.target as HTMLElement).classList.contains('infinite-canvas')) {
            setIsPanning(true)
            setPanStart({ x: e.clientX - viewOffset.x, y: e.clientY - viewOffset.y })
            setSelectedCard(null) // dismiss bubble menu on canvas click
        }
    }

    const handleCanvasTouchStart = (e: React.TouchEvent) => {
        const target = e.target as HTMLElement
        if (target === canvasRef.current || target.classList.contains('infinite-canvas')) {
            // Check for pinch zoom (2 fingers)
            if (e.touches.length === 2) {
                const dx = e.touches[0].clientX - e.touches[1].clientX
                const dy = e.touches[0].clientY - e.touches[1].clientY
                const distance = Math.sqrt(dx * dx + dy * dy)
                setInitialPinchDistance(distance)
                setInitialPinchZoom(zoom)
                return
            }
            // Single finger pan
            setIsPanning(true)
            const touch = e.touches[0]
            setPanStart({ x: touch.clientX - viewOffset.x, y: touch.clientY - viewOffset.y })
        }
    }

    const handleCanvasMouseMove = (e: React.MouseEvent) => {
        // Track mouse position for connection preview - relative to container
        if (connectingFrom && canvasRef.current) {
            const rect = canvasRef.current.getBoundingClientRect()
            setMousePos({ x: e.clientX - rect.left, y: e.clientY - rect.top })
        }

        if (isPanning) {
            const newOffset = {
                x: e.clientX - panStart.x,
                y: e.clientY - panStart.y
            }
            setViewOffset(newOffset)
        }
    }

    const handleCanvasTouchMove = (e: React.TouchEvent) => {
        // Handle pinch zoom
        if (e.touches.length === 2 && initialPinchDistance !== null) {
            const dx = e.touches[0].clientX - e.touches[1].clientX
            const dy = e.touches[0].clientY - e.touches[1].clientY
            const distance = Math.sqrt(dx * dx + dy * dy)
            const scale = distance / initialPinchDistance
            const newZoom = Math.max(0.3, Math.min(2, initialPinchZoom * scale))
            setZoom(newZoom)
            return
        }

        const touch = e.touches[0]

        // Track touch position for connection preview
        if (connectingFrom && canvasRef.current) {
            const rect = canvasRef.current.getBoundingClientRect()
            setMousePos({ x: touch.clientX - rect.left, y: touch.clientY - rect.top })
        }

        if (isPanning) {
            const newOffset = {
                x: touch.clientX - panStart.x,
                y: touch.clientY - panStart.y
            }
            setViewOffset(newOffset)
        }
    }

    const handleCanvasMouseUp = () => {
        if (isPanning) {
            setIsPanning(false)
            // Save view offset
            updateCorkboardView(currentProjectId!, viewOffset, zoom)
        }
    }

    const handleCanvasTouchEnd = () => {
        // End pinch zoom
        if (initialPinchDistance !== null) {
            setInitialPinchDistance(null)
            updateCorkboardView(currentProjectId!, viewOffset, zoom)
            return
        }
        if (isPanning) {
            setIsPanning(false)
            updateCorkboardView(currentProjectId!, viewOffset, zoom)
        }
    }

    // Card drag handlers — direct DOM manipulation for 60fps fluidity
    const handleCardDragStart = (e: React.MouseEvent | React.TouchEvent, cardId: string, pos: { x: number; y: number }) => {
        e.stopPropagation()
        const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX
        const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY

        // Cache container rect once at drag start
        const container = (e.target as HTMLElement).closest('.infinite-canvas-container')
        const rect = container?.getBoundingClientRect()
        if (!rect) return

        // Find the card element for direct DOM manipulation
        const cardEl = (e.target as HTMLElement).closest('.canvas-card') as HTMLElement | null
        if (!cardEl) return

        // Store in refs for zero-rerender dragging
        draggedCardRef.current = cardId
        dragContainerRectRef.current = rect
        dragElementRef.current = cardEl
        dragOffsetRef.current = {
            x: (clientX - rect.left) / zoom - viewOffset.x / zoom - pos.x,
            y: (clientY - rect.top) / zoom - viewOffset.y / zoom - pos.y
        }

        // React state for visual class only
        setDraggedCard(cardId)
    }

    const handleCardDrag = (e: React.MouseEvent | React.TouchEvent) => {
        if (!draggedCardRef.current || !dragContainerRectRef.current || !dragElementRef.current) return
        e.stopPropagation()

        const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX
        const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY
        const rect = dragContainerRectRef.current
        const offset = dragOffsetRef.current

        // Cancel any pending RAF to avoid queueing multiple frames
        if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current)

        rafIdRef.current = requestAnimationFrame(() => {
            if (!dragElementRef.current) return
            // Calculate new position in canvas coordinates — NO grid snapping during drag
            const canvasX = (clientX - rect.left) / zoom - viewOffset.x / zoom
            const canvasY = (clientY - rect.top) / zoom - viewOffset.y / zoom
            const newX = canvasX - offset.x
            const newY = canvasY - offset.y

            // Direct DOM update — bypasses React entirely
            dragElementRef.current.style.left = `${newX}px`
            dragElementRef.current.style.top = `${newY}px`
        })
    }

    const handleCardDragEnd = () => {
        if (draggedCardRef.current && dragElementRef.current) {
            // Read final position from DOM and snap to grid
            const finalX = Math.round(parseFloat(dragElementRef.current.style.left) / GRID_SIZE) * GRID_SIZE
            const finalY = Math.round(parseFloat(dragElementRef.current.style.top) / GRID_SIZE) * GRID_SIZE

            // Snap the DOM element to grid
            dragElementRef.current.style.left = `${finalX}px`
            dragElementRef.current.style.top = `${finalY}px`

            // Single store commit
            updateCardPosition(currentProjectId!, draggedCardRef.current, finalX, finalY)
        }
        // Clean up
        if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current)
        draggedCardRef.current = null
        dragContainerRectRef.current = null
        dragElementRef.current = null
        rafIdRef.current = 0
        setDraggedCard(null)
    }

    // Zoom handlers
    const handleZoomIn = () => {
        const newZoom = Math.min(zoom + 0.1, 2)
        setZoom(newZoom)
        updateCorkboardView(currentProjectId!, viewOffset, newZoom)
    }

    const handleZoomOut = () => {
        const newZoom = Math.max(zoom - 0.1, 0.3)
        setZoom(newZoom)
        updateCorkboardView(currentProjectId!, viewOffset, newZoom)
    }

    const handleResetView = () => {
        setViewOffset({ x: 0, y: 0 })
        setZoom(1)
        updateCorkboardView(currentProjectId!, { x: 0, y: 0 }, 1)
    }

    // Mouse wheel zoom handler
    const handleWheel = useCallback((e: React.WheelEvent) => {
        e.preventDefault()
        const delta = e.deltaY > 0 ? -0.1 : 0.1
        const newZoom = Math.max(0.3, Math.min(2, zoom + delta))
        setZoom(newZoom)
        updateCorkboardView(currentProjectId!, viewOffset, newZoom)
    }, [zoom, viewOffset, currentProjectId, updateCorkboardView])

    // Connection component - uses stored positions directly, no DOM queries
    const ConnectionLine = ({ conn }: { conn: CorkboardConnection }) => {
        const fromPos = getCardPosition(conn.fromId)
        const toPos = getCardPosition(conn.toId)

        const fromCenterX = fromPos.x + CARD_WIDTH / 2
        const fromCenterY = fromPos.y + CARD_HEIGHT / 2
        const toCenterX = toPos.x + CARD_WIDTH / 2
        const toCenterY = toPos.y + CARD_HEIGHT / 2

        const angle = Math.atan2(toCenterY - fromCenterY, toCenterX - fromCenterX)
        const degrees = angle * 180 / Math.PI

        let x1: number, y1: number
        if (degrees >= -45 && degrees < 45) {
            x1 = fromPos.x + CARD_WIDTH; y1 = fromCenterY
        } else if (degrees >= 45 && degrees < 135) {
            x1 = fromCenterX; y1 = fromPos.y + CARD_HEIGHT
        } else if (degrees >= -135 && degrees < -45) {
            x1 = fromCenterX; y1 = fromPos.y
        } else {
            x1 = fromPos.x; y1 = fromCenterY
        }

        const reverseAngle = degrees + 180
        const normReverse = reverseAngle > 180 ? reverseAngle - 360 : reverseAngle < -180 ? reverseAngle + 360 : reverseAngle

        let x2: number, y2: number
        if (normReverse >= -45 && normReverse < 45) {
            x2 = toPos.x + CARD_WIDTH; y2 = toCenterY
        } else if (normReverse >= 45 && normReverse < 135) {
            x2 = toCenterX; y2 = toPos.y + CARD_HEIGHT
        } else if (normReverse >= -135 && normReverse < -45) {
            x2 = toCenterX; y2 = toPos.y
        } else {
            x2 = toPos.x; y2 = toCenterY
        }

        const midX = (x1 + x2) / 2
        const midY = (y1 + y2) / 2

        return (
            <g className="connection-group" onClick={() => {
                setEditingConnection(conn)
                setConnectionLabel(conn.label || '')
            }}>
                <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    className="connection-line"
                    style={{ stroke: conn.color || 'var(--color-primary)' }}
                />
                {/* Always visible handle with label */}
                <circle cx={midX} cy={midY} r={10} className="connection-handle-bg" />
                <circle cx={midX} cy={midY} r={6} className="connection-handle" />
                {conn.label && (
                    <text x={midX} y={midY - 16} className="connection-label" textAnchor="middle">
                        {conn.label}
                    </text>
                )}
            </g>
        )
    }

    return (
        <div className="corkboard-canvas-container" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            {/* ── Unified Filter Toolbar ──────────────────── */}
            <div className="cards-toolbar">
                {/* Search toggle */}
                <button
                    className={`cards-filter-toggle ${showSearch || searchQuery ? 'active' : ''}`}
                    onClick={() => { setShowSearch(v => !v); if (showSearch) setSearchQuery('') }}
                    title={t('corkboardView.toggleSearch')}
                >
                    <Search size={13} />
                </button>

                <span className="cards-toolbar-sep" />

                {/* Auto-arrange: Grid */}
                <button
                    className="cards-filter-toggle"
                    onClick={() => {
                        const GAP = 16
                        const COLS = 6
                        const visible = filteredItems
                        visible.forEach((item, i) => {
                            const col = i % COLS
                            const row = Math.floor(i / COLS)
                            const x = 50 + col * (CARD_WIDTH + GAP)
                            const y = 50 + row * (CARD_HEIGHT + GAP)
                            updateCardPosition(currentProjectId!, item.id, x, y)
                        })
                        setViewOffset({ x: 0, y: 0 })
                        setZoom(1)
                        updateCorkboardView(currentProjectId!, { x: 0, y: 0 }, 1)
                    }}
                    title={t('corkboardView.gridLayout')}
                >
                    <LayoutGrid size={13} />
                </button>

                {/* Auto-arrange: Cloud / Force-directed */}
                <button
                    className="cards-filter-toggle"
                    onClick={() => {
                        const visible = filteredItems
                        if (visible.length === 0) return
                        const connections = corkboard.connections

                        // Padding around cards
                        const PAD_X = CARD_WIDTH + 40
                        const PAD_Y = CARD_HEIGHT + 40

                        // Initialize positions: use existing or arrange in a circle
                        const positions: Record<string, { x: number; y: number }> = {}
                        const centerX = 400
                        const centerY = 400
                        const radius = Math.max(200, visible.length * 30)

                        visible.forEach((item, i) => {
                            const existing = corkboard.cardPositions.find(cp => cp.id === item.id)
                            if (existing) {
                                positions[item.id] = { x: existing.x, y: existing.y }
                            } else {
                                const angle = (2 * Math.PI * i) / visible.length
                                positions[item.id] = {
                                    x: centerX + radius * Math.cos(angle),
                                    y: centerY + radius * Math.sin(angle)
                                }
                            }
                        })

                        // Build adjacency set for quick lookup
                        const visibleIds = new Set(visible.map(v => v.id))
                        const connectedPairs = connections.filter(
                            c => visibleIds.has(c.fromId) && visibleIds.has(c.toId)
                        )

                        // Force-directed simulation
                        const ITERATIONS = 120
                        const REPULSION = 80000
                        const ATTRACTION = 0.008
                        const DAMPING = 0.92
                        const MIN_DIST = 1

                        const velocities: Record<string, { vx: number; vy: number }> = {}
                        visible.forEach(item => { velocities[item.id] = { vx: 0, vy: 0 } })

                        for (let iter = 0; iter < ITERATIONS; iter++) {
                            const temp = 1 - iter / ITERATIONS // cooling

                            // Repulsion between ALL pairs
                            for (let i = 0; i < visible.length; i++) {
                                for (let j = i + 1; j < visible.length; j++) {
                                    const a = visible[i].id
                                    const b = visible[j].id
                                    let dx = positions[a].x - positions[b].x
                                    let dy = positions[a].y - positions[b].y
                                    const dist = Math.max(Math.sqrt(dx * dx + dy * dy), MIN_DIST)
                                    const force = REPULSION / (dist * dist) * temp
                                    const fx = (dx / dist) * force
                                    const fy = (dy / dist) * force
                                    velocities[a].vx += fx
                                    velocities[a].vy += fy
                                    velocities[b].vx -= fx
                                    velocities[b].vy -= fy
                                }
                            }

                            // Attraction for connected pairs
                            connectedPairs.forEach(conn => {
                                const dx = positions[conn.toId].x - positions[conn.fromId].x
                                const dy = positions[conn.toId].y - positions[conn.fromId].y
                                const dist = Math.max(Math.sqrt(dx * dx + dy * dy), MIN_DIST)
                                const force = ATTRACTION * dist * temp
                                const fx = (dx / dist) * force
                                const fy = (dy / dist) * force
                                velocities[conn.fromId].vx += fx
                                velocities[conn.fromId].vy += fy
                                velocities[conn.toId].vx -= fx
                                velocities[conn.toId].vy -= fy
                            })

                            // Gentle gravity toward center
                            visible.forEach(item => {
                                const dx = centerX - positions[item.id].x
                                const dy = centerY - positions[item.id].y
                                velocities[item.id].vx += dx * 0.0005 * temp
                                velocities[item.id].vy += dy * 0.0005 * temp
                            })

                            // Apply velocities with damping
                            visible.forEach(item => {
                                const v = velocities[item.id]
                                v.vx *= DAMPING
                                v.vy *= DAMPING
                                // Cap velocity
                                const speed = Math.sqrt(v.vx * v.vx + v.vy * v.vy)
                                if (speed > 50) {
                                    v.vx = (v.vx / speed) * 50
                                    v.vy = (v.vy / speed) * 50
                                }
                                positions[item.id].x += v.vx
                                positions[item.id].y += v.vy
                            })

                            // Overlap resolution pass
                            for (let i = 0; i < visible.length; i++) {
                                for (let j = i + 1; j < visible.length; j++) {
                                    const a = visible[i].id
                                    const b = visible[j].id
                                    const dx = positions[a].x - positions[b].x
                                    const dy = positions[a].y - positions[b].y
                                    const overlapX = PAD_X - Math.abs(dx)
                                    const overlapY = PAD_Y - Math.abs(dy)
                                    if (overlapX > 0 && overlapY > 0) {
                                        // Push apart along the axis with less overlap
                                        if (overlapX < overlapY) {
                                            const pushX = overlapX / 2 * (dx >= 0 ? 1 : -1)
                                            positions[a].x += pushX
                                            positions[b].x -= pushX
                                        } else {
                                            const pushY = overlapY / 2 * (dy >= 0 ? 1 : -1)
                                            positions[a].y += pushY
                                            positions[b].y -= pushY
                                        }
                                    }
                                }
                            }
                        }

                        // Normalize: shift so minimum is at (50, 50) and snap to grid
                        let minX = Infinity, minY = Infinity
                        visible.forEach(item => {
                            if (positions[item.id].x < minX) minX = positions[item.id].x
                            if (positions[item.id].y < minY) minY = positions[item.id].y
                        })
                        visible.forEach(item => {
                            const snappedX = Math.round((positions[item.id].x - minX + 50) / GRID_SIZE) * GRID_SIZE
                            const snappedY = Math.round((positions[item.id].y - minY + 50) / GRID_SIZE) * GRID_SIZE
                            updateCardPosition(currentProjectId!, item.id, snappedX, snappedY)
                        })

                        setViewOffset({ x: 0, y: 0 })
                        setZoom(1)
                        updateCorkboardView(currentProjectId!, { x: 0, y: 0 }, 1)
                    }}
                    title={t('corkboardView.cloudLayout')}
                >
                    <Waypoints size={13} />
                </button>

                <span className="cards-toolbar-sep" />

                {/* Type toggles */}
                <div className="cards-toolbar-group">
                    <button
                        className={`cards-filter-toggle ${activeFilters.has('filegroup') ? 'active' : ''}`}
                        onClick={() => toggleFilter('filegroup')}
                        title={t('corkboardView.filegroups')}
                    >
                        <FolderOpen size={13} />
                    </button>
                    <button
                        className={`cards-filter-toggle ${activeFilters.has('document') ? 'active' : ''}`}
                        onClick={() => toggleFilter('document')}
                        title={t('corkboardView.documents')}
                    >
                        <FileText size={13} />
                    </button>
                    <button
                        className={`cards-filter-toggle ${activeFilters.has('character') ? 'active' : ''}`}
                        onClick={() => toggleFilter('character')}
                        title={t('corkboardView.characters')}
                    >
                        <User size={13} />
                    </button>
                    <button
                        className={`cards-filter-toggle ${activeFilters.has('place') ? 'active' : ''}`}
                        onClick={() => toggleFilter('place')}
                        title={t('corkboardView.places')}
                    >
                        <MapPin size={13} />
                    </button>
                    <button
                        className={`cards-filter-toggle ${activeFilters.has('thing') ? 'active' : ''}`}
                        onClick={() => toggleFilter('thing')}
                        title={t('corkboardView.things')}
                    >
                        <Package size={13} />
                    </button>
                    <button
                        className={`cards-filter-toggle ${activeFilters.has('memory') ? 'active' : ''}`}
                        onClick={() => toggleFilter('memory')}
                        title={t('corkboardView.memories')}
                    >
                        <Clock size={13} />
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
                        <option value="">{t('corkboardView.allColors')}</option>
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
                        <option value="">{t('corkboardView.allStatuses')}</option>
                        <option value="None">{t('corkboardView.none')}</option>
                        <option value="To Do">{t('corkboardView.toDo')}</option>
                        <option value="In Progress">{t('corkboardView.inProgress')}</option>
                        <option value="First Draft">{t('corkboardView.firstDraft')}</option>
                        <option value="Revised Draft">{t('corkboardView.revisedDraft')}</option>
                        <option value="Final Draft">{t('corkboardView.finalDraft')}</option>
                        <option value="Done">{t('corkboardView.done')}</option>
                    </select>
                </div>

                <span className="cards-toolbar-sep" />

                {/* Item count */}
                <span className="cards-doc-count">
                    {filteredItems.length} item{filteredItems.length !== 1 ? 's' : ''}
                </span>
            </div>

            {/* Collapsible Search Bar */}
            {showSearch && (
                <div className="cards-search-container cards-search-compact">
                    <Search className="cards-search-icon" size={16} />
                    <input
                        type="text"
                        className="cards-search-input"
                        placeholder="Search cards..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        autoFocus
                    />
                </div>
            )}

            {/* Canvas Controls */}
            <div className="canvas-controls">
                <button onClick={handleZoomOut} title={t('corkboardView.zoomOut')}><ZoomOut size={18} /></button>
                <span className="zoom-level">{Math.round(zoom * 100)}%</span>
                <button onClick={handleZoomIn} title={t('corkboardView.zoomIn')}><ZoomIn size={18} /></button>
                <button onClick={handleResetView} title={t('corkboardView.resetView')}><Maximize2 size={18} /></button>
                {connectingFrom && (
                    <button className="cancel-connect" onClick={() => setConnectingFrom(null)}>
                        <X size={18} /> Cancel
                    </button>
                )}
            </div>

            {/* Isolation mode indicator */}
            {isolatedCardId && (
                <div className="corkboard-isolation-bar">
                    <Filter size={14} />
                    <span>{t('corkboardView.showingRelated')}</span>
                    <button onClick={() => { setIsolatedCardId(null); setSelectedCard(null) }}>
                        <X size={14} />
                    </button>
                </div>
            )}

            {/* Infinite Canvas */}
            <div
                ref={canvasRef}
                className={`infinite-canvas-container ${isPanning ? 'panning' : ''} ${connectingFrom ? 'connecting' : ''}`}
                onMouseDown={handleCanvasMouseDown}
                onMouseMove={handleCanvasMouseMove}
                onMouseUp={handleCanvasMouseUp}
                onMouseLeave={() => { handleCanvasMouseUp(); handleCardDragEnd() }}
                onTouchStart={handleCanvasTouchStart}
                onTouchMove={handleCanvasTouchMove}
                onTouchEnd={handleCanvasTouchEnd}
                onWheel={handleWheel}
            >
                <div
                    className="infinite-canvas"
                    style={{
                        transform: `translate(${viewOffset.x}px, ${viewOffset.y}px) scale(${zoom})`,
                        transformOrigin: '0 0'
                    }}
                    onMouseMove={draggedCard ? handleCardDrag : undefined}
                    onMouseUp={handleCardDragEnd}
                    onTouchMove={draggedCard ? handleCardDrag : undefined}
                    onTouchEnd={handleCardDragEnd}
                >
                    {/* Connection Lines - positioned at canvas origin like cards */}
                    <svg className="connections-layer" style={{ position: 'absolute', top: 0, left: 0, width: 10000, height: 10000, overflow: 'visible', pointerEvents: 'none' }}>
                        {corkboard.connections.map(conn => {
                            // Check if both endpoints are visible (match filter and search)
                            const fromItem = allItems.find(i => i.id === conn.fromId)
                            const toItem = allItems.find(i => i.id === conn.toId)

                            // In isolation mode, only show connections between visible cards
                            if (isolatedCardId) {
                                const isFromVisible = conn.fromId === isolatedCardId ||
                                    corkboard.connections.some(c =>
                                        (c.fromId === isolatedCardId && c.toId === conn.fromId) ||
                                        (c.toId === isolatedCardId && c.fromId === conn.fromId)
                                    )
                                const isToVisible = conn.toId === isolatedCardId ||
                                    corkboard.connections.some(c =>
                                        (c.fromId === isolatedCardId && c.toId === conn.toId) ||
                                        (c.toId === isolatedCardId && c.fromId === conn.toId)
                                    )
                                if (!isFromVisible || !isToVisible) return null
                            } else {
                                // Normal mode: check type filter + search + color + status
                                const matchesFilter = (item: typeof fromItem) => {
                                    if (!item) return false
                                    if (item.type === 'document') return activeFilters.has('document')
                                    if (item.type === 'filegroup') return activeFilters.has('filegroup')
                                    if (item.type === 'entity') return activeFilters.has(item.entityType || '')
                                    return true
                                }

                                const matchesSearch = (item: typeof fromItem) => {
                                    if (!item || searchQuery === '') return true
                                    const contentText = item.type === 'document' ? getPlainText(item.content) : item.content
                                    return item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                                        contentText.toLowerCase().includes(searchQuery.toLowerCase())
                                }

                                const matchesColorStatus = (item: typeof fromItem) => {
                                    if (!item) return false
                                    if (item.type === 'entity') return true
                                    if (filterColor && ((item as any).cardColor || '') !== filterColor) return false
                                    if (filterStatus && (((item as any).status) || 'None') !== filterStatus) return false
                                    return true
                                }

                                const isFromVisible = matchesFilter(fromItem) && matchesSearch(fromItem) && matchesColorStatus(fromItem)
                                const isToVisible = matchesFilter(toItem) && matchesSearch(toItem) && matchesColorStatus(toItem)

                                if (!isFromVisible || !isToVisible) return null
                            }

                            // Only mark as active if this connection involves the dragged card
                            return <ConnectionLine key={conn.id} conn={conn} />
                        })}
                        {/* Drawing line when connecting */}
                        {connectingFrom && (() => {
                            const fromPos = getCardPosition(connectingFrom)
                            const fromCenter = { x: fromPos.x + CARD_WIDTH / 2, y: fromPos.y + CARD_HEIGHT / 2 }
                            // mousePos is now container-relative, convert to canvas coordinates
                            const toX = (mousePos.x - viewOffset.x) / zoom
                            const toY = (mousePos.y - viewOffset.y) / zoom
                            return (
                                <line
                                    x1={fromCenter.x}
                                    y1={fromCenter.y}
                                    x2={toX}
                                    y2={toY}
                                    className="connection-line-preview"
                                />
                            )
                        })()}
                    </svg>

                    {/* Cards */}
                    {allItems.map((item) => {
                        const pos = getCardPosition(item.id)
                        const isEntity = item.type === 'entity'

                        // Check isolation mode first
                        let isVisible = true
                        if (isolatedCardId) {
                            // In isolation mode, only show isolated card + connected cards
                            if (item.id !== isolatedCardId) {
                                const isConnected = corkboard.connections.some(
                                    c => (c.fromId === isolatedCardId && c.toId === item.id) ||
                                        (c.toId === isolatedCardId && c.fromId === item.id)
                                )
                                isVisible = isConnected
                            }
                        } else {
                            // Normal mode: check type filter + search + color + status
                            const matchesFilter = item.type === 'document'
                                ? activeFilters.has('document')
                                : item.type === 'filegroup'
                                    ? activeFilters.has('filegroup')
                                    : item.type === 'entity'
                                        ? activeFilters.has(item.entityType || '')
                                        : true

                            const contentText = (item.type === 'document' || item.type === 'filegroup') ? getPlainText(item.content) : item.content
                            const matchesSearch = searchQuery === '' ||
                                item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                                contentText.toLowerCase().includes(searchQuery.toLowerCase())

                            // Color filter
                            const matchesColor = !filterColor || (item.type !== 'entity' && (item as any).cardColor === filterColor)
                            // Status filter
                            const matchesStatus = !filterStatus || (item.type !== 'entity' && ((item as any).status || 'None') === filterStatus)

                            isVisible = matchesFilter && matchesSearch && matchesColor && matchesStatus
                        }

                        return (
                            <div
                                key={item.id}
                                data-card-id={item.id}
                                className={`canvas-card ${isEntity ? 'cork-card-entity' : item.type === 'filegroup' ? 'cork-card-doc cork-card-filegroup' : 'cork-card-doc'} ${draggedCard === item.id ? 'dragging' : ''} ${connectingFrom === item.id ? 'connecting-from' : ''} ${!isVisible ? 'filtered-out' : ''}`}
                                style={{
                                    left: pos.x,
                                    top: pos.y,
                                    width: CARD_WIDTH,
                                    height: CARD_HEIGHT,
                                    opacity: isVisible ? 1 : 0,
                                    pointerEvents: isVisible ? 'auto' : 'none',
                                    ...((!isEntity && (item as any).cardColor) ? {
                                        '--card-accent': (item as any).cardColor,
                                    } as React.CSSProperties : {})
                                }}
                                onMouseDown={(e) => handleCardDragStart(e, item.id, pos)}
                                onTouchStart={(e) => handleCardDragStart(e, item.id, pos)}
                                onClick={() => handleItemClick(item)}
                                onDoubleClick={() => handleItemDoubleClick(item)}
                            >
                                {/* Connect button */}
                                <button
                                    className="card-connect-btn"
                                    onClick={(e) => {
                                        e.stopPropagation()
                                        setConnectingFrom(connectingFrom === item.id ? null : item.id)
                                    }}
                                    title={t('corkboardView.createConnection')}
                                >
                                    <Link2 size={14} />
                                </button>

                                {/* More menu button */}
                                <button
                                    className="card-more-btn"
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => {
                                        e.stopPropagation()
                                        if (selectedCard === item.id) {
                                            setSelectedCard(null)
                                        } else {
                                            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
                                            setDropdownPos({ x: rect.left, y: rect.bottom + 4 })
                                            selectedItemRef.current = item
                                            setSelectedCard(item.id)
                                        }
                                    }}
                                    title={t('corkboardView.moreActions')}
                                >
                                    <MoreVertical size={14} />
                                </button>

                                <div className="cork-node-body">
                                    <span className="cork-node-icon">
                                        {isEntity
                                            ? getEntityIcon(item.entityType)
                                            : item.type === 'filegroup'
                                                ? <FolderOpen size={14} />
                                                : <FileText size={14} />
                                        }
                                    </span>
                                    <span className="cork-node-title">{item.title}</span>
                                </div>
                            </div>
                        )
                    })}

                    {/* Create Card button */}
                    {filteredItems.length === 0 && allItems.length === 0 && (
                        <div className="canvas-empty-state" style={{ left: 100, top: 100 }}>
                            <div className="empty-state-icon">📌</div>
                            <h3>{t('corkboardView.noItemsYet')}</h3>
                            <button className="btn-save" onClick={handleCreateCard}>
                                Create Card
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {/* Fixed-position dropdown menu (outside canvas to avoid overflow clipping) */}
            {selectedCard && selectedItemRef.current && (
                <>
                    <div style={{ position: 'fixed', inset: 0, zIndex: 999 }} onClick={() => setSelectedCard(null)} />
                    <div
                        className="cork-card-dropdown"
                        style={{ position: 'fixed', left: dropdownPos.x, top: dropdownPos.y, zIndex: 1000 }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <button
                            onClick={() => {
                                setIsolatedCardId(selectedCard)
                                setSelectedCard(null)
                            }}
                        >
                            <Filter size={14} />
                            <span>{t('corkboardView.showRelated')}</span>
                        </button>
                        <button
                            onClick={() => {
                                const si = selectedItemRef.current!
                                if (si.type === 'document' || si.type === 'filegroup') {
                                    onCardClick(si.id)
                                } else if (si.type === 'entity') {
                                    setEditingEntity(si.data)
                                    setShowEntityModal(true)
                                }
                                setSelectedCard(null)
                            }}
                        >
                            <ExternalLink size={14} />
                            <span>{selectedItemRef.current.type === 'entity' ? t('corkboardView.editEntity') : t('corkboardView.open')}</span>
                        </button>
                    </div>
                </>
            )}

            {/* Connection Edit Modal */}
            {editingConnection && (
                <div className="modal-overlay" onClick={() => setEditingConnection(null)}>
                    <div className="connection-edit-modal" onClick={e => e.stopPropagation()}>
                        <h3>{t('corkboardView.editConnection')}</h3>
                        <input
                            type="text"
                            placeholder="Add label..."
                            value={connectionLabel}
                            onChange={(e) => setConnectionLabel(e.target.value)}
                            className="connection-label-input"
                        />
                        <div className="connection-colors">
                            {['#8b5cf6', '#10b981', '#f59e0b', '#ef4444', '#3b82f6'].map(color => (
                                <button
                                    key={color}
                                    className={`color-btn ${editingConnection.color === color ? 'active' : ''}`}
                                    style={{ background: color }}
                                    onClick={() => {
                                        useEditorStore.getState().updateConnection(
                                            currentProjectId!,
                                            editingConnection.id,
                                            { color, label: connectionLabel }
                                        )
                                        setEditingConnection({ ...editingConnection, color })
                                    }}
                                />
                            ))}
                        </div>
                        <div className="modal-actions">
                            <button
                                className="btn-danger"
                                onClick={() => {
                                    removeConnection(currentProjectId!, editingConnection.id)
                                    setEditingConnection(null)
                                }}
                            >
                                <Trash2 size={16} /> Delete
                            </button>
                            <button
                                className="btn-save"
                                onClick={() => {
                                    useEditorStore.getState().updateConnection(
                                        currentProjectId!,
                                        editingConnection.id,
                                        { label: connectionLabel }
                                    )
                                    setEditingConnection(null)
                                }}
                            >
                                Save
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Entity Edit Modal */}
            {project && (
                <EntityModal
                    isOpen={showEntityModal}
                    onClose={() => setShowEntityModal(false)}
                    projectId={project.id}
                    editEntity={editingEntity}
                />
            )}
        </div>
    )
}
