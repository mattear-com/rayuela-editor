/**
 * Screenplay Preview
 * The script laid out in industry format, with its title page, ready to export as
 * Final Draft (.fdx) or to print / save as PDF.
 */

import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Download, Printer, FileText, Contact } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { FDX_ENABLED, parseHtmlToScreenplay, downloadFdx } from '../../services/fdxService'
import {
    printScreenplay,
    renderScreenplayHtml,
    renderTitlePageHtml,
    screenplayStats,
} from '../../services/screenplayRender'
import {
    getScreenplayInfo,
    projectTitlePage,
    setScreenplayInfo,
    type ScreenplayProjectInfo,
} from '../../services/screenplayProject'
import { useEditorStore } from '../../stores/editor'
import { showToast } from '../ui/Toast'
import '../editor/screenplay.css'

interface ScreenplayPreviewProps {
    isOpen: boolean
    onClose: () => void
    html: string
    /** Name of the document or folder being previewed (file name and fallback title) */
    title: string
    author?: string
}

export function ScreenplayPreview({
    isOpen,
    onClose,
    html,
    title,
    author
}: ScreenplayPreviewProps) {
    const { t } = useTranslation()
    const [isExporting, setIsExporting] = useState(false)
    const [showTitlePage, setShowTitlePage] = useState(false)

    const project = useEditorStore(state => state.projects.find(p => p.id === state.currentProjectId))
    const updateProjectMetadata = useEditorStore(state => state.updateProjectMetadata)

    const paragraphs = useMemo(() => (isOpen ? parseHtmlToScreenplay(html) : []), [isOpen, html])
    const stats = useMemo(() => screenplayStats(paragraphs), [paragraphs])
    const bodyHtml = useMemo(() => renderScreenplayHtml(paragraphs), [paragraphs])

    if (!isOpen || !FDX_ENABLED) return null

    const metadata = project?.metadata
    const info = getScreenplayInfo(metadata)
    const titlePage = {
        ...projectTitlePage(metadata, project?.name || title),
        credit: info.credit || t('screenplay.titlePage.creditDefault', 'Written by'),
    }
    if (!titlePage.author && author) titlePage.author = author

    const setInfo = (patch: Partial<ScreenplayProjectInfo>) => {
        if (project) setScreenplayInfo(project.id, { ...info, ...patch })
    }
    const setMeta = (patch: { title?: string; author?: string }) => {
        if (project) updateProjectMetadata(project.id, patch)
    }

    const handleExport = async () => {
        setIsExporting(true)
        try {
            const saved = await downloadFdx(html, title || 'screenplay', titlePage)
            if (saved) showToast(t('screenplay.exported', 'Final Draft file exported'), 'success')
        } catch (err) {
            console.error('[ScreenplayPreview] Export failed:', err)
            showToast(t('screenplay.exportFailed', 'Could not export the .fdx file'), 'error')
        } finally {
            setIsExporting(false)
        }
    }

    const handlePrint = async () => {
        try {
            await printScreenplay(paragraphs, titlePage)
        } catch (err) {
            console.error('[ScreenplayPreview] Print failed:', err)
            showToast(t('screenplay.printFailed', 'Could not open the print dialog'), 'error')
        }
    }

    const modal = (
        <div className="modal-overlay screenplay-preview-overlay" onClick={onClose}>
            <div
                className="screenplay-preview-modal"
                onClick={e => e.stopPropagation()}
            >
                {/* Header */}
                <div className="screenplay-preview-header">
                    <div className="screenplay-preview-title">
                        <FileText size={20} />
                        <span>{t('screenplay.preview', 'Screenplay Preview')}</span>
                    </div>
                    <div className="screenplay-preview-actions">
                        <button
                            className={`sp-preview-link ${showTitlePage ? 'is-active' : ''}`}
                            onClick={() => setShowTitlePage(!showTitlePage)}
                            title={t('screenplay.titlePage.edit', 'Title page')}
                        >
                            <Contact size={16} />
                            {t('screenplay.titlePage.label', 'Title page')}
                        </button>
                        <button
                            className="sp-preview-link"
                            onClick={handlePrint}
                            disabled={paragraphs.length === 0}
                            title={t('screenplay.printHint', 'Print or save as PDF')}
                        >
                            <Printer size={16} />
                            {t('screenplay.print', 'Print / PDF')}
                        </button>
                        <button
                            className="screenplay-export-btn"
                            onClick={handleExport}
                            disabled={isExporting || paragraphs.length === 0}
                        >
                            <Download size={16} />
                            {isExporting
                                ? t('screenplay.exporting', 'Exporting…')
                                : t('screenplay.exportFdx', 'Export .fdx')}
                        </button>
                        <button className="close-btn" onClick={onClose} aria-label={t('common.close', 'Close')}>
                            <X size={20} />
                        </button>
                    </div>
                </div>

                {/* Title page fields (kept in the project) */}
                {showTitlePage && (
                    <div className="sp-titlepage-form">
                        <label>
                            {t('screenplay.titlePage.title', 'Title')}
                            <input
                                value={metadata?.title || ''}
                                placeholder={project?.name || title}
                                onChange={e => setMeta({ title: e.target.value })}
                            />
                        </label>
                        <label>
                            {t('screenplay.titlePage.author', 'Author')}
                            <input
                                value={metadata?.author || ''}
                                onChange={e => setMeta({ author: e.target.value })}
                            />
                        </label>
                        <label>
                            {t('screenplay.titlePage.credit', 'Credit')}
                            <input
                                value={info.credit || ''}
                                placeholder={t('screenplay.titlePage.creditDefault', 'Written by')}
                                onChange={e => setInfo({ credit: e.target.value })}
                            />
                        </label>
                        <label>
                            {t('screenplay.titlePage.draftDate', 'Draft / date')}
                            <input
                                value={info.draftDate || ''}
                                onChange={e => setInfo({ draftDate: e.target.value })}
                            />
                        </label>
                        <label>
                            {t('screenplay.titlePage.source', 'Based on')}
                            <input
                                value={info.source || ''}
                                onChange={e => setInfo({ source: e.target.value })}
                            />
                        </label>
                        <label>
                            {t('screenplay.titlePage.contact', 'Contact')}
                            <textarea
                                rows={2}
                                value={info.contact || ''}
                                onChange={e => setInfo({ contact: e.target.value })}
                            />
                        </label>
                    </div>
                )}

                {/* Stats */}
                <div className="screenplay-stats">
                    <span>{t('screenplay.stats.scenes', '{{count}} scenes', { count: stats.scenes })}</span>
                    <span>{t('screenplay.stats.characters', '{{count}} characters', { count: stats.characters })}</span>
                    <span>{t('screenplay.stats.pages', '~{{count}} pages', { count: stats.pages })}</span>
                </div>

                {/* Screenplay Page */}
                <div className="screenplay-page-wrapper">
                    {paragraphs.length === 0 ? (
                        <p className="import-folder-info">{t('screenplay.empty', 'There is no text to preview yet.')}</p>
                    ) : (
                        <div
                            className="sp-page"
                            // Built by renderScreenplayHtml: every text is escaped there
                            dangerouslySetInnerHTML={{ __html: renderTitlePageHtml(titlePage) + bodyHtml }}
                        />
                    )}
                </div>
            </div>
        </div>
    )

    return createPortal(modal, document.body)
}

export default ScreenplayPreview
