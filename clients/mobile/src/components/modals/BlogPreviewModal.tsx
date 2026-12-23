/**
 * Blog Preview Modal
 * Preview content with Medium-like styling and copy optimized HTML for blog platforms.
 */

import { useState, useEffect, useCallback, useMemo } from 'react'
import DOMPurify from 'dompurify'
import { createPortal } from 'react-dom'
import { X, Eye, Clipboard, FileText, Loader2, Clock, Type } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { type BinderNode, type Document as EditorDocument } from '../../stores/editor'
import { collectDocumentIds } from '../../services/compileUtils'
import {
    prepareBlogHtml,
    prepareBlogHtmlFromDocs,
    copyBlogHtml,
    copyBlogMarkdown,
    estimateReadingTime,
    getWordCount
} from '../../services/blogClipboard'
import { showToast } from '../ui/Toast'
import './BlogPreviewModal.css'

interface BlogPreviewModalProps {
    isOpen: boolean
    onClose: () => void
    /** Single document mode */
    documentId?: string
    /** Folder compilation mode */
    folder?: BinderNode
    documents: Map<string, EditorDocument>
    title?: string
}

export function BlogPreviewModal({
    isOpen,
    onClose,
    documentId,
    folder,
    documents,
    title
}: BlogPreviewModalProps) {
    const { t } = useTranslation()
    const [cleanHtml, setCleanHtml] = useState<string>('')
    const [isLoading, setIsLoading] = useState(true)
    const [wordCount, setWordCount] = useState(0)
    const [readingTime, setReadingTime] = useState(0)

    const generatePreview = useCallback(async () => {
        setIsLoading(true)
        try {
            let html = ''

            if (documentId) {
                // Single document mode
                const doc = documents.get(documentId)
                if (doc) {
                    html = await prepareBlogHtml(doc.content, title || doc.title)
                }
            } else if (folder) {
                // Folder compilation mode
                const docIds = collectDocumentIds(folder)
                const docs: Array<{ title: string; content: string }> = []
                for (const id of docIds) {
                    const doc = documents.get(id)
                    if (doc && doc.content) {
                        docs.push({ title: doc.title, content: doc.content })
                    }
                }
                html = await prepareBlogHtmlFromDocs(
                    docs,
                    title || folder.name || folder.title
                )
            }

            setCleanHtml(html)
            setWordCount(getWordCount(html))
            setReadingTime(estimateReadingTime(html))
        } catch (err) {
            console.error('[BlogPreview] Failed to generate preview:', err)
            showToast('Failed to generate preview', 'error')
        } finally {
            setIsLoading(false)
        }
    }, [documentId, folder, documents, title])

    useEffect(() => {
        if (isOpen) {
            generatePreview()
        }
    }, [isOpen, generatePreview])

    // Document HTML can come from imported files — never inject it unsanitized
    const safeHtml = useMemo(() => DOMPurify.sanitize(cleanHtml, {
        ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|blob|rayuela-img):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i
    }), [cleanHtml])

    const handleCopyHtml = async () => {
        try {
            await copyBlogHtml(cleanHtml)
            showToast(t('blog.copied', '📋 Copied! Paste into Medium, WordPress, or any blog'), 'success')
        } catch (err) {
            console.error('[BlogPreview] Copy failed:', err)
            showToast('Failed to copy', 'error')
        }
    }

    const handleCopyMarkdown = async () => {
        try {
            // Get raw HTML (without the title we prepended)
            const rawHtml = documentId
                ? documents.get(documentId)?.content || ''
                : cleanHtml
            await copyBlogMarkdown(rawHtml)
            showToast(t('blog.copiedMd', '📄 Markdown copied to clipboard'), 'success')
        } catch (err) {
            console.error('[BlogPreview] Markdown copy failed:', err)
            showToast('Failed to copy', 'error')
        }
    }

    if (!isOpen) return null

    const modal = (
        <div className="modal-overlay blog-preview-overlay" onClick={onClose}>
            <div
                className="blog-preview-modal"
                onClick={e => e.stopPropagation()}
            >
                {/* Header */}
                <div className="blog-preview-header">
                    <div className="blog-preview-title">
                        <Eye size={18} />
                        <span>{t('blog.title', 'Blog Preview')}</span>
                        <span className="badge">BETA</span>
                    </div>
                    <button className="close-btn" onClick={onClose}>
                        <X size={20} />
                    </button>
                </div>

                {/* Stats */}
                {!isLoading && (
                    <div className="blog-preview-stats">
                        <span><Type size={14} /> {wordCount.toLocaleString()} {t('blog.words', 'words')}</span>
                        <span><Clock size={14} /> {readingTime} min {t('blog.readingTime', 'read')}</span>
                        {folder && (
                            <span><FileText size={14} /> {collectDocumentIds(folder).length} {t('blog.documents', 'docs')}</span>
                        )}
                    </div>
                )}

                {/* Preview */}
                <div className="blog-preview-body">
                    {isLoading ? (
                        <div className="blog-preview-loading">
                            <Loader2 size={28} className="spin" />
                            <span>{t('blog.generating', 'Generating preview...')}</span>
                        </div>
                    ) : (
                        <div
                            className="blog-preview-content"
                            dangerouslySetInnerHTML={{ __html: safeHtml }}
                        />
                    )}
                </div>

                {/* Footer */}
                <div className="blog-preview-footer">
                    <span className="footer-hint">
                        {t('blog.hint', 'Paste into Medium, WordPress, Ghost, Substack...')}
                    </span>
                    <div className="footer-actions">
                        <button
                            className="copy-md-btn"
                            onClick={handleCopyMarkdown}
                            disabled={isLoading}
                        >
                            <FileText size={15} />
                            {t('blog.copyMarkdown', 'Copy Markdown')}
                        </button>
                        <button
                            className="copy-html-btn"
                            onClick={handleCopyHtml}
                            disabled={isLoading}
                        >
                            <Clipboard size={15} />
                            {t('blog.copyHtml', 'Copy for Blog')}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    )

    return createPortal(modal, document.body)
}

export default BlogPreviewModal
