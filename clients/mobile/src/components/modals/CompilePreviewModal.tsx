/**
 * Compile Preview Modal
 * Preview PDF/Word export with configurable options before exporting
 */

import { useState, useMemo } from 'react'
import { isTrashFolder } from '../../services/compileUtils'
import { createPortal } from 'react-dom'
import { X, Download, Settings2, Eye, FileOutput } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { type BinderNode, type Document as EditorDocument } from '../../stores/editor'
import { type CompileOptions, compileToPDF, compileToWord, compileToRTF } from '../../services/compile'
import { showToast } from '../ui/Toast'
import { trackExport } from '../../services/telemetry'
import './CompilePreviewModal.css'

interface CompilePreviewModalProps {
    isOpen: boolean
    onClose: () => void
    folder: BinderNode
    documents: Map<string, EditorDocument>
    projectMetadata?: {
        title?: string
        author?: string
    }
}

type ExportFormat = 'pdf' | 'word' | 'rtf'
type PageSize = 'a4' | 'letter' | 'a5'
type SectionOrnament = 'none' | 'fleuron' | 'asterisk' | 'dinkus' | 'line'

export function CompilePreviewModal({
    isOpen,
    onClose,
    folder,
    documents,
    projectMetadata
}: CompilePreviewModalProps) {
    const { t } = useTranslation()
    const [isExporting, setIsExporting] = useState(false)
    const [showSettings, setShowSettings] = useState(true)

    // Export options state
    const [format, setFormat] = useState<ExportFormat>('pdf')
    const [pageSize, setPageSize] = useState<PageSize>('a4')
    const [includeTitle, setIncludeTitle] = useState(true)
    const [pageNumbers, setPageNumbers] = useState(true)
    const [generateToc, setGenerateToc] = useState(true)
    const [chapterBreak, setChapterBreak] = useState(true)
    const [includeDocTitles, setIncludeDocTitles] = useState(false)
    const [sectionOrnament, setSectionOrnament] = useState<SectionOrnament>('fleuron')
    const [marginTop] = useState(25)
    const [marginBottom] = useState(25)
    const [marginLeft] = useState(25)
    const [marginRight] = useState(20)
    const [fontSize, setFontSize] = useState(12)
    const [lineHeight] = useState(7)

    if (!isOpen) return null

    // Collect document IDs from folder
    // Same selection the compilers make: no trash, no image nodes, no excluded documents
    const collectDocIds = (node: BinderNode): string[] => {
        const ids: string[] = []
        if (node.type === 'image') return ids
        // FileGroup-unified: check documentId first, fallback to node.id for leaf nodes
        if (node.documentId) {
            ids.push(node.documentId)
        } else if (!node.children || node.children.length === 0) {
            ids.push(node.id)
        }
        if (node.children) {
            for (const child of node.children) {
                if (isTrashFolder(child)) continue
                ids.push(...collectDocIds(child))
            }
        }
        return ids
    }

    const docIds = collectDocIds(folder).filter(id => documents.get(id)?.includeInCompile !== false)
    const docCount = docIds.length

    // Generate preview content
    const previewContent = useMemo(() => {
        const content: Array<{ title: string; excerpt: string }> = []
        for (const docId of docIds.slice(0, 5)) { // Show first 5 docs
            const doc = documents.get(docId)
            if (doc) {
                // Get first 200 chars of text
                const textContent = doc.content.replace(/<[^>]+>/g, ' ').trim()
                content.push({
                    title: doc.title,
                    excerpt: textContent.slice(0, 200) + (textContent.length > 200 ? '...' : '')
                })
            }
        }
        return content
    }, [docIds, documents])

    const buildOptions = (): CompileOptions => ({
        title: projectMetadata?.title || folder.name || 'Compiled Document',
        includeTitle,
        pageNumbers,
        metadata: projectMetadata as any,
        pageSize,
        margins: { top: marginTop, bottom: marginBottom, left: marginLeft, right: marginRight, gutter: 5 },
        headerTemplate: projectMetadata?.author ? '{author}' : undefined,
        footerTemplate: pageNumbers ? 'Page {pageNumber}' : undefined,
        headerStartPage: 2,
        generateToc,
        tocDepth: 2,
        firstParagraphDropCap: false,
        dropCaps: 'none',
        sectionOrnament,
        chapterBreak,
        includeDocTitles,
        lineHeight,
        fontSize
    })

    const handleExport = async () => {
        setIsExporting(true)
        try {
            const options = buildOptions()
            if (format === 'pdf') {
                await compileToPDF(folder, documents, options)
            } else if (format === 'rtf') {
                await compileToRTF(folder, documents, options)
            } else {
                await compileToWord(folder, documents, options)
            }
            showToast(`📄 ${format.toUpperCase()} exported successfully`, 'success')
            trackExport(format)
            onClose()
        } catch (err: any) {
            console.error('Export failed:', err)
            const msg = err?.message || 'Unknown error'
            showToast(`❌ Export failed: ${msg}`, 'error')
        } finally {
            setIsExporting(false)
        }
    }

    const modal = (
        <div className="modal-overlay compile-preview-overlay" onClick={onClose}>
            <div
                className="compile-preview-modal"
                onClick={e => e.stopPropagation()}
            >
                {/* Header */}
                <div className="compile-preview-header">
                    <div className="compile-preview-title">
                        <FileOutput size={20} />
                        <span>{t('compile.preview', 'Compile Preview')}</span>
                    </div>
                    <div className="compile-preview-actions">
                        <button
                            className={`settings-toggle ${showSettings ? 'active' : ''}`}
                            onClick={() => setShowSettings(!showSettings)}
                            title={t('compile.toggleSettings', 'Toggle Settings')}
                        >
                            <Settings2 size={18} />
                        </button>
                        <button className="close-btn" onClick={onClose}>
                            <X size={20} />
                        </button>
                    </div>
                </div>

                {/* Main Content */}
                <div className="compile-preview-body">
                    {/* Settings Panel */}
                    {showSettings && (
                        <div className="compile-settings-panel">
                            <h3>{t('compile.settings', 'Export Settings')}</h3>

                            {/* Format */}
                            <div className="setting-group">
                                <label>{t('compile.format', 'Format')}</label>
                                <div className="format-buttons">
                                    <button
                                        className={format === 'pdf' ? 'active' : ''}
                                        onClick={() => setFormat('pdf')}
                                    >
                                        PDF
                                    </button>
                                    <button
                                        className={format === 'word' ? 'active' : ''}
                                        onClick={() => setFormat('word')}
                                    >
                                        Word
                                    </button>
                                    <button
                                        className={format === 'rtf' ? 'active' : ''}
                                        onClick={() => setFormat('rtf')}
                                    >
                                        RTF
                                    </button>
                                </div>
                            </div>

                            {/* Page Size */}
                            <div className="setting-group">
                                <label>{t('compile.pageSize', 'Page Size')}</label>
                                <select
                                    value={pageSize}
                                    onChange={e => setPageSize(e.target.value as PageSize)}
                                >
                                    <option value="a4">A4 (210×297mm)</option>
                                    <option value="letter">Letter (8.5×11in)</option>
                                    <option value="a5">A5 (148×210mm)</option>
                                </select>
                            </div>

                            {/* Options Checkboxes */}
                            <div className="setting-group checkboxes">
                                <label className="checkbox-label">
                                    <input
                                        type="checkbox"
                                        checked={includeTitle}
                                        onChange={e => setIncludeTitle(e.target.checked)}
                                    />
                                    {t('compile.includeTitle', 'Include title page')}
                                </label>
                                <label className="checkbox-label">
                                    <input
                                        type="checkbox"
                                        checked={pageNumbers}
                                        onChange={e => setPageNumbers(e.target.checked)}
                                    />
                                    {t('compile.pageNumbers', 'Show page numbers')}
                                </label>
                                <label className="checkbox-label">
                                    <input
                                        type="checkbox"
                                        checked={generateToc}
                                        onChange={e => setGenerateToc(e.target.checked)}
                                    />
                                    {t('compile.generateToc', 'Generate TOC')}
                                </label>
                                <label className="checkbox-label">
                                    <input
                                        type="checkbox"
                                        checked={chapterBreak}
                                        onChange={e => setChapterBreak(e.target.checked)}
                                    />
                                    {t('compile.chapterBreak', 'Chapter page breaks')}
                                </label>
                                <label className="checkbox-label">
                                    <input
                                        type="checkbox"
                                        checked={includeDocTitles}
                                        onChange={e => setIncludeDocTitles(e.target.checked)}
                                    />
                                    {t('compile.includeDocTitles', 'Include document titles as headings')}
                                </label>
                            </div>

                            {/* Section Ornament */}
                            <div className="setting-group">
                                <label>{t('compile.sectionOrnament', 'Section Ornament')}</label>
                                <select
                                    value={sectionOrnament}
                                    onChange={e => setSectionOrnament(e.target.value as SectionOrnament)}
                                >
                                    <option value="none">None</option>
                                    <option value="fleuron">❧ Fleuron</option>
                                    <option value="asterisk">⁎ ⁎ ⁎ Asterisks</option>
                                    <option value="dinkus">⁂ Dinkus</option>
                                    <option value="line">─── Line</option>
                                </select>
                            </div>

                            {/* Typography */}
                            <div className="setting-group">
                                <label>{t('compile.fontSize', 'Font Size')}: {fontSize}pt</label>
                                <input
                                    type="range"
                                    min="10"
                                    max="16"
                                    value={fontSize}
                                    onChange={e => setFontSize(Number(e.target.value))}
                                />
                            </div>
                        </div>
                    )}

                    {/* Preview Panel */}
                    <div className="compile-preview-panel">
                        <div className="preview-stats">
                            <span><Eye size={14} /> {docCount} documents</span>
                            <span>~{Math.ceil(docCount * 3)} pages estimated</span>
                        </div>

                        {/* Page Preview */}
                        <div className="preview-page-wrapper">
                            <div
                                className={`preview-page page-${pageSize}`}
                                style={{
                                    paddingTop: `${marginTop * 0.5}px`,
                                    paddingBottom: `${marginBottom * 0.5}px`,
                                    paddingLeft: `${marginLeft * 0.5}px`,
                                    paddingRight: `${marginRight * 0.5}px`,
                                    fontSize: `${fontSize * 0.7}px`,
                                    lineHeight: `${lineHeight * 0.25}em`
                                }}
                            >
                                {/* Title Page Preview */}
                                {includeTitle && (
                                    <div className="preview-title-block">
                                        <div className="preview-main-title">
                                            {projectMetadata?.title || folder.name}
                                        </div>
                                        {projectMetadata?.author && (
                                            <>
                                                <div className="preview-by">by</div>
                                                <div className="preview-author">{projectMetadata.author}</div>
                                            </>
                                        )}
                                    </div>
                                )}

                                {/* TOC Preview */}
                                {generateToc && (
                                    <div className="preview-toc">
                                        <div className="preview-toc-title">Table of Contents</div>
                                        {previewContent.slice(0, 4).map((doc, i) => (
                                            <div key={i} className="preview-toc-item">
                                                {doc.title} <span className="preview-toc-dots">............</span> {i + 1}
                                            </div>
                                        ))}
                                    </div>
                                )}

                                {/* Content Preview */}
                                <div className="preview-content">
                                    {previewContent.slice(0, 2).map((doc, i) => (
                                        <div key={i} className="preview-chapter">
                                            <div className="preview-chapter-title">{doc.title}</div>
                                            {sectionOrnament !== 'none' && i > 0 && (
                                                <div className="preview-ornament">
                                                    {sectionOrnament === 'fleuron' ? '❧' :
                                                        sectionOrnament === 'asterisk' ? '⁎ ⁎ ⁎' :
                                                            sectionOrnament === 'dinkus' ? '⁂' : '───'}
                                                </div>
                                            )}
                                            <p className="preview-text">{doc.excerpt}</p>
                                        </div>
                                    ))}
                                </div>

                                {/* Page Number Preview */}
                                {pageNumbers && (
                                    <div className="preview-page-number">1</div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>

                {/* Footer */}
                <div className="compile-preview-footer">
                    <button className="cancel-btn" onClick={onClose}>
                        {t('common.cancel', 'Cancel')}
                    </button>
                    <button
                        className="export-btn"
                        onClick={handleExport}
                        disabled={isExporting}
                    >
                        <Download size={16} />
                        {isExporting
                            ? t('common.exporting', 'Exporting...')
                            : `${t('compile.exportAs', `Export as ${format.toUpperCase()}`)} (BETA)`}
                    </button>
                </div>
            </div>
        </div>
    )

    return createPortal(modal, document.body)
}

export default CompilePreviewModal
