import { useState, useRef, useCallback, useEffect } from 'react'
import { Search, BookOpen, Edit3, Sun, Moon, Maximize, Minimize, ChevronRight, ChevronLeft, ChevronUp, ChevronDown, FileSearch } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useProfileStore } from '../../stores/profile'
import { useEditorStore } from '../../stores/editor'

// All available shortcut definitions
export const TOOLBAR_SHORTCUTS = {
    search: {
        id: 'search',
        icon: Search,
        labelKey: 'topBar.search',
        defaultLabel: 'Search',
    },
    viewMode: {
        id: 'viewMode',
        iconActive: BookOpen,
        iconInactive: Edit3,
        labelKey: 'floatingToolbar.viewMode',
        defaultLabel: 'View Mode',
    },
    themeToggle: {
        id: 'themeToggle',
        iconLight: Sun,
        iconDark: Moon,
        labelKey: 'floatingToolbar.theme',
        defaultLabel: 'Theme',
    },
    focusMode: {
        id: 'focusMode',
        iconActive: Minimize,
        iconInactive: Maximize,
        labelKey: 'floatingToolbar.focusMode',
        defaultLabel: 'Focus',
    },
    navPrev: {
        id: 'navPrev',
        icon: ChevronUp,
        labelKey: 'floatingToolbar.navPrev',
        defaultLabel: '← Prev',
    },
    navNext: {
        id: 'navNext',
        icon: ChevronDown,
        labelKey: 'floatingToolbar.navNext',
        defaultLabel: 'Next →',
    },
    quickOpen: {
        id: 'quickOpen',
        icon: FileSearch,
        labelKey: 'floatingToolbar.quickOpen',
        defaultLabel: 'Quick Open',
    },
} as const

export type ShortcutId = keyof typeof TOOLBAR_SHORTCUTS

const STORAGE_KEY = 'rayuela-floating-toolbar-pos'
const COLLAPSED_KEY = 'rayuela-floating-toolbar-collapsed'

function getInitialPosition() {
    try {
        const stored = localStorage.getItem(STORAGE_KEY)
        if (stored) {
            const pos = JSON.parse(stored)
            if (Number.isFinite(pos?.x) && Number.isFinite(pos?.y)) {
                // Keep it reachable if it was saved on a larger window
                return {
                    x: Math.max(0, Math.min(window.innerWidth - 60, pos.x)),
                    y: Math.max(0, Math.min(window.innerHeight - 44, pos.y)),
                }
            }
        }
    } catch { /* ignore */ }
    // Bottom centre: over the writing area's margin, never on top of the binder
    return {
        x: Math.max(20, Math.round(window.innerWidth / 2) - 126),
        y: window.innerHeight - 64,
    }
}

export function FloatingToolbar() {
    const { t } = useTranslation()
    const shortcuts = useProfileStore(s => s.floatingToolbarShortcuts) as ShortcutId[]
    const hideFloatingWidgets = useProfileStore(s => s.hideFloatingWidgets)
    const currentDocTitle = useEditorStore(s => {
        const docId = s.currentDocumentId
        if (docId) {
            const doc = s.documents.get(docId)
            return doc?.title || 'Untitled'
        }
        // In scrivenings mode, show the folder name
        if (s.scriveningsFolderName) return `📁 ${s.scriveningsFolderName}`
        return ''
    })
    const defaultFolderView = useProfileStore(s => s.defaultFolderView)
    const setDefaultFolderView = useProfileStore(s => s.setDefaultFolderView)
    const setHideFloatingWidgets = useProfileStore(s => s.setHideFloatingWidgets)
    const theme = useEditorStore(s => s.theme)

    const [pos, setPos] = useState(getInitialPosition)
    const [isDragging, setIsDragging] = useState(false)
    const [isCollapsed, setIsCollapsed] = useState(() => {
        try { return localStorage.getItem(COLLAPSED_KEY) === 'true' } catch { return false }
    })
    const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null)
    const toolbarRef = useRef<HTMLDivElement>(null)
    // True right after a drag ends, so the click that follows doesn't trigger a button
    const suppressClickRef = useRef(false)
    const endDrag = useCallback(() => {
        if (dragRef.current?.moved) {
            suppressClickRef.current = true
            setTimeout(() => { suppressClickRef.current = false }, 0)
        }
        dragRef.current = null
    }, [])

    // Online/offline status — browser connectivity only (no server in the local app)
    const [isOnline, setIsOnline] = useState(navigator.onLine)
    useEffect(() => {
        const handleOnline = () => setIsOnline(true)
        const handleOffline = () => setIsOnline(false)
        window.addEventListener('online', handleOnline)
        window.addEventListener('offline', handleOffline)

        return () => {
            window.removeEventListener('online', handleOnline)
            window.removeEventListener('offline', handleOffline)
        }
    }, [])

    // Clamp position to viewport
    const clamp = useCallback((x: number, y: number) => {
        const w = toolbarRef.current?.offsetWidth || 120
        const h = toolbarRef.current?.offsetHeight || 44
        return {
            x: Math.max(0, Math.min(window.innerWidth - w, x)),
            y: Math.max(0, Math.min(window.innerHeight - h, y)),
        }
    }, [])

    // Save position
    const savePos = useCallback((x: number, y: number) => {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ x, y }))
    }, [])

    // Ensure toolbar stays in viewport on resize
    useEffect(() => {
        const handleResize = () => {
            setPos(prev => clamp(prev.x, prev.y))
        }
        window.addEventListener('resize', handleResize)
        return () => window.removeEventListener('resize', handleResize)
    }, [clamp])

    // Mouse drag
    const onMouseDown = useCallback((e: React.MouseEvent) => {
        e.preventDefault()
        dragRef.current = { startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y, moved: false }
        setIsDragging(true)
        // Track the latest position locally: `pos` in this closure is the pre-drag value
        let latest = { x: pos.x, y: pos.y }

        const onMove = (ev: MouseEvent) => {
            if (!dragRef.current) return
            const dx = ev.clientX - dragRef.current.startX
            const dy = ev.clientY - dragRef.current.startY
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragRef.current.moved = true
            const newPos = clamp(dragRef.current.origX + dx, dragRef.current.origY + dy)
            latest = newPos
            setPos(newPos)
        }
        const onUp = () => {
            document.removeEventListener('mousemove', onMove)
            document.removeEventListener('mouseup', onUp)
            setIsDragging(false)
            if (dragRef.current) {
                savePos(latest.x, latest.y)
            }
            endDrag()
        }
        document.addEventListener('mousemove', onMove)
        document.addEventListener('mouseup', onUp)
    }, [pos, clamp, savePos, endDrag])

    // Touch drag
    const onTouchStart = useCallback((e: React.TouchEvent) => {
        const touch = e.touches[0]
        dragRef.current = { startX: touch.clientX, startY: touch.clientY, origX: pos.x, origY: pos.y, moved: false }
    }, [pos])

    const onTouchMove = useCallback((e: React.TouchEvent) => {
        if (!dragRef.current) return
        const touch = e.touches[0]
        const dx = touch.clientX - dragRef.current.startX
        const dy = touch.clientY - dragRef.current.startY
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragRef.current.moved = true
        const newPos = clamp(dragRef.current.origX + dx, dragRef.current.origY + dy)
        setPos(newPos)
    }, [clamp])

    const onTouchEnd = useCallback(() => {
        if (dragRef.current) {
            savePos(pos.x, pos.y)
        }
        endDrag()
    }, [pos, savePos, endDrag])

    // Collapse/expand toggle
    const toggleCollapse = useCallback(() => {
        if (suppressClickRef.current) return // don't toggle if dragged
        setIsCollapsed(prev => {
            const next = !prev
            localStorage.setItem(COLLAPSED_KEY, String(next))
            return next
        })
    }, [])

    // Handle shortcut actions
    const handleAction = useCallback((id: ShortcutId) => {
        if (dragRef.current?.moved || suppressClickRef.current) return // don't trigger if dragged

        switch (id) {
            case 'search':
                window.dispatchEvent(new CustomEvent('globalsearch:toggle'))
                break
            case 'viewMode': {
                // Toggle default folder view + switch current scrivenings state
                const newView = defaultFolderView === 'scrivenings' ? 'editor' : 'scrivenings'
                setDefaultFolderView(newView)

                const store = useEditorStore.getState()
                if (newView === 'scrivenings') {
                    // Try to enter scrivenings for current context
                    if (!store.scriveningsFolderId) {
                        window.dispatchEvent(new CustomEvent('toolbar:toggleScrivenings'))
                    }
                } else {
                    // Exit scrivenings if active
                    if (store.scriveningsFolderId) {
                        store.setScrivenings(null)
                    }
                }
                break
            }
            case 'themeToggle':
                // Go through the store: it owns the theme (html class, data-theme, persistence)
                useEditorStore.getState().toggleTheme()
                break
            case 'focusMode':
                setHideFloatingWidgets(!hideFloatingWidgets)
                break
            case 'navPrev':
                window.dispatchEvent(new KeyboardEvent('keydown', {
                    key: 'ArrowUp', shiftKey: true, ctrlKey: true, bubbles: true,
                }))
                break
            case 'navNext':
                window.dispatchEvent(new KeyboardEvent('keydown', {
                    key: 'ArrowDown', shiftKey: true, ctrlKey: true, bubbles: true,
                }))
                break
            case 'quickOpen':
                window.dispatchEvent(new Event('rayuela:openQuickOpen'))
                break
        }
    }, [defaultFolderView, setDefaultFolderView, hideFloatingWidgets, setHideFloatingWidgets])

    // ALL HOOKS ABOVE THIS LINE — conditional render BELOW
    // Fixed display order regardless of toggle order
    const DISPLAY_ORDER: ShortcutId[] = ['quickOpen', 'search', 'viewMode', 'focusMode', 'navPrev', 'navNext', 'themeToggle']
    const orderedShortcuts = DISPLAY_ORDER.filter(id => shortcuts.includes(id))
    if (orderedShortcuts.length === 0) return null

    const isDark = theme !== 'light'
    const isInScrivenings = defaultFolderView === 'scrivenings'

    // Collapsed state: show just a small tab
    if (isCollapsed) {
        return (
            <div
                ref={toolbarRef}
                className="floating-toolbar collapsed"
                style={{
                    position: 'fixed',
                    left: pos.x,
                    top: pos.y,
                    zIndex: 998,
                    display: 'flex',
                    alignItems: 'center',
                    padding: '4px 2px',
                    borderRadius: 12,
                    background: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
                    cursor: isDragging ? 'grabbing' : 'grab',
                    userSelect: 'none',
                    WebkitUserSelect: 'none',
                    touchAction: 'none',
                    opacity: 0.7,
                    transition: 'opacity 0.2s',
                }}
                onMouseDown={onMouseDown}
                onTouchStart={onTouchStart}
                onTouchMove={onTouchMove}
                onTouchEnd={onTouchEnd}
                onMouseEnter={(e) => { e.currentTarget.style.opacity = '1' }}
                onMouseLeave={(e) => { e.currentTarget.style.opacity = '0.7' }}
            >
                <button
                    onClick={(e) => { e.stopPropagation(); toggleCollapse() }}
                    title={t('floatingToolbar.expand', 'Expand toolbar')}
                    style={{
                        width: 24,
                        height: 28,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        border: 'none',
                        background: 'transparent',
                        color: 'var(--color-text-muted)',
                        cursor: 'pointer',
                        padding: 0,
                        borderRadius: 6,
                    }}
                >
                    <ChevronRight size={14} />
                </button>
            </div>
        )
    }

    return (
        <div
            ref={toolbarRef}
            className="floating-toolbar"
            style={{
                position: 'fixed',
                left: pos.x,
                top: pos.y,
                zIndex: 998,
                display: 'flex',
                alignItems: 'center',
                gap: 2,
                padding: '4px 6px',
                borderRadius: 22,
                background: 'var(--color-bg-secondary)',
                border: '1px solid var(--color-border)',
                boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
                cursor: isDragging ? 'grabbing' : 'grab',
                userSelect: 'none',
                WebkitUserSelect: 'none',
                touchAction: 'none',
                transition: isDragging ? 'none' : 'box-shadow 0.2s',
            }}
            onMouseDown={onMouseDown}
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={onTouchEnd}
        >
            {/* Online/offline indicator dot */}
            <div
                title={isOnline ? 'Online' : 'Offline'}
                style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: isOnline ? '#22c55e' : '#ef4444',
                    marginRight: 2,
                    flexShrink: 0,
                    boxShadow: isOnline ? '0 0 4px rgba(34,197,94,0.5)' : '0 0 4px rgba(239,68,68,0.5)',
                    transition: 'background 0.3s, box-shadow 0.3s',
                }}
            />

            {orderedShortcuts.map(id => {
                const def = TOOLBAR_SHORTCUTS[id]
                if (!def) return null

                let Icon: typeof Search
                let isActive = false

                switch (id) {
                    case 'viewMode':
                        isActive = isInScrivenings
                        Icon = isActive ? TOOLBAR_SHORTCUTS.viewMode.iconActive : TOOLBAR_SHORTCUTS.viewMode.iconInactive
                        break
                    case 'themeToggle':
                        Icon = isDark ? TOOLBAR_SHORTCUTS.themeToggle.iconDark : TOOLBAR_SHORTCUTS.themeToggle.iconLight
                        break
                    case 'focusMode':
                        isActive = hideFloatingWidgets
                        Icon = isActive ? TOOLBAR_SHORTCUTS.focusMode.iconActive : TOOLBAR_SHORTCUTS.focusMode.iconInactive
                        break
                    default:
                        Icon = (def as { icon: typeof Search }).icon
                        break
                }

                return (
                    <button
                        key={id}
                        className={`floating-toolbar-btn ${isActive ? 'active' : ''}`}
                        onClick={() => handleAction(id)}
                        title={t(def.labelKey, def.defaultLabel)}
                        style={{
                            width: 32,
                            height: 32,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            border: 'none',
                            background: isActive ? 'rgba(139, 92, 246, 0.2)' : 'transparent',
                            color: isActive ? 'var(--color-primary)' : 'var(--color-text)',
                            borderRadius: 8,
                            cursor: 'pointer',
                            transition: 'background 0.15s, color 0.15s',
                            padding: 0,
                        }}
                        onMouseEnter={(e) => {
                            if (!isActive) e.currentTarget.style.background = 'var(--color-bg-card)'
                        }}
                        onMouseLeave={(e) => {
                            if (!isActive) e.currentTarget.style.background = 'transparent'
                        }}
                    >
                        <Icon size={16} />
                    </button>
                )
            })}

            {/* Document name — only in focus mode */}
            {hideFloatingWidgets && currentDocTitle && (
                <span style={{
                    fontSize: '0.72rem',
                    color: 'var(--color-text-muted)',
                    maxWidth: 150,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    marginLeft: 4,
                    marginRight: 2,
                    opacity: 0.8,
                    pointerEvents: 'none',
                }}>
                    {currentDocTitle}
                </span>
            )}

            {/* Collapse arrow */}
            <button
                onClick={(e) => { e.stopPropagation(); toggleCollapse() }}
                title={t('floatingToolbar.collapse', 'Collapse toolbar')}
                style={{
                    width: 20,
                    height: 28,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--color-text-muted)',
                    cursor: 'pointer',
                    padding: 0,
                    borderRadius: 6,
                    marginLeft: 2,
                    transition: 'color 0.15s',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--color-text)' }}
                onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--color-text-muted)' }}
            >
                <ChevronLeft size={14} />
            </button>
        </div>
    )
}
