/**
 * Snapshot History Panel — version history
 * 
 * Features:
 * - Visual diff viewer (insertion/deletion highlighting)
 * - Inline rename for snapshot labels
 * - Filter by type (manual/auto/all)
 * - Compare modal: dual-column side-by-side diff
 * - Preview before restore
 */
import { useState, useMemo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import {
    History, Tag, Clock, RotateCcw, Trash2,
    Edit3, Check, X, GitCompare, ChevronDown, ChevronRight, Eye, Code,
    ArrowLeft, CheckCircle
} from 'lucide-react'
import { useSnapshotStore } from '../../stores/snapshots'
import type { Snapshot } from '../../stores/snapshots'
import './SnapshotHistoryPanel.css'
import { trackSnapshot } from '../../services/telemetry'

import DOMPurify from 'dompurify'

// Document HTML can come from imported files (.ray / Scrivener) — sanitize before
// injecting it raw so things like <img onerror=…> can't run script in the app.
const SAFE_URI = /^(?:(?:https?|mailto|tel|blob|rayuela-img):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i
const safeHtml = (html: string) => DOMPurify.sanitize(html, { ALLOWED_URI_REGEXP: SAFE_URI })

interface SnapshotHistoryPanelProps {
    documentId: string | null
    currentContent: string
    onRestore: (content: string) => void
}

type FilterMode = 'all' | 'manual' | 'auto'

/** Strip HTML and split into lines for comparison */
function stripToLines(html: string): string[] {
    const tpl = document.createElement('template')
    tpl.innerHTML = html
    return (tpl.content.textContent || '').split(/\n/).filter(Boolean)
}

/** Simple line-by-line diff — returns array of { type, text } */
function computeDiff(oldHtml: string, newHtml: string): { type: 'same' | 'added' | 'removed'; text: string }[] {
    const oldLines = stripToLines(oldHtml)
    const newLines = stripToLines(newHtml)
    const result: { type: 'same' | 'added' | 'removed'; text: string }[] = []

    const maxLen = Math.max(oldLines.length, newLines.length)
    for (let i = 0; i < maxLen; i++) {
        const oldLine = oldLines[i]
        const newLine = newLines[i]

        if (oldLine === newLine) {
            result.push({ type: 'same', text: oldLine || '' })
        } else {
            if (oldLine !== undefined && !newLines.includes(oldLine)) {
                result.push({ type: 'removed', text: oldLine })
            }
            if (newLine !== undefined && !oldLines.includes(newLine)) {
                result.push({ type: 'added', text: newLine })
            }
            if (oldLine !== undefined && newLines.includes(oldLine)) {
                result.push({ type: 'same', text: oldLine })
            }
        }
    }

    return result
}

/** Strip inline color/background styles from HTML so dark mode works */
function sanitizeHtml(html: string): string {
    return html
        .replace(/\s*color\s*:\s*[^;"']+;?/gi, '')
        .replace(/\s*background-color\s*:\s*[^;"']+;?/gi, '')
        .replace(/\s*background\s*:\s*[^;"']+;?/gi, '')
        .replace(/style\s*=\s*""\s*/gi, '')  // Remove empty style attributes
        .replace(/style\s*=\s*''\s*/gi, '')
}

/** Split HTML into paragraphs/blocks for formatted diff */
function htmlToBlocks(html: string): string[] {
    // Split on block-level tags to get meaningful chunks
    return sanitizeHtml(html)
        .replace(/<\/(p|h[1-6]|li|blockquote|div|pre|table|tr|ul|ol)>/gi, '</$1>§SPLIT§')
        .split('§SPLIT§')
        .map(b => b.trim())
        .filter(b => b.length > 0)
}

/** Split raw HTML (unsanitized) into blocks — preserves original inline styles */
function htmlToBlocksRaw(html: string): string[] {
    return html
        .replace(/<\/(p|h[1-6]|li|blockquote|div|pre|table|tr|ul|ol)>/gi, '</$1>§SPLIT§')
        .split('§SPLIT§')
        .map(b => b.trim())
        .filter(b => b.length > 0)
}

/** Strip a single HTML block to plain text for comparison */
function blockToText(html: string): string {
    const tpl = document.createElement('template')
    tpl.innerHTML = html
    return (tpl.content.textContent || '').trim()
}

/** Align two block arrays using LCS to produce paired rows */
type AlignedPair = {
    left: string | null
    right: string | null
    status: 'same' | 'changed' | 'added' | 'removed'
}

function alignBlocks(leftBlocks: string[], rightBlocks: string[]): AlignedPair[] {
    const leftTexts = leftBlocks.map(blockToText)
    const rightTexts = rightBlocks.map(blockToText)
    const m = leftTexts.length
    const n = rightTexts.length

    // Build LCS table
    const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0))
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            if (leftTexts[i - 1] === rightTexts[j - 1]) {
                dp[i][j] = dp[i - 1][j - 1] + 1
            } else {
                dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1])
            }
        }
    }

    // Backtrack to produce aligned pairs
    const pairs: AlignedPair[] = []
    let i = m, j = n
    while (i > 0 || j > 0) {
        if (i > 0 && j > 0 && leftTexts[i - 1] === rightTexts[j - 1]) {
            // Same text — check if HTML differs (formatting change)
            const htmlSame = leftBlocks[i - 1] === rightBlocks[j - 1]
            pairs.unshift({
                left: leftBlocks[i - 1],
                right: rightBlocks[j - 1],
                status: htmlSame ? 'same' : 'changed',
            })
            i--; j--
        } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
            pairs.unshift({ left: null, right: rightBlocks[j - 1], status: 'removed' })
            j--
        } else {
            pairs.unshift({ left: leftBlocks[i - 1], right: null, status: 'added' })
            i--
        }
    }

    return pairs
}

function formatDate(isoString: string): string {
    const date = new Date(isoString)
    const now = new Date()
    const diff = now.getTime() - date.getTime()
    const minutes = Math.floor(diff / 60000)
    const hours = Math.floor(diff / 3600000)
    const days = Math.floor(diff / 86400000)

    if (minutes < 1) return 'Just now'
    if (minutes < 60) return `${minutes}m ago`
    if (hours < 24) return `${hours}h ago`
    if (days < 7) return `${days}d ago`
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function SnapshotHistoryPanel({ documentId, currentContent, onRestore }: SnapshotHistoryPanelProps) {
    const { t } = useTranslation()
    const { deleteSnapshot, deleteAutoSnapshots, deleteAllSnapshots, renameSnapshot, createSnapshot } = useSnapshotStore()
    const snapshotsMap = useSnapshotStore(state => state.snapshots)

    const [filter, setFilter] = useState<FilterMode>('all')
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editingLabel, setEditingLabel] = useState('')
    const [expandedId, setExpandedId] = useState<string | null>(null)
    const [restoreConfirm, setRestoreConfirm] = useState<string | null>(null)

    // Compare modal state
    const [compareOpen, setCompareOpen] = useState(false)
    const [compareLeft, setCompareLeft] = useState<string>('current')    // 'current' or a snapshot id
    const [compareRight, setCompareRight] = useState<string | null>(null) // snapshot id
    const [showFormatted, setShowFormatted] = useState(true)
    const [cherryPickApplied, setCherryPickApplied] = useState<Set<number>>(new Set())

    const allSnapshots = useMemo(() => {
        if (!documentId) return []
        return (snapshotsMap.get(documentId) || []).slice().sort((a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        )
    }, [documentId, snapshotsMap])

    const filteredSnapshots = useMemo(() => {
        if (filter === 'all') return allSnapshots
        return allSnapshots.filter(s => s.type === filter)
    }, [allSnapshots, filter])

    const manualCount = allSnapshots.filter(s => s.type === 'manual').length
    const autoCount = allSnapshots.filter(s => s.type === 'auto').length

    // Start inline rename
    const startRename = (snapshot: Snapshot) => {
        setEditingId(snapshot.id)
        setEditingLabel(snapshot.label || '')
    }

    // Confirm rename
    const confirmRename = () => {
        if (editingId && documentId && editingLabel.trim()) {
            renameSnapshot(documentId, editingId, editingLabel.trim())
        }
        setEditingId(null)
    }

    // Create manual snapshot
    const handleCreateSnapshot = useCallback(() => {
        if (!documentId) return
        const timestamp = new Date().toLocaleTimeString()
        createSnapshot(documentId, `Snapshot ${timestamp}`, currentContent, 'manual', `Manual — ${timestamp}`)
        trackSnapshot('create')
    }, [documentId, currentContent, createSnapshot])

    // Open compare modal with a specific snapshot
    const openCompare = useCallback((snapshotId: string) => {
        setCompareLeft('current')
        setCompareRight(snapshotId)
        setCompareOpen(true)
        setCherryPickApplied(new Set())
    }, [])

    // Get content for a compare side
    const getContent = useCallback((id: string): { label: string; html: string } => {
        if (id === 'current') {
            return { label: '📄 Current Document', html: currentContent }
        }
        const snap = allSnapshots.find(s => s.id === id)
        if (snap) {
            return { label: snap.label || formatDate(snap.createdAt), html: snap.content }
        }
        return { label: 'Unknown', html: '' }
    }, [allSnapshots, currentContent])

    // Compute diff for compare modal
    const compareDiff = useMemo(() => {
        if (!compareOpen || !compareRight) return null
        const left = getContent(compareLeft)
        const right = getContent(compareRight)
        return {
            diff: computeDiff(right.html, left.html),
            leftLabel: left.label,
            rightLabel: right.label,
            leftHtml: left.html,
            rightHtml: right.html,
            leftLines: stripToLines(left.html),
            rightLines: stripToLines(right.html),
        }
    }, [compareOpen, compareLeft, compareRight, getContent])

    // Compute HTML block-level diff for formatted view (LCS-aligned pairs)
    const formattedDiff = useMemo(() => {
        if (!compareOpen || !compareRight || !showFormatted) return null
        const left = getContent(compareLeft)
        const right = getContent(compareRight)
        const leftBlocks = htmlToBlocks(left.html)
        const rightBlocks = htmlToBlocks(right.html)
        const pairs = alignBlocks(leftBlocks, rightBlocks)
        return { pairs, leftRawHtml: left.html, rightRawHtml: right.html }
    }, [compareOpen, compareLeft, compareRight, showFormatted, getContent])

    // Cherry-pick: apply a single block from the right snapshot into the current document
    const handleCherryPick = useCallback((pairIndex: number) => {
        if (!formattedDiff || compareLeft !== 'current') return
        const pair = formattedDiff.pairs[pairIndex]
        if (!pair) return

        // Get raw (unsanitized) blocks of the current document
        const currentRawBlocks = htmlToBlocksRaw(currentContent)
        const snapshotRawBlocks = htmlToBlocksRaw(formattedDiff.rightRawHtml)

        // Map the aligned pair index back to the actual block indices
        let leftIdx = -1
        let rightIdx = -1
        for (let pi = 0; pi <= pairIndex; pi++) {
            const p = formattedDiff.pairs[pi]
            if (p.left !== null) leftIdx++
            if (p.right !== null) rightIdx++
        }

        const newBlocks = [...currentRawBlocks]

        if (pair.status === 'removed') {
            // Block exists only in snapshot → insert it into current doc
            // Insert after the previous left block position
            const insertPos = leftIdx + 1
            if (rightIdx >= 0 && rightIdx < snapshotRawBlocks.length) {
                newBlocks.splice(insertPos, 0, snapshotRawBlocks[rightIdx])
            }
        } else if (pair.status === 'changed') {
            // Block exists in both but differs → replace with snapshot version
            if (leftIdx >= 0 && leftIdx < newBlocks.length && rightIdx >= 0 && rightIdx < snapshotRawBlocks.length) {
                newBlocks[leftIdx] = snapshotRawBlocks[rightIdx]
            }
        } else if (pair.status === 'added') {
            // Block exists only in current → remove it
            if (leftIdx >= 0 && leftIdx < newBlocks.length) {
                newBlocks.splice(leftIdx, 1)
            }
        }

        const newHtml = newBlocks.join('')
        onRestore(newHtml)

        // Mark this pair as applied
        setCherryPickApplied(prev => {
            if (pair.status === 'added') {
                // The block was removed from the current doc, so this row disappears
                // from the recomputed diff: shift later applied indices up instead of
                // marking whatever row slides into this index as applied.
                const next = new Set<number>()
                prev.forEach(idx => next.add(idx > pairIndex ? idx - 1 : idx))
                return next
            }
            const next = new Set(prev)
            next.add(pairIndex)
            return next
        })
    }, [formattedDiff, compareLeft, currentContent, onRestore])

    if (!documentId) {
        return (
            <div className="snapshot-empty">
                <History size={32} />
                <p>{t('snapshotHistory.selectDocument')}</p>
            </div>
        )
    }

    // ─── COMPARE MODAL ────────────────────────────────────────────
    if (compareOpen && compareDiff && compareRight) {
        const rightSnap = allSnapshots.find(s => s.id === compareRight)

        return (
            <div className="snapshot-compare-modal">
                <div className="compare-header">
                    <h3><GitCompare size={16} /> Compare Versions</h3>
                    <button className="compare-close" onClick={() => setCompareOpen(false)}>
                        <X size={16} />
                    </button>
                </div>

                {/* Selectors row */}
                <div className="compare-selectors">
                    <div className="compare-selector">
                        <label>{t('snapshotHistory.left')}</label>
                        <select
                            value={compareLeft}
                            onChange={e => { setCompareLeft(e.target.value); setCherryPickApplied(new Set()) }}
                        >
                            <option value="current">📄 Current Document</option>
                            {allSnapshots.map(s => (
                                <option key={s.id} value={s.id}>
                                    {s.type === 'manual' ? '🏷️' : '⏰'} {s.label || formatDate(s.createdAt)}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div className="compare-vs">vs</div>
                    <div className="compare-selector">
                        <label>{t('snapshotHistory.right')}</label>
                        <select
                            value={compareRight}
                            onChange={e => { setCompareRight(e.target.value); setCherryPickApplied(new Set()) }}
                        >
                            {allSnapshots.map(s => (
                                <option key={s.id} value={s.id}>
                                    {s.type === 'manual' ? '🏷️' : '⏰'} {s.label || formatDate(s.createdAt)}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                {/* Stats */}
                <div className="compare-stats">
                    <span className="diff-stat added">+{compareDiff.diff.filter(d => d.type === 'added').length} added</span>
                    <span className="diff-stat removed">−{compareDiff.diff.filter(d => d.type === 'removed').length} removed</span>
                    <span className="diff-stat same">{compareDiff.diff.filter(d => d.type === 'same').length} unchanged</span>
                </div>

                {/* View mode toggle */}
                <div className="compare-view-toggle">
                    <button
                        className={`view-toggle-btn ${!showFormatted ? 'active' : ''}`}
                        onClick={() => setShowFormatted(false)}
                    >
                        <Code size={14} /> Plain Text
                    </button>
                    <button
                        className={`view-toggle-btn ${showFormatted ? 'active' : ''}`}
                        onClick={() => setShowFormatted(true)}
                    >
                        <Eye size={14} /> Formatted
                    </button>
                </div>

                {/* Dual-column view */}
                <div className="compare-columns">
                    <div className="compare-col">
                        <div className="compare-col-header">{compareDiff.leftLabel}</div>
                        <div className="compare-col-content">
                            {showFormatted && formattedDiff ? (
                                formattedDiff.pairs.map((pair, i) => (
                                    <div
                                        key={i}
                                        className={`compare-block ${pair.status === 'added' ? 'added' :
                                            pair.status === 'changed' ? 'added' : ''
                                            } ${cherryPickApplied.has(i) ? 'applied' : ''}`}
                                    >
                                        {pair.left ? (
                                            <div dangerouslySetInnerHTML={{ __html: safeHtml(pair.left) }} />
                                        ) : (
                                            <div className="compare-block-empty">—</div>
                                        )}
                                    </div>
                                ))
                            ) : (
                                compareDiff.leftLines.map((line, i) => {
                                    const isInRight = compareDiff.rightLines.includes(line)
                                    return (
                                        <div key={i} className={`compare-line ${isInRight ? '' : 'added'}`}>
                                            <span className="compare-line-num">{i + 1}</span>
                                            <span className="compare-line-text">{line || '\u00A0'}</span>
                                        </div>
                                    )
                                })
                            )}
                        </div>
                    </div>

                    <div className="compare-col">
                        <div className="compare-col-header">{compareDiff.rightLabel}</div>
                        <div className="compare-col-content">
                            {showFormatted && formattedDiff ? (
                                formattedDiff.pairs.map((pair, i) => (
                                    <div
                                        key={i}
                                        className={`compare-block compare-block-right ${pair.status === 'removed' ? 'removed' :
                                            pair.status === 'changed' ? 'removed' : ''
                                            } ${cherryPickApplied.has(i) ? 'applied' : ''}`}
                                    >
                                        {pair.right ? (
                                            <div dangerouslySetInnerHTML={{ __html: safeHtml(pair.right) }} />
                                        ) : (
                                            <div className="compare-block-empty">—</div>
                                        )}
                                        {/* Inline cherry-pick overlay */}
                                        {pair.status !== 'same' && compareLeft === 'current' && (
                                            cherryPickApplied.has(i) ? (
                                                <span className="cherry-pick-overlay cherry-applied-overlay" title="Applied">
                                                    <CheckCircle size={14} />
                                                </span>
                                            ) : (
                                                <button
                                                    className="cherry-pick-overlay cherry-pick-inline-btn"
                                                    onClick={() => handleCherryPick(i)}
                                                    title={
                                                        pair.status === 'removed' ? 'Insert this block into current' :
                                                            pair.status === 'added' ? 'Remove this block from current' :
                                                                'Apply this version to current'
                                                    }
                                                >
                                                    <ArrowLeft size={12} />
                                                    <span>{t('snapshotHistory.apply')}</span>
                                                </button>
                                            )
                                        )}
                                    </div>
                                ))
                            ) : (
                                compareDiff.rightLines.map((line, i) => {
                                    const isInLeft = compareDiff.leftLines.includes(line)
                                    return (
                                        <div key={i} className={`compare-line ${isInLeft ? '' : 'removed'}`}>
                                            <span className="compare-line-num">{i + 1}</span>
                                            <span className="compare-line-text">{line || '\u00A0'}</span>
                                        </div>
                                    )
                                })
                            )}
                        </div>
                    </div>
                </div>

                {/* Restore button */}
                {rightSnap && (
                    <div className="compare-actions">
                        <button className="btn-restore" onClick={() => {
                            onRestore(rightSnap.content)
                            trackSnapshot('restore')
                            setCompareOpen(false)
                        }}>
                            <RotateCcw size={14} /> Restore "{rightSnap.label || formatDate(rightSnap.createdAt)}"
                        </button>
                    </div>
                )}
            </div>
        )
    }

    return (
        <div className="snapshot-history">
            {/* Header with filter and create */}
            <div className="snapshot-history-header">
                <h3>{t('snapshotHistory.versionHistory')}</h3>
                <button className="btn-create-snapshot" onClick={handleCreateSnapshot}>
                    + Snapshot
                </button>
            </div>

            {/* Filter pills */}
            <div className="snapshot-filter-pills">
                <button
                    className={`filter-pill ${filter === 'all' ? 'active' : ''}`}
                    onClick={() => setFilter('all')}
                >
                    All ({allSnapshots.length})
                </button>
                <button
                    className={`filter-pill ${filter === 'manual' ? 'active' : ''}`}
                    onClick={() => setFilter('manual')}
                >
                    <Tag size={10} /> Manual ({manualCount})
                </button>
                <button
                    className={`filter-pill ${filter === 'auto' ? 'active' : ''}`}
                    onClick={() => setFilter('auto')}
                >
                    <Clock size={10} /> Auto ({autoCount})
                </button>
            </div>

            {/* Batch actions */}
            {allSnapshots.length > 0 && (
                <div className="snapshot-batch-actions">
                    {autoCount > 0 && (
                        <button
                            className="batch-action-btn"
                            onClick={() => {
                                if (confirm(`Delete all ${autoCount} auto-snapshots for this document?\n\nManual snapshots will be kept.`)) {
                                    deleteAutoSnapshots(documentId!)
                                }
                            }}
                        >
                            <Trash2 size={12} />
                            Delete Auto ({autoCount})
                        </button>
                    )}
                    <button
                        className="batch-action-btn batch-action-danger"
                        onClick={() => {
                            if (confirm(`Delete ALL ${allSnapshots.length} snapshots for this document?\n\nThis cannot be undone.`)) {
                                deleteAllSnapshots(documentId!)
                            }
                        }}
                    >
                        <Trash2 size={12} />
                        Delete All ({allSnapshots.length})
                    </button>
                </div>
            )}

            <p className="section-hint">Snapshots are created automatically as you write (max 30 auto)</p>

            {/* Snapshot list */}
            {filteredSnapshots.length === 0 ? (
                <div className="snapshot-empty">
                    <History size={32} />
                    <p>{t('snapshotHistory.noSnapshots')}</p>
                </div>
            ) : (
                <div className="snapshot-list">
                    {filteredSnapshots.map(snapshot => (
                        <div
                            key={snapshot.id}
                            className={`snapshot-item ${expandedId === snapshot.id ? 'expanded' : ''}`}
                        >
                            <div
                                className="snapshot-item-header"
                                onClick={() => setExpandedId(expandedId === snapshot.id ? null : snapshot.id)}
                            >
                                <div className="snapshot-icon-type">
                                    {snapshot.type === 'manual' ? <Tag size={14} /> : <Clock size={14} />}
                                </div>
                                <div className="snapshot-item-info">
                                    {editingId === snapshot.id ? (
                                        <div className="snapshot-rename-row">
                                            <input
                                                className="snapshot-rename-input"
                                                value={editingLabel}
                                                onChange={e => setEditingLabel(e.target.value)}
                                                onKeyDown={e => {
                                                    if (e.key === 'Enter') confirmRename()
                                                    if (e.key === 'Escape') setEditingId(null)
                                                }}
                                                autoFocus
                                                onClick={e => e.stopPropagation()}
                                            />
                                            <button className="rename-action" onClick={(e) => { e.stopPropagation(); confirmRename() }}>
                                                <Check size={12} />
                                            </button>
                                            <button className="rename-action" onClick={(e) => { e.stopPropagation(); setEditingId(null) }}>
                                                <X size={12} />
                                            </button>
                                        </div>
                                    ) : (
                                        <span className="snapshot-label">{snapshot.label || formatDate(snapshot.createdAt)}</span>
                                    )}
                                    <span className="snapshot-meta">
                                        {snapshot.wordCount.toLocaleString()} words • {formatDate(snapshot.createdAt)}
                                    </span>
                                </div>
                                <div className="snapshot-expand-icon">
                                    {expandedId === snapshot.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                </div>
                            </div>

                            {/* Expanded actions */}
                            {expandedId === snapshot.id && (
                                <div className="snapshot-item-actions">
                                    <button onClick={() => openCompare(snapshot.id)} title={t('snapshotHistory.compareSideBySide')}>
                                        <GitCompare size={13} /> Compare
                                    </button>
                                    <button onClick={() => startRename(snapshot)} title={t('snapshotHistory.renameSnapshot')}>
                                        <Edit3 size={13} /> Rename
                                    </button>
                                    {restoreConfirm === snapshot.id ? (
                                        <div className="restore-confirm-row">
                                            <span>Restore?</span>
                                            <button className="confirm-yes" onClick={() => {
                                                onRestore(snapshot.content)
                                                trackSnapshot('restore')
                                                setRestoreConfirm(null)
                                            }}>{t('snapshotHistory.yes')}</button>
                                            <button className="confirm-no" onClick={() => setRestoreConfirm(null)}>No</button>
                                        </div>
                                    ) : (
                                        <button onClick={() => setRestoreConfirm(snapshot.id)}>
                                            <RotateCcw size={13} /> Restore
                                        </button>
                                    )}
                                    <button className="danger" onClick={() => deleteSnapshot(documentId, snapshot.id)}>
                                        <Trash2 size={13} /> Delete
                                    </button>
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    )
}
