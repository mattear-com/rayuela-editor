import { useState, useRef, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { X, Move, FileText, Users } from 'lucide-react'
import type { Hotspot } from '../../stores/editor'

interface FloatingImageOverlayProps {
    isOpen: boolean
    onClose: () => void
    imageData: string
    hotspots: Hotspot[]
    onNavigateToDocument?: (docId: string) => void
    onNavigateToEntity?: (entityId: string, entityType: string) => void
}

export function FloatingImageOverlay({
    isOpen, onClose, imageData, hotspots,
    onNavigateToDocument, onNavigateToEntity
}: FloatingImageOverlayProps) {
    const [pos, setPos] = useState({ x: window.innerWidth - 340, y: 80 })
    const [size, setSize] = useState({ w: 300, h: 250 })
    const [isDragging, setIsDragging] = useState(false)
    const [isResizing, setIsResizing] = useState(false)
    const dragOffset = useRef({ x: 0, y: 0 })
    const panelRef = useRef<HTMLDivElement>(null)

    const handleMouseMove = useCallback((e: MouseEvent) => {
        if (isDragging) {
            setPos({ x: e.clientX - dragOffset.current.x, y: e.clientY - dragOffset.current.y })
        } else if (isResizing) {
            const panel = panelRef.current
            if (!panel) return
            const rect = panel.getBoundingClientRect()
            setSize({
                w: Math.max(200, e.clientX - rect.left),
                h: Math.max(150, e.clientY - rect.top)
            })
        }
    }, [isDragging, isResizing])

    const handleMouseUp = useCallback(() => {
        setIsDragging(false)
        setIsResizing(false)
    }, [])

    useEffect(() => {
        if (isDragging || isResizing) {
            window.addEventListener('mousemove', handleMouseMove)
            window.addEventListener('mouseup', handleMouseUp)
            return () => {
                window.removeEventListener('mousemove', handleMouseMove)
                window.removeEventListener('mouseup', handleMouseUp)
            }
        }
    }, [isDragging, isResizing, handleMouseMove, handleMouseUp])

    if (!isOpen) return null

    const handleHotspotClick = (hotspot: Hotspot) => {
        if (hotspot.targetType === 'document' && onNavigateToDocument) {
            onNavigateToDocument(hotspot.targetId)
        } else if (hotspot.targetType === 'entity' && onNavigateToEntity) {
            onNavigateToEntity(hotspot.targetId, hotspot.targetType)
        }
    }

    return createPortal(
        <div
            ref={panelRef}
            style={{
                position: 'fixed',
                left: pos.x, top: pos.y,
                width: size.w, height: size.h,
                zIndex: 9999,
                background: 'var(--color-bg-card, #1e1e2e)',
                border: '1px solid var(--color-border)',
                borderRadius: 10,
                boxShadow: '0 12px 40px rgba(0,0,0,0.5)',
                display: 'flex', flexDirection: 'column',
                overflow: 'hidden',
                userSelect: 'none',
            }}
        >
            {/* Drag header */}
            <div
                onMouseDown={e => {
                    e.preventDefault()
                    dragOffset.current = { x: e.clientX - pos.x, y: e.clientY - pos.y }
                    setIsDragging(true)
                }}
                style={{
                    padding: '6px 10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    background: 'rgba(139,92,246,0.15)', cursor: 'grab',
                    borderBottom: '1px solid var(--color-border)', flexShrink: 0,
                }}
            >
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.75rem', color: 'var(--color-text-secondary)', fontWeight: 600 }}>
                    <Move size={12} /> Reference Image
                </span>
                <button onClick={onClose}
                    style={{ background: 'none', border: 'none', color: 'var(--color-text)', cursor: 'pointer', padding: 2, display: 'flex' }}>
                    <X size={14} />
                </button>
            </div>

            {/* Image with hotspots */}
            <div style={{ flex: 1, position: 'relative', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#1a1a1a' }}>
                <img src={imageData} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />

                {hotspots.map(h => (
                    <div key={h.id} onClick={() => handleHotspotClick(h)}
                        style={{
                            position: 'absolute', left: `${h.x}%`, top: `${h.y}%`,
                            transform: 'translate(-50%,-50%)', width: 24, height: 24, borderRadius: '50%',
                            background: 'rgba(139,92,246,0.9)', border: '2px solid white',
                            boxShadow: '0 2px 6px rgba(0,0,0,0.4)', cursor: 'pointer',
                            display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white',
                            transition: 'transform 0.15s'
                        }}
                        title={`${h.label} → ${h.targetName || h.targetId}`}
                        onMouseEnter={e => (e.currentTarget.style.transform = 'translate(-50%,-50%) scale(1.2)')}
                        onMouseLeave={e => (e.currentTarget.style.transform = 'translate(-50%,-50%) scale(1)')}>
                        {h.targetType === 'document' ? <FileText size={12} /> : <Users size={12} />}
                    </div>
                ))}
            </div>

            {/* Resize handle */}
            <div
                onMouseDown={e => {
                    e.preventDefault(); e.stopPropagation()
                    setIsResizing(true)
                }}
                style={{
                    position: 'absolute', right: 0, bottom: 0, width: 16, height: 16,
                    cursor: 'nwse-resize',
                    background: 'linear-gradient(135deg, transparent 50%, var(--color-text-muted) 50%)',
                    borderRadius: '0 0 10px 0', opacity: 0.5,
                }}
            />
        </div>,
        document.body
    )
}
