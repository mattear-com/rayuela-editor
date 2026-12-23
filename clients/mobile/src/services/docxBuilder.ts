/**
 * DOCX Builder — turns the editor's HTML into a Word document that behaves like a
 * manuscript written in Word: real styles (Title, Heading 1–6, Quote, Caption, Code,
 * footnote text), real numbered/bulleted lists, real footnotes and comments, a TOC
 * field, bookmarks, hyperlinks, header rows in tables and images at their own ratio.
 *
 * It has no dependency on the app stores, so it can be tested in isolation; the
 * caller (wordCompiler.ts) feeds it documents, comments and platform hooks.
 */
import {
    Document as DocxDocument,
    Paragraph,
    TextRun,
    HeadingLevel,
    ImageRun,
    AlignmentType,
    Header,
    Footer,
    PageNumber,
    Table,
    TableRow,
    TableCell,
    WidthType,
    BorderStyle,
    ShadingType,
    LevelFormat,
    ExternalHyperlink,
    InternalHyperlink,
    Bookmark,
    FootnoteReferenceRun,
    CommentRangeStart,
    CommentRangeEnd,
    CommentReference,
    ImportedXmlComponent,
    TableLayoutType,
    VerticalAlign
} from 'docx'
import type { CompileOptions } from './compileTypes'

// ───────────────────────────── Public types ─────────────────────────────

export interface DocxCommentInput {
    author?: string
    date?: string
    content: string
    /** Text the comment is attached to; when it cannot be found the comment goes on the first paragraph */
    selectedText?: string
    replies?: Array<{ author?: string; content: string; date?: string }>
}

export interface DocxFootnoteInput {
    content: string
    /** Text after which the footnote reference is placed */
    anchorText?: string
}

export interface DocxPart {
    title: string
    html: string
    comments?: DocxCommentInput[]
    footnotes?: DocxFootnoteInput[]
}

export interface DocxBuildHooks {
    /** Resolve any image src (app protocols, remote URLs…) to a data URL */
    resolveImage?: (src: string) => Promise<string | null>
    /** Convert a format Word cannot show (WebP, SVG…) to a PNG data URL */
    rasterizeImage?: (dataUrl: string) => Promise<string | null>
    /** Pixel size of an image whose header could not be read */
    measureImage?: (dataUrl: string) => Promise<{ width: number; height: number } | null>
    /** Render a LaTeX formula to a PNG data URL (returns the capture scale used) */
    renderMath?: (formula: string) => Promise<{ dataUrl: string; scale: number } | null>
}

export interface DocxLabels {
    tocTitle: string
    tocPlaceholder: string
    audio: string
    formula: string
    imageMissing: string
}

export interface DocxBuildOptions extends CompileOptions {
    /** BCP-47 tag for proofing (es-ES, en-US…). Detected from the text when omitted. */
    language?: string
    labels?: Partial<DocxLabels>
    /** Application name written to the document properties */
    generator?: string
}

const DEFAULT_LABELS: DocxLabels = {
    tocTitle: 'Table of Contents',
    tocPlaceholder: 'Update this field to build the table of contents.',
    audio: 'Audio recording',
    formula: 'Formula',
    imageMissing: 'Image'
}

// ───────────────────────────── Language ─────────────────────────────

const LANGUAGE_TAGS: Record<string, string> = {
    es: 'es-ES', en: 'en-US', pt: 'pt-BR', it: 'it-IT', fr: 'fr-FR', de: 'de-DE', ca: 'ca-ES'
}

const STOPWORDS: Record<string, string[]> = {
    es: ['el', 'la', 'los', 'las', 'que', 'de', 'y', 'en', 'un', 'una', 'por', 'con', 'para', 'pero', 'como', 'más', 'su', 'se', 'del', 'al', 'lo', 'no', 'es', 'había', 'era'],
    en: ['the', 'and', 'of', 'to', 'in', 'that', 'was', 'he', 'she', 'it', 'with', 'for', 'his', 'her', 'had', 'but', 'not', 'you', 'were', 'they', 'this', 'from', 'have', 'is', 'at'],
    pt: ['o', 'a', 'os', 'as', 'que', 'de', 'e', 'em', 'um', 'uma', 'por', 'com', 'para', 'mas', 'como', 'mais', 'seu', 'não', 'do', 'da', 'ao', 'é', 'foi', 'ele', 'ela', 'você', 'isso'],
    it: ['il', 'lo', 'la', 'gli', 'le', 'che', 'di', 'e', 'in', 'un', 'una', 'per', 'con', 'ma', 'come', 'più', 'suo', 'non', 'del', 'della', 'è', 'era', 'sono', 'anche', 'questo'],
    fr: ['le', 'la', 'les', 'que', 'de', 'et', 'en', 'un', 'une', 'pour', 'avec', 'mais', 'comme', 'plus', 'son', 'ne', 'pas', 'du', 'des', 'au', 'est', 'était', 'il', 'elle', 'dans'],
    de: ['der', 'die', 'das', 'und', 'von', 'zu', 'in', 'ein', 'eine', 'mit', 'für', 'aber', 'wie', 'nicht', 'ist', 'war', 'er', 'sie', 'es', 'auf', 'den', 'dem', 'sich', 'auch', 'ich']
}

/** Guess the language of a text from its most common function words. */
export function detectLanguage(text: string): string | undefined {
    const words = text.slice(0, 40000).toLowerCase().match(/[\p{L}]+/gu)
    if (!words || words.length < 20) return undefined
    const scores: Record<string, number> = {}
    for (const [lang, list] of Object.entries(STOPWORDS)) {
        const set = new Set(list)
        scores[lang] = words.reduce((n, w) => n + (set.has(w) ? 1 : 0), 0)
    }
    const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1])
    const [best, second] = ranked
    if (best[1] < words.length * 0.08) return undefined
    if (second && best[1] < second[1] * 1.15) return undefined
    return best[0]
}

/** Normalise "es", "es_AR", "ES-ar" → a tag Word understands ("es-ES", "es-AR"). */
export function toLanguageTag(lang?: string): string | undefined {
    if (!lang) return undefined
    const m = lang.trim().replace('_', '-').match(/^([a-zA-Z]{2,3})(?:-([a-zA-Z]{2}))?/)
    if (!m) return undefined
    const base = m[1].toLowerCase()
    if (m[2]) return `${base}-${m[2].toUpperCase()}`
    return LANGUAGE_TAGS[base] || base
}

// ───────────────────────────── Images ─────────────────────────────

type DocxImageType = 'png' | 'jpg' | 'gif' | 'bmp'

function decodeDataUrl(dataUrl: string): Uint8Array | null {
    const comma = dataUrl.indexOf(',')
    if (!dataUrl.startsWith('data:') || comma < 0) return null
    const meta = dataUrl.slice(0, comma)
    const body = dataUrl.slice(comma + 1)
    try {
        if (/;base64/i.test(meta)) {
            const bin = atob(body.replace(/\s+/g, ''))
            const bytes = new Uint8Array(bin.length)
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
            return bytes
        }
        return new TextEncoder().encode(decodeURIComponent(body))
    } catch {
        return null
    }
}

/** Identify the real image format from its bytes (the declared MIME type is often wrong). */
export function sniffImageType(b: Uint8Array): DocxImageType | null {
    if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
    if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8) return 'jpg'
    if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif'
    if (b.length > 26 && b[0] === 0x42 && b[1] === 0x4d) return 'bmp'
    return null
}

/** Read pixel dimensions straight from the file header (no DOM image loading needed). */
export function readImageSize(b: Uint8Array, type: DocxImageType): { width: number; height: number } | null {
    const be16 = (o: number) => (b[o] << 8) | b[o + 1]
    const be32 = (o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
    const le16 = (o: number) => b[o] | (b[o + 1] << 8)
    const le32 = (o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
    let size: { width: number; height: number } | null = null
    if (type === 'png' && b.length >= 24) size = { width: be32(16), height: be32(20) }
    else if (type === 'gif' && b.length >= 10) size = { width: le16(6), height: le16(8) }
    else if (type === 'bmp' && b.length >= 26) size = { width: le32(18), height: Math.abs(le32(22) | 0) }
    else if (type === 'jpg') {
        let o = 2
        while (o + 9 < b.length) {
            if (b[o] !== 0xff) { o++; continue }
            const marker = b[o + 1]
            if (marker === 0xff) { o++; continue }
            // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size
            if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
                size = { width: be16(o + 7), height: be16(o + 5) }
                break
            }
            if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { o += 2; continue }
            o += 2 + be16(o + 2)
        }
    }
    if (!size || !(size.width > 0) || !(size.height > 0)) return null
    return size
}

interface PreparedImage { data: Uint8Array; type: DocxImageType; width: number; height: number }

// ───────────────────────────── Colours ─────────────────────────────

const NAMED_COLORS: Record<string, string> = {
    black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF',
    yellow: 'FFFF00', orange: 'FFA500', purple: '800080', gray: '808080', grey: '808080',
    silver: 'C0C0C0', maroon: '800000', navy: '000080', teal: '008080', olive: '808000',
    lime: '00FF00', aqua: '00FFFF', cyan: '00FFFF', fuchsia: 'FF00FF', magenta: 'FF00FF',
    pink: 'FFC0CB', brown: 'A52A2A'
}

/** CSS colour → RRGGBB (alpha is blended on white, which is what the page looks like). */
export function cssColorToHex(value: string | null | undefined): string | undefined {
    if (!value) return undefined
    const v = value.trim().toLowerCase().replace(/\s*!important$/, '')
    const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0').toUpperCase()
    const blend = (r: number, g: number, b: number, a: number) =>
        hex(r * a + 255 * (1 - a)) + hex(g * a + 255 * (1 - a)) + hex(b * a + 255 * (1 - a))
    let m = v.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/)
    if (m) return (m[1] + m[1] + m[2] + m[2] + m[3] + m[3]).toUpperCase()
    m = v.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/)
    if (m) {
        if (!m[2]) return m[1].toUpperCase()
        const n = parseInt(m[1], 16)
        return blend((n >> 16) & 255, (n >> 8) & 255, n & 255, parseInt(m[2], 16) / 255)
    }
    m = v.match(/^rgba?\(\s*([\d.]+)(%?)\s*[,\s]\s*([\d.]+)(%?)\s*[,\s]\s*([\d.]+)(%?)\s*(?:[,/]\s*([\d.]+)(%?))?\s*\)$/)
    if (m) {
        const ch = (n: string, pct: string) => (pct ? (parseFloat(n) * 255) / 100 : parseFloat(n))
        const a = m[7] === undefined ? 1 : (m[8] ? parseFloat(m[7]) / 100 : parseFloat(m[7]))
        if (a <= 0) return undefined
        return blend(ch(m[1], m[2]), ch(m[3], m[4]), ch(m[5], m[6]), Math.min(1, a))
    }
    return NAMED_COLORS[v]
}

function styleValue(el: Element, prop: string): string | undefined {
    const style = el.getAttribute('style')
    if (!style) return undefined
    for (const decl of style.split(';')) {
        const idx = decl.indexOf(':')
        if (idx < 0) continue
        if (decl.slice(0, idx).trim().toLowerCase() === prop) return decl.slice(idx + 1).trim()
    }
    return undefined
}

type Align = 'left' | 'center' | 'right' | 'justify'

function alignOf(el: Element): Align | undefined {
    const raw = (styleValue(el, 'text-align') || el.getAttribute('data-text-align') || el.getAttribute('align') || '').toLowerCase()
    if (raw === 'center' || raw === 'right' || raw === 'justify' || raw === 'left') return raw
    if (raw === 'end') return 'right'
    if (raw === 'start') return 'left'
    return undefined
}

const ALIGNMENT = {
    left: AlignmentType.LEFT,
    center: AlignmentType.CENTER,
    right: AlignmentType.RIGHT,
    justify: AlignmentType.JUSTIFIED
} as const

// ───────────────────────────── Raw XML helpers ─────────────────────────────

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'

/** A run the docx library has no class for (field characters of a multi-paragraph field). */
function rawRun(inner: string): any {
    const wrapper = ImportedXmlComponent.fromXmlString(`<w:r ${W_NS}>${inner}</w:r>`) as any
    // fromXmlString returns a nameless wrapper around the parsed element
    return wrapper.root?.[0] ?? wrapper
}

function xmlEscape(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Characters XML 1.0 cannot carry would make Word refuse the whole file. */
function cleanText(text: string): string {
    // eslint-disable-next-line no-control-regex
    return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
}

// ───────────────────────────── Build state ─────────────────────────────

interface Fmt {
    bold?: boolean
    italic?: boolean
    underline?: boolean
    strike?: boolean
    sup?: boolean
    sub?: boolean
    code?: boolean
    color?: string
    fill?: string
    highlight?: boolean
    link?: boolean
    pre?: boolean
    size?: number
}

interface Ctx {
    out: any[]
    inTable: boolean
    quote: boolean
    maxWidthPx: number
    align?: Align
    baseFmt: Fmt
    noFootnotes?: boolean
}

interface ListRef { key: string; instance: number }

interface State {
    options: DocxBuildOptions
    labels: DocxLabels
    hooks: DocxBuildHooks
    headingShift: number
    pendingPageBreak: boolean
    pendingEmpty: boolean
    afterTable: boolean
    lastKind: 'p' | 'other' | 'none'
    footnotes: Record<string, { children: Paragraph[] }>
    footnoteCount: number
    footnoteDefs: Map<string, Element>
    usedFootnoteDefs: Set<string>
    comments: Array<{ id: number; author?: string; date?: Date; initials?: string; children: Paragraph[] }>
    commentById: Map<number, { started: boolean; ended: boolean }>
    numbering: Map<string, any>
    listInstance: number
    headings: Array<{ level: number; text: string; bookmark: string }>
    bookmarkCount: number
    imageCount: number
    pageHeightPx: number
}

const TOC_BOOKMARK = '_Toc'
const MARK_COMMENT_START = 'data-rayuela-cs'
const MARK_COMMENT_END = 'data-rayuela-ce'
const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'TABLE',
    'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'HR', 'FIGURE', 'FIGCAPTION', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'ASIDE', 'DL', 'DT', 'DD'])

function isBlockElement(node: Node): boolean {
    return node.nodeType === 1 && BLOCK_TAGS.has((node as Element).tagName.toUpperCase())
}

function hasVisibleContent(el: Element): boolean {
    if ((el.textContent || '').replace(/[\s\u00a0\u200b]/g, '') !== '') return true
    return !!el.querySelector('img, [data-type="math-block"], [data-type="math-inline"], audio')
}

// ───────────────────────────── Inline content ─────────────────────────────

function runProps(fmt: Fmt): Record<string, any> {
    const props: Record<string, any> = {}
    if (fmt.bold) props.bold = true
    if (fmt.italic) props.italics = true
    if (fmt.underline) props.underline = {}
    if (fmt.strike) props.strike = true
    if (fmt.sup) props.superScript = true
    if (fmt.sub) props.subScript = true
    if (fmt.size) props.size = fmt.size
    if (fmt.color && !fmt.link) props.color = fmt.color
    if (fmt.highlight) props.highlight = 'yellow'
    else if (fmt.fill) props.shading = { type: ShadingType.CLEAR, color: 'auto', fill: fmt.fill }
    if (fmt.code) props.style = 'CodeChar'
    else if (fmt.link) props.style = 'Hyperlink'
    return props
}

function textRuns(S: State, text: string, fmt: Fmt, ctx: Ctx): any[] {
    const out: any[] = []
    let value = cleanText(text)
    if (!fmt.pre) value = value.replace(/[ \t\r\n\f]+/g, ' ')
    else value = value.replace(/\t/g, '    ')
    if (!value) return out

    const pushText = (chunk: string) => {
        if (chunk) out.push(new TextRun({ text: chunk, ...runProps(fmt) }))
    }

    if (ctx.noFootnotes || S.footnoteDefs.size === 0 || !value.includes('[^')) {
        pushText(value)
        return out
    }
    // [^ref] markers that have a definition become real Word footnotes
    const re = /\[\^([^\]\s]+)\]/g
    let last = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(value)) !== null) {
        const def = S.footnoteDefs.get(m[1])
        if (!def) continue
        pushText(value.slice(last, m.index))
        last = m.index + m[0].length
        const id = ++S.footnoteCount
        S.usedFootnoteDefs.add(m[1])
        S.footnotes[String(id)] = { children: [] }
        out.push({ __footnote: id, def })
    }
    pushText(value.slice(last))
    return out
}

function fmtForElement(el: Element, fmt: Fmt): Fmt {
    const tag = el.tagName.toUpperCase()
    const next: Fmt = { ...fmt }
    switch (tag) {
        case 'STRONG': case 'B': next.bold = true; break
        case 'EM': case 'I': case 'CITE': case 'DFN': next.italic = true; break
        case 'U': case 'INS': next.underline = true; break
        case 'S': case 'DEL': case 'STRIKE': next.strike = true; break
        case 'SUP': next.sup = true; next.sub = false; break
        case 'SUB': next.sub = true; next.sup = false; break
        case 'CODE': case 'KBD': case 'SAMP': case 'TT': next.code = true; break
        case 'MARK': {
            const fill = cssColorToHex(el.getAttribute('data-color') || styleValue(el, 'background-color') || styleValue(el, 'background'))
            if (fill) next.fill = fill
            else next.highlight = true
            break
        }
    }
    const weight = styleValue(el, 'font-weight')
    if (weight) {
        if (/^(bold|bolder|[6-9]00)$/.test(weight)) next.bold = true
        else if (/^(normal|[1-4]00)$/.test(weight)) next.bold = false
    }
    const fontStyle = styleValue(el, 'font-style')
    if (fontStyle === 'italic' || fontStyle === 'oblique') next.italic = true
    else if (fontStyle === 'normal') next.italic = false
    const deco = styleValue(el, 'text-decoration') || styleValue(el, 'text-decoration-line')
    if (deco) {
        if (deco.includes('underline')) next.underline = true
        if (deco.includes('line-through')) next.strike = true
    }
    const valign = styleValue(el, 'vertical-align')
    if (valign === 'super') next.sup = true
    else if (valign === 'sub') next.sub = true
    const color = cssColorToHex(styleValue(el, 'color'))
    if (color) next.color = color
    if (tag !== 'MARK') {
        const bg = cssColorToHex(styleValue(el, 'background-color'))
        if (bg && bg !== 'FFFFFF') next.fill = bg
    }
    return next
}

async function inlineNodes(S: State, nodes: Node[], fmt: Fmt, ctx: Ctx): Promise<any[]> {
    const out: any[] = []
    for (const node of nodes) {
        if (node.nodeType === 3) {
            out.push(...textRuns(S, node.textContent || '', fmt, ctx))
            continue
        }
        if (node.nodeType !== 1) continue
        const el = node as Element
        const tag = el.tagName.toUpperCase()

        if (el.hasAttribute(MARK_COMMENT_START)) {
            const id = Number(el.getAttribute(MARK_COMMENT_START))
            const entry = S.commentById.get(id)
            if (entry && !entry.started) {
                entry.started = true
                out.push(new CommentRangeStart(id))
            }
            continue
        }
        if (el.hasAttribute(MARK_COMMENT_END)) {
            const id = Number(el.getAttribute(MARK_COMMENT_END))
            const entry = S.commentById.get(id)
            if (entry && entry.started && !entry.ended) {
                entry.ended = true
                out.push(new CommentRangeEnd(id))
                out.push(new TextRun({ children: [new CommentReference(id) as any] }))
            }
            continue
        }

        if (tag === 'BR') {
            out.push(new TextRun({ break: 1 }))
            continue
        }
        if (tag === 'IMG') {
            const image = await imageRun(S, el, ctx)
            if (image) out.push(image)
            continue
        }
        if (tag === 'AUDIO' || tag === 'VIDEO' || tag === 'SCRIPT' || tag === 'STYLE') {
            if (tag === 'AUDIO') out.push(new TextRun({ text: `[${S.labels.audio}]`, italics: true, color: '808080' }))
            continue
        }
        if (el.getAttribute('data-type') === 'math-inline' || el.getAttribute('data-type') === 'math-block') {
            const formula = el.getAttribute('formula') || el.getAttribute('data-formula') || el.textContent || ''
            out.push(...await mathRuns(S, formula, ctx))
            continue
        }
        if (tag === 'A') {
            const href = (el.getAttribute('href') || '').trim()
            const children = await inlineNodes(S, Array.from(el.childNodes), fmtForElement(el, { ...fmt, link: /^(https?:|mailto:|tel:|ftp:)/i.test(href) }), ctx)
            if (/^(https?:|mailto:|tel:|ftp:)/i.test(href) && children.length > 0 && children.every(isHyperlinkChild)) {
                out.push(new ExternalHyperlink({ link: href, children }))
            } else {
                out.push(...children)
            }
            continue
        }
        // Block elements nested in inline context (rare, malformed HTML): keep their text
        out.push(...await inlineNodes(S, Array.from(el.childNodes), fmtForElement(el, fmt), ctx))
    }
    return out
}

function isHyperlinkChild(child: any): boolean {
    return child instanceof TextRun || child instanceof ImageRun || child instanceof CommentRangeStart || child instanceof CommentRangeEnd
}

/** Replace footnote placeholders by reference runs and fill in the footnote bodies. */
async function resolveFootnotes(S: State, children: any[], ctx: Ctx): Promise<any[]> {
    const out: any[] = []
    for (const child of children) {
        if (child && child.__footnote) {
            const id = child.__footnote as number
            const def = child.def as Element
            const body = await inlineNodes(S, Array.from(def.childNodes), {}, { ...ctx, noFootnotes: true, inTable: true })
            S.footnotes[String(id)] = {
                children: [new Paragraph({ style: 'FootnoteText', children: [new TextRun({ text: ' ' }), ...body] })]
            }
            out.push(new FootnoteReferenceRun(id))
        } else {
            out.push(child)
        }
    }
    return out
}

async function mathRuns(S: State, formula: string, ctx: Ctx): Promise<any[]> {
    const fallback = () => [new TextRun({ text: formula.trim() || `[${S.labels.formula}]`, style: 'CodeChar' })]
    if (!S.hooks.renderMath || !formula.trim()) return fallback()
    try {
        const rendered = await S.hooks.renderMath(formula)
        if (!rendered) return fallback()
        const prepared = await prepareImage(S, rendered.dataUrl)
        if (!prepared) return fallback()
        const scale = rendered.scale > 0 ? rendered.scale : 1
        let width = prepared.width / scale
        let height = prepared.height / scale
        if (width > ctx.maxWidthPx) {
            height = height * (ctx.maxWidthPx / width)
            width = ctx.maxWidthPx
        }
        S.imageCount++
        return [new ImageRun({
            data: prepared.data,
            type: prepared.type,
            transformation: { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) },
            altText: { name: `Formula ${S.imageCount}`, description: formula, title: S.labels.formula }
        })]
    } catch {
        return fallback()
    }
}

async function prepareImage(S: State, src: string): Promise<PreparedImage | null> {
    let dataUrl: string | null = src
    if (!src.startsWith('data:')) {
        dataUrl = S.hooks.resolveImage ? await S.hooks.resolveImage(src).catch(() => null) : null
    }
    if (!dataUrl || !dataUrl.startsWith('data:')) return null
    let bytes = decodeDataUrl(dataUrl)
    if (!bytes || bytes.length === 0) return null
    let type = sniffImageType(bytes)
    if (!type) {
        // WebP, SVG, AVIF…: Word cannot display them, rasterise to PNG
        const png = S.hooks.rasterizeImage ? await S.hooks.rasterizeImage(dataUrl).catch(() => null) : null
        if (!png) return null
        bytes = decodeDataUrl(png)
        type = bytes ? sniffImageType(bytes) : null
        if (!bytes || !type) return null
        dataUrl = png
    }
    let size = readImageSize(bytes, type)
    if (!size && S.hooks.measureImage) size = await S.hooks.measureImage(dataUrl).catch(() => null)
    if (!size || !(size.width > 0) || !(size.height > 0)) size = { width: 400, height: 300 }
    return { data: bytes, type, width: size.width, height: size.height }
}

async function imageRun(S: State, el: Element, ctx: Ctx, forcedMaxWidth?: number): Promise<any | null> {
    const src = el.getAttribute('src') || ''
    const alt = (el.getAttribute('alt') || '').trim()
    const prepared = src ? await prepareImage(S, src) : null
    if (!prepared) {
        const label = alt || S.labels.imageMissing
        return new TextRun({ text: `[${label}]`, italics: true, color: '808080' })
    }
    const maxWidth = Math.max(16, Math.floor(forcedMaxWidth ?? ctx.maxWidthPx))
    const ratio = prepared.height / prepared.width

    // Honour the size the author gave the image in the editor (percentage of the text column or pixels)
    const requested = (el.getAttribute('width') || styleValue(el, 'width') || '').trim()
    let width = Math.min(prepared.width, maxWidth)
    const pct = requested.match(/^([\d.]+)%$/)
    const px = requested.match(/^([\d.]+)(px)?$/)
    if (pct) {
        const fraction = Math.max(0.05, Math.min(1, parseFloat(pct[1]) / 100))
        // 100% is the editor default and means "as large as it is, at most the column"
        width = fraction >= 1 ? Math.min(prepared.width, maxWidth) : maxWidth * fraction
    } else if (px && parseFloat(px[1]) > 0) {
        width = Math.min(parseFloat(px[1]), maxWidth)
    }
    let height = width * ratio
    const maxHeight = S.pageHeightPx * 0.9
    if (height > maxHeight) {
        height = maxHeight
        width = height / ratio
    }
    S.imageCount++
    return new ImageRun({
        data: prepared.data,
        type: prepared.type,
        transformation: { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) },
        altText: { name: `Image ${S.imageCount}`, description: alt || undefined, title: (el.getAttribute('title') || alt || '').trim() || undefined }
    })
}

// ───────────────────────────── Block content ─────────────────────────────

interface ParaOpts {
    style?: string
    heading?: (typeof HeadingLevel)[keyof typeof HeadingLevel]
    align?: Align
    numbering?: { reference: string; level: number; instance: number }
    indent?: { left?: number; hanging?: number; firstLine?: number }
    spacing?: { before?: number; after?: number; line?: number }
    keepNext?: boolean
    kind?: 'p' | 'other'
}

function emitParagraph(S: State, ctx: Ctx, children: any[], opts: ParaOpts = {}): void {
    const kind = opts.kind || 'p'
    const options: Record<string, any> = { children }
    if (opts.style) options.style = opts.style
    if (opts.heading) options.heading = opts.heading
    const align = opts.align || ctx.align
    // "left" is only written when it overrides something (a centred cell, a centred style)
    if (align && (align !== 'left' || (ctx.align && ctx.align !== 'left'))) options.alignment = ALIGNMENT[align]
    if (opts.numbering) options.numbering = opts.numbering
    if (opts.indent) options.indent = opts.indent
    if (opts.keepNext) options.keepNext = true
    let spacing = opts.spacing ? { ...opts.spacing } : undefined

    if (!ctx.inTable) {
        if (S.pendingPageBreak) {
            options.pageBreakBefore = true
            S.pendingPageBreak = false
            S.pendingEmpty = false
        } else if (S.pendingEmpty && kind === 'p' && S.lastKind === 'p') {
            // One blank line the author left between two paragraphs is kept; runs of them collapse
            ctx.out.push(new Paragraph({ children: [] }))
        }
        if (S.afterTable && !spacing?.before) spacing = { ...(spacing || {}), before: 200 }
        S.pendingEmpty = false
        S.afterTable = false
        S.lastKind = kind
    }
    if (spacing) options.spacing = spacing
    ctx.out.push(new Paragraph(options))
}

function emitPageBreak(S: State, ctx: Ctx): void {
    if (ctx.inTable) return
    // Applied as "page break before" on whatever comes next, so no empty paragraph is left behind
    if (S.lastKind !== 'none') S.pendingPageBreak = true
    S.pendingEmpty = false
}

/**
 * Whitespace at the edges of a block is not rendered by a browser; in Word it would show
 * as a stray indent or trailing space, so it is removed from the DOM before conversion.
 */
function trimBlockEdges(nodes: Node[]): void {
    const edgeText = (list: Node[], fromEnd: boolean): Text | null => {
        const ordered = fromEnd ? [...list].reverse() : list
        for (const node of ordered) {
            if (node.nodeType === 3) {
                if ((node.textContent || '') === '') continue
                return node as Text
            }
            if (node.nodeType !== 1) continue
            const el = node as Element
            const tag = el.tagName.toUpperCase()
            if (tag === 'IMG' || tag === 'BR' || el.hasAttribute('data-type')) return null
            if (el.hasAttribute(MARK_COMMENT_START) || el.hasAttribute(MARK_COMMENT_END)) continue
            const inner = edgeText(Array.from(el.childNodes), fromEnd)
            if (inner || el.childNodes.length > 0) return inner
        }
        return null
    }
    const first = edgeText(nodes, false)
    if (first) first.data = first.data.replace(/^[ \t\r\n\f]+/, '')
    const last = edgeText(nodes, true)
    if (last) last.data = last.data.replace(/[ \t\r\n\f]+$/, '')
}

async function emitInlineParagraph(S: State, ctx: Ctx, nodes: Node[], opts: ParaOpts = {}, fmt?: Fmt): Promise<boolean> {
    trimBlockEdges(nodes)
    const children = await resolveFootnotes(S, await inlineNodes(S, nodes, fmt || ctx.baseFmt, ctx), ctx)
    if (children.length === 0) return false
    emitParagraph(S, ctx, children, opts)
    return true
}

function onlyImages(el: Element): boolean {
    if (!el.querySelector('img')) return false
    return (el.textContent || '').replace(/[\s\u00a0\u200b]/g, '') === ''
}

const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6]

async function emitHeading(S: State, ctx: Ctx, level: number, nodes: Node[], plainText: string, align?: Align): Promise<void> {
    const lvl = Math.max(1, Math.min(6, level))
    const text = plainText.replace(/\s+/g, ' ').trim()
    let children = await resolveFootnotes(S, await inlineNodes(S, nodes, {}, ctx), ctx)
    if (children.length === 0) return
    if (!ctx.inTable && text) {
        const bookmark = `${TOC_BOOKMARK}${String(++S.bookmarkCount).padStart(6, '0')}`
        S.headings.push({ level: lvl, text, bookmark })
        children = [new Bookmark({ id: bookmark, children })]
    }
    emitParagraph(S, ctx, children, { heading: HEADINGS[lvl - 1], align, kind: 'other' })
}

function sceneBreakText(options: DocxBuildOptions): string {
    switch (options.sectionOrnament) {
        case 'fleuron': return '❧'
        case 'dinkus': return '⁂'
        case 'line': return '———'
        default: return '* * *'
    }
}

async function blockNodes(S: State, ctx: Ctx, nodes: Node[], paraOpts: ParaOpts = {}): Promise<void> {
    let inlineBuffer: Node[] = []
    const flushInline = async () => {
        if (inlineBuffer.length === 0) return
        const buffered = inlineBuffer
        inlineBuffer = []
        const hasContent = buffered.some(n => n.nodeType === 3
            ? (n.textContent || '').trim() !== ''
            : true)
        if (!hasContent) return
        await emitInlineParagraph(S, ctx, buffered, { ...paraOpts, style: paraOpts.style || (ctx.quote ? 'Quote' : undefined) })
    }

    for (const node of nodes) {
        if (!isBlockElement(node)) {
            if (node.nodeType === 1 || node.nodeType === 3) inlineBuffer.push(node)
            continue
        }
        await flushInline()
        await blockElement(S, ctx, node as Element, paraOpts)
    }
    await flushInline()
}

async function blockElement(S: State, ctx: Ctx, el: Element, paraOpts: ParaOpts = {}): Promise<void> {
    const tag = el.tagName.toUpperCase()

    if (tag === 'P') {
        if (!hasVisibleContent(el)) {
            if (!ctx.inTable && S.lastKind === 'p') S.pendingEmpty = true
            return
        }
        const align = alignOf(el)
        if (onlyImages(el)) {
            const imgAlign = alignOf(el.querySelector('img')!) || align || S.options.imageAlignment || 'center'
            await emitInlineParagraph(S, ctx, Array.from(el.childNodes), { align: imgAlign, kind: 'other', spacing: { before: 120, after: 120 } })
            return
        }
        await emitInlineParagraph(S, ctx, Array.from(el.childNodes), {
            ...paraOpts,
            align: align || paraOpts.align,
            style: paraOpts.style || (ctx.quote ? 'Quote' : undefined)
        })
        return
    }

    if (/^H[1-6]$/.test(tag)) {
        if (!hasVisibleContent(el)) return
        await emitHeading(S, ctx, Number(tag[1]) + S.headingShift, Array.from(el.childNodes), el.textContent || '', alignOf(el))
        return
    }

    if (tag === 'UL' || tag === 'OL') {
        await listElement(S, ctx, el, 0, null)
        return
    }

    if (tag === 'BLOCKQUOTE') {
        await blockNodes(S, { ...ctx, quote: true }, Array.from(el.childNodes))
        return
    }

    if (tag === 'PRE') {
        const code = cleanText(el.textContent || '').replace(/\r\n?/g, '\n').replace(/\n$/, '')
        const lines = code.split('\n')
        lines.forEach((line, i) => {
            emitParagraph(S, ctx, [new TextRun({ text: line.replace(/\t/g, '    ') })], {
                style: 'Code',
                kind: 'other',
                spacing: {
                    before: i === 0 ? 120 : 0,
                    after: i === lines.length - 1 ? 200 : 0
                }
            })
        })
        return
    }

    if (tag === 'HR') {
        if (el.classList.contains('page-break')) {
            emitPageBreak(S, ctx)
            return
        }
        emitParagraph(S, ctx, [new TextRun({ text: sceneBreakText(S.options) })], { style: 'SceneBreak', kind: 'other' })
        return
    }

    if (tag === 'TABLE') {
        await tableElement(S, ctx, el)
        return
    }

    if (tag === 'FIGURE') {
        const caption = el.querySelector('figcaption')
        const rest = Array.from(el.childNodes).filter(n => n !== caption)
        const img = el.querySelector('img')
        if (img && !el.querySelector('table')) {
            await emitInlineParagraph(S, ctx, rest, {
                align: alignOf(img) || alignOf(el) || S.options.imageAlignment || 'center',
                kind: 'other',
                keepNext: !!caption,
                spacing: { before: 120, after: caption ? 60 : 120 }
            })
        } else {
            await blockNodes(S, ctx, rest)
        }
        if (caption && hasVisibleContent(caption)) {
            await emitInlineParagraph(S, ctx, Array.from(caption.childNodes), { style: 'Caption', kind: 'other' })
        }
        return
    }

    if (tag === 'DIV') {
        if (el.hasAttribute('data-page-break') || el.classList.contains('page-break-node')) {
            emitPageBreak(S, ctx)
            return
        }
        if (el.getAttribute('data-type') === 'math-block') {
            const formula = el.getAttribute('formula') || el.getAttribute('data-formula') || el.textContent || ''
            const runs = await mathRuns(S, formula, ctx)
            emitParagraph(S, ctx, runs, { align: 'center', kind: 'other', spacing: { before: 120, after: 120 } })
            return
        }
    }

    // Generic containers (div, section, td content, li…): walk the children
    await blockNodes(S, { ...ctx, align: alignOf(el) || ctx.align }, Array.from(el.childNodes), paraOpts)
}

// ───────────────────────────── Lists ─────────────────────────────

const NUMBER_CYCLE = [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN]
const BULLET_CYCLE = ['•', '◦', '▪']

function listKey(el: Element): string {
    if (el.tagName.toUpperCase() === 'UL') return 'bullet'
    const type = el.getAttribute('type') || ''
    const start = parseInt(el.getAttribute('start') || '1', 10)
    return `num:${/^[aAiI1]$/.test(type) ? type : '1'}:${Number.isFinite(start) && start > 0 ? start : 1}`
}

/**
 * Numbering definition for a list. Every numbered list gets its own definition: counters in
 * Word belong to the abstract definition, so sharing one would let a later list continue
 * the numbers of an earlier one instead of restarting.
 */
function numberingReference(S: State, key: string, instance: number): string {
    const reference = key === 'bullet' ? 'rayuela-bullets' : `rayuela-list-${instance}`
    if (S.numbering.has(reference)) return reference
    const levels: any[] = []
    if (key === 'bullet') {
        for (let i = 0; i < 9; i++) {
            levels.push({
                level: i,
                format: LevelFormat.BULLET,
                text: BULLET_CYCLE[i % BULLET_CYCLE.length],
                alignment: AlignmentType.LEFT,
                style: { paragraph: { indent: { left: 720 * (i + 1), hanging: 360 } } }
            })
        }
    } else {
        const [, type, startRaw] = key.split(':')
        const start = parseInt(startRaw, 10) || 1
        const first = type === 'a' ? LevelFormat.LOWER_LETTER
            : type === 'A' ? LevelFormat.UPPER_LETTER
                : type === 'i' ? LevelFormat.LOWER_ROMAN
                    : type === 'I' ? LevelFormat.UPPER_ROMAN
                        : LevelFormat.DECIMAL
        for (let i = 0; i < 9; i++) {
            levels.push({
                level: i,
                format: i === 0 ? first : NUMBER_CYCLE[(i + (first === LevelFormat.DECIMAL ? 0 : 1)) % NUMBER_CYCLE.length],
                text: `%${i + 1}.`,
                start: i === 0 ? start : 1,
                alignment: AlignmentType.LEFT,
                style: { paragraph: { indent: { left: 720 * (i + 1), hanging: 360 } } }
            })
        }
    }
    S.numbering.set(reference, { reference, levels })
    return reference
}

async function listElement(S: State, ctx: Ctx, list: Element, depth: number, parent: ListRef | null): Promise<void> {
    const level = Math.min(depth, 8)
    const isTask = list.getAttribute('data-type') === 'taskList'
    const key = isTask ? 'task' : listKey(list)
    const current: ListRef = parent && parent.key === key ? parent : { key, instance: ++S.listInstance }
    const reference = isTask ? '' : numberingReference(S, key, current.instance)
    // Bullets share one definition (they have no counter); numbered lists have one each
    const numInstance = key === 'bullet' ? 0 : current.instance
    // Checklist items are plain indented paragraphs (Word has no checklist numbering)
    const style = ctx.quote ? 'Quote' : isTask ? undefined : 'ListParagraph'

    for (const li of Array.from(list.children)) {
        if (li.tagName.toUpperCase() !== 'LI') {
            if (/^(UL|OL)$/i.test(li.tagName)) await listElement(S, ctx, li, depth + 1, current)
            continue
        }
        let first = true
        const emitItemParagraph = async (nodes: Node[], align?: Align) => {
            const opts: ParaOpts = { style, align, kind: 'other' }
            let fmtNodes = nodes
            if (first && isTask) {
                const checked = li.getAttribute('data-checked') === 'true'
                opts.indent = { left: 720 * (level + 1), hanging: 360 }
                const box = li.ownerDocument!.createTextNode(checked ? '☒ ' : '☐ ')
                fmtNodes = [box, ...nodes]
            } else if (first) {
                opts.numbering = { reference, level, instance: numInstance }
            } else {
                // Second paragraph of the same item: aligned with the item text, no new number
                opts.indent = { left: 720 * (level + 1) }
            }
            const emitted = await emitInlineParagraph(S, ctx, fmtNodes, opts)
            if (emitted) first = false
        }

        let buffer: Node[] = []
        const flush = async () => {
            if (buffer.some(n => n.nodeType !== 3 || (n.textContent || '').trim() !== '')) await emitItemParagraph(buffer)
            buffer = []
        }
        // TipTap task items wrap their content in <label>…</label><div>…</div>
        const contentNodes: Node[] = []
        for (const child of Array.from(li.childNodes)) {
            if (child.nodeType === 1 && (child as Element).tagName.toUpperCase() === 'LABEL') continue
            if (isTask && child.nodeType === 1 && (child as Element).tagName.toUpperCase() === 'DIV') {
                contentNodes.push(...Array.from(child.childNodes))
            } else {
                contentNodes.push(child)
            }
        }
        for (const child of contentNodes) {
            if (!isBlockElement(child)) {
                buffer.push(child)
                continue
            }
            await flush()
            const childEl = child as Element
            const childTag = childEl.tagName.toUpperCase()
            if (childTag === 'UL' || childTag === 'OL') {
                if (first) {
                    // An item that holds only a nested list still needs its own number/bullet
                    await emitItemParagraphForce()
                }
                await listElement(S, ctx, childEl, depth + 1, current)
            } else if (childTag === 'P') {
                if (hasVisibleContent(childEl)) await emitItemParagraph(Array.from(childEl.childNodes), alignOf(childEl))
            } else {
                if (first) await emitItemParagraphForce()
                await blockElement(S, ctx, childEl, { indent: { left: 720 * (level + 1) } })
            }
        }
        await flush()
        if (first) await emitItemParagraphForce()

        async function emitItemParagraphForce() {
            if (!first) return
            if (isTask) {
                const checked = li.getAttribute('data-checked') === 'true'
                emitParagraph(S, ctx, [new TextRun({ text: checked ? '☒' : '☐' })], { style, kind: 'other', indent: { left: 720 * (level + 1), hanging: 360 } })
            } else {
                emitParagraph(S, ctx, [], { style, kind: 'other', numbering: { reference, level, instance: numInstance } })
            }
            first = false
        }
    }
}

// ───────────────────────────── Tables ─────────────────────────────

const TABLE_BORDER = { style: BorderStyle.SINGLE, size: 4, color: '999999' }

async function tableElement(S: State, ctx: Ctx, table: Element): Promise<void> {
    const rowEls: Element[] = []
    for (const child of Array.from(table.children)) {
        const t = child.tagName.toUpperCase()
        if (t === 'TR') rowEls.push(child)
        else if (t === 'THEAD' || t === 'TBODY' || t === 'TFOOT') {
            for (const tr of Array.from(child.children)) if (tr.tagName.toUpperCase() === 'TR') rowEls.push(tr)
        }
    }
    const cellsOf = (tr: Element) => Array.from(tr.children).filter(c => /^(TD|TH)$/i.test(c.tagName))
    const span = (c: Element, attr: string) => Math.max(1, parseInt(c.getAttribute(attr) || '1', 10) || 1)
    const rows = rowEls.filter(tr => cellsOf(tr).length > 0)
    if (rows.length === 0) return

    // Grid width, counting cells pushed right by row spans of earlier rows
    const carry: number[] = []
    let columns = 0
    for (const tr of rows) {
        let col = 0
        for (const cell of cellsOf(tr)) {
            while ((carry[col] || 0) > 0) col++
            const cs = span(cell, 'colspan')
            const rs = span(cell, 'rowspan')
            for (let i = 0; i < cs; i++) carry[col + i] = rs
            col += cs
        }
        columns = Math.max(columns, col, carry.length)
        for (let i = 0; i < carry.length; i++) if (carry[i] > 0) carry[i]--
    }
    columns = Math.max(1, Math.min(63, columns))

    const totalTwips = Math.floor(ctx.maxWidthPx * 15)
    const colTwips = Math.floor(totalTwips / columns)
    const caption = table.querySelector(':scope > caption')

    let headerOpen = true
    const tableRows: TableRow[] = []
    for (const tr of rows) {
        const cells = cellsOf(tr)
        const isHeaderRow = cells.every(c => c.tagName.toUpperCase() === 'TH')
        if (!isHeaderRow) headerOpen = false
        const tableCells: TableCell[] = []
        for (const cell of cells) {
            const isHeader = cell.tagName.toUpperCase() === 'TH'
            const cs = Math.min(span(cell, 'colspan'), columns)
            const rs = span(cell, 'rowspan')
            const cellCtx: Ctx = {
                out: [],
                inTable: true,
                quote: false,
                maxWidthPx: Math.max(24, (colTwips * cs) / 15 - 16),
                align: alignOf(cell),
                baseFmt: isHeader ? { bold: true } : {}
            }
            await blockNodes(S, cellCtx, Array.from(cell.childNodes))
            // A cell must end with a paragraph, and may not be empty
            if (cellCtx.out.length === 0 || !(cellCtx.out[cellCtx.out.length - 1] instanceof Paragraph)) {
                cellCtx.out.push(new Paragraph({ children: [] }))
            }
            const bg = cssColorToHex(styleValue(cell, 'background-color'))
            tableCells.push(new TableCell({
                children: cellCtx.out,
                columnSpan: cs > 1 ? cs : undefined,
                rowSpan: rs > 1 ? rs : undefined,
                width: { size: colTwips * cs, type: WidthType.DXA },
                verticalAlign: VerticalAlign.TOP,
                shading: bg ? { type: ShadingType.CLEAR, color: 'auto', fill: bg } : isHeader ? { type: ShadingType.CLEAR, color: 'auto', fill: 'F2F2F2' } : undefined
            }))
        }
        tableRows.push(new TableRow({ children: tableCells, tableHeader: isHeaderRow && headerOpen ? true : undefined, cantSplit: true }))
    }

    if (!ctx.inTable) {
        // Two adjacent tables would merge into one in Word
        if (S.afterTable) ctx.out.push(new Paragraph({ children: [] }))
        S.pendingEmpty = false
    } else if (ctx.out.length > 0 && ctx.out[ctx.out.length - 1] instanceof Table) {
        ctx.out.push(new Paragraph({ children: [] }))
    }
    if (caption && hasVisibleContent(caption)) {
        await emitInlineParagraph(S, ctx, Array.from(caption.childNodes), { style: 'Caption', kind: 'other', keepNext: true })
    }
    if (!ctx.inTable && S.pendingPageBreak) {
        // A table cannot carry "page break before": use an explicit break paragraph
        ctx.out.push(new Paragraph({ children: [], pageBreakBefore: true, spacing: { after: 0, line: 20 } }))
        S.pendingPageBreak = false
    }
    ctx.out.push(new Table({
        rows: tableRows,
        width: { size: colTwips * columns, type: WidthType.DXA },
        columnWidths: Array.from({ length: columns }, () => colTwips),
        layout: TableLayoutType.AUTOFIT,
        margins: { top: 60, bottom: 60, left: 100, right: 100 },
        borders: {
            top: TABLE_BORDER, bottom: TABLE_BORDER, left: TABLE_BORDER, right: TABLE_BORDER,
            insideHorizontal: TABLE_BORDER, insideVertical: TABLE_BORDER
        }
    }))
    if (!ctx.inTable) {
        S.afterTable = true
        S.lastKind = 'other'
    }
}

// ───────────────────────────── Footnotes & comments in the DOM ─────────────────────────────

const FOOTNOTE_DEF = /^\s*\[\^([^\]\s]+)\]:\s*/

/** Pull "[^1]: text" paragraphs out of the document; they become the footnote bodies. */
function extractFootnoteDefinitions(root: Element): Map<string, Element> {
    const defs = new Map<string, Element>()
    for (const p of Array.from(root.querySelectorAll('p'))) {
        if (p.closest('pre')) continue
        const m = (p.textContent || '').match(FOOTNOTE_DEF)
        if (!m) continue
        if (defs.has(m[1])) continue
        // Strip the "[^1]: " prefix, which may span several text nodes
        let toStrip = m[0].length
        const walker = root.ownerDocument!.createTreeWalker(p, 4 /* SHOW_TEXT */)
        let node = walker.nextNode()
        while (node && toStrip > 0) {
            const text = node.textContent || ''
            const cut = Math.min(text.length, toStrip)
            node.textContent = text.slice(cut)
            toStrip -= cut
            node = walker.nextNode()
        }
        defs.set(m[1], p)
        const prev = p.previousElementSibling
        p.remove()
        // The rule that separated the notes from the text is no longer needed
        if (prev && prev.tagName.toUpperCase() === 'HR' && !prev.nextElementSibling) prev.remove()
    }
    return defs
}

interface TextIndex { text: string; map: Array<{ node: Text; offset: number } | null> }

/** Flat, whitespace-normalised text of the document with a way back to the DOM position of each character. */
function indexText(root: Element): TextIndex {
    const map: TextIndex['map'] = []
    let text = ''
    let lastBlock: Element | null = null
    const walker = root.ownerDocument!.createTreeWalker(root, 4 /* SHOW_TEXT */)
    let node = walker.nextNode() as Text | null
    while (node) {
        const parent = node.parentElement
        if (parent && !parent.closest('pre, [data-type="math-block"], audio, script, style')) {
            let block: Element | null = parent
            while (block && block !== root && !BLOCK_TAGS.has(block.tagName.toUpperCase())) block = block.parentElement
            if (lastBlock && block !== lastBlock && text && !text.endsWith(' ')) {
                text += ' '
                map.push(null)
            }
            lastBlock = block
            const value = node.data
            for (let i = 0; i < value.length; i++) {
                const ch = value[i]
                if (/\s/.test(ch) || ch === '\u00a0') {
                    if (text.endsWith(' ') || text === '') continue
                    text += ' '
                } else {
                    text += ch
                }
                map.push({ node, offset: i })
            }
        }
        node = walker.nextNode() as Text | null
    }
    return { text, map }
}

function locate(index: TextIndex, needle: string): { start: { node: Text; offset: number }; end: { node: Text; offset: number } } | null {
    const wanted = needle.replace(/[\s\u00a0]+/g, ' ').trim()
    if (!wanted) return null
    const at = index.text.indexOf(wanted)
    if (at < 0) return null
    let s = at
    while (s < at + wanted.length && !index.map[s]) s++
    let e = at + wanted.length - 1
    while (e > s && !index.map[e]) e--
    const start = index.map[s]
    const last = index.map[e]
    if (!start || !last) return null
    return { start, end: { node: last.node, offset: last.offset + 1 } }
}

function insertMarker(doc: Document, pos: { node: Text; offset: number }, attr: string, value: string): void {
    const marker = doc.createElement('span')
    marker.setAttribute(attr, value)
    const { node, offset } = pos
    if (!node.parentNode) return
    if (offset <= 0) node.parentNode.insertBefore(marker, node)
    else if (offset >= node.data.length) node.parentNode.insertBefore(marker, node.nextSibling)
    else node.parentNode.insertBefore(marker, node.splitText(offset))
}

function validDate(value?: string): Date | undefined {
    if (!value) return undefined
    const d = new Date(value)
    return Number.isNaN(d.getTime()) ? undefined : d
}

function initialsOf(author?: string): string | undefined {
    if (!author) return undefined
    const initials = author.split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 3).toUpperCase()
    return initials || undefined
}

function prepareAnnotations(S: State, root: Element, part: DocxPart): void {
    const doc = root.ownerDocument!

    // Footnotes that live outside the text (e.g. imported from Scrivener) become [^ref] markers
    ;(part.footnotes || []).forEach((note, i) => {
        if (!note.content?.trim()) return
        const ref = `rayuela-note-${S.footnoteCount + i + 1}-${i}`
        const def = doc.createElement('p')
        def.textContent = note.content.trim()
        S.footnoteDefs.set(ref, def)
        const marker = doc.createTextNode(`[^${ref}]`)
        const range = note.anchorText ? locate(indexText(root), note.anchorText) : null
        if (range) {
            const { node, offset } = range.end
            if (offset >= node.data.length) node.parentNode!.insertBefore(marker, node.nextSibling)
            else node.parentNode!.insertBefore(marker, node.splitText(offset))
        } else {
            const target = root.querySelector('p, h1, h2, h3, h4, h5, h6, li')
            if (target) target.appendChild(marker)
        }
    })

    for (const comment of part.comments || []) {
        if (!comment.content?.trim() && !(comment.replies || []).length) continue
        const id = S.comments.length + 1
        let range = comment.selectedText ? locate(indexText(root), comment.selectedText) : null
        if (!range) {
            // Anchor text was edited away: keep the comment, attached to the start of the document
            const walker = doc.createTreeWalker(root, 4 /* SHOW_TEXT */)
            let node = walker.nextNode() as Text | null
            while (node && (!node.data.trim() || node.parentElement?.closest('pre, [data-type="math-block"], audio'))) node = walker.nextNode() as Text | null
            if (!node) continue
            const end = Math.min(node.data.length, Math.max(1, node.data.search(/\s|$/)))
            range = { start: { node, offset: 0 }, end: { node, offset: end } }
        }
        // Insert the end first: splitting at the start would shift the end offset
        if (range.start.node === range.end.node) {
            const { node } = range.start
            const tail = range.end.offset < node.data.length ? node.splitText(range.end.offset) : node.nextSibling
            const endMarker = doc.createElement('span')
            endMarker.setAttribute(MARK_COMMENT_END, String(id))
            node.parentNode!.insertBefore(endMarker, tail)
            insertMarker(doc, range.start, MARK_COMMENT_START, String(id))
        } else {
            insertMarker(doc, range.end, MARK_COMMENT_END, String(id))
            insertMarker(doc, range.start, MARK_COMMENT_START, String(id))
        }

        const children: Paragraph[] = []
        const lines = (comment.content || '').split(/\r?\n/).map(l => cleanText(l)).filter(l => l.trim() !== '')
        for (const line of lines.length ? lines : ['']) {
            children.push(new Paragraph({ style: 'CommentText', children: [new TextRun({ text: line })] }))
        }
        for (const reply of comment.replies || []) {
            if (!reply.content?.trim()) continue
            children.push(new Paragraph({
                style: 'CommentText',
                children: [
                    new TextRun({ text: `${reply.author || '—'}: `, bold: true }),
                    new TextRun({ text: cleanText(reply.content).replace(/\s*\r?\n\s*/g, ' ') })
                ]
            }))
        }
        S.comments.push({ id, author: comment.author || undefined, date: validDate(comment.date), initials: initialsOf(comment.author), children })
        S.commentById.set(id, { started: false, ended: false })
    }
}

// ───────────────────────────── Document assembly ─────────────────────────────

const PAGE_SIZES: Record<string, { width: number; height: number }> = {
    a4: { width: 11906, height: 16838 },
    letter: { width: 12240, height: 15840 },
    a5: { width: 8391, height: 11906 }
}

const mm = (value: number) => Math.round(value * 56.7)

function templateRuns(template: string, title: string, author: string): TextRun[] {
    const runs: TextRun[] = []
    const parts = template.split('{pageNumber}')
    parts.forEach((part, i) => {
        const text = part.replace(/\{title\}/g, title).replace(/\{author\}/g, author)
        if (text) runs.push(new TextRun({ text }))
        if (i < parts.length - 1) runs.push(new TextRun({ children: [PageNumber.CURRENT] }))
    })
    return runs
}

function buildToc(S: State, depth: number): Paragraph[] {
    const out: Paragraph[] = []
    out.push(new Paragraph({ style: 'TOCHeading', children: [new TextRun({ text: S.options.tocTitle || S.labels.tocTitle })] }))
    const instruction = ` TOC \\o "1-${depth}" \\h \\z \\u `
    const begin = () => [
        rawRun('<w:fldChar w:fldCharType="begin" w:dirty="true"/>'),
        rawRun(`<w:instrText xml:space="preserve">${xmlEscape(instruction)}</w:instrText>`),
        rawRun('<w:fldChar w:fldCharType="separate"/>')
    ]
    const end = () => rawRun('<w:fldChar w:fldCharType="end"/>')
    const entries = S.headings.filter(h => h.level <= depth)
    if (entries.length === 0) {
        out.push(new Paragraph({ style: 'TOC1', children: [...begin(), new TextRun({ text: S.labels.tocPlaceholder, italics: true }), end()] }))
        return out
    }
    // The field result is pre-filled with linked entries so the TOC is readable in apps that
    // never recalculate fields (Pages, Google Docs, previewers); Word refreshes it with page numbers.
    entries.forEach((h, i) => {
        const children: any[] = []
        if (i === 0) children.push(...begin())
        children.push(new InternalHyperlink({ anchor: h.bookmark, children: [new TextRun({ text: h.text })] }))
        if (i === entries.length - 1) children.push(end())
        out.push(new Paragraph({ style: `TOC${h.level}`, children }))
    })
    return out
}

function buildStyles(font: string, sizeHalfPt: number, language: string | undefined) {
    const heading = (size: number, before: number, after: number, extra: Record<string, any> = {}) => ({
        run: { font, size, bold: true, color: '000000', ...extra },
        paragraph: { spacing: { before, after }, keepNext: true, keepLines: true }
    })
    const mono = 'Courier New'
    return {
        default: {
            document: {
                run: { font, size: sizeHalfPt, language: language ? { value: language } : undefined },
                paragraph: { spacing: { after: 160, line: 276 } }
            },
            title: {
                run: { font, size: 56, bold: true, color: '000000' },
                paragraph: { alignment: AlignmentType.CENTER, spacing: { before: 2400, after: 240 } }
            },
            heading1: heading(36, 480, 240),
            heading2: heading(30, 360, 160),
            heading3: heading(26, 280, 120),
            heading4: heading(24, 240, 100, { italics: true }),
            heading5: heading(22, 200, 80),
            heading6: heading(22, 200, 80, { italics: true, bold: false }),
            listParagraph: { run: { font }, paragraph: { spacing: { after: 80 } } },
            hyperlink: { run: { color: '0563C1', underline: { type: 'single' as const } } },
            footnoteText: { run: { font, size: 20 }, paragraph: { spacing: { after: 40, line: 240 } } }
        },
        paragraphStyles: [
            { id: 'Normal', name: 'Normal', quickFormat: true, run: { font, size: sizeHalfPt } },
            {
                id: 'Subtitle', name: 'Subtitle', basedOn: 'Normal', next: 'Normal', quickFormat: true,
                run: { size: 32, italics: true, color: '404040' },
                paragraph: { alignment: AlignmentType.CENTER, spacing: { after: 400 } }
            },
            {
                id: 'Quote', name: 'Quote', basedOn: 'Normal', next: 'Normal', quickFormat: true,
                run: { italics: true, color: '404040' },
                paragraph: { indent: { left: 720, right: 720 }, spacing: { before: 120, after: 160 } }
            },
            {
                id: 'Code', name: 'Code', basedOn: 'Normal', quickFormat: true,
                run: { font: mono, size: 19 },
                paragraph: {
                    spacing: { before: 0, after: 0, line: 240 },
                    shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F5F5F5' },
                    keepLines: true
                }
            },
            {
                id: 'Caption', name: 'Caption', basedOn: 'Normal', next: 'Normal', quickFormat: true,
                run: { italics: true, size: 20, color: '595959' },
                paragraph: { alignment: AlignmentType.CENTER, spacing: { after: 240 } }
            },
            {
                id: 'SceneBreak', name: 'Scene Break', basedOn: 'Normal', next: 'Normal', quickFormat: true,
                paragraph: { alignment: AlignmentType.CENTER, spacing: { before: 240, after: 240 }, keepNext: true }
            },
            {
                id: 'TOCHeading', name: 'TOC Heading', basedOn: 'Normal', next: 'Normal',
                run: { size: 32, bold: true },
                paragraph: { alignment: AlignmentType.CENTER, spacing: { before: 240, after: 360 } }
            },
            { id: 'TOC1', name: 'toc 1', basedOn: 'Normal', next: 'Normal', paragraph: { spacing: { after: 100 } } },
            { id: 'TOC2', name: 'toc 2', basedOn: 'Normal', next: 'Normal', paragraph: { indent: { left: 240 }, spacing: { after: 100 } } },
            { id: 'TOC3', name: 'toc 3', basedOn: 'Normal', next: 'Normal', paragraph: { indent: { left: 480 }, spacing: { after: 100 } } },
            {
                id: 'Header', name: 'header', basedOn: 'Normal',
                run: { size: 18, color: '808080' },
                paragraph: { alignment: AlignmentType.CENTER, spacing: { after: 0, line: 240 } }
            },
            {
                id: 'Footer', name: 'footer', basedOn: 'Normal',
                run: { size: 18, color: '808080' },
                paragraph: { alignment: AlignmentType.CENTER, spacing: { after: 0, line: 240 } }
            },
            {
                id: 'CommentText', name: 'annotation text', basedOn: 'Normal',
                run: { size: 20 },
                paragraph: { spacing: { after: 60, line: 240 } }
            }
        ],
        characterStyles: [
            // The library's built-in character styles are based on this one but do not define it
            { id: 'DefaultParagraphFont', name: 'Default Paragraph Font', uiPriority: 1, semiHidden: true, unhideWhenUsed: true },
            {
                id: 'CodeChar', name: 'Code Char',
                run: { font: mono, size: 20, shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F2F2F2' } }
            }
        ]
    }
}

function plainText(html: string): string {
    return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&[a-z]+;/g, ' ')
}

/**
 * Build the Word document. Each part is one binder document; parts are separated by a
 * page break when `chapterBreak` is on (the default).
 */
export async function buildDocx(
    parts: DocxPart[],
    options: DocxBuildOptions,
    hooks: DocxBuildHooks = {},
    /** Used for proofing when the text is too short to detect its language (e.g. the UI language) */
    fallbackLanguage?: string
): Promise<DocxDocument> {
    const meta = options.metadata
    const bookTitle = (meta?.title || options.title || '').trim()
    const author = (meta?.author || '').trim()

    const page = PAGE_SIZES[options.pageSize || 'a4'] || PAGE_SIZES.a4
    const margin = {
        top: mm(options.margins?.top ?? 25),
        bottom: mm(options.margins?.bottom ?? 25),
        left: mm(options.margins?.left ?? 25),
        right: mm(options.margins?.right ?? 25),
        gutter: mm(options.margins?.gutter ?? 0)
    }
    const contentWidthPx = Math.max(120, (page.width - margin.left - margin.right - margin.gutter) / 15)
    const contentHeightPx = Math.max(120, (page.height - margin.top - margin.bottom) / 15)

    const language = toLanguageTag(options.language)
        || toLanguageTag(detectLanguage(parts.map(p => plainText(p.html)).join(' ')))
        || toLanguageTag(fallbackLanguage)

    const S: State = {
        options,
        labels: { ...DEFAULT_LABELS, ...(options.labels || {}) },
        hooks,
        headingShift: options.includeDocTitles ? 1 : 0,
        pendingPageBreak: false,
        pendingEmpty: false,
        afterTable: false,
        lastKind: 'none',
        footnotes: {},
        footnoteCount: 0,
        footnoteDefs: new Map(),
        usedFootnoteDefs: new Set(),
        comments: [],
        commentById: new Map(),
        numbering: new Map(),
        listInstance: 0,
        headings: [],
        bookmarkCount: 0,
        imageCount: 0,
        pageHeightPx: contentHeightPx
    }

    // ── Title page ──
    const front: any[] = []
    const frontCtx: Ctx = { out: front, inTable: false, quote: false, maxWidthPx: contentWidthPx, baseFmt: {} }
    if (options.includeTitle) {
        if (meta?.coverImage) {
            const cover = await prepareImage(S, meta.coverImage)
            if (cover) {
                // Fit the cover in the upper part of the page at its own aspect ratio
                const scale = Math.min((contentWidthPx * 0.6) / cover.width, (contentHeightPx * 0.5) / cover.height, 1)
                S.imageCount++
                emitParagraph(S, frontCtx, [new ImageRun({
                    data: cover.data,
                    type: cover.type,
                    transformation: { width: Math.max(1, Math.round(cover.width * scale)), height: Math.max(1, Math.round(cover.height * scale)) },
                    altText: { name: 'Cover', description: bookTitle || 'Cover', title: 'Cover' }
                })], { align: 'center', kind: 'other', spacing: { after: 400 } })
            }
        }
        emitParagraph(S, frontCtx, [new TextRun({ text: cleanText(bookTitle) || ' ' })], {
            heading: HeadingLevel.TITLE,
            kind: 'other',
            spacing: front.length > 0 ? { before: 240, after: 240 } : undefined
        })
        if (author) emitParagraph(S, frontCtx, [new TextRun({ text: cleanText(author) })], { style: 'Subtitle', kind: 'other' })
        const publisher = (meta?.publisher || '').trim() || (meta?.hideBranding ? '' : (options.generator || ''))
        if (publisher) {
            emitParagraph(S, frontCtx, [new TextRun({ text: cleanText(publisher), color: '666666' })], { align: 'center', kind: 'other', spacing: { before: 1200, after: 80 } })
        }
        const published = validDate(meta?.publicationDate)
        const date = published || new Date()
        let dateText: string
        try {
            // A stored publication date is a calendar date: reading it in local time could show the previous month
            dateText = date.toLocaleDateString(language || undefined, { year: 'numeric', month: 'long', ...(published ? { timeZone: 'UTC' } : {}) })
        } catch { dateText = date.toLocaleDateString() }
        emitParagraph(S, frontCtx, [new TextRun({ text: dateText, color: '808080', size: 20 })], { align: 'center', kind: 'other' })
    }

    // ── Body ──
    const body: any[] = []
    const bodyCtx: Ctx = { out: body, inTable: false, quote: false, maxWidthPx: contentWidthPx, baseFmt: {} }
    const parser = new DOMParser()
    // A table of contents needs headings: without any, Word would show an empty field on a page
    // of its own, so it is left out
    const tocDepth = Math.max(1, Math.min(6, (options.tocDepth ?? 3) + S.headingShift))
    const withToc = !!options.generateToc && (
        (!!options.includeDocTitles && parts.some(p => p.title?.trim()))
        || parts.some(p => Array.from((p.html || '').matchAll(/<h([1-6])[\s>]/gi)).some(m => Number(m[1]) + S.headingShift <= tocDepth))
    )
    // The text starts on its own page after the title page / table of contents
    S.lastKind = 'none'
    S.pendingPageBreak = !!(options.includeTitle || withToc)
    let firstPart = true
    for (const part of parts) {
        const dom = parser.parseFromString(`<!DOCTYPE html><html><body>${part.html || ''}</body></html>`, 'text/html')
        const root = dom.body

        S.footnoteDefs = extractFootnoteDefinitions(root)
        S.usedFootnoteDefs = new Set()
        prepareAnnotations(S, root, part)

        if (!firstPart && options.chapterBreak !== false) emitPageBreak(S, bodyCtx)
        // Between parts a blank line never carries over
        S.pendingEmpty = false
        firstPart = false

        if (options.includeDocTitles && part.title?.trim()) {
            const titleNode = dom.createTextNode(part.title.trim())
            await emitHeading(S, bodyCtx, 1, [titleNode], part.title, undefined)
        }

        await blockNodes(S, bodyCtx, Array.from(root.childNodes))

        // Definitions nobody referenced are content the author wrote: keep them as text
        for (const [ref, def] of S.footnoteDefs) {
            if (S.usedFootnoteDefs.has(ref) || ref.startsWith('rayuela-note-')) continue
            const prefix = dom.createTextNode(`[^${ref}]: `)
            await emitInlineParagraph(S, { ...bodyCtx, noFootnotes: true }, [prefix, ...Array.from(def.childNodes)])
        }
        S.footnoteDefs = new Map()
        S.lastKind = 'other'
    }

    // Comments whose markers never reached the output (anchor inside dropped content) must not
    // leave a dangling entry in comments.xml
    const comments = S.comments.filter(c => {
        const entry = S.commentById.get(c.id)
        return entry?.started && entry?.ended
    })
    // …and a range that was opened but never closed is closed at the end of the document
    for (const c of S.comments) {
        const entry = S.commentById.get(c.id)
        if (entry?.started && !entry.ended) {
            entry.ended = true
            body.push(new Paragraph({ children: [new CommentRangeEnd(c.id), new TextRun({ children: [new CommentReference(c.id) as any] })] }))
            comments.push(c)
        }
    }
    comments.sort((a, b) => a.id - b.id)

    // ── Assemble: title page → TOC → text ──
    const children: any[] = [...front]
    if (withToc) {
        const toc = buildToc(S, tocDepth)
        if (children.length > 0) {
            toc[0] = new Paragraph({ style: 'TOCHeading', pageBreakBefore: true, children: [new TextRun({ text: S.options.tocTitle || S.labels.tocTitle })] })
        }
        children.push(...toc)
    }
    children.push(...body)
    if (children.length === 0) children.push(new Paragraph({ children: [] }))

    // ── Headers and footers ──
    const headerParagraphs: Paragraph[] = []
    if (options.headerTemplate) {
        const runs = templateRuns(options.headerTemplate, bookTitle, author)
        if (runs.length) headerParagraphs.push(new Paragraph({ style: 'Header', children: runs }))
    }
    const footerParagraphs: Paragraph[] = []
    if (options.footerTemplate) {
        const runs = templateRuns(options.footerTemplate, bookTitle, author)
        if (runs.length) footerParagraphs.push(new Paragraph({ style: 'Footer', children: runs }))
    } else if (options.pageNumbers) {
        footerParagraphs.push(new Paragraph({ style: 'Footer', children: [new TextRun({ children: [PageNumber.CURRENT] })] }))
    }
    const hasTitlePage = !!options.includeTitle
    const emptyHeader = () => new Header({ children: [new Paragraph({ style: 'Header', children: [] })] })
    const emptyFooter = () => new Footer({ children: [new Paragraph({ style: 'Footer', children: [] })] })

    const font = options.fontFamily === 'sans-serif' ? 'Arial' : options.fontFamily === 'monospace' ? 'Courier New' : 'Times New Roman'
    const size = Math.round(Math.max(8, Math.min(24, options.fontSize || 12)) * 2)

    const keywords = [meta?.genre].filter(Boolean).join(', ')

    return new DocxDocument({
        title: bookTitle || undefined,
        creator: author || undefined,
        lastModifiedBy: author || undefined,
        description: meta?.description?.trim() || undefined,
        subject: meta?.genre?.trim() || undefined,
        keywords: keywords || undefined,
        compatabilityModeVersion: 15,
        features: withToc ? { updateFields: true } : undefined,
        styles: buildStyles(font, size, language) as any,
        numbering: { config: Array.from(S.numbering.values()) },
        footnotes: S.footnotes,
        comments: comments.length ? { children: comments } : undefined,
        sections: [{
            properties: {
                titlePage: hasTitlePage && (headerParagraphs.length > 0 || footerParagraphs.length > 0),
                page: { size: { width: page.width, height: page.height }, margin }
            },
            headers: headerParagraphs.length ? {
                default: new Header({ children: headerParagraphs }),
                ...(hasTitlePage ? { first: emptyHeader() } : {})
            } : undefined,
            footers: footerParagraphs.length ? {
                default: new Footer({ children: footerParagraphs }),
                ...(hasTitlePage ? { first: emptyFooter() } : {})
            } : undefined,
            children
        }]
    })
}
