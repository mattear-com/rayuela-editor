/**
 * Word Compiler — Compile documents to Word/DOCX format
 */
import { Packer } from 'docx'
import type { BinderNode, Document } from '../stores/editor'
import type { CompileOptions } from './compileTypes'
import { collectDocumentIds, sanitizeFilename, saveBinaryWithDialog, imageToBase64, getImageDimensions, renderMathToImage } from './compileUtils'
import { buildDocx, type DocxPart, type DocxBuildOptions } from './docxBuilder'
import { useCommentsStore } from '../stores/comments'
import i18n from '../i18n/i18n'
import { debugLog } from '../utils/debug'

/**
 * Formats Word cannot render (WebP, SVG, AVIF…) are rasterized to PNG first.
 */
function rasterizeToPng(dataUrl: string): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
        const img = new Image()
        img.onload = () => {
            try {
                const canvas = document.createElement('canvas')
                canvas.width = img.naturalWidth || 300
                canvas.height = img.naturalHeight || 150
                const ctx = canvas.getContext('2d')
                if (!ctx) return resolve(null)
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
                resolve(canvas.toDataURL('image/png'))
            } catch {
                resolve(null)
            }
        }
        img.onerror = () => resolve(null)
        img.src = dataUrl
    })
}

/**
 * Compile a folder's documents into a PDF using Typst.
 */
export async function compileToPDF(
    folderNode: BinderNode,
    documents: Map<string, Document>,
    options: CompileOptions
): Promise<void> {
    const allDocIds = collectDocumentIds(folderNode)
    const docIds = allDocIds.filter(id => documents.get(id)?.includeInCompile !== false)

    if (docIds.length === 0) {
        throw new Error('No documents found in this folder')
    }

    const { compileWithTypst, isTypstAvailable } = await import('./typstPdf')

    if (!await isTypstAvailable()) {
        throw new Error('PDF engine not available. Please reload the application.')
    }

    debugLog('📝 Using Typst PDF compiler')
    const pdfBlob = await compileWithTypst(folderNode, documents, {
        title: options.title,
        author: options.metadata?.author,
        pageSize: options.pageSize as 'a4' | 'letter' | 'a5',
        fontSize: options.fontSize,
        lineHeight: options.lineHeight,
        chapterBreak: options.chapterBreak ?? true,
        includeDocTitles: options.includeDocTitles ?? false,
        margins: options.margins ? {
            top: options.margins.top ?? 25,
            bottom: options.margins.bottom ?? 25,
            left: options.margins.left ?? 25,
            right: options.margins.right ?? 25,
        } : undefined,
    })

    const filename = `${sanitizeFilename(options.title)}.pdf`
    await saveBinaryWithDialog(pdfBlob, filename, 'pdf')
}

/**
 * Compile a folder's documents into a Word document (.docx).
 *
 * The heavy lifting is in docxBuilder.ts; this function gathers what the builder needs
 * from the app: the documents in binder order, their comments and footnotes, the
 * project metadata and the platform hooks for images and formulas.
 */
export async function compileToWord(
    folderNode: BinderNode,
    documents: Map<string, Document>,
    options: CompileOptions
): Promise<void> {
    const blob = await generateWordBlob(folderNode, documents, options)
    const filename = `${sanitizeFilename(options.title)}.docx`
    await saveBinaryWithDialog(blob, filename, 'docx')
}

/**
 * Build the .docx as a Blob without saving it (used by compileToWord and by previews/tests).
 */
export async function generateWordBlob(
    folderNode: BinderNode,
    documents: Map<string, Document>,
    options: CompileOptions
): Promise<Blob> {
    const allDocIds = collectDocumentIds(folderNode)
    const docIds = allDocIds.filter(id => documents.get(id)?.includeInCompile !== false)

    if (docIds.length === 0) {
        throw new Error('No documents found in this folder')
    }

    let commentsOf: (docId: string) => ReturnType<ReturnType<typeof useCommentsStore.getState>['getComments']> = () => []
    try {
        const store = useCommentsStore.getState()
        commentsOf = (docId) => store.getComments(docId) || []
    } catch { /* comments are optional */ }

    const parts: DocxPart[] = []
    for (const docId of docIds) {
        const doc = documents.get(docId)
        if (!doc) continue
        parts.push({
            title: doc.title || '',
            html: doc.content || '',
            // Open comments travel as real Word comments; resolved ones are history, not review notes
            comments: commentsOf(docId).filter(c => !c.resolved).map(c => ({
                author: c.author,
                date: c.createdAt,
                content: c.content,
                selectedText: c.selectedText,
                replies: (c.replies || []).map(r => ({ author: r.author, content: r.content, date: r.createdAt }))
            })),
            // Footnotes kept outside the text (Scrivener inspector footnotes)
            footnotes: (doc.comments || []).filter(c => c.isFootnote && c.content).map(c => ({
                content: c.content,
                anchorText: c.selectedText
            }))
        })
    }

    const t = (key: string, fallback: string) => {
        try { return i18n.t(key, fallback) as string } catch { return fallback }
    }
    // The compile dialog sends its footer as the English literal "Page {pageNumber}"
    const footerTemplate = options.footerTemplate === 'Page {pageNumber}'
        ? `${t('docx.export.page', 'Page')} {pageNumber}`
        : options.footerTemplate
    const buildOptions: DocxBuildOptions = {
        ...options,
        footerTemplate,
        generator: 'Rayuela Editor',
        labels: {
            tocTitle: t('docx.export.tocTitle', 'Table of Contents'),
            tocPlaceholder: t('docx.export.tocPlaceholder', 'Update this field to build the table of contents.'),
            audio: t('docx.export.audio', 'Audio recording'),
            formula: t('docx.export.formula', 'Formula'),
            imageMissing: t('docx.export.imageMissing', 'Image')
        }
    }

    const docFile = await buildDocx(parts, buildOptions, {
        resolveImage: (src) => imageToBase64(src),
        rasterizeImage: rasterizeToPng,
        measureImage: (dataUrl) => getImageDimensions(dataUrl),
        renderMath: async (formula) => {
            const dataUrl = await renderMathToImage(formula)
            // renderMathToImage captures at 3x for sharpness
            return dataUrl ? { dataUrl, scale: 3 } : null
        }
    }, toUiLanguage())

    debugLog('📄 Word document built:', parts.length, 'parts')
    return Packer.toBlob(docFile)
}

function toUiLanguage(): string | undefined {
    try { return i18n.resolvedLanguage || i18n.language || undefined } catch { return undefined }
}
