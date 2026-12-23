/**
 * QuickOpenModal — Quick file finder by name similarity
 * Triggered by Cmd+P / Ctrl+P or from the floating toolbar
 */
import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { X, FileText, FolderOpen, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useEditorStore } from '../../stores/editor'
import type { BinderNode } from '../../stores/editor'
import { useProfileStore } from '../../stores/profile'

interface QuickOpenModalProps {
    isOpen: boolean
    onClose: () => void
}

interface FileResult {
    nodeId: string
    documentId?: string
    title: string
    path: string     // breadcrumb path e.g. "Manuscript > Chapter 1"
    wordCount: number
    hasChildren: boolean
    updatedAt?: string
}

export function QuickOpenModal({ isOpen, onClose }: QuickOpenModalProps) {
    const { t } = useTranslation()
    const [query, setQuery] = useState('')
    const [selectedIdx, setSelectedIdx] = useState(0)
    const inputRef = useRef<HTMLInputElement>(null)
    const listRef = useRef<HTMLDivElement>(null)

    const { projects, currentProjectId, documents, setCurrentDocument, setScrivenings } = useEditorStore()
    const { defaultFolderView } = useProfileStore()

    // Flatten all binder nodes into searchable list
    const allFiles: FileResult[] = useMemo(() => {
        const project = projects.find(p => p.id === currentProjectId)
        if (!project?.binder?.children) return []

        const results: FileResult[] = []
        const traverse = (nodes: BinderNode[], pathParts: string[]) => {
            for (const node of nodes) {
                // Image nodes are not documents: opening one would leave the editor empty
                if (node.type === 'image' || node.imageData) continue
                const docId = node.documentId || node.id
                const doc = documents.get(docId)
                const title = doc?.title || node.title || node.name || 'Untitled'
                results.push({
                    nodeId: node.id,
                    documentId: node.documentId,
                    title,
                    path: pathParts.join(' › '),
                    wordCount: doc?.wordCount || 0,
                    hasChildren: !!(node.children && node.children.length > 0),
                    updatedAt: doc?.updatedAt,
                })
                if (node.children && node.children.length > 0) {
                    traverse(node.children, [...pathParts, title])
                }
            }
        }
        traverse(project.binder.children, [])
        return results
    }, [projects, currentProjectId, documents])

    // Filter by query with fuzzy-ish matching
    const filtered = useMemo(() => {
        if (!query.trim()) return allFiles
        const q = query.toLowerCase()
        return allFiles
            .map(f => {
                const titleLower = f.title.toLowerCase()
                const pathLower = f.path.toLowerCase()
                let score = 0
                if (titleLower === q) score = 100
                else if (titleLower.startsWith(q)) score = 80
                else if (titleLower.includes(q)) score = 60
                else if (pathLower.includes(q)) score = 30
                else {
                    // Fuzzy: check if all chars appear in order
                    let qi = 0
                    for (let i = 0; i < titleLower.length && qi < q.length; i++) {
                        if (titleLower[i] === q[qi]) qi++
                    }
                    if (qi === q.length) score = 15
                }
                return { ...f, score }
            })
            .filter(f => f.score > 0)
            .sort((a, b) => b.score - a.score)
    }, [query, allFiles])

    // Only the first 50 are rendered: keyboard navigation must stay within them,
    // otherwise the selection walks off the list and Enter opens an invisible file
    const visible = useMemo(() => filtered.slice(0, 50), [filtered])

    // Reset on open
    useEffect(() => {
        if (isOpen) {
            setQuery('')
            setSelectedIdx(0)
            setTimeout(() => inputRef.current?.focus(), 50)
        }
    }, [isOpen])

    // Keep selectedIdx in bounds
    useEffect(() => {
        if (selectedIdx >= visible.length) setSelectedIdx(Math.max(0, visible.length - 1))
    }, [visible.length, selectedIdx])

    // Scroll selected into view
    useEffect(() => {
        const el = listRef.current?.children[selectedIdx] as HTMLElement
        if (el) el.scrollIntoView({ block: 'nearest' })
    }, [selectedIdx])

    const openFile = useCallback((file: FileResult) => {
        const targetId = file.documentId || file.nodeId
        setCurrentDocument(targetId)
        // Auto-expand tree
        window.dispatchEvent(new CustomEvent('binder:reveal-node', { detail: { nodeId: file.nodeId } }))
        // If folder with children, apply default view
        if (file.hasChildren && defaultFolderView === 'scrivenings') {
            setScrivenings(file.nodeId, file.title)
        }
        onClose()
    }, [setCurrentDocument, setScrivenings, defaultFolderView, onClose])

    // Keyboard nav
    useEffect(() => {
        if (!isOpen) return
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { onClose(); return }
            if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSelectedIdx(i => Math.max(0, Math.min(visible.length - 1, i + 1)))
                return
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSelectedIdx(i => Math.max(0, i - 1))
                return
            }
            if (e.key === 'Enter' && visible.length > 0) {
                e.preventDefault()
                const file = visible[Math.min(selectedIdx, visible.length - 1)]
                if (file) openFile(file)
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [isOpen, onClose, visible, selectedIdx, openFile])

    if (!isOpen) return null

    const formatDate = (d?: string) => {
        if (!d) return ''
        try {
            const date = new Date(d)
            const now = new Date()
            const diff = now.getTime() - date.getTime()
            const mins = Math.floor(diff / 60000)
            if (mins < 60) return `${mins}m ago`
            const hrs = Math.floor(mins / 60)
            if (hrs < 24) return `${hrs}h ago`
            const days = Math.floor(hrs / 24)
            if (days < 7) return `${days}d ago`
            return date.toLocaleDateString()
        } catch { return '' }
    }

    const modal = (
        <div
            className="modal-overlay"
            style={{ zIndex: 10001, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: '12vh' }}
            onClick={onClose}
        >
            <div
                onClick={e => e.stopPropagation()}
                style={{
                    width: 'min(520px, 92vw)',
                    maxHeight: '60vh',
                    background: 'var(--color-bg, #1a1a2e)',
                    border: '1px solid var(--color-border)',
                    borderRadius: 16,
                    boxShadow: '0 24px 80px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.08)',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                    animation: 'shortcutsSlideIn 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
                }}
            >
                {/* Search input */}
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '14px 18px',
                    borderBottom: '1px solid var(--color-border)',
                    background: 'linear-gradient(180deg, rgba(139,92,246,0.08) 0%, transparent 100%)',
                }}>
                    <Search size={18} style={{ color: 'var(--color-primary)', opacity: 0.7, flexShrink: 0 }} />
                    <input
                        ref={inputRef}
                        type="text"
                        value={query}
                        onChange={e => { setQuery(e.target.value); setSelectedIdx(0) }}
                        placeholder={t('quickOpen.placeholder', 'Search documents by name...')}
                        style={{
                            flex: 1,
                            background: 'transparent',
                            border: 'none',
                            outline: 'none',
                            color: 'var(--color-text)',
                            fontSize: '0.95rem',
                            fontFamily: 'inherit',
                        }}
                    />
                    <button
                        onClick={onClose}
                        style={{
                            background: 'none', border: 'none', cursor: 'pointer',
                            color: 'var(--color-text-muted)', padding: 4, borderRadius: 6,
                            display: 'flex', alignItems: 'center',
                        }}
                    >
                        <X size={16} />
                    </button>
                </div>

                {/* Results */}
                <div
                    ref={listRef}
                    style={{
                        overflowY: 'auto',
                        padding: '6px 8px',
                        flex: 1,
                    }}
                >
                    {filtered.length === 0 ? (
                        <div style={{
                            padding: '24px 16px',
                            textAlign: 'center',
                            color: 'var(--color-text-muted)',
                            fontSize: '0.85rem',
                        }}>
                            {query ? t('quickOpen.noResults', 'No documents found') : t('quickOpen.empty', 'No documents in project')}
                        </div>
                    ) : (
                        visible.map((file, idx) => (
                            <div
                                key={`${file.nodeId}-${idx}`}
                                onClick={() => openFile(file)}
                                onMouseEnter={() => setSelectedIdx(idx)}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 10,
                                    padding: '8px 12px',
                                    borderRadius: 8,
                                    cursor: 'pointer',
                                    background: idx === selectedIdx ? 'rgba(139,92,246,0.15)' : 'transparent',
                                    transition: 'background 0.1s',
                                }}
                            >
                                {/* Icon */}
                                {file.hasChildren
                                    ? <FolderOpen size={16} style={{ color: 'var(--color-primary)', opacity: 0.7, flexShrink: 0 }} />
                                    : <FileText size={16} style={{ color: 'var(--color-text-muted)', opacity: 0.6, flexShrink: 0 }} />
                                }

                                {/* Title & path */}
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{
                                        fontSize: '0.88rem',
                                        fontWeight: 500,
                                        color: 'var(--color-text)',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                    }}>
                                        {file.title}
                                    </div>
                                    {file.path && (
                                        <div style={{
                                            fontSize: '0.68rem',
                                            color: 'var(--color-text-muted)',
                                            opacity: 0.7,
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis',
                                            whiteSpace: 'nowrap',
                                        }}>
                                            {file.path}
                                        </div>
                                    )}
                                </div>

                                {/* Stats */}
                                <div style={{
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'flex-end',
                                    gap: 1,
                                    flexShrink: 0,
                                }}>
                                    <span style={{
                                        fontSize: '0.68rem',
                                        color: 'var(--color-text-muted)',
                                        opacity: 0.8,
                                    }}>
                                        {file.wordCount.toLocaleString()} w
                                    </span>
                                    {file.updatedAt && (
                                        <span style={{
                                            fontSize: '0.6rem',
                                            color: 'var(--color-text-muted)',
                                            opacity: 0.5,
                                        }}>
                                            {formatDate(file.updatedAt)}
                                        </span>
                                    )}
                                </div>
                            </div>
                        ))
                    )}
                </div>

                {/* Footer hint */}
                <div style={{
                    padding: '8px 16px',
                    borderTop: '1px solid var(--color-border)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 12,
                    fontSize: '0.68rem',
                    color: 'var(--color-text-muted)',
                    opacity: 0.6,
                }}>
                    <span>↑↓ navigate</span>
                    <span>↵ open</span>
                    <span>esc close</span>
                    <span style={{ marginLeft: 8 }}>{filtered.length} {filtered.length === 1 ? 'file' : 'files'}</span>
                </div>
            </div>
        </div>
    )

    return createPortal(modal, document.body)
}

export default QuickOpenModal
