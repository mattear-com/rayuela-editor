import { useState } from 'react'
import { X, FileText, MessageSquare, Link2, BookOpen, Sparkles, Loader2, Tag, Calendar, Palette, FileCheck, Image as ImageIcon, RotateCcw } from 'lucide-react'
import { useEditorStore } from '../../stores/editor'
import { registerImage } from '../../utils/imageRegistry'
import { ThumbnailViewerModal } from '../modals/ThumbnailViewerModal'
import { FloatingImageOverlay } from '../ui/FloatingImageOverlay'
import { useProfileStore } from '../../stores/profile'
import { sendChat } from '../../services/ollama'
import { useTranslation } from 'react-i18next'
import { showToast } from '../ui/Toast'
import DOMPurify from 'dompurify'
import './DocumentInfoPanel.css'

// Document HTML can come from imported files (.ray / Scrivener) — sanitize before
// injecting it raw so things like <img onerror=…> can't run script in the app.
const SAFE_URI = /^(?:(?:https?|mailto|tel|blob|rayuela-img):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i
const safeHtml = (html: string) => DOMPurify.sanitize(html, { ALLOWED_URI_REGEXP: SAFE_URI })

interface DocumentInfoPanelProps {
    documentId: string
    onClose?: () => void
    inline?: boolean
}

const DOCUMENT_STATUSES = [
    { value: 'None', label: 'None', color: 'transparent' },
    { value: 'To Do', label: 'To Do', color: '#ef4444' },
    { value: 'In Progress', label: 'In Progress', color: '#f59e0b' },
    { value: 'First Draft', label: 'First Draft', color: '#3b82f6' },
    { value: 'Revised Draft', label: 'Revised Draft', color: '#8b5cf6' },
    { value: 'Final Draft', label: 'Final Draft', color: '#10b981' },
    { value: 'Done', label: 'Done', color: '#22c55e' },
]

const CARD_COLORS = [
    { value: '', label: 'None', color: 'transparent' },
    { value: '#ef4444', label: 'Red', color: '#ef4444' },
    { value: '#f97316', label: 'Orange', color: '#f97316' },
    { value: '#eab308', label: 'Yellow', color: '#eab308' },
    { value: '#22c55e', label: 'Green', color: '#22c55e' },
    { value: '#06b6d4', label: 'Cyan', color: '#06b6d4' },
    { value: '#3b82f6', label: 'Blue', color: '#3b82f6' },
    { value: '#8b5cf6', label: 'Purple', color: '#8b5cf6' },
    { value: '#ec4899', label: 'Pink', color: '#ec4899' },
    { value: '#78716c', label: 'Gray', color: '#78716c' },
]

export function DocumentInfoPanel({ documentId, onClose, inline }: DocumentInfoPanelProps) {
    const { t } = useTranslation()
    const { documents, updateDocumentSynopsis, updateDocumentStatus, updateDocumentCardColor, updateDocumentIncludeInCompile, updateNodeBackground, updateNodeThumbnail, renameDocument, projects, currentProjectId } = useEditorStore()
    const { ollamaUrl, model, systemPrompt, apiKey } = useProfileStore()
    const aiReady = useProfileStore(s => s.aiEnabled)

    const [isGenerating, setIsGenerating] = useState(false)
    const [thumbModal, setThumbModal] = useState<{ nodeId: string; data: string; title: string } | null>(null)
    const [floatingImg, setFloatingImg] = useState<{ data: string; hotspots: any[]; nodeId: string } | null>(null)

    const doc = documents.get(documentId)

    if (!doc) {
        return null
    }

    const hasRelatedDocs = doc.relatedDocuments && doc.relatedDocuments.length > 0
    const hasComments = doc.comments && doc.comments.length > 0
    const hasNotes = !!doc.notes
    const hasMeta = !!doc.scrivenerMeta

    // Get plain text from HTML content
    const getPlainText = (html: string) => {
        // <template> content is inert: no image fetches, no inline handlers run
        const tpl = document.createElement('template')
        tpl.innerHTML = html
        return tpl.content.textContent || ''
    }

    // Format date for display
    const formatDate = (dateStr: string) => {
        const d = new Date(dateStr)
        return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    }

    // AI synopsis generation
    const handleGenerateSynopsis = async () => {
        if (!doc || isGenerating) return

        const plainText = getPlainText(doc.content)
        if (!plainText.trim()) {
            showToast('Document is empty — write some content first.', 'info')
            return
        }

        setIsGenerating(true)
        try {
            const prompt = `Write a brief synopsis (2-3 sentences max) for this document titled "${doc.title}". The synopsis should capture the essence of the content. Write it in the same language as the content. Only return the synopsis text, no introduction or explanation.\n\nContent:\n${plainText.substring(0, 3000)}`

            const result = await sendChat(
                [{ role: 'user', content: prompt }],
                { baseUrl: ollamaUrl, model, systemPrompt, apiKey }
            )

            updateDocumentSynopsis(documentId, result.trim())
            showToast('Synopsis generated!', 'success')
        } catch (error) {
            showToast('Failed to generate synopsis. Check your AI settings.', 'error')
        } finally {
            setIsGenerating(false)
        }
    }

    const currentStatus = doc.status || 'None'
    const currentStatusColor = DOCUMENT_STATUSES.find(s => s.value === currentStatus)?.color || 'transparent'

    return (
        <div className={`doc-info-panel ${inline ? 'doc-info-inline' : ''}`}>
            {!inline && (
                <div className="doc-info-header">
                    <h3><FileText size={18} /> {t('docInfo.title', 'Document Info')}</h3>
                    {onClose && (
                        <button className="close-btn" onClick={onClose}>
                            <X size={18} />
                        </button>
                    )}
                </div>
            )}

            <div className="doc-info-content">
                {/* Document Name */}
                <section className="info-section">
                    <h4><FileText size={14} /> Document Name</h4>
                    <input
                        type="text"
                        className="doc-name-input"
                        value={doc.title || ''}
                        onChange={(e) => {
                            if (currentProjectId) {
                                renameDocument(currentProjectId, documentId, e.target.value)
                            }
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                        }}
                        placeholder="Document name..."
                        style={{
                            width: '100%',
                            padding: '8px 12px',
                            background: 'var(--color-bg-card)',
                            border: '1px solid var(--color-border)',
                            borderRadius: '6px',
                            color: 'var(--color-text)',
                            fontSize: '14px',
                            fontWeight: 500,
                        }}
                    />
                </section>

                {/* Status */}
                <section className="info-section">
                    <h4><Tag size={14} /> Status</h4>
                    <div className="status-selector">
                        <span
                            className="status-dot"
                            style={{
                                background: currentStatusColor,
                                boxShadow: currentStatusColor !== 'transparent' ? `0 0 6px ${currentStatusColor}` : 'none'
                            }}
                        />
                        <select
                            className="status-select"
                            value={currentStatus}
                            onChange={(e) => updateDocumentStatus(documentId, e.target.value)}
                        >
                            {DOCUMENT_STATUSES.map(s => (
                                <option key={s.value} value={s.value}>{s.label}</option>
                            ))}
                        </select>
                    </div>
                </section>

                {/* Card Color */}
                <section className="info-section">
                    <h4><Palette size={14} /> Card Color</h4>
                    <div className="color-picker-row">
                        {CARD_COLORS.map(c => (
                            <button
                                key={c.value}
                                className={`color-swatch ${(doc.cardColor || '') === c.value ? 'selected' : ''}`}
                                style={{
                                    background: c.color === 'transparent' ? 'var(--color-bg-card)' : c.color,
                                    border: c.color === 'transparent' ? '2px dashed var(--color-border)' : '2px solid transparent',
                                }}
                                onClick={() => updateDocumentCardColor(documentId, c.value || undefined)}
                                title={c.label}
                            />
                        ))}
                    </div>
                </section>

                {/* Per-Document Background */}
                <section className="info-section">
                    <h4><ImageIcon size={14} /> Background</h4>
                    {(() => {
                        // Find current node in binder to read its bg overrides
                        const project = projects.find(p => p.id === currentProjectId)
                        const findNode = (node: any, id: string): any => {
                            if (node.id === id || node.documentId === id) return node
                            if (node.children) {
                                for (const c of node.children) {
                                    const found = findNode(c, id)
                                    if (found) return found
                                }
                            }
                            return null
                        }
                        const binderNode = project ? findNode(project.binder, documentId) : null
                        const nodeBgType = binderNode?.bgType || 'default'
                        const nodeBgColor = binderNode?.bgColor || '#2d1b69'
                        const nodeBgImage = binderNode?.bgImage || ''
                        const nodeBgOpacity = binderNode?.bgOpacity !== undefined ? binderNode.bgOpacity : 1.0

                        const BG_COLORS = [
                            '#2d1b69', '#1a1a2e', '#0f3460', '#16213e',
                            '#1b2838', '#2d3436', '#4a0e0e', '#1a3c34',
                            '#fdf6e3', '#f5f0e1', '#ffffff', '#e8e0d0',
                        ]

                        const updateBg = (updates: { bgType?: 'default' | 'color' | 'image'; bgColor?: string; bgImage?: string; bgOpacity?: number }) => {
                            if (!currentProjectId) return
                            updateNodeBackground(currentProjectId, documentId, {
                                bgType: updates.bgType ?? nodeBgType as any,
                                bgColor: updates.bgColor ?? nodeBgColor,
                                bgImage: updates.bgImage ?? nodeBgImage,
                                bgOpacity: updates.bgOpacity ?? nodeBgOpacity,
                            })
                        }

                        return (
                            <div className="bg-settings">
                                {/* Type toggle */}
                                <div className="bg-type-row">
                                    {[
                                        { value: 'default' as const, label: 'Inherit' },
                                        { value: 'color' as const, label: 'Color' },
                                        { value: 'image' as const, label: 'Image' },
                                    ].map(opt => (
                                        <button
                                            key={opt.value}
                                            className={`bg-type-btn ${nodeBgType === opt.value ? 'active' : ''}`}
                                            onClick={() => updateBg({ bgType: opt.value })}
                                        >
                                            {opt.label}
                                        </button>
                                    ))}
                                </div>

                                {/* Color picker */}
                                {nodeBgType === 'color' && (
                                    <div className="bg-color-section">
                                        <div className="color-picker-row">
                                            {BG_COLORS.map(color => (
                                                <button
                                                    key={color}
                                                    className={`color-swatch ${nodeBgColor === color ? 'selected' : ''}`}
                                                    style={{
                                                        background: color,
                                                        border: nodeBgColor === color ? '3px solid var(--color-primary)' : '2px solid var(--color-border)',
                                                    }}
                                                    onClick={() => updateBg({ bgColor: color })}
                                                />
                                            ))}
                                        </div>
                                        <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 6 }}>
                                            <input
                                                type="color"
                                                value={nodeBgColor}
                                                onChange={(e) => updateBg({ bgColor: e.target.value })}
                                                style={{ width: 28, height: 28, border: 'none', cursor: 'pointer' }}
                                            />
                                            <input
                                                type="text"
                                                value={nodeBgColor}
                                                onChange={(e) => updateBg({ bgColor: e.target.value })}
                                                style={{ flex: 1, fontSize: 12, padding: '4px 6px', background: 'var(--color-bg)', border: '1px solid var(--color-border)', borderRadius: 4, color: 'var(--color-text)' }}
                                            />
                                        </div>
                                    </div>
                                )}

                                {/* Image upload */}
                                {nodeBgType === 'image' && (
                                    <div className="bg-image-section">
                                        <input
                                            type="file"
                                            accept="image/*"
                                            onChange={(e) => {
                                                const file = e.target.files?.[0]
                                                if (file) {
                                                    const reader = new FileReader()
                                                    reader.onload = () => updateBg({ bgImage: reader.result as string })
                                                    reader.readAsDataURL(file)
                                                }
                                            }}
                                            style={{ fontSize: 12, width: '100%' }}
                                        />
                                        {nodeBgImage && (
                                            <div style={{ marginTop: 6, borderRadius: 6, overflow: 'hidden', maxHeight: 80 }}>
                                                <img src={nodeBgImage} alt="bg" style={{ width: '100%', objectFit: 'cover', opacity: 0.7 }} />
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Opacity slider */}
                                {nodeBgType !== 'default' && (
                                    <div className="bg-opacity-section" style={{ marginTop: 8 }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                            <span>Opacity</span>
                                            <span>{Math.round(nodeBgOpacity * 100)}%</span>
                                        </div>
                                        <input
                                            type="range"
                                            min={0}
                                            max={1}
                                            step={0.05}
                                            value={nodeBgOpacity}
                                            onChange={(e) => updateBg({ bgOpacity: parseFloat(e.target.value) })}
                                            style={{ width: '100%', accentColor: 'var(--color-primary)' }}
                                        />
                                    </div>
                                )}

                                {/* Reset */}
                                {nodeBgType !== 'default' && (
                                    <button
                                        className="bg-reset-btn"
                                        onClick={() => updateBg({ bgType: 'default', bgColor: undefined, bgImage: undefined, bgOpacity: undefined })}
                                        style={{ marginTop: 6, fontSize: 12, display: 'flex', alignItems: 'center', gap: 4, color: 'var(--color-text-muted)', background: 'none', border: 'none', cursor: 'pointer', padding: '4px 0' }}
                                    >
                                        <RotateCcw size={12} /> Reset (inherit from parent)
                                    </button>
                                )}
                            </div>
                        )
                    })()}
                </section>

                {/* Include in Compile */}
                <section className="info-section">
                    <h4><FileCheck size={14} /> {t('docInfo.includeInCompile', 'Include in Compile')}</h4>
                    <label className="compile-toggle">
                        <input
                            type="checkbox"
                            checked={doc.includeInCompile !== false}
                            onChange={(e) => updateDocumentIncludeInCompile(documentId, e.target.checked)}
                        />
                        <span className="toggle-slider" />
                        <span className="toggle-label">
                            {doc.includeInCompile !== false
                                ? t('docInfo.compileYes', 'Included in PDF / Word / EPUB')
                                : t('docInfo.compileNo', 'Excluded from compilation')}
                        </span>
                    </label>
                </section>

                {/* Thumbnail */}
                <section className="info-section">
                    <h4><ImageIcon size={14} /> Thumbnail</h4>
                    {(() => {
                        const project = projects.find(p => p.id === currentProjectId)
                        const findNodeForThumb = (node: any, id: string): any => {
                            if (node.id === id || node.documentId === id) return node
                            if (node.children) {
                                for (const c of node.children) {
                                    const found = findNodeForThumb(c, id)
                                    if (found) return found
                                }
                            }
                            return null
                        }
                        const thumbNode = project ? findNodeForThumb(project.binder, documentId) : null
                        const currentThumb = thumbNode?.thumbnail || ''

                        const handleThumbFile = (file: File) => {
                            if (file.type.startsWith('image/') && currentProjectId) {
                                const reader = new FileReader()
                                reader.onload = () => updateNodeThumbnail(currentProjectId, documentId, reader.result as string)
                                reader.readAsDataURL(file)
                            }
                        }

                        return (
                            <div
                                onDragOver={(e) => { e.preventDefault(); e.stopPropagation() }}
                                onDrop={(e) => {
                                    e.preventDefault(); e.stopPropagation()
                                    const file = e.dataTransfer.files?.[0]
                                    if (file) handleThumbFile(file)
                                }}
                                style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}
                            >
                                {currentThumb ? (
                                    <div style={{ position: 'relative' }}>
                                        <img
                                            src={currentThumb}
                                            alt="thumbnail"
                                            onClick={() => currentProjectId && setThumbModal({ nodeId: thumbNode.id, data: currentThumb, title: doc?.title || 'Untitled' })}
                                            style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--color-border)', cursor: 'pointer' }}
                                            title="Click to open thumbnail viewer"
                                        />
                                        <button
                                            onClick={() => currentProjectId && updateNodeThumbnail(currentProjectId, documentId, undefined)}
                                            style={{ position: 'absolute', top: -6, right: -6, width: 18, height: 18, borderRadius: '50%', background: '#ef4444', border: 'none', color: '#fff', fontSize: 11, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 }}
                                            title="Remove thumbnail"
                                        >×</button>
                                    </div>
                                ) : (
                                    <div
                                        style={{ width: 64, height: 64, borderRadius: 6, border: '2px dashed var(--color-border)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, color: 'var(--color-text-muted)', textAlign: 'center', cursor: 'pointer', position: 'relative' }}
                                        onClick={() => {
                                            const inp = window.document.createElement('input')
                                            inp.type = 'file'
                                            inp.accept = 'image/*'
                                            inp.onchange = () => { if (inp.files?.[0]) handleThumbFile(inp.files[0]) }
                                            inp.click()
                                        }}
                                    >
                                        Drop or click
                                    </div>
                                )}
                            </div>
                        )
                    })()}
                </section>

                {/* Synopsis — always visible, editable */}
                <section className="info-section">
                    <h4>
                        <BookOpen size={14} /> {t('docInfo.synopsis', 'Synopsis')}
                        {aiReady && (
                            <button
                                className="ai-synopsis-btn"
                                onClick={handleGenerateSynopsis}
                                disabled={isGenerating}
                                title="Generate synopsis with AI"
                            >
                                {isGenerating ? <Loader2 size={14} className="spinning" /> : <Sparkles size={14} />}
                            </button>
                        )}
                    </h4>
                    <textarea
                        className="synopsis-textarea"
                        value={doc.synopsis || ''}
                        onChange={(e) => updateDocumentSynopsis(documentId, e.target.value)}
                        placeholder={t('docInfo.synopsisPlaceholder', 'Write a short synopsis for this document...')}
                        rows={3}
                    />
                </section>

                {/* Dates */}
                <section className="info-section">
                    <h4><Calendar size={14} /> Dates</h4>
                    <div className="dates-info">
                        <div className="date-row">
                            <span className="date-label">Created</span>
                            <span className="date-value">{formatDate(doc.createdAt)}</span>
                        </div>
                        <div className="date-row">
                            <span className="date-label">Modified</span>
                            <span className="date-value">{formatDate(doc.updatedAt)}</span>
                        </div>
                    </div>
                </section>

                {/* Notes */}
                {hasNotes && (
                    <section className="info-section">
                        <h4><FileText size={14} /> {t('docInfo.notes', 'Notes')}</h4>
                        <div
                            className="notes-content"
                            dangerouslySetInnerHTML={{ __html: safeHtml(doc.notes || '') }}
                        />
                    </section>
                )}

                {/* Comments */}
                {hasComments && (
                    <section className="info-section">
                        <h4>
                            <MessageSquare size={14} />
                            {t('docInfo.comments', 'Comments')} ({doc.comments!.length})
                        </h4>
                        <div className="comments-list">
                            {doc.comments!.map(comment => (
                                <div
                                    key={comment.id}
                                    className={`comment-item ${comment.isFootnote ? 'footnote' : ''}`}
                                >
                                    <div className="comment-author">
                                        {comment.author}
                                        {comment.isFootnote && <span className="footnote-badge">Footnote</span>}
                                    </div>
                                    <div
                                        className="comment-content"
                                        dangerouslySetInnerHTML={{ __html: safeHtml(comment.content || '') }}
                                    />
                                </div>
                            ))}
                        </div>
                    </section>
                )}

                {/* Related Documents */}
                {hasRelatedDocs && (
                    <section className="info-section">
                        <h4>
                            <Link2 size={14} />
                            {t('docInfo.related', 'Related Documents')} ({doc.relatedDocuments!.length})
                        </h4>
                        <ul className="related-docs-list">
                            {doc.relatedDocuments!.map(relatedId => {
                                const relDoc = documents.get(relatedId)
                                return (
                                    <li key={relatedId}>
                                        <FileText size={12} />
                                        {relDoc?.title || 'Unknown document'}
                                    </li>
                                )
                            })}
                        </ul>
                    </section>
                )}

                {/* Scrivener Metadata */}
                {hasMeta && (
                    <section className="info-section">
                        <h4>{t('docInfo.metadata', 'Metadata')}</h4>
                        <dl className="metadata-list">
                            {doc.scrivenerMeta?.sectionType && (
                                <>
                                    <dt>{t('docInfo.sectionType', 'Section Type')}</dt>
                                    <dd>{doc.scrivenerMeta.sectionType}</dd>
                                </>
                            )}
                            {doc.scrivenerMeta?.labelId && (
                                <>
                                    <dt>{t('docInfo.label', 'Label')}</dt>
                                    <dd>{doc.scrivenerMeta.labelId}</dd>
                                </>
                            )}
                            {doc.scrivenerMeta?.statusId && (
                                <>
                                    <dt>{t('docInfo.status', 'Status')}</dt>
                                    <dd>{doc.scrivenerMeta.statusId}</dd>
                                </>
                            )}
                            {doc.scrivenerMeta?.includeInCompile !== undefined && (
                                <>
                                    <dt>{t('docInfo.compile', 'Include in Compile')}</dt>
                                    <dd>{doc.scrivenerMeta.includeInCompile ? '✅ Yes' : '❌ No'}</dd>
                                </>
                            )}
                        </dl>
                    </section>
                )}
            </div>

            {/* Thumbnail Viewer Modal */}
            {thumbModal && currentProjectId && (
                <ThumbnailViewerModal
                    isOpen={true}
                    onClose={() => setThumbModal(null)}
                    thumbnailData={thumbModal.data}
                    nodeId={thumbModal.nodeId}
                    projectId={currentProjectId}
                    documentTitle={thumbModal.title}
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
                />
            )}
        </div>
    )
}
