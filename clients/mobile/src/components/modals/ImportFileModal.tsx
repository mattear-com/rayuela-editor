/**
 * Import File Modal
 * Allows importing files from the local filesystem
 */

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Upload, FileText, Files, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
    IMPORT_ENABLED,
    parseFile,
    commentsForHtml,
    openLocalFilePicker,
    SUPPORTED_EXTENSIONS,
    type ParsedFile
} from '../../services/importService'
import type { DocxImportedComment } from '../../services/docxImporter'
import { debugLog } from '../../utils/debug'
import { trackImport } from '../../services/telemetry'


/** What an import can carry besides the text */
export interface ImportExtras {
    /** Comments of the source file (Word), anchored by the text they were attached to */
    comments?: DocxImportedComment[]
    /** Set when one file is imported as several documents (one call per chapter) */
    batch?: { index: number; total: number; sourceTitle: string }
}

interface ImportFileModalProps {
    isOpen: boolean
    onClose: () => void
    onImport: (title: string, html: string, extras?: ImportExtras) => void
    folderName?: string
}

export function ImportFileModal({
    isOpen,
    onClose,
    onImport,
    folderName
}: ImportFileModalProps) {
    const { t } = useTranslation()
    const [isLoading, setIsLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    // A Word file with several chapters waits here until the user chooses how to import it
    const [pending, setPending] = useState<ParsedFile | null>(null)

    // DEBUG LOGS
    debugLog('[ImportFileModal] Render called')
    debugLog('[ImportFileModal] isOpen:', isOpen)
    debugLog('[ImportFileModal] IMPORT_ENABLED:', IMPORT_ENABLED)
    debugLog('[ImportFileModal] folderName:', folderName)

    if (!isOpen || !IMPORT_ENABLED) {
        debugLog('[ImportFileModal] Returning null because:', !isOpen ? 'isOpen=false' : 'IMPORT_ENABLED=false')
        return null
    }

    debugLog('[ImportFileModal] ✅ Modal will render!')

    const importWhole = (parsed: ParsedFile) => {
        onImport(parsed.title, parsed.html, { comments: parsed.comments })
        onClose()
    }

    const importChapters = (parsed: ParsedFile) => {
        const chapters = parsed.chapters || []
        chapters.forEach((chapter, index) => {
            onImport(chapter.title, chapter.html, {
                comments: commentsForHtml(parsed.comments, chapter.html),
                batch: { index, total: chapters.length, sourceTitle: parsed.title }
            })
        })
        onClose()
    }

    /** Import straight away, unless the file has chapters and the user has to choose */
    const deliver = (parsed: ParsedFile) => {
        if (parsed.chapters && parsed.chapters.length > 1) {
            setPending(parsed)
            return
        }
        importWhole(parsed)
    }

    const handleLocalImport = async () => {
        debugLog('[ImportFileModal] handleLocalImport called')
        setError(null)

        try {
            debugLog('[ImportFileModal] Opening local file picker...')
            // Don't flag loading while the picker is open: if the webview never fires
            // 'cancel' the promise stays pending and the modal would be stuck disabled
            const file = await openLocalFilePicker()
            debugLog('[ImportFileModal] File selected:', file?.name || 'none')
            if (!file) {
                debugLog('[ImportFileModal] No file selected, returning')
                return
            }
            setIsLoading(true)

            debugLog('[ImportFileModal] Parsing file...')
            const parsed = await parseFile(file)
            debugLog('[ImportFileModal] Parsed! Title:', parsed.title, 'HTML length:', parsed.html.length)
            trackImport(file.name.split('.').pop() || 'unknown')
            deliver(parsed)
        } catch (err) {
            console.error('[ImportFileModal] Error:', err)
            setError(err instanceof Error ? err.message : 'Failed to import file')
        } finally {
            setIsLoading(false)
        }
    }


    const modal = (
        <div className="modal-overlay" onClick={onClose}>
            <div
                className="modal-content import-modal"
                onClick={e => e.stopPropagation()}
                style={{ maxWidth: '400px' }}
            >
                <div className="modal-header">
                    <h3>
                        <FileText size={20} />
                        {t('import.title', 'Import File')}
                    </h3>
                    <button className="close-btn" onClick={onClose}>
                        <X size={20} />
                    </button>
                </div>

                {folderName && (
                    <p className="import-folder-info">
                        {t('import.intoFolder', 'Into folder')}: <strong>{folderName}</strong>
                    </p>
                )}

                {pending && (
                    <div className="import-options">
                        <p className="import-folder-info">
                            {t('docx.import.chaptersFound', '{{count}} chapters found in “{{title}}”', { count: pending.chapters?.length || 0, title: pending.title })}
                        </p>
                        <div className="import-option-btn" onClick={() => importChapters(pending)}>
                            <Files size={24} />
                            <span>{t('docx.import.splitChapters', 'One document per chapter')}</span>
                            <small>{t('docx.import.splitChaptersHint', 'Creates {{count}} documents, each named after its chapter', { count: pending.chapters?.length || 0 })}</small>
                        </div>
                        <div className="import-option-btn" onClick={() => importWhole(pending)}>
                            <FileText size={24} />
                            <span>{t('docx.import.singleDocument', 'A single document')}</span>
                            <small>{t('docx.import.singleDocumentHint', 'Keeps the whole text together')}</small>
                        </div>
                    </div>
                )}

                {!pending && <div className="import-options">
                    <div
                        className="import-option-btn"
                        onClick={handleLocalImport}
                        onDragOver={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            e.currentTarget.classList.add('drag-over')
                        }}
                        onDragLeave={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            e.currentTarget.classList.remove('drag-over')
                        }}
                        onDrop={async (e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            e.currentTarget.classList.remove('drag-over')
                            const file = e.dataTransfer.files?.[0]
                            if (file) {
                                setError(null)
                                setIsLoading(true)
                                try {
                                    debugLog('[ImportFileModal] File dropped:', file.name)
                                    const parsed = await parseFile(file)
                                    debugLog('[ImportFileModal] Parsed! Title:', parsed.title, 'HTML length:', parsed.html.length)
                                    deliver(parsed)
                                } catch (err) {
                                    console.error('[ImportFileModal] Error:', err)
                                    setError(err instanceof Error ? err.message : 'Failed to import file')
                                } finally {
                                    setIsLoading(false)
                                }
                            }
                        }}
                        style={{ opacity: isLoading ? 0.5 : 1, pointerEvents: isLoading ? 'none' : 'auto' }}
                    >
                        <Upload size={24} />
                        <span>{t('import.fromComputer', 'From Computer')}</span>
                        <small>{SUPPORTED_EXTENSIONS.join(', ')}</small>
                    </div>
                </div>}

                {isLoading && (
                    <div className="import-loading">
                        <Loader2 size={20} className="spin" />
                        <span>{t('import.processing', 'Processing file...')}</span>
                    </div>
                )}

                {error && (
                    <div className="import-error">
                        {error}
                    </div>
                )}
            </div>
        </div>
    )

    return createPortal(modal, document.body)
}

export default ImportFileModal
