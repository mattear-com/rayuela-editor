/**
 * Import Service - File import functionality
 * Handles importing TXT, MD, HTML, DOCX files into project
 * 
 * FEATURE TOGGLE: Set IMPORT_ENABLED to false to disable
 */

import mammoth from 'mammoth'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import i18n from 'i18next'
import { parseRTF } from './rtfParser'
import { fdxToHtml, FdxError, type FdxTitlePage } from './fdxService'
import { importDocx, splitIntoChapters, type DocxImportedComment, type ImportedChapter } from './docxImporter'

// Feature toggle - set to false to disable import functionality
export const IMPORT_ENABLED = true

// Supported file extensions
export const SUPPORTED_EXTENSIONS = ['.txt', '.md', '.markdown', '.html', '.htm', '.docx', '.rtf', '.fdx']
export const SUPPORTED_MIME_TYPES = [
    'text/plain',
    'text/markdown',
    'text/html',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/rtf',
    'text/rtf'
]

/**
 * Parse plain text to HTML
 */
export function parseTxt(content: string): string {
    // Convert newlines to paragraphs (CRLF/CR files would otherwise never split:
    // "\r\n\r\n" contains no "\n\n", so the whole file became one paragraph)
    const paragraphs = content.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/)
    return paragraphs
        .map(p => p.trim())
        .filter(p => p.length > 0)
        .map(p => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
        .join('\n')
}

/**
 * Parse Markdown to HTML
 */
export async function parseMd(content: string): Promise<string> {
    // Configure marked for safety
    marked.setOptions({
        breaks: true,
        gfm: true
    })

    const rawHtml = await marked.parse(content)
    // Sanitize output
    return DOMPurify.sanitize(rawHtml, {
        ALLOWED_TAGS: [
            'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
            'p', 'br', 'hr',
            'ul', 'ol', 'li',
            'strong', 'em', 'u', 's', 'del', 'code', 'pre',
            'blockquote', 'a', 'img',
            'table', 'thead', 'tbody', 'tr', 'th', 'td'
        ],
        ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'class']
    })
}

/**
 * Parse and sanitize HTML
 */
export function parseHtml(content: string): string {
    return DOMPurify.sanitize(content, {
        ALLOWED_TAGS: [
            'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
            'p', 'br', 'hr', 'div', 'span',
            'ul', 'ol', 'li',
            'strong', 'b', 'em', 'i', 'u', 's', 'code', 'pre',
            'blockquote', 'a', 'img',
            'table', 'thead', 'tbody', 'tr', 'th', 'td',
            'figure', 'figcaption'
        ],
        ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'class', 'style']
    })
}

/** DOMPurify profile for Word imports: everything the DOCX importer can emit, nothing executable */
const DOCX_SANITIZE = {
    ALLOWED_TAGS: [
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
        'p', 'br', 'hr', 'div', 'span',
        'ul', 'ol', 'li',
        'strong', 'b', 'em', 'i', 'u', 's', 'code', 'pre', 'mark',
        'blockquote', 'a', 'img',
        'table', 'thead', 'tbody', 'tr', 'th', 'td',
        'sup', 'sub'
    ],
    ALLOWED_ATTR: ['href', 'src', 'alt', 'class', 'style', 'start', 'type', 'colspan', 'rowspan', 'width', 'data-page-break', 'data-color']
}

export interface ParsedDocx {
    html: string
    /** Word comments, ready for the comments store (anchored by the text they were attached to) */
    comments: DocxImportedComment[]
    warnings: string[]
}

/**
 * Parse DOCX with full fidelity (styles, lists, tables, images, notes, comments, page breaks).
 * Falls back to mammoth when the file is not standard enough for the native reader.
 */
export async function parseDocxDetailed(file: File | ArrayBuffer): Promise<ParsedDocx> {
    // Duck-typed: "instanceof ArrayBuffer" fails for buffers created in another realm
    const arrayBuffer = typeof (file as File).arrayBuffer === 'function'
        ? await (file as File).arrayBuffer()
        : file as ArrayBuffer

    try {
        const result = await importDocx(arrayBuffer)
        if (result.warnings.length > 0) {
            console.warn('[Import] DOCX conversion warnings:', result.warnings)
        }
        return {
            html: DOMPurify.sanitize(result.html, DOCX_SANITIZE),
            comments: result.comments,
            warnings: result.warnings
        }
    } catch (nativeError) {
        console.warn('[Import] Native DOCX reader failed, falling back to mammoth:', nativeError)
    }

    try {
        const result = await mammoth.convertToHtml({ arrayBuffer }, {
            styleMap: ['u => u', 'strike => s', "p[style-name='Quote'] => blockquote > p:fresh", "p[style-name='Cita'] => blockquote > p:fresh"]
        })
        if (result.messages.length > 0) {
            console.warn('[Import] DOCX conversion warnings:', result.messages)
        }
        return {
            html: DOMPurify.sanitize(result.value, DOCX_SANITIZE),
            comments: [],
            warnings: result.messages.map(m => m.message)
        }
    } catch (error) {
        console.error('[Import] DOCX parse error:', error)
        throw new Error('Failed to parse DOCX file')
    }
}

/**
 * Parse DOCX to HTML
 */
export async function parseDocx(file: File | ArrayBuffer): Promise<string> {
    return (await parseDocxDetailed(file)).html
}

/**
 * Read a text file without assuming UTF-8: honours UTF-16 BOMs and falls back to
 * Windows-1252 when the bytes are not valid UTF-8 (File.text() would silently turn
 * every "á/ñ/é" of a legacy ANSI file into U+FFFD — unrecoverable once imported).
 */
async function readTextFile(file: File): Promise<string> {
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        return new TextDecoder('utf-16le').decode(bytes)
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        return new TextDecoder('utf-16be').decode(bytes)
    }
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
        return new TextDecoder('windows-1252').decode(bytes)
    }
}

export interface ParsedFile {
    html: string
    title: string
    /** Comments found in the file (Word only) */
    comments?: DocxImportedComment[]
    /** The same content divided by chapter, when the file has two or more (Word only) */
    chapters?: ImportedChapter[]
    /** Title page of a Final Draft script (.fdx only) */
    screenplayTitlePage?: FdxTitlePage
}

/** Comments whose anchor text belongs to a given piece of the document. */
export function commentsForHtml(comments: DocxImportedComment[] | undefined, html: string): DocxImportedComment[] {
    if (!comments || comments.length === 0) return []
    const text = html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ')
    return comments.filter(c => !c.selectedText || text.includes(c.selectedText.replace(/\s+/g, ' ').trim()))
}

/**
 * Auto-detect file type and parse content
 */
export async function parseFile(file: File): Promise<ParsedFile> {
    const ext = file.name.toLowerCase().slice(file.name.lastIndexOf('.'))
    const title = file.name.replace(/\.[^.]+$/, '') // Remove extension

    let html: string
    let comments: DocxImportedComment[] | undefined
    let chapters: ImportedChapter[] | undefined
    let screenplayTitlePage: FdxTitlePage | undefined

    switch (ext) {
        case '.txt':
            html = parseTxt(await readTextFile(file))
            break

        case '.md':
        case '.markdown':
            html = await parseMd(await readTextFile(file))
            break

        case '.html':
        case '.htm':
            html = parseHtml(await readTextFile(file))
            break

        case '.docx': {
            const parsed = await parseDocxDetailed(file)
            html = parsed.html
            comments = parsed.comments
            const split = splitIntoChapters(html, title)
            if (split.length > 1) chapters = split
            break
        }

        case '.rtf':
            html = await parseRTF(await readTextFile(file))
            break

        case '.fdx': {
            // Final Draft script → paragraphs tagged with their screenplay element
            try {
                const fdx = fdxToHtml(await readTextFile(file))
                html = fdx.html
                screenplayTitlePage = fdx.titlePage
            } catch (error) {
                if (error instanceof FdxError) {
                    throw new Error(i18n.t(`screenplay.errors.${error.code}`, { defaultValue: error.message }))
                }
                throw error
            }
            // Title, author, contact… of the script go to the current project (only into empty fields)
            try {
                const [{ applyImportedTitlePage }, { useEditorStore }] = await Promise.all([
                    import('./screenplayProject'),
                    import('../stores/editor'),
                ])
                const projectId = useEditorStore.getState().currentProjectId
                if (projectId) applyImportedTitlePage(projectId, screenplayTitlePage)
            } catch (error) {
                console.warn('[Import] Could not store the screenplay title page:', error)
            }
            break
        }

        default:
            throw new Error(`Unsupported file type: ${ext}`)
    }

    return { html, title, comments, chapters, screenplayTitlePage }
}

/**
 * Helper: Escape HTML special characters
 */
function escapeHtml(text: string): string {
    const map: Record<string, string> = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    }
    return text.replace(/[&<>"']/g, m => map[m])
}

/**
 * Open file picker for local import
 */
export function openLocalFilePicker(): Promise<File | null> {
    return new Promise((resolve) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = SUPPORTED_EXTENSIONS.join(',')

        input.onchange = () => {
            const file = input.files?.[0] || null
            resolve(file)
        }

        input.oncancel = () => resolve(null)
        input.click()
    })
}
