/**
 * EPUB Compiler — builds a valid EPUB 3 package (with EPUB 2 fallbacks: toc.ncx,
 * <guide>, <meta name="cover">) straight from the binder.
 *
 * Package layout:
 *   mimetype                    (first entry, STORED)
 *   META-INF/container.xml
 *   OEBPS/package.opf
 *   OEBPS/nav.xhtml             (EPUB 3 navigation, also the visible contents page)
 *   OEBPS/toc.ncx               (EPUB 2 readers)
 *   OEBPS/css/book.css
 *   OEBPS/text/*.xhtml          (cover, front matter, one file per chapter)
 *   OEBPS/images/*
 *
 * `buildEpub` also returns the spine documents, stylesheet and resources it wrote,
 * so the previewer renders exactly the bytes that end up in the file.
 */
import JSZip from 'jszip'
import type { BinderNode, Document, ProjectMetadata } from '../stores/editor'
import type { CompileOptions } from './compileTypes'
import { imageToBase64, renderMathToImage, isTrashFolder } from './compileUtils'

// ───────────────────────────── Public types ─────────────────────────────

export interface EpubBuildOptions extends CompileOptions {
    /** BCP 47 language of the book. `metadata.language` wins when present. */
    language?: string
    /** Value for dcterms:modified (defaults to now). */
    modified?: Date
    /** Seed for the package identifier when there is no valid ISBN. */
    identifier?: string
    /**
     * 'document' (default): every binder document is a chapter, folders become parts.
     * 'folder': every top-level folder is one chapter and its documents are scenes.
     */
    chapterMode?: 'document' | 'folder'
}

export type EpubSpineKind = 'cover' | 'title' | 'copyright' | 'dedication' | 'toc' | 'part' | 'chapter'

export interface EpubSpineItem {
    id: string
    /** Path relative to the OEBPS folder, e.g. "text/ch001.xhtml" */
    href: string
    title: string
    kind: EpubSpineKind
    docId?: string
    /** Complete XHTML document, exactly as stored in the package */
    xhtml: string
    /** Text length — used by the previewer for the progress indicator */
    chars: number
}

export interface EpubTocEntry {
    title: string
    href: string
    children: EpubTocEntry[]
}

export interface EpubResource {
    id: string
    /** Path relative to the OEBPS folder, e.g. "images/img001.png" */
    href: string
    mediaType: string
    data: Uint8Array
    isCover?: boolean
}

export type EpubWarningCode =
    | 'image-missing'
    | 'image-format'
    | 'cover-invalid'
    | 'footnote-undefined'
    | 'footnote-unused'
    | 'math-fallback'

export interface EpubBuildWarning {
    code: EpubWarningCode
    docId?: string
    detail?: string
}

export interface EpubBuildResult {
    blob: Blob
    bytes: Uint8Array
    spine: EpubSpineItem[]
    toc: EpubTocEntry[]
    css: string
    resources: EpubResource[]
    warnings: EpubBuildWarning[]
    title: string
    author: string
    language: string
    identifier: string
}

export interface EpubChapterPlan {
    title: string
    nodeId: string
    docId?: string
    html: string
    kind: 'part' | 'chapter'
    children: EpubChapterPlan[]
}

export interface EpubPlan {
    chapters: EpubChapterPlan[]
    /** Documents without any content — left out of the book */
    emptyDocIds: string[]
    /** Documents flagged "do not include in compile" */
    excludedDocIds: string[]
    /** Included documents that have no title */
    untitledDocIds: string[]
}

export class EpubBuildError extends Error {
    code: 'no-content'
    constructor(code: 'no-content', message: string) {
        super(message)
        this.name = 'EpubBuildError'
        this.code = code
    }
}

// ───────────────────────────── Small helpers ─────────────────────────────

const XHTML_NS = 'http://www.w3.org/1999/xhtml'
const EPUB_NS = 'http://www.idpf.org/2007/ops'

export function escapeXml(value: string): string {
    return stripInvalidXmlChars(String(value ?? ''))
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

/** Characters that are not allowed in XML 1.0 documents */
function stripInvalidXmlChars(value: string): string {
    // eslint-disable-next-line no-control-regex
    return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
}

const LABELS: Record<string, Record<string, string>> = {
    en: { toc: 'Contents', notes: 'Notes', cover: 'Cover', titlePage: 'Title Page', copyright: 'Copyright', dedication: 'Dedication', untitled: 'Untitled', rights: 'All rights reserved.', start: 'Start of Content' },
    es: { toc: 'Índice', notes: 'Notas', cover: 'Cubierta', titlePage: 'Portada', copyright: 'Créditos', dedication: 'Dedicatoria', untitled: 'Sin título', rights: 'Todos los derechos reservados.', start: 'Inicio del texto' },
    pt: { toc: 'Sumário', notes: 'Notas', cover: 'Capa', titlePage: 'Folha de rosto', copyright: 'Créditos', dedication: 'Dedicatória', untitled: 'Sem título', rights: 'Todos os direitos reservados.', start: 'Início do texto' },
    it: { toc: 'Indice', notes: 'Note', cover: 'Copertina', titlePage: 'Frontespizio', copyright: 'Crediti', dedication: 'Dedica', untitled: 'Senza titolo', rights: 'Tutti i diritti riservati.', start: 'Inizio del testo' }
}

function labelsFor(language: string): Record<string, string> {
    return LABELS[language.toLowerCase().split('-')[0]] || LABELS.en
}

export function normalizeLanguage(value: string | undefined | null): string | null {
    const v = (value || '').trim().replace(/_/g, '-')
    return /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(v) ? v : null
}

/** Returns the bare ISBN digits when the checksum is valid, otherwise null */
export function normalizeIsbn(value: string | undefined | null): string | null {
    const raw = (value || '').replace(/^isbn[:\s]*/i, '').replace(/[\s-]/g, '').toUpperCase()
    if (/^\d{13}$/.test(raw)) {
        let sum = 0
        for (let i = 0; i < 13; i++) sum += Number(raw[i]) * (i % 2 === 0 ? 1 : 3)
        return sum % 10 === 0 ? raw : null
    }
    if (/^\d{9}[\dX]$/.test(raw)) {
        let sum = 0
        for (let i = 0; i < 10; i++) sum += (raw[i] === 'X' ? 10 : Number(raw[i])) * (10 - i)
        return sum % 11 === 0 ? raw : null
    }
    return null
}

/** Deterministic UUID-shaped identifier: the same book keeps its id between exports */
function seededUuid(seed: string): string {
    const hex: string[] = []
    for (let round = 0; round < 4; round++) {
        let h = 0x811c9dc5 ^ (round * 0x9e3779b1)
        for (let i = 0; i < seed.length; i++) {
            h ^= seed.charCodeAt(i)
            h = Math.imul(h, 0x01000193)
        }
        h ^= h >>> 15
        h = Math.imul(h, 0x85ebca6b)
        h ^= h >>> 13
        hex.push((h >>> 0).toString(16).padStart(8, '0'))
    }
    const s = hex.join('').split('')
    s[12] = '4'
    s[16] = ((parseInt(s[16], 16) & 0x3) | 0x8).toString(16)
    const j = s.join('')
    return `${j.slice(0, 8)}-${j.slice(8, 12)}-${j.slice(12, 16)}-${j.slice(16, 20)}-${j.slice(20, 32)}`
}

function formatModified(date: Date): string {
    return date.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/** Accepts YYYY, YYYY-MM or YYYY-MM-DD (optionally with a time) */
export function normalizeDate(value: string | undefined | null): string | null {
    const m = (value || '').trim().match(/^(\d{4})(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?/)
    return m ? m[0] : null
}

const IMAGE_EXTENSIONS: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
    'image/webp': 'webp'
}

export function dataUriToBytes(dataUri: string): { mediaType: string; data: Uint8Array } | null {
    const m = /^data:([^;,]+)?((?:;[^;,]+)*?)(;base64)?,([\s\S]*)$/i.exec(dataUri)
    if (!m) return null
    let mediaType = (m[1] || 'application/octet-stream').toLowerCase()
    if (mediaType === 'image/jpg') mediaType = 'image/jpeg'
    try {
        if (m[3]) {
            const binary = atob(m[4].replace(/\s+/g, ''))
            const data = new Uint8Array(binary.length)
            for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i)
            return { mediaType, data }
        }
        return { mediaType, data: new TextEncoder().encode(decodeURIComponent(m[4])) }
    } catch {
        return null
    }
}

/** Re-encode an image the EPUB core media types do not cover (AVIF, BMP, TIFF…) as PNG */
async function convertToPng(dataUri: string): Promise<string | null> {
    try {
        if (typeof Image === 'undefined') return null
        const img = await new Promise<HTMLImageElement | null>((resolve) => {
            const el = new Image()
            const timer = setTimeout(() => resolve(null), 4000)
            el.onload = () => { clearTimeout(timer); resolve(el) }
            el.onerror = () => { clearTimeout(timer); resolve(null) }
            el.src = dataUri
        })
        if (!img || !img.naturalWidth) return null
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        const ctx = canvas.getContext('2d')
        if (!ctx) return null
        ctx.drawImage(img, 0, 0)
        return canvas.toDataURL('image/png')
    } catch {
        return null
    }
}

export function hasMeaningfulContent(html: string | undefined | null): boolean {
    if (!html) return false
    if (/<(img|table)\b|data-type="math-block"/i.test(html)) return true
    return html.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;|\u00a0/g, ' ').trim().length > 0
}

// ───────────────────────────── Chapter plan ─────────────────────────────

/**
 * Walks the binder and decides what becomes a chapter. Shared with the
 * pre-publication checks so both agree on what is in the book.
 */
export function planEpubChapters(
    folderNode: BinderNode,
    documents: Map<string, Document>,
    chapterMode: 'document' | 'folder' = 'document'
): EpubPlan {
    const emptyDocIds: string[] = []
    const excludedDocIds: string[] = []
    const untitledDocIds: string[] = []

    const walk = (node: BinderNode, isRoot: boolean): EpubChapterPlan[] => {
        if (node.type === 'image') return []
        if (!isRoot && isTrashFolder(node)) return []

        const binderChildren = (node.children || []).filter(c => c.type !== 'image' && !isTrashFolder(c))
        const docId = node.documentId || (binderChildren.length === 0 && !(node.children || []).length ? node.id : undefined)
        const doc = docId ? documents.get(docId) : undefined
        const excluded = doc?.includeInCompile === false
        if (excluded && docId) excludedDocIds.push(docId)

        const html = !excluded && doc?.content ? doc.content : ''
        const hasContent = hasMeaningfulContent(html)
        const children = binderChildren.flatMap(child => walk(child, false))
        const rawTitle = (doc?.title || node.name || node.title || '').trim()

        if (isRoot) {
            // The root is the book itself: its own text (if any) opens the book
            if (!hasContent) return children
            return [{ title: rawTitle, nodeId: node.id, docId, html, kind: 'chapter', children: [] }, ...children]
        }

        if (children.length === 0) {
            if (excluded) return []
            if (!hasContent) {
                // Only real documents are reported; a content-less empty folder is just structure
                if (doc && docId) emptyDocIds.push(docId)
                return []
            }
            if (!rawTitle && docId) untitledDocIds.push(docId)
            return [{ title: rawTitle, nodeId: node.id, docId, html, kind: 'chapter', children: [] }]
        }

        return [{ title: rawTitle, nodeId: node.id, docId: hasContent ? docId : undefined, html: hasContent ? html : '', kind: hasContent ? 'chapter' : 'part', children }]
    }

    let chapters = walk(folderNode, true)

    if (chapterMode === 'folder') {
        // Folders are chapters, the documents inside them are scenes
        const flatten = (plan: EpubChapterPlan): EpubChapterPlan[] => [plan, ...plan.children.flatMap(flatten)]
        chapters = chapters.map(top => {
            if (top.children.length === 0) return top
            const scenes = flatten(top).filter(p => hasMeaningfulContent(p.html))
            return {
                title: top.title,
                nodeId: top.nodeId,
                docId: scenes[0]?.docId,
                html: scenes.map(s => s.html).join('<hr data-epub-scene="1">'),
                kind: 'chapter' as const,
                children: []
            }
        })
    }

    return { chapters, emptyDocIds, excludedDocIds, untitledDocIds }
}

// ───────────────────────────── Content → XHTML ─────────────────────────────

const REMOVE_SELECTOR = [
    'script', 'style', 'link', 'meta', 'base', 'title', 'head', 'iframe', 'frame', 'frameset', 'object', 'embed',
    'audio', 'video', 'source', 'track', 'canvas', 'svg', 'math', 'form', 'button', 'select', 'textarea',
    'noscript', 'template', 'dialog', '[data-type="audio"]', '.audio-player'
].join(',')

const ALLOWED_ELEMENTS = new Set([
    'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins',
    'sub', 'sup', 'small', 'mark', 'span', 'div', 'blockquote', 'ul', 'ol', 'li', 'a', 'img', 'table', 'thead',
    'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col', 'pre', 'code', 'kbd', 'samp', 'cite', 'q',
    'abbr', 'dl', 'dt', 'dd', 'section', 'aside', 'figure', 'figcaption'
])

const RENAME_ELEMENTS: Record<string, string> = { strike: 's', font: 'span', center: 'div', tt: 'code', big: 'span', acronym: 'abbr' }

const SCENE_BREAK_TEXT = /^(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:·\s*){3,}|(?:•\s*){3,}|#|⁂|\*)$/

const ORNAMENTS: Record<string, string> = {
    asterisk: '✦ ✦ ✦',
    fleuron: '❧',
    dinkus: '◆ ◇ ◆',
    line: '———  ✦  ———'
}

/** A text colour so close to black or white that it is page colour, not an author's choice */
function isNeutralColor(color: string): boolean {
    const c = color.trim().toLowerCase()
    if (['black', 'white', 'inherit', 'initial', 'currentcolor', 'windowtext', 'transparent'].includes(c)) return true
    let rgb: number[] | null = null
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(c)
    if (hex) {
        const h = hex[1].length === 3 ? hex[1].split('').map(x => x + x).join('') : hex[1]
        rgb = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16))
    } else {
        const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(c)
        if (m) rgb = [Number(m[1]), Number(m[2]), Number(m[3])]
    }
    if (!rgb) return false
    const max = Math.max(...rgb), min = Math.min(...rgb)
    return max - min < 24 && (max < 72 || min > 200)
}

function filterStyle(el: Element): string {
    const style = el.getAttribute('style') || ''
    if (!style) return ''
    const keep: string[] = []
    const align = /(?:^|;)\s*text-align\s*:\s*(left|center|right|justify)/i.exec(style)
    if (align) keep.push(`text-align: ${align[1].toLowerCase()}`)
    const color = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style)
    if (color && /^[#a-z0-9(),.\s%]+$/i.test(color[1]) && !isNeutralColor(color[1])) keep.push(`color: ${color[1].trim()}`)
    if (el.tagName.toLowerCase() === 'mark') {
        const bg = /(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i.exec(style)
        if (bg && /^[#a-z0-9(),.\s%]+$/i.test(bg[1])) keep.push(`background-color: ${bg[1].trim()}`)
    }
    const weight = /(?:^|;)\s*font-weight\s*:\s*(bold|[6-9]00)/i.exec(style)
    if (weight) keep.push('font-weight: bold')
    if (/(?:^|;)\s*font-style\s*:\s*italic/i.test(style)) keep.push('font-style: italic')
    const deco = /(?:^|;)\s*text-decoration(?:-line)?\s*:\s*([^;]+)/i.exec(style)
    if (deco) {
        const parts = ['underline', 'line-through'].filter(d => deco[1].toLowerCase().includes(d))
        if (parts.length) keep.push(`text-decoration: ${parts.join(' ')}`)
    }
    return keep.join('; ')
}

interface ContentContext {
    options: EpubBuildOptions
    labels: Record<string, string>
    /** original image src → href relative to the OEBPS folder */
    imageHrefs: Map<string, string>
    /** formula → href relative to the OEBPS folder */
    mathHrefs: Map<string, string>
    /** prefix that takes a text/*.xhtml file back to OEBPS */
    resourcePrefix: string
    warnings: EpubBuildWarning[]
    docId?: string
}

function replaceTag(el: Element, tag: string): Element {
    const next = el.ownerDocument.createElement(tag)
    for (const attr of Array.from(el.attributes)) {
        try { next.setAttribute(attr.name, attr.value) } catch { /* invalid attribute name */ }
    }
    while (el.firstChild) next.appendChild(el.firstChild)
    el.replaceWith(next)
    return next
}

function unwrap(el: Element): void {
    const parent = el.parentNode
    if (!parent) return
    while (el.firstChild) parent.insertBefore(el.firstChild, el)
    parent.removeChild(el)
}

function addClass(el: Element, name: string): void {
    const current = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean)
    if (!current.includes(name)) current.push(name)
    el.setAttribute('class', current.join(' '))
}

function imageWidthStyle(img: Element): string {
    const raw = (img.getAttribute('width') || /(?:^|;)\s*width\s*:\s*([^;]+)/i.exec(img.getAttribute('style') || '')?.[1] || '').trim()
    const pct = /^(\d+(?:\.\d+)?)%$/.exec(raw)
    if (pct) {
        const n = Math.min(100, Math.max(5, Number(pct[1])))
        return n >= 100 ? '' : `width: ${n}%`
    }
    const px = /^(\d+(?:\.\d+)?)(px)?$/.exec(raw)
    if (px && Number(px[1]) > 0 && Number(px[1]) <= 480) {
        // relative unit so the picture follows the reader's font size
        return `width: ${(Number(px[1]) / 16).toFixed(2).replace(/\.?0+$/, '')}em`
    }
    return ''
}

function imageAlign(el: Element | null): string | null {
    if (!el) return null
    const m = /(?:^|;)\s*text-align\s*:\s*(left|center|right)/i.exec(el.getAttribute('style') || '')
    return m ? m[1].toLowerCase() : (/^(left|center|right)$/i.test(el.getAttribute('align') || '') ? el.getAttribute('align')!.toLowerCase() : null)
}

/**
 * Turns one document's editor HTML into the body of an XHTML chapter.
 * Everything is done on a detached DOM and serialized as XML, so the output
 * is always well-formed regardless of what was pasted into the editor.
 */
export function renderChapterBody(
    html: string,
    title: string,
    kind: 'part' | 'chapter',
    ctx: ContentContext
): { body: string; chars: number } {
    const { options, labels } = ctx
    const doc = document.implementation.createHTMLDocument('')
    const root = doc.createElement('div')
    root.innerHTML = html || ''

    // ── Phase A: recognise editor-specific structures ──
    root.querySelectorAll(REMOVE_SELECTOR).forEach(el => el.remove())

    // comments (may contain "--", which XML forbids)
    const commentWalker = doc.createTreeWalker(root, 128 /* NodeFilter.SHOW_COMMENT */)
    const comments: Node[] = []
    while (commentWalker.nextNode()) comments.push(commentWalker.currentNode)
    comments.forEach(c => c.parentNode?.removeChild(c))

    // Task lists → plain list with a ballot box
    root.querySelectorAll('li[data-checked], li[data-type="taskItem"]').forEach(li => {
        const input = li.querySelector('input[type="checkbox"]') as HTMLInputElement | null
        const checked = li.getAttribute('data-checked') === 'true' || (!!input && input.hasAttribute('checked'))
        li.querySelectorAll('label').forEach(l => l.remove())
        li.querySelectorAll('input').forEach(i => i.remove())
        const firstDiv = li.firstElementChild
        if (firstDiv && firstDiv.tagName === 'DIV') unwrap(firstDiv)
        const mark = doc.createTextNode(checked ? '☑ ' : '☐ ')
        const firstBlock = li.firstElementChild
        if (firstBlock && firstBlock.tagName === 'P') firstBlock.insertBefore(mark, firstBlock.firstChild)
        else li.insertBefore(mark, li.firstChild)
        li.parentElement?.setAttribute('data-epub-class', 'task-list')
    })
    root.querySelectorAll('input').forEach(el => el.remove())

    // Math blocks → rendered image, or the formula as text when it could not be rendered
    root.querySelectorAll('[data-type="math-block"]').forEach(el => {
        const formula = el.getAttribute('formula') || el.textContent || ''
        const href = ctx.mathHrefs.get(formula)
        const block = doc.createElement('div')
        block.setAttribute('data-epub-class', 'math')
        if (formula && href) {
            const img = doc.createElement('img')
            img.setAttribute('data-epub-src', ctx.resourcePrefix + href)
            img.setAttribute('alt', formula)
            block.appendChild(img)
        } else {
            const code = doc.createElement('code')
            code.textContent = formula
            block.appendChild(code)
            if (formula) ctx.warnings.push({ code: 'math-fallback', docId: ctx.docId, detail: formula.slice(0, 60) })
        }
        el.replaceWith(block)
    })

    // Page breaks
    root.querySelectorAll('div[data-page-break], hr.page-break, .page-break-node').forEach(el => {
        const br = doc.createElement('div')
        br.setAttribute('data-epub-class', 'page-break')
        el.replaceWith(br)
    })

    // Scene breaks: <hr>, or a paragraph that is only "***", "#", "⁂"…
    const sceneBreak = (): Element => {
        const ornament = options.sectionOrnament && options.sectionOrnament !== 'none' ? ORNAMENTS[options.sectionOrnament] : null
        if (ornament) {
            const p = doc.createElement('p')
            p.setAttribute('data-epub-class', 'ornament scene-break')
            p.textContent = ornament
            return p
        }
        const hr = doc.createElement('hr')
        hr.setAttribute('data-epub-class', 'scene-break')
        return hr
    }
    root.querySelectorAll('hr').forEach(el => el.replaceWith(sceneBreak()))
    root.querySelectorAll('p').forEach(p => {
        if (p.children.length <= 3 && !p.querySelector('img') && SCENE_BREAK_TEXT.test((p.textContent || '').trim())) {
            p.replaceWith(sceneBreak())
        }
    })

    // Images
    const defaultAlign = options.imageAlignment || 'center'
    const resolveImage = (img: Element): boolean => {
        if (img.hasAttribute('data-epub-src')) return true
        const href = ctx.imageHrefs.get(img.getAttribute('src') || '')
        if (!href) {
            ctx.warnings.push({ code: 'image-missing', docId: ctx.docId, detail: (img.getAttribute('alt') || img.getAttribute('src') || '').slice(0, 80) })
            return false
        }
        img.setAttribute('data-epub-src', ctx.resourcePrefix + href)
        const width = imageWidthStyle(img)
        if (width) img.setAttribute('data-epub-style', width)
        return true
    }
    const imageBlock = (img: Element, align: string | null, caption: string): Element => {
        const block = doc.createElement('div')
        block.setAttribute('data-epub-class', `image image-${align || defaultAlign}`)
        block.appendChild(img)
        if (caption) {
            const cap = doc.createElement('p')
            cap.setAttribute('data-epub-class', 'caption')
            cap.textContent = caption
            block.appendChild(cap)
        }
        return block
    }
    root.querySelectorAll('[data-type="imageBlock"], [data-type="resizableImage"], .node-imageBlock, figure').forEach(el => {
        const img = el.querySelector('img')
        if (!img || !resolveImage(img)) { el.remove(); return }
        const caption = (el.querySelector('figcaption')?.textContent || '').trim()
        el.replaceWith(imageBlock(img, imageAlign(img) || imageAlign(el), caption))
    })
    root.querySelectorAll('img').forEach(img => {
        if (img.parentElement?.getAttribute('data-epub-class')?.startsWith('image') || img.parentElement?.getAttribute('data-epub-class') === 'math') return
        if (!resolveImage(img)) { img.remove(); return }
        const parent = img.parentElement
        if (parent && parent !== root && parent.tagName === 'P' && !(parent.textContent || '').trim() && parent.querySelectorAll('img').length === 1) {
            // a paragraph that only holds the picture → block image
            parent.replaceWith(imageBlock(img, imageAlign(img) || imageAlign(parent), ''))
        } else if (parent === root) {
            const placeholder = doc.createComment('')
            root.replaceChild(placeholder, img)
            root.replaceChild(imageBlock(img, imageAlign(img), ''), placeholder)
        }
    })

    // Links: only schemes an e-reader can follow
    root.querySelectorAll('a').forEach(link => {
        let href = (link.getAttribute('href') || '').trim()
        if (href && !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('#') && !href.startsWith('/') && /^[^\s/]+\.[a-z]{2,}(\/|$)/i.test(href)) {
            href = 'https://' + href
        }
        if (/^(https?:|mailto:|tel:)/i.test(href)) link.setAttribute('href', href)
        else unwrap(link)
    })

    // Code blocks keep their text only (no editor highlighting markup)
    root.querySelectorAll('pre').forEach(pre => {
        const text = pre.textContent || ''
        while (pre.firstChild) pre.removeChild(pre.firstChild)
        const code = doc.createElement('code')
        code.textContent = text
        pre.appendChild(code)
    })

    // ── Sanitize: whitelist of elements and attributes ──
    const sanitize = (el: Element) => {
        Array.from(el.children).forEach(sanitize)
        let node = el
        const tag = node.tagName.toLowerCase()
        if (RENAME_ELEMENTS[tag]) {
            node = replaceTag(node, RENAME_ELEMENTS[tag])
            if (tag === 'center') node.setAttribute('style', 'text-align: center')
        } else if (!ALLOWED_ELEMENTS.has(tag)) {
            unwrap(node)
            return
        }
        const name = node.tagName.toLowerCase()
        const keep: Record<string, string> = {}
        const cls = node.getAttribute('data-epub-class')
        if (cls) keep['class'] = cls
        const style = [filterStyle(node), node.getAttribute('data-epub-style') || ''].filter(Boolean).join('; ')
        if (style) keep['style'] = style
        for (const attr of ['lang', 'dir', 'title']) {
            const v = node.getAttribute(attr)
            if (v && (attr !== 'lang' || normalizeLanguage(v))) keep[attr] = v
        }
        if (name === 'a') keep['href'] = node.getAttribute('href') || ''
        if (name === 'img') {
            keep['src'] = node.getAttribute('data-epub-src') || ''
            keep['alt'] = node.getAttribute('alt') || ''
        }
        if (name === 'td' || name === 'th') {
            for (const attr of ['colspan', 'rowspan']) {
                const v = Number(node.getAttribute(attr) || node.getAttribute(`data-${attr}`))
                if (Number.isInteger(v) && v > 1) keep[attr] = String(v)
            }
        }
        if (name === 'ol') {
            const start = Number(node.getAttribute('start'))
            if (Number.isInteger(start) && start !== 1 && node.hasAttribute('start')) keep['start'] = String(start)
        }
        if (name === 'col' || name === 'colgroup') {
            const span = Number(node.getAttribute('span'))
            if (Number.isInteger(span) && span > 1) keep['span'] = String(span)
        }
        for (const attr of Array.from(node.attributes)) node.removeAttributeNode(attr)
        for (const [k, v] of Object.entries(keep)) node.setAttribute(k, v)
        // a bare <span> carries nothing
        if (name === 'span' && node.attributes.length === 0) unwrap(node)
    }
    Array.from(root.children).forEach(sanitize)

    // Loose text / inline nodes directly under the body need a block parent in XHTML
    let run: HTMLElement | null = null
    const BLOCKS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'DL', 'TABLE', 'BLOCKQUOTE', 'PRE', 'HR', 'SECTION', 'ASIDE', 'FIGURE'])
    for (const node of Array.from(root.childNodes)) {
        const isBlock = node.nodeType === 1 && BLOCKS.has((node as Element).tagName)
        if (isBlock) { run = null; continue }
        if (node.nodeType === 3 && !(node.textContent || '').trim()) { root.removeChild(node); continue }
        if (!run) {
            run = doc.createElement('p')
            root.insertBefore(run, node)
        }
        run.appendChild(node)
    }

    // Blank paragraphs: collapse runs, drop them at the edges
    const isBlank = (el: Element | null) => !!el && el.tagName === 'P' && !el.querySelector('img') && !(el.textContent || '').replace(/\u00a0/g, ' ').trim()
    Array.from(root.children).forEach(el => {
        if (!isBlank(el)) return
        const prev = el.previousElementSibling
        if (!prev || !el.nextElementSibling || prev.getAttribute('class') === 'blank') { el.remove(); return }
        while (el.firstChild) el.removeChild(el.firstChild)
        el.removeAttribute('style')
        el.setAttribute('class', 'blank')
        el.textContent = '\u00a0'
    })
    while (root.lastElementChild && root.lastElementChild.getAttribute('class') === 'blank') root.lastElementChild.remove()

    // ── Phase B: book structures ──

    // Footnotes — "[^1]" in the text, "[^1]: note" as its own paragraph
    const definitions = new Map<string, Element>()
    root.querySelectorAll('p').forEach(p => {
        const m = /^\s*\[\^([^\]\s]+)\]:\s*/.exec(p.textContent || '')
        if (!m || definitions.has(m[1])) return
        const first = doc.createTreeWalker(p, 4 /* SHOW_TEXT */).nextNode() as Text | null
        if (first && first.data.startsWith(m[0])) first.data = first.data.slice(m[0].length)
        else p.textContent = (p.textContent || '').slice(m[0].length)
        p.removeAttribute('style')
        p.removeAttribute('class')
        definitions.set(m[1], p)
        p.remove()
    })
    const noteNumbers = new Map<string, number>()
    const refCounts = new Map<string, number>()
    const undefinedRefs = new Set<string>()
    const unusedNotes = new Set<string>()
    const textWalker = doc.createTreeWalker(root, 4 /* SHOW_TEXT */)
    const textNodes: Text[] = []
    while (textWalker.nextNode()) textNodes.push(textWalker.currentNode as Text)
    for (const node of textNodes) {
        if (!node.data.includes('[^') || node.parentElement?.closest('pre, code')) continue
        const parts = node.data.split(/(\[\^[^\]\s]+\])/)
        if (parts.length < 2) continue
        const frag = doc.createDocumentFragment()
        for (const part of parts) {
            const m = /^\[\^([^\]\s]+)\]$/.exec(part)
            if (!m || !definitions.has(m[1])) {
                if (m) undefinedRefs.add(m[1])
                if (part) frag.appendChild(doc.createTextNode(part))
                continue
            }
            if (!noteNumbers.has(m[1])) noteNumbers.set(m[1], noteNumbers.size + 1)
            const n = noteNumbers.get(m[1])!
            const count = (refCounts.get(m[1]) || 0) + 1
            refCounts.set(m[1], count)
            const sup = doc.createElement('sup')
            const a = doc.createElement('a')
            a.setAttribute('class', 'noteref')
            a.setAttribute('epub:type', 'noteref')
            a.setAttribute('role', 'doc-noteref')
            a.setAttribute('href', `#fn-${n}`)
            a.setAttribute('id', count === 1 ? `fnref-${n}` : `fnref-${n}-${count}`)
            a.textContent = String(n)
            sup.appendChild(a)
            frag.appendChild(sup)
        }
        node.replaceWith(frag)
    }
    undefinedRefs.forEach(ref => ctx.warnings.push({ code: 'footnote-undefined', docId: ctx.docId, detail: ref }))
    definitions.forEach((_, ref) => {
        if (!noteNumbers.has(ref)) {
            // never referenced: keep the text (as a trailing note) rather than lose it silently
            ctx.warnings.push({ code: 'footnote-unused', docId: ctx.docId, detail: ref })
            unusedNotes.add(ref)
            noteNumbers.set(ref, noteNumbers.size + 1)
        }
    })

    // Chapter heading
    const firstEl = root.firstElementChild
    let heading: Element | null = null
    if (firstEl && firstEl.tagName === 'H1') {
        heading = firstEl
    } else if (title && (kind === 'part' || options.includeDocTitles !== false)) {
        heading = doc.createElement('h1')
        heading.textContent = title
        root.insertBefore(heading, root.firstChild)
    }
    if (heading) {
        addClass(heading, kind === 'part' ? 'part-title' : 'chapter-title')
        const ornament = options.sectionOrnament && options.sectionOrnament !== 'none' ? ORNAMENTS[options.sectionOrnament] : null
        if (ornament && kind === 'chapter') {
            const p = doc.createElement('p')
            p.setAttribute('class', 'ornament chapter-ornament')
            p.textContent = ornament
            heading.after(p)
        }
    }

    // Opening paragraphs (after a heading or a break) are not indented
    const opensBlock = (el: Element | null): boolean => {
        if (!el) return true
        const cls = el.getAttribute('class') || ''
        return /^H[1-6]$/.test(el.tagName) || el.tagName === 'HR' || /\b(ornament|scene-break|page-break|blank)\b/.test(cls)
    }
    Array.from(root.children).forEach(el => {
        if (el.tagName === 'P' && !el.getAttribute('class') && opensBlock(el.previousElementSibling)) addClass(el, 'first')
    })

    // Drop cap on the first paragraph of the chapter
    if (kind === 'chapter' && options.dropCaps && options.dropCaps !== 'none') {
        const target = Array.from(root.children).find(el => el.tagName === 'P' && /\bfirst\b/.test(el.getAttribute('class') || '') && (el.textContent || '').trim())
        const first = target ? (doc.createTreeWalker(target, 4).nextNode() as Text | null) : null
        if (target && first && first.parentElement === target) {
            // opening punctuation travels with the letter; dialogue dashes get no drop cap
            const m = /^(\s*)([«“"'‘¿¡(]*[\p{L}\p{N}])/u.exec(first.data)
            if (m) {
                const span = doc.createElement('span')
                span.setAttribute('class', `dropcap dropcap-${options.dropCaps}`)
                span.textContent = m[2]
                first.data = first.data.slice(m[0].length)
                target.insertBefore(span, first)
                addClass(target, 'has-dropcap')
            }
        }
    }

    // Notes section
    if (noteNumbers.size > 0) {
        const section = doc.createElement('section')
        section.setAttribute('class', 'footnotes')
        section.setAttribute('epub:type', 'endnotes')
        section.setAttribute('role', 'doc-endnotes')
        const h = doc.createElement('h2')
        h.setAttribute('class', 'footnotes-title')
        h.textContent = labels.notes
        section.appendChild(h)
        const ol = doc.createElement('ol')
        noteNumbers.forEach((n, ref) => {
            const li = doc.createElement('li')
            li.setAttribute('id', `fn-${n}`)
            const p = definitions.get(ref)!
            if (!unusedNotes.has(ref)) {
                p.appendChild(doc.createTextNode(' '))
                const back = doc.createElement('a')
                back.setAttribute('class', 'fn-back')
                back.setAttribute('role', 'doc-backlink')
                back.setAttribute('href', `#fnref-${n}`)
                back.textContent = '↩'
                p.appendChild(back)
            }
            li.appendChild(p)
            ol.appendChild(li)
        })
        section.appendChild(ol)
        root.appendChild(section)
    }

    const serializer = new XMLSerializer()
    let body = ''
    for (const node of Array.from(root.childNodes)) {
        if (node.nodeType === 3 && !(node.textContent || '').trim()) continue
        body += serializer.serializeToString(node) + '\n'
    }
    body = stripInvalidXmlChars(body.replace(new RegExp(` xmlns="${XHTML_NS}"`, 'g'), ''))
    return { body, chars: (root.textContent || '').length }
}

// ───────────────────────────── Stylesheet ─────────────────────────────

/**
 * The book's stylesheet. Relative units only and no fixed text/background
 * colours, so the reader's own font size, margins and night mode keep working.
 */
export function buildBookCss(options: Partial<EpubBuildOptions> = {}): string {
    const fontFamilies: Record<string, string> = {
        'serif': 'Georgia, "Times New Roman", serif',
        'sans-serif': '"Helvetica Neue", Helvetica, Arial, sans-serif',
        'monospace': '"Courier New", Courier, monospace'
    }
    const lineHeight = ({ compact: 1.3, normal: 1.5, spacious: 1.75 } as const)[options.textSpacing || 'normal']
    const indent = ({ none: '0', small: '1.5em', large: '2.5em' } as const)[options.paragraphIndent || 'small']
    const gap = ({ none: '0', normal: '0.4em', large: '1em' } as const)[options.paragraphSpacing || (options.paragraphIndent === 'none' ? 'large' : 'none')]
    const align = options.textJustify || 'left'

    const headingRule = (level: 'h1' | 'h2' | 'h3'): string => {
        const sizes = {
            h1: { small: '1.4em', medium: '1.7em', large: '2em' },
            h2: { small: '1.15em', medium: '1.3em', large: '1.5em' },
            h3: { small: '1em', medium: '1.1em', large: '1.25em' }
        }[level]
        const size = options.headingSize?.[level] || (level === 'h1' ? 'medium' : level === 'h2' ? 'medium' : 'medium')
        const style = options.headingStyle?.[level]
        const rules = [
            `font-size: ${sizes[size]}`,
            `text-align: ${options.headingAlignment?.[level] || (level === 'h1' ? 'center' : 'left')}`,
            `font-weight: ${style?.bold === false ? 'normal' : 'bold'}`,
            `font-style: ${style?.italic ? 'italic' : 'normal'}`,
            `text-decoration: ${style?.underline ? 'underline' : 'none'}`
        ]
        return `${level} { ${rules.join('; ')}; }`
    }

    const dropLines = options.dropCapLines || 3
    const dropSize = (dropLines * lineHeight * 0.88).toFixed(2)

    const body = [
        'margin: 0',
        'padding: 0',
        `line-height: ${lineHeight}`,
        `text-align: ${align}`,
        'orphans: 2',
        'widows: 2'
    ]
    if (options.fontFamily && fontFamilies[options.fontFamily]) body.push(`font-family: ${fontFamilies[options.fontFamily]}`)
    if (options.fontSize && options.fontSize !== 100) body.push(`font-size: ${Math.min(200, Math.max(50, options.fontSize))}%`)
    if (align === 'justify') body.push('-webkit-hyphens: auto', 'hyphens: auto')

    return `@charset "UTF-8";
@namespace epub "${EPUB_NS}";

body { ${body.join('; ')}; }

p { margin: 0 0 ${gap} 0; text-indent: ${indent}; }
p.first, p.blank, p.caption, p.ornament, li p, td p, th p, blockquote p.first { text-indent: 0; }
p.blank { margin: 0; }

h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.6em 0 0.7em 0; text-indent: 0; -webkit-hyphens: none; hyphens: none; page-break-after: avoid; break-after: avoid; page-break-inside: avoid; break-inside: avoid; }
${headingRule('h1')}
${headingRule('h2')}
${headingRule('h3')}
h4, h5, h6 { font-size: 1em; }
h1.chapter-title { margin: 2.5em 0 1.5em 0; }
h1.part-title { margin: 30% 0 1em 0; text-align: center; }

.dropcap { float: left; font-size: ${dropSize}em; line-height: 0.82; margin: 0.04em 0.08em 0 0; font-weight: bold; }
.dropcap-fancy { font-family: Georgia, "Times New Roman", serif; font-style: italic; font-weight: normal; }
.dropcap-block { background-color: rgba(128, 128, 128, 0.25); padding: 0.06em 0.12em; margin-right: 0.12em; }
.dropcap-outline { -webkit-text-stroke: 0.02em currentColor; -webkit-text-fill-color: transparent; }

hr.scene-break { border: 0; border-top: 1px solid; width: 20%; margin: 1.6em auto; opacity: 0.5; }
p.ornament { text-align: center; margin: 1.4em 0; letter-spacing: 0.3em; opacity: 0.7; page-break-after: avoid; break-after: avoid; }
p.chapter-ornament { margin-top: -0.6em; }
.page-break { page-break-after: always; break-after: page; }

div.image { margin: 1.2em 0; text-indent: 0; page-break-inside: avoid; break-inside: avoid; }
div.image-left { text-align: left; }
div.image-center { text-align: center; }
div.image-right { text-align: right; }
img { max-width: 100%; height: auto; }
p.caption { font-size: 0.85em; font-style: italic; text-align: center; margin: 0.4em 0 0 0; }
div.math { text-align: center; margin: 1em 0; }

blockquote { margin: 1em 1.5em; font-style: italic; }
ul, ol { margin: 0.8em 0; padding-left: 1.8em; }
ul.task-list { list-style-type: none; padding-left: 0.4em; }
li { margin: 0.2em 0; }
pre { white-space: pre-wrap; word-wrap: break-word; font-family: "Courier New", Courier, monospace; font-size: 0.85em; line-height: 1.4; text-align: left; margin: 1em 0; }
code, kbd, samp { font-family: "Courier New", Courier, monospace; font-size: 0.9em; }
pre code { font-size: 1em; }
table { border-collapse: collapse; width: 100%; margin: 1em 0; font-size: 0.9em; text-align: left; }
td, th { border: 1px solid rgba(128, 128, 128, 0.6); padding: 0.3em 0.5em; vertical-align: top; }
th { font-weight: bold; }
sup, sub { line-height: 0; font-size: 0.75em; }
a.noteref { text-decoration: none; }

section.footnotes { margin-top: 3em; font-size: 0.9em; border-top: 1px solid rgba(128, 128, 128, 0.6); }
h2.footnotes-title { font-size: 1.1em; text-align: left; font-weight: bold; font-style: normal; text-decoration: none; margin: 1em 0 0.5em 0; }
section.footnotes p { text-indent: 0; margin: 0 0 0.4em 0; text-align: left; }
a.fn-back { text-decoration: none; }

body.cover { margin: 0; padding: 0; text-align: center; }
div.cover-page { margin: 0; padding: 0; text-align: center; page-break-after: always; break-after: page; }
div.cover-page img { max-width: 100%; max-height: 100vh; }

section.title-page { text-align: center; margin-top: 25%; }
section.title-page h1 { font-size: 2.2em; font-weight: bold; font-style: normal; text-decoration: none; text-align: center; margin: 0 0 0.4em 0; }
section.title-page p { text-indent: 0; text-align: center; }
p.book-subtitle { font-size: 1.2em; font-style: italic; margin: 0 0 2.5em 0; }
p.book-author { font-size: 1.3em; margin: 2.5em 0 0 0; }
p.book-publisher { font-size: 0.95em; margin: 6em 0 0 0; }

section.copyright-page { margin-top: 30%; font-size: 0.85em; }
section.copyright-page p { text-indent: 0; text-align: left; margin: 0 0 0.6em 0; }
section.dedication-page { margin: 30% 12% 0 12%; }
section.dedication-page p { text-indent: 0; text-align: center; font-style: italic; margin: 0 0 0.6em 0; }

nav#toc h1 { font-size: 1.5em; text-align: center; font-weight: bold; font-style: normal; text-decoration: none; margin: 2em 0 1.2em 0; }
nav#toc ol { list-style-type: none; margin: 0; padding: 0; }
nav#toc ol ol { padding-left: 1.5em; }
nav#toc li { margin: 0.5em 0; text-align: left; }
nav#toc a { text-decoration: none; }
`
}

// ───────────────────────────── Package documents ─────────────────────────────

function xhtmlDocument(opts: { title: string; language: string; cssHref: string; bodyAttrs?: string; body: string }): string {
    const lang = escapeXml(opts.language)
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="${XHTML_NS}" xmlns:epub="${EPUB_NS}" lang="${lang}" xml:lang="${lang}">
<head>
<meta charset="UTF-8"/>
<title>${escapeXml(opts.title)}</title>
<link rel="stylesheet" type="text/css" href="${opts.cssHref}"/>
</head>
<body${opts.bodyAttrs ? ' ' + opts.bodyAttrs : ''}>
${opts.body.trim()}
</body>
</html>
`
}

function paragraphs(text: string, cls?: string): string {
    return text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
        .map(l => `<p${cls ? ` class="${cls}"` : ''}>${escapeXml(l)}</p>`).join('\n')
}

function tocDepth(entries: EpubTocEntry[]): number {
    return entries.length === 0 ? 0 : 1 + Math.max(...entries.map(e => tocDepth(e.children)))
}

function navList(entries: EpubTocEntry[], indent = ''): string {
    if (entries.length === 0) return ''
    const items = entries.map(e =>
        `${indent}  <li><a href="${escapeXml(e.href)}">${escapeXml(e.title)}</a>${e.children.length ? '\n' + navList(e.children, indent + '    ') + '\n' + indent + '  ' : ''}</li>`
    ).join('\n')
    return `${indent}<ol>\n${items}\n${indent}</ol>`
}

function ncxPoints(entries: EpubTocEntry[], counter: { n: number }, indent = '    '): string {
    return entries.map(e => {
        const n = ++counter.n
        return `${indent}<navPoint id="nav-${n}" playOrder="${n}">
${indent}  <navLabel><text>${escapeXml(e.title)}</text></navLabel>
${indent}  <content src="${escapeXml(e.href)}"/>
${e.children.length ? ncxPoints(e.children, counter, indent + '  ') + '\n' : ''}${indent}</navPoint>`
    }).join('\n')
}

// ───────────────────────────── Build ─────────────────────────────

/** "Title - Author.epub", keeping accents and stripping only what file systems reject */
export function suggestEpubFilename(metadata: Partial<ProjectMetadata> | undefined, fallbackTitle?: string): string {
    const clean = (s: string) => stripInvalidXmlChars(s || '')
        .replace(/[<>:"/\\|?*]/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[.\s]+|[.\s]+$/g, '')
    const title = clean(metadata?.title || '') || clean(fallbackTitle || '') || 'book'
    const author = clean(metadata?.author || '')
    const base = (author ? `${title} - ${author}` : title).slice(0, 120).trim()
    return `${base}.epub`
}

export async function buildEpub(
    folderNode: BinderNode,
    documents: Map<string, Document>,
    options: EpubBuildOptions
): Promise<EpubBuildResult> {
    const meta: Partial<ProjectMetadata> = options.metadata || {}
    const warnings: EpubBuildWarning[] = []

    const plan = planEpubChapters(folderNode, documents, options.chapterMode || 'document')
    if (plan.chapters.length === 0) {
        throw new EpubBuildError('no-content', 'No documents found in this folder')
    }

    const language = normalizeLanguage(meta.language) || normalizeLanguage(options.language) || 'en'
    const labels = labelsFor(language)
    const title = (meta.title || '').trim() || (options.title || '').trim() || folderNode.name || folderNode.title || labels.untitled
    const author = (meta.author || '').trim()
    const isbn = normalizeIsbn(meta.isbn)
    const identifier = isbn ? `urn:isbn:${isbn}` : `urn:uuid:${seededUuid(options.identifier || `${folderNode.id}|${title}`)}`

    const resources: EpubResource[] = []

    // ── Cover ──
    let cover: EpubResource | null = null
    if (meta.coverImage) {
        let decoded = meta.coverImage.startsWith('data:') ? dataUriToBytes(meta.coverImage) : null
        if (decoded && !['image/jpeg', 'image/png', 'image/gif'].includes(decoded.mediaType)) {
            const png = await convertToPng(meta.coverImage)
            decoded = png ? dataUriToBytes(png) : null
        }
        if (decoded && decoded.data.length > 0) {
            cover = { id: 'cover-image', href: `images/cover.${IMAGE_EXTENSIONS[decoded.mediaType]}`, mediaType: decoded.mediaType, data: decoded.data, isCover: true }
            resources.push(cover)
        } else {
            warnings.push({ code: 'cover-invalid' })
        }
    }

    // ── Images and formulas used by the chapters ──
    const imageHrefs = new Map<string, string>()
    const mathHrefs = new Map<string, string>()
    let imageCount = 0
    const addImage = async (dataUri: string, docId?: string): Promise<string | null> => {
        let decoded = dataUriToBytes(dataUri)
        if (decoded && !IMAGE_EXTENSIONS[decoded.mediaType]) {
            const png = decoded.mediaType.startsWith('image/') ? await convertToPng(dataUri) : null
            decoded = png ? dataUriToBytes(png) : null
        }
        if (!decoded || decoded.data.length === 0) return null
        if (decoded.mediaType === 'image/webp') warnings.push({ code: 'image-format', docId, detail: 'WebP' })
        const n = String(++imageCount).padStart(3, '0')
        const href = `images/img${n}.${IMAGE_EXTENSIONS[decoded.mediaType]}`
        resources.push({ id: `img${n}`, href, mediaType: decoded.mediaType, data: decoded.data })
        return href
    }

    const flatPlan: EpubChapterPlan[] = []
    const collect = (p: EpubChapterPlan) => { flatPlan.push(p); p.children.forEach(collect) }
    plan.chapters.forEach(collect)

    for (const chapter of flatPlan) {
        if (!chapter.html) continue
        const probe = document.implementation.createHTMLDocument('').createElement('div')
        probe.innerHTML = chapter.html
        for (const img of Array.from(probe.querySelectorAll('img'))) {
            const src = img.getAttribute('src')
            if (!src || imageHrefs.has(src)) continue
            const dataUri = await imageToBase64(src)
            const href = dataUri ? await addImage(dataUri, chapter.docId) : null
            if (href) imageHrefs.set(src, href)
        }
        for (const el of Array.from(probe.querySelectorAll('[data-type="math-block"]'))) {
            const formula = el.getAttribute('formula') || el.textContent || ''
            if (!formula || mathHrefs.has(formula)) continue
            const dataUri = await renderMathToImage(formula)
            const href = dataUri ? await addImage(dataUri, chapter.docId) : null
            if (href) mathHrefs.set(formula, href)
        }
    }

    // ── Spine ──
    const spine: EpubSpineItem[] = []
    const css = buildBookCss(options)
    const textCss = '../css/book.css'

    if (cover) {
        spine.push({
            id: 'cover', href: 'text/cover.xhtml', title: labels.cover, kind: 'cover', chars: 0,
            xhtml: xhtmlDocument({
                title: labels.cover, language, cssHref: textCss, bodyAttrs: 'class="cover" epub:type="frontmatter"',
                body: `<div class="cover-page" epub:type="cover"><img src="../${cover.href}" alt="${escapeXml(`${labels.cover}: ${title}`)}"/></div>`
            })
        })
    }

    if ((meta.title || '').trim() || author) {
        const lines = [`<h1>${escapeXml(title)}</h1>`]
        if ((meta.subtitle || '').trim()) lines.push(`<p class="book-subtitle">${escapeXml(meta.subtitle!.trim())}</p>`)
        if (author) lines.push(`<p class="book-author">${escapeXml(author)}</p>`)
        if ((meta.publisher || '').trim()) lines.push(`<p class="book-publisher">${escapeXml(meta.publisher!.trim())}</p>`)
        spine.push({
            id: 'title-page', href: 'text/title.xhtml', title: labels.titlePage, kind: 'title', chars: title.length,
            xhtml: xhtmlDocument({
                title, language, cssHref: textCss, bodyAttrs: 'epub:type="frontmatter"',
                body: `<section class="title-page" epub:type="titlepage">\n${lines.join('\n')}\n</section>`
            })
        })
    }

    const year = normalizeDate(meta.publicationDate)?.slice(0, 4)
    const customCopyright = (meta.copyright || '').trim()
    if (customCopyright || (meta.publisher || '').trim() || isbn) {
        const lines: string[] = []
        if (customCopyright) lines.push(paragraphs(customCopyright))
        else if (author) lines.push(`<p>© ${year ? year + ' ' : ''}${escapeXml(author)}</p>`, `<p>${escapeXml(labels.rights)}</p>`)
        if ((meta.publisher || '').trim()) lines.push(`<p>${escapeXml(meta.publisher!.trim())}</p>`)
        if (isbn) lines.push(`<p>ISBN ${escapeXml(isbn)}</p>`)
        spine.push({
            id: 'copyright-page', href: 'text/copyright.xhtml', title: labels.copyright, kind: 'copyright', chars: 0,
            xhtml: xhtmlDocument({
                title: labels.copyright, language, cssHref: textCss, bodyAttrs: 'epub:type="frontmatter"',
                body: `<section class="copyright-page" epub:type="copyright-page">\n${lines.join('\n')}\n</section>`
            })
        })
    }

    if ((meta.dedication || '').trim()) {
        spine.push({
            id: 'dedication-page', href: 'text/dedication.xhtml', title: labels.dedication, kind: 'dedication', chars: 0,
            xhtml: xhtmlDocument({
                title: labels.dedication, language, cssHref: textCss, bodyAttrs: 'epub:type="frontmatter"',
                body: `<section class="dedication-page" epub:type="dedication" role="doc-dedication">\n${paragraphs(meta.dedication!)}\n</section>`
            })
        })
    }

    const tocPosition = spine.length
    const maxDepth = options.tocDepth || 3
    let chapterCount = 0
    const buildChapter = (p: EpubChapterPlan, depth: number): EpubTocEntry | null => {
        const n = String(++chapterCount).padStart(3, '0')
        const chapterTitle = p.title || labels.untitled
        const rendered = renderChapterBody(p.html, chapterTitle, p.kind, {
            options, labels, imageHrefs, mathHrefs, resourcePrefix: '../', warnings, docId: p.docId
        })
        const href = `text/ch${n}.xhtml`
        const type = p.kind === 'part' ? 'part' : 'chapter'
        spine.push({
            id: `ch${n}`, href, title: chapterTitle, kind: p.kind, docId: p.docId, chars: rendered.chars,
            xhtml: xhtmlDocument({
                title: chapterTitle, language, cssHref: textCss, bodyAttrs: 'epub:type="bodymatter"',
                body: `<section class="${type}" epub:type="${type}" role="doc-${type}">\n${rendered.body}</section>`
            })
        })
        const children = p.children.map(c => buildChapter(c, depth + 1)).filter((e): e is EpubTocEntry => !!e)
        return depth <= maxDepth ? { title: chapterTitle, href, children: depth < maxDepth ? children : [] } : null
    }
    const toc = plan.chapters.map(c => buildChapter(c, 1)).filter((e): e is EpubTocEntry => !!e)

    // ── Navigation document (also the visible contents page) ──
    const tocTitle = (options.tocTitle || '').trim() || labels.toc
    const tocInSpine = options.generateToc !== false && chapterCount > 1
    const firstChapterHref = spine[tocPosition].href
    const landmarks = [
        cover ? `    <li><a epub:type="cover" href="text/cover.xhtml">${escapeXml(labels.cover)}</a></li>` : '',
        `    <li><a epub:type="toc" href="nav.xhtml">${escapeXml(tocTitle)}</a></li>`,
        `    <li><a epub:type="bodymatter" href="${firstChapterHref}">${escapeXml(labels.start)}</a></li>`
    ].filter(Boolean).join('\n')
    const navXhtml = xhtmlDocument({
        title: tocTitle, language, cssHref: 'css/book.css', bodyAttrs: 'epub:type="frontmatter"',
        body: `<nav epub:type="toc" id="toc" role="doc-toc">
<h1>${escapeXml(tocTitle)}</h1>
${navList(toc)}
</nav>
<nav epub:type="landmarks" id="landmarks" hidden="hidden">
  <ol>
${landmarks}
  </ol>
</nav>`
    })
    const navItem: EpubSpineItem = { id: 'nav', href: 'nav.xhtml', title: tocTitle, kind: 'toc', chars: 0, xhtml: navXhtml }
    if (tocInSpine) spine.splice(tocPosition, 0, navItem)

    // ── toc.ncx ──
    const ncx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${escapeXml(language)}">
  <head>
    <meta name="dtb:uid" content="${escapeXml(identifier)}"/>
    <meta name="dtb:depth" content="${Math.max(1, tocDepth(toc))}"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
${author ? `  <docAuthor><text>${escapeXml(author)}</text></docAuthor>\n` : ''}  <navMap>
${ncxPoints(toc, { n: 0 })}
  </navMap>
</ncx>
`

    // ── package.opf ──
    const date = normalizeDate(meta.publicationDate)
    const dc: string[] = [
        `<dc:identifier id="pub-id">${escapeXml(identifier)}</dc:identifier>`,
        `<dc:title id="title">${escapeXml(title)}</dc:title>`,
        `<dc:language>${escapeXml(language)}</dc:language>`
    ]
    if (author) {
        dc.push(`<dc:creator id="creator">${escapeXml(author)}</dc:creator>`, '<meta refines="#creator" property="role" scheme="marc:relators">aut</meta>')
    }
    if ((meta.publisher || '').trim()) dc.push(`<dc:publisher>${escapeXml(meta.publisher!.trim())}</dc:publisher>`)
    if (date) dc.push(`<dc:date>${date}</dc:date>`)
    if ((meta.description || '').trim()) dc.push(`<dc:description>${escapeXml(meta.description!.trim())}</dc:description>`)
    if ((meta.genre || '').trim()) dc.push(`<dc:subject>${escapeXml(meta.genre!.trim().replace(/_/g, ' '))}</dc:subject>`)
    if (customCopyright) dc.push(`<dc:rights>${escapeXml(customCopyright.replace(/\s*\n\s*/g, ' '))}</dc:rights>`)
    dc.push(`<meta property="dcterms:modified">${formatModified(options.modified || new Date())}</meta>`)
    if (cover) dc.push('<meta name="cover" content="cover-image"/>')
    if (!meta.hideBranding) dc.push('<meta name="generator" content="Rayuela Editor"/>')

    const manifest: string[] = [
        `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
        `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`,
        `<item id="css" href="css/book.css" media-type="text/css"/>`,
        ...spine.filter(s => s.id !== 'nav').map(s => `<item id="${s.id}" href="${s.href}" media-type="application/xhtml+xml"/>`),
        ...resources.map(r => `<item id="${r.id}" href="${r.href}" media-type="${r.mediaType}"${r.isCover ? ' properties="cover-image"' : ''}/>`)
    ]
    const guide = [
        cover ? `<reference type="cover" title="${escapeXml(labels.cover)}" href="text/cover.xhtml"/>` : '',
        `<reference type="toc" title="${escapeXml(tocTitle)}" href="nav.xhtml"/>`,
        `<reference type="text" title="${escapeXml(labels.start)}" href="${firstChapterHref}"/>`
    ].filter(Boolean)

    const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="${escapeXml(language)}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    ${dc.join('\n    ')}
  </metadata>
  <manifest>
    ${manifest.join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spine.map(s => `<itemref idref="${s.id}"/>`).join('\n    ')}
  </spine>
  <guide>
    ${guide.join('\n    ')}
  </guide>
</package>
`

    // ── Zip (mimetype first and uncompressed, as the OCF spec requires) ──
    const zip = new JSZip()
    const entry = { createFolders: false } // no directory entries: files only
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE', ...entry })
    zip.file('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/package.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`, entry)
    zip.file('OEBPS/package.opf', opf, entry)
    zip.file('OEBPS/nav.xhtml', navXhtml, entry)
    zip.file('OEBPS/toc.ncx', ncx, entry)
    zip.file('OEBPS/css/book.css', css, entry)
    for (const item of spine) {
        if (item.id !== 'nav') zip.file(`OEBPS/${item.href}`, item.xhtml, entry)
    }
    for (const res of resources) {
        // images are already compressed formats
        zip.file(`OEBPS/${res.href}`, res.data, { compression: res.mediaType === 'image/svg+xml' ? 'DEFLATE' : 'STORE', ...entry })
    }

    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 9 } })
    const blob = new Blob([bytes as BlobPart], { type: 'application/epub+zip' })

    return { blob, bytes, spine, toc, css, resources, warnings, title, author, language, identifier }
}

/**
 * Generate the EPUB as a Blob (kept for callers that only need the file).
 */
export async function generateEpubBlob(
    folderNode: BinderNode,
    documents: Map<string, Document>,
    options: EpubBuildOptions
): Promise<Blob> {
    return (await buildEpub(folderNode, documents, options)).blob
}
