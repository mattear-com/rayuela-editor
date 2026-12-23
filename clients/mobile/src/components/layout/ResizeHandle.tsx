import { useCallback, useEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import './ResizeHandle.css'

interface ResizeHandleProps {
    side: 'left' | 'right'
    direction?: 'vertical' | 'horizontal'
    onResize: (delta: number) => void
    onResizeEnd: () => void
}

export function ResizeHandle({ side, direction = 'vertical', onResize, onResizeEnd }: ResizeHandleProps) {
    const isDragging = useRef(false)
    const startPos = useRef(0)
    const isHorizontal = direction === 'horizontal'

    const handleMouseDown = useCallback((e: React.MouseEvent) => {
        e.preventDefault()
        isDragging.current = true
        startPos.current = isHorizontal ? e.clientY : e.clientX
        document.body.style.cursor = isHorizontal ? 'row-resize' : 'col-resize'
        document.body.style.userSelect = 'none'
    }, [isHorizontal])

    const handleTouchStart = useCallback((e: React.TouchEvent) => {
        isDragging.current = true
        startPos.current = isHorizontal ? e.touches[0].clientY : e.touches[0].clientX
        document.body.style.userSelect = 'none'
    }, [isHorizontal])

    useEffect(() => {
        const handleMouseMove = (e: MouseEvent) => {
            if (!isDragging.current) return
            const pos = isHorizontal ? e.clientY : e.clientX
            const delta = pos - startPos.current
            startPos.current = pos
            onResize(delta)
        }

        const handleTouchMove = (e: TouchEvent) => {
            if (!isDragging.current) return
            const pos = isHorizontal ? e.touches[0].clientY : e.touches[0].clientX
            const delta = pos - startPos.current
            startPos.current = pos
            onResize(delta)
        }

        const handleEnd = () => {
            if (isDragging.current) {
                isDragging.current = false
                document.body.style.cursor = ''
                document.body.style.userSelect = ''
                onResizeEnd()
            }
        }

        document.addEventListener('mousemove', handleMouseMove)
        document.addEventListener('mouseup', handleEnd)
        document.addEventListener('touchmove', handleTouchMove)
        document.addEventListener('touchend', handleEnd)

        return () => {
            document.removeEventListener('mousemove', handleMouseMove)
            document.removeEventListener('mouseup', handleEnd)
            document.removeEventListener('touchmove', handleTouchMove)
            document.removeEventListener('touchend', handleEnd)
        }
    }, [onResize, onResizeEnd, isHorizontal])

    return (
        <div
            className={`resize-handle resize-handle-${side} ${isHorizontal ? 'resize-handle-horizontal' : ''}`}
            onMouseDown={handleMouseDown}
            onTouchStart={handleTouchStart}
        >
            <div className="resize-handle-bar" />
        </div>
    )
}

/** Generic floating button rendered at panel-container level (not inside panels).
 *  position: where the divider is ('left', 'right', 'bottom')
 *  offset: shift from center (0 = center, negative = up/left, positive = down/right)
 */
interface PanelDividerButtonProps {
    position: 'left' | 'right' | 'bottom'
    offset?: number
    icon: LucideIcon
    onClick: () => void
    title?: string
    active?: boolean
}

export function PanelDividerButton({ position, offset = 0, icon: Icon, onClick, title, active }: PanelDividerButtonProps) {
    return (
        <button
            className={`panel-divider-btn panel-divider-btn-${position}${active ? ' active' : ''}`}
            style={{ '--divider-btn-offset': `${offset}px` } as React.CSSProperties}
            onClick={onClick}
            title={title}
        >
            <Icon size={12} />
        </button>
    )
}

/** Small tab shown at the edge when a panel is hidden, click to restore */
interface CollapseTabProps {
    position: 'left' | 'right' | 'bottom'
    onClick: () => void
}

export function CollapseTab({ position, onClick }: CollapseTabProps) {
    const Icon = position === 'left' ? ChevronRight
        : position === 'right' ? ChevronLeft
            : ChevronUp

    return (
        <button
            className={`collapse-tab collapse-tab-${position}`}
            onClick={onClick}
            title="Show panel"
        >
            <Icon size={14} />
        </button>
    )
}

// Re-export for backwards compat
export const PanelHideButton = PanelDividerButton
