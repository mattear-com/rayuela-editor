/**
 * RTF Parser - TipTap Compatible Output
 *
 * Parses RTF (Rich Text Format) content into TipTap-compatible HTML.
 * Verified against real Scrivener 3 (macOS/Cocoa) projects and Word-style RTF.
 *
 * Supports:
 * - Paragraphs (\par and Cocoa's backslash-newline), soft line breaks
 * - Text formatting (bold, italic, underline, strike, super/subscript, hidden)
 * - Colors (\colortbl + \cf / \cb / \highlight)
 * - Hyperlinks (\field / \fldinst HYPERLINK), incl. scrivcmt:// and scrivlnk://
 * - Lists (\listtext + \ls / \ilvl), nested, bullet and numbered
 * - Tables via \trowd, \intbl, \cell, \row
 * - Embedded images via \pict (PNG/JPEG), incl. {\*\shppict{\pict ...}}
 * - Unicode (\uN with \ucN fallback handling) and code pages (\ansicpg, \fcharset)
 * - Headings / block quotes / code from the RTF stylesheet (\sN)
 * - Scrivener 3 style markers (<$Scr_H::N>, <$Scr_Ps::N>, <$Scr_Cs::N>)
 *   resolved through the document's content.styles list
 * - LaTeX equations detected from content patterns
 */

import { debugLog } from '../utils/debug'

// Image lookup from ZIP for embedded images
export type ImageLookup = Map<string, string> // uuid -> base64 data URL

export interface RTFParseOptions {
    /**
     * Scrivener style names used by this document, in `content.styles` order.
     * The index is the N of `<$Scr_Ps::N>` / `<$Scr_Cs::N>` markers.
     */
    styleNames?: string[]
}

// ============================================================
// CHARACTER SETS
// ============================================================

/**
 * Windows-1252 to Unicode mapping for codes 0x80-0x9F
 */
const WINDOWS_1252_MAP: Record<number, number> = {
    0x80: 0x20AC, 0x82: 0x201A, 0x83: 0x0192, 0x84: 0x201E, 0x85: 0x2026,
    0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02C6, 0x89: 0x2030, 0x8A: 0x0160,
    0x8B: 0x2039, 0x8C: 0x0152, 0x8E: 0x017D, 0x91: 0x2018, 0x92: 0x2019,
    0x93: 0x201C, 0x94: 0x201D, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
    0x98: 0x02DC, 0x99: 0x2122, 0x9A: 0x0161, 0x9B: 0x203A, 0x9C: 0x0153,
    0x9E: 0x017E, 0x9F: 0x0178,
}

function decode1252Byte(code: number): string {
    if (code >= 0x80 && code <= 0x9F && WINDOWS_1252_MAP[code]) {
        return String.fromCharCode(WINDOWS_1252_MAP[code])
    }
    return String.fromCharCode(code)
}

/** RTF \fcharsetN → Windows code page (0/1/2 = use the document code page) */
const CHARSET_TO_CODEPAGE: Record<number, number> = {
    77: 10000, 128: 932, 129: 949, 130: 1361, 134: 936, 136: 950,
    161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 186: 1257,
    204: 1251, 222: 874, 238: 1250,
}

/** Code page → WHATWG TextDecoder label */
const CODEPAGE_LABELS: Record<number, string> = {
    874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5',
    1250: 'windows-1250', 1251: 'windows-1251', 1253: 'windows-1253',
    1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256',
    1257: 'windows-1257', 1258: 'windows-1258', 10000: 'macintosh',
    65001: 'utf-8', 866: 'ibm866', 20866: 'koi8-r',
}

const decoderCache = new Map<number, TextDecoder | null>()

function getDecoder(codePage: number): TextDecoder | null {
    if (decoderCache.has(codePage)) return decoderCache.get(codePage)!
    let decoder: TextDecoder | null = null
    const label = CODEPAGE_LABELS[codePage]
    if (label && typeof TextDecoder !== 'undefined') {
        try {
            decoder = new TextDecoder(label)
        } catch {
            decoder = null
        }
    }
    decoderCache.set(codePage, decoder)
    return decoder
}

/** Decode a run of \'hh bytes using the given code page (falls back to Windows-1252) */
function decodeBytes(bytes: number[], codePage: number): string {
    if (codePage !== 1252) {
        const decoder = getDecoder(codePage)
        if (decoder) {
            try {
                return decoder.decode(new Uint8Array(bytes))
            } catch { /* fall through to 1252 */ }
        }
    }
    let out = ''
    for (const b of bytes) out += decode1252Byte(b)
    return out
}

// ============================================================
// SMALL HELPERS
// ============================================================

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttr(text: string): string {
    return escapeHtml(text).replace(/"/g, '&quot;')
}

function stripTags(html: string): string {
    return html.replace(/<[^>]+>/g, '')
}

/**
 * Given a position inside a group, return the index of the `}` that closes it.
 * Escaped braces (\{ \}) are honoured.
 */
function scanToGroupEnd(rtf: string, pos: number): number {
    let depth = 0
    for (let j = pos; j < rtf.length; j++) {
        const c = rtf.charCodeAt(j)
        if (c === 92 /* \ */) { j++; continue }
        if (c === 123 /* { */) depth++
        else if (c === 125 /* } */) {
            if (depth === 0) return j
            depth--
        }
    }
    return rtf.length
}

function hexToBase64(hex: string): string {
    const len = hex.length >> 1
    const bytes = new Uint8Array(len)
    for (let k = 0; k < len; k++) {
        bytes[k] = parseInt(hex.substr(k * 2, 2), 16)
    }
    let binary = ''
    const CHUNK = 0x8000
    for (let k = 0; k < len; k += CHUNK) {
        binary += String.fromCharCode.apply(null, bytes.subarray(k, k + CHUNK) as unknown as number[])
    }
    return btoa(binary)
}

/** Word's fixed \highlightN palette */
const HIGHLIGHT_PALETTE: Array<string | null> = [
    null, '#000000', '#0000ff', '#00ffff', '#00ff00', '#ff00ff', '#ff0000', '#ffff00',
    null, '#000080', '#008080', '#008000', '#800080', '#800000', '#808000', '#808080', '#c0c0c0',
]

function channels(hex: string): [number, number, number] {
    return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]
}

/** Text colors that are effectively "default" (near black / near white) are not imported */
function usableForeground(hex: string | null | undefined): string | undefined {
    if (!hex) return undefined
    const [r, g, b] = channels(hex)
    if (r < 0x33 && g < 0x33 && b < 0x33) return undefined
    if (r > 0xF0 && g > 0xF0 && b > 0xF0) return undefined
    return hex
}

/** Near-white backgrounds are the page color, not a highlight */
function usableBackground(hex: string | null | undefined): string | undefined {
    if (!hex) return undefined
    const [r, g, b] = channels(hex)
    if (r > 0xF0 && g > 0xF0 && b > 0xF0) return undefined
    return hex
}

// ============================================================
// STYLE CLASSIFICATION
// ============================================================

type ParaKind =
    | { kind: 'heading'; level: number }
    | { kind: 'blockquote' }
    | { kind: 'code'; language?: string }
    | null

/** Map a paragraph style name (Scrivener / Word / Rayuela, EN + ES) to a block type */
export function classifyParagraphStyle(name: string | undefined): ParaKind {
    if (!name) return null
    const n = name.trim().toLowerCase()
    let m = n.match(/^(?:heading|header|t[ií]tulo|encabezado|titre|[üu]berschrift)\s*(\d)$/)
    if (m) return { kind: 'heading', level: Math.min(Math.max(parseInt(m[1], 10), 1), 6) }
    if (/^(title|t[ií]tulo|chapter title|part title|book title)$/.test(n)) return { kind: 'heading', level: 1 }
    if (/^(subtitle|subt[ií]tulo|chapter subtitle)$/.test(n)) return { kind: 'heading', level: 2 }
    if (/block\s*quote|^quote$|^quotation$|^cita( en bloque)?$|^bloque de cita$/.test(n)) return { kind: 'blockquote' }
    m = n.match(/^(mermaid|dot|ruby|python|raw latex|raw html)\s*(?:block|code)?$/)
    if (m) {
        const lang: Record<string, string> = {
            mermaid: 'mermaid', dot: 'graphviz', ruby: 'ruby', python: 'python',
            'raw latex': 'latex', 'raw html': 'html',
        }
        return { kind: 'code', language: lang[m[1]] }
    }
    if (/^code(\s*block)?$|\bcode$|^c[oó]digo|^bloque de c[oó]digo$|^preformatted|^verbatim$/.test(n)) return { kind: 'code' }
    return null
}

/** Map a character style name to wrapping inline tags */
function classifyCharacterStyle(name: string | undefined): string[] {
    if (!name) return []
    const n = name.trim().toLowerCase()
    if (/^strong emphasis$|^bold italic$/.test(n)) return ['strong', 'em']
    if (/^(emphasis|italic|[ée]nfasis|cursiva)$/.test(n)) return ['em']
    if (/^(strong|bold|negrita|fuerte)$/.test(n)) return ['strong']
    if (/^(code span|code|inline code|c[oó]digo)$/.test(n)) return ['code']
    if (/^(superscript|super[ií]ndice)$/.test(n)) return ['sup']
    if (/^(subscript|sub[ií]ndice)$/.test(n)) return ['sub']
    if (/^(underline|subrayado)$/.test(n)) return ['u']
    if (/^(strikethrough|strike|tachado)$/.test(n)) return ['s']
    return []
}

// ============================================================
// PRE-SCAN (document code page, font charsets, stylesheet)
// ============================================================

interface Prescan {
    codePage: number
    fontCodePages: Map<number, number>
    styles: Map<number, string>
}

function prescan(rtf: string): Prescan {
    const head = rtf.slice(0, 400)
    let codePage = 1252
    const cpMatch = head.match(/\\ansicpg(\d+)/)
    if (cpMatch) codePage = parseInt(cpMatch[1], 10) || 1252
    else if (/\\mac(?![a-z])/.test(head)) codePage = 10000

    const fontCodePages = new Map<number, number>()
    const fontIdx = rtf.indexOf('{\\fonttbl')
    if (fontIdx !== -1) {
        const body = rtf.slice(fontIdx, scanToGroupEnd(rtf, fontIdx + 1))
        const fontRe = /\\f(\d+)\b[^;]*?\\fcharset(\d+)/g
        let m: RegExpExecArray | null
        while ((m = fontRe.exec(body)) !== null) {
            const cp = CHARSET_TO_CODEPAGE[parseInt(m[2], 10)]
            if (cp) fontCodePages.set(parseInt(m[1], 10), cp)
        }
    }

    const styles = new Map<number, string>()
    const styleIdx = rtf.indexOf('{\\stylesheet')
    if (styleIdx !== -1) {
        const body = rtf.slice(styleIdx + 12, scanToGroupEnd(rtf, styleIdx + 1))
        const entryRe = /\{([^{}]*)\}/g
        let m: RegExpExecArray | null
        while ((m = entryRe.exec(body)) !== null) {
            const entry = m[1]
            if (/\\\*?\\cs\d|\\\*\\ts\d|\\\*\\ds\d/.test(entry)) continue  // character/table styles
            const num = entry.match(/\\s(\d+)/)
            const nameMatch = entry.match(/(?:\\[a-zA-Z]+-?\d* ?|^)([^\\;{}]*);\s*$/)
            const name = nameMatch?.[1]?.trim()
            if (name) styles.set(num ? parseInt(num[1], 10) : 0, name)
        }
    }

    return { codePage, fontCodePages, styles }
}

// ============================================================
// PARSER
// ============================================================

interface CharState {
    bold: boolean
    italic: boolean
    underline: boolean
    strike: boolean
    superscript: boolean
    subscript: boolean
    hidden: boolean
    foregroundColor?: string
    backgroundColor?: string
    hyperlinkUrl?: string
    uc: number
    font: number | null
}

interface ParaState {
    align: 'left' | 'center' | 'right' | 'justify'
    styleNum: number | null
    ls: number | null
    ilvl: number
    inTbl: boolean
}

type Block =
    | {
        t: 'p'
        html: string
        align: ParaState['align']
        list?: { level: number; ordered: boolean }
        styleName?: string
        kind?: ParaKind
    }
    | { t: 'raw'; html: string }
    | { t: 'blank' }

interface TableState {
    rows: string[][]
    row: string[]
    cell: string
}

const SKIP_DESTINATIONS = new Set([
    'fonttbl', 'stylesheet', 'info', 'listtable', 'listoverridetable', 'nonshppict',
    'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf',
    'object', 'generator', 'xmlnstbl', 'themedata', 'colorschememapping', 'datastore',
    'latentstyles', 'pgdsctbl', 'rsidtbl', 'filetbl', 'revtbl', 'ftnsep', 'ftnsepc',
    'aftnsep', 'aftnsepc', 'annotation', 'atnid', 'atnauthor', 'bkmkstart', 'bkmkend',
])

/** Destinations marked with \* that we still want to look inside */
const KEEP_STAR_DESTINATIONS = new Set(['shppict'])

const SPECIAL_CHARS: Record<string, string> = {
    emdash: '\u2014', endash: '\u2013', lquote: '\u2018', rquote: '\u2019',
    ldblquote: '\u201C', rdblquote: '\u201D', bullet: '\u2022',
    emspace: '\u2003', enspace: '\u2002', qmspace: '\u2005',
    zwj: '\u200D', zwnj: '\u200C',
}

function isOrderedMarker(marker: string): boolean {
    return /^[([]?(\d+|[a-zA-Z]|[ivxlcdm]+|[IVXLCDM]+)[.)\]:]$/.test(marker.trim())
}

/** Plain text of a small RTF fragment (used for list markers) */
function fragmentToText(fragment: string): string {
    return fragment
        .replace(/\\u(-?\d+) ?\??/g, (_m, n: string) => {
            const code = parseInt(n, 10)
            return String.fromCharCode(code < 0 ? code + 65536 : code)
        })
        .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex: string) => decode1252Byte(parseInt(hex, 16)))
        .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
        .replace(/[{}\t\r\n]/g, '')
        .trim()
}

/**
 * Parse RTF content to TipTap-compatible HTML
 */
export async function parseRTF(
    rtfContent: string,
    imageLookup?: ImageLookup,
    docUuid?: string,
    options?: RTFParseOptions
): Promise<string> {
    if (!rtfContent) return ''
    // Tolerate BOM / leading whitespace before the RTF signature
    const trimmed = rtfContent.replace(/^[\uFEFF\s]+/, '')
    if (!trimmed.startsWith('{\\rtf')) {
        // Not RTF: HTML is kept, anything else is plain text
        if (/^<(p|div|h[1-6]|ul|ol|blockquote|table|pre)[\s>]/i.test(trimmed)) return rtfContent
        return trimmed
            .split(/\r?\n/)
            .filter(line => line.trim())
            .map(line => `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
            .join('')
    }

    try {
        return parseRTFToTipTap(trimmed, imageLookup, docUuid, options)
    } catch (err) {
        console.warn('[ScrivenerImporter] RTF parse error, using fallback:', err)
        return extractPlainTextFromRTF(trimmed)
    }
}

/**
 * Main RTF to TipTap HTML parser
 */
function parseRTFToTipTap(
    rtf: string,
    imageLookup?: ImageLookup,
    docUuid?: string,
    options?: RTFParseOptions
): string {
    const pre = prescan(rtf)
    const colorTable: Array<string | null> = []

    let state: CharState = {
        bold: false, italic: false, underline: false, strike: false,
        superscript: false, subscript: false, hidden: false, uc: 1, font: null,
    }
    const stateStack: CharState[] = []

    const newPara = (): ParaState => ({ align: 'left', styleNum: null, ls: null, ilvl: 0, inTbl: false })
    let par = newPara()
    let paraHtml = ''
    let paraListMarker: { ordered: boolean } | null = null
    let paraHadBlock = false   // an image was emitted from this paragraph
    let textBuffer = ''
    let pendingHyperlinkUrl = ''

    const blocks: Block[] = []
    const ctx: { table: TableState | null } = { table: null }

    // ---------- inline formatting ----------

    const applyFormatting = (escaped: string): string => {
        let result = escaped
        if (state.superscript) result = `<sup>${result}</sup>`
        if (state.subscript) result = `<sub>${result}</sub>`
        if (state.strike) result = `<s>${result}</s>`
        if (state.underline && !state.hyperlinkUrl) result = `<u>${result}</u>`
        if (state.italic) result = `<em>${result}</em>`
        if (state.bold) result = `<strong>${result}</strong>`

        const styles: string[] = []
        if (state.foregroundColor && !state.hyperlinkUrl) styles.push(`color: ${state.foregroundColor}`)
        if (state.backgroundColor) styles.push(`background-color: ${state.backgroundColor}`)
        if (styles.length > 0) result = `<span style="${styles.join('; ')}">${result}</span>`

        if (state.hyperlinkUrl) result = `<a href="${escapeAttr(state.hyperlinkUrl)}">${result}</a>`
        return result
    }

    // ---------- tables ----------

    const closeTable = () => {
        if (!ctx.table) return
        if (ctx.table.cell.trim()) ctx.table.row.push(trimCell(ctx.table.cell))
        if (ctx.table.row.length > 0) ctx.table.rows.push(ctx.table.row)
        if (ctx.table.rows.length > 0) {
            let html = '<table><tbody>'
            ctx.table.rows.forEach((row, rowIndex) => {
                const tag = rowIndex === 0 ? 'th' : 'td'
                // Header cells are bold by definition: a cell that is entirely bold loses the redundant tag
                const inner = (cell: string) => tag === 'th' ? cell.replace(/^<strong>((?:(?!<\/?strong>)[\s\S])*)<\/strong>$/, '$1') : cell
                html += '<tr>' + row.map(cell => `<${tag}><p>${inner(cell)}</p></${tag}>`).join('') + '</tr>'
            })
            html += '</tbody></table>'
            blocks.push({ t: 'raw', html })
        }
        ctx.table = null
    }

    const trimCell = (cell: string): string =>
        cell.trim().replace(/^(?:<br>\s*)+/, '').replace(/(?:\s*<br>)+$/, '').trim()

    const atRowBoundary = (): boolean => !!ctx.table && ctx.table.row.length === 0 && !ctx.table.cell

    /** Open/close the ctx.table according to the current paragraph's \intbl state */
    const syncTable = () => {
        if (ctx.table && !par.inTbl && atRowBoundary()) {
            closeTable()
        } else if (!ctx.table && par.inTbl) {
            if (stripTags(paraHtml).trim() || /<img/i.test(paraHtml)) pushParagraph()
            paraHtml = ''
            ctx.table = { rows: [], row: [], cell: '' }
        }
    }

    // ---------- paragraphs ----------

    const flushBuffer = () => {
        if (!textBuffer) return
        const raw = textBuffer
        textBuffer = ''
        if (state.hidden) return
        // Whitespace between ctx.table rows must not terminate the ctx.table
        if (!raw.trim() && ctx.table && !par.inTbl && atRowBoundary()) return
        syncTable()
        const html = applyFormatting(escapeHtml(raw))
        if (ctx.table) ctx.table.cell += html
        else paraHtml += html
    }

    const addInline = (html: string) => {
        flushBuffer()
        syncTable()
        if (ctx.table) ctx.table.cell += html
        else paraHtml += html
    }

    const pushParagraph = () => {
        const html = paraHtml.trim()
        paraHtml = ''
        const listMarker = paraListMarker
        paraListMarker = null
        const hadBlock = paraHadBlock
        paraHadBlock = false

        const hasContent = !!stripTags(html).trim() || /<img/i.test(html)
        if (!hasContent) {
            if (!hadBlock) blocks.push({ t: 'blank' })
            return
        }
        const isList = listMarker !== null || (par.ls !== null && par.ls > 0)
        blocks.push({
            t: 'p',
            html,
            align: par.align,
            list: isList ? { level: Math.max(par.ilvl, 0), ordered: listMarker?.ordered ?? false } : undefined,
            styleName: par.styleNum !== null ? pre.styles.get(par.styleNum) : undefined,
        })
    }

    const endParagraph = () => {
        flushBuffer()
        if (ctx.table && (par.inTbl || !atRowBoundary())) {
            // Paragraph break inside a cell
            if (ctx.table.cell && !ctx.table.cell.endsWith('<br>')) ctx.table.cell += '<br>'
            paraListMarker = null
            return
        }
        if (ctx.table) closeTable()
        pushParagraph()
    }

    const emitBlock = (html: string) => {
        flushBuffer()
        syncTable()
        if (ctx.table) {
            ctx.table.cell += html
            return
        }
        if (stripTags(paraHtml).trim() || /<img/i.test(paraHtml)) {
            // Keep list/paragraph state: the text before the block is its own paragraph
            const marker = paraListMarker
            pushParagraph()
            paraListMarker = marker
        }
        paraHtml = ''
        blocks.push({ t: 'raw', html })
        paraHadBlock = true
    }

    // ---------- destinations ----------

    const parseColorTable = (body: string) => {
        const entries = body.replace(/^\s*\\colortbl/, '').split(';')
        entries.pop() // text after the last ';'
        for (const entry of entries) {
            const r = entry.match(/\\red(\d+)/)
            const g = entry.match(/\\green(\d+)/)
            const b = entry.match(/\\blue(\d+)/)
            if (!r && !g && !b) {
                colorTable.push(null) // "auto" color
            } else {
                const hex = [r, g, b]
                    .map(m => Math.min(parseInt(m?.[1] || '0', 10), 255).toString(16).padStart(2, '0'))
                    .join('')
                colorTable.push(`#${hex}`)
            }
        }
    }

    /** Parse a \pict group body starting right after the \pict control word */
    const parsePict = (start: number): { end: number; html: string | null } => {
        let j = start
        let picw = 0, pich = 0, wgoal = 0, hgoal = 0, scaleX = 100, scaleY = 100
        let type: 'png' | 'jpeg' | 'other' | null = null
        let hex = ''

        while (j < rtf.length) {
            const c = rtf[j]
            if (c === '}') break
            if (c === '{') { j = scanToGroupEnd(rtf, j + 1) + 1; continue }
            if (c === '\\') {
                j++
                let word = ''
                while (j < rtf.length && /[a-zA-Z]/.test(rtf[j])) word += rtf[j++]
                let num = ''
                if (rtf[j] === '-') num += rtf[j++]
                while (j < rtf.length && /[0-9]/.test(rtf[j])) num += rtf[j++]
                if (rtf[j] === ' ') j++
                const value = num ? parseInt(num, 10) : 0
                switch (word.toLowerCase()) {
                    case 'pngblip': type = 'png'; break
                    case 'jpegblip': type = 'jpeg'; break
                    case 'emfblip': case 'wmetafile': case 'macpict': case 'dibitmap':
                    case 'wbitmap': case 'pmmetafile':
                        type = 'other'; break
                    case 'picw': picw = value; break
                    case 'pich': pich = value; break
                    case 'picwgoal': wgoal = value; break
                    case 'pichgoal': hgoal = value; break
                    case 'picscalex': scaleX = value || 100; break
                    case 'picscaley': scaleY = value || 100; break
                    case 'bin': type = 'other'; j += value; break
                    case '': j++; break // control symbol
                    default: break
                }
                continue
            }
            if (/\s/.test(c)) { j++; continue }
            // Hex data runs until the end of the group
            const close = rtf.indexOf('}', j)
            const dataEnd = close === -1 ? rtf.length : close
            hex += rtf.slice(j, dataEnd)
            j = dataEnd
        }

        hex = hex.replace(/[^0-9a-fA-F]/g, '')
        if (type === 'other' || hex.length < 16) return { end: j, html: null }

        const magic = hex.slice(0, 8).toLowerCase()
        let mimeType: string
        if (magic.startsWith('ffd8')) mimeType = 'image/jpeg'
        else if (magic === '89504e47') mimeType = 'image/png'
        else if (magic.startsWith('474946')) mimeType = 'image/gif'
        else if (type === 'png') mimeType = 'image/png'
        else if (type === 'jpeg') mimeType = 'image/jpeg'
        else return { end: j, html: null } // unknown binary (WMF/EMF without blip type)

        try {
            const dataUri = `data:${mimeType};base64,${hexToBase64(hex)}`
            // \picwgoal/\pichgoal are twips (1px ≈ 15 twips); \picw/\pich are pixels
            let wPx = wgoal > 0 ? wgoal / 15 : picw
            let hPx = hgoal > 0 ? hgoal / 15 : pich
            wPx = Math.round(wPx * scaleX / 100)
            hPx = Math.round(hPx * scaleY / 100)
            const dimAttrs = wPx > 0 && hPx > 0 ? ` width="${wPx}" height="${hPx}"` : ''
            return { end: j, html: `<img src="${dataUri}"${dimAttrs} alt="Imported image" />` }
        } catch (err) {
            console.warn('[RTF] Failed to convert embedded image:', err)
            return { end: j, html: null }
        }
    }

    const currentCodePage = (): number =>
        (state.font !== null ? pre.fontCodePages.get(state.font) : undefined) ?? pre.codePage

    // ---------- main loop ----------

    let i = 0
    const len = rtf.length

    while (i < len) {
        const char = rtf[i]

        if (char === '{') {
            flushBuffer()
            stateStack.push({ ...state })

            const m = /^\s*\\(\*\s*\\)?([a-zA-Z]+)/.exec(rtf.substr(i + 1, 64))
            if (m) {
                const starred = !!m[1]
                const word = m[2].toLowerCase()

                if (word === 'colortbl') {
                    const end = scanToGroupEnd(rtf, i + 1)
                    if (colorTable.length === 0) parseColorTable(rtf.slice(i + 1, end))
                    i = end
                    continue
                }
                if (word === 'fldinst') {
                    const end = scanToGroupEnd(rtf, i + 1)
                    const inst = rtf.slice(i + 1, end)
                    const link = inst.match(/HYPERLINK\s+(?:\\\\[a-z]\s+)*"([^"]*)"/i)
                    pendingHyperlinkUrl = link ? link[1].replace(/\\\\/g, '\\') : ''
                    i = end
                    continue
                }
                if (word === 'listtext' || word === 'pntext') {
                    const end = scanToGroupEnd(rtf, i + 1)
                    paraListMarker = { ordered: isOrderedMarker(fragmentToText(rtf.slice(i + 1, end))) }
                    i = end
                    continue
                }
                if (SKIP_DESTINATIONS.has(word) || (starred && !KEEP_STAR_DESTINATIONS.has(word))) {
                    i = scanToGroupEnd(rtf, i + 1)
                    continue
                }
                if (starred) {
                    // A destination we read (e.g. {\*\shppict …}): step over its "\*\word" header
                    i += 1 + m[0].length
                    continue
                }
            }
            i++
            continue
        }

        if (char === '}') {
            flushBuffer()
            if (stateStack.length > 0) state = stateStack.pop()!
            i++
            continue
        }

        if (char === '\\') {
            i++
            if (i >= len) break
            const nextChar = rtf[i]

            // \'hh — one or more bytes in the current code page
            if (nextChar === "'") {
                const bytes: number[] = []
                while (rtf[i] === "'" && i + 2 < len + 0 && /^[0-9a-fA-F]{2}$/.test(rtf.substr(i + 1, 2))) {
                    bytes.push(parseInt(rtf.substr(i + 1, 2), 16))
                    i += 3
                    if (rtf[i] === '\\' && rtf[i + 1] === "'") i++
                    else break
                }
                if (bytes.length > 0) textBuffer += decodeBytes(bytes, currentCodePage())
                else i++ // malformed escape: skip the quote
                continue
            }

            if (nextChar === '\\' || nextChar === '{' || nextChar === '}') {
                textBuffer += nextChar
                i++
                continue
            }

            // Backslash-newline is a paragraph break (this is what Cocoa/Scrivener writes)
            if (nextChar === '\n' || nextChar === '\r') {
                i++
                if (i < len && (rtf[i] === '\n' || rtf[i] === '\r') && rtf[i] !== nextChar) i++
                endParagraph()
                continue
            }

            if (nextChar === '~') { textBuffer += '\u00A0'; i++; continue }
            if (nextChar === '_') { textBuffer += '\u2011'; i++; continue }
            if (nextChar === '-' && !/[0-9]/.test(rtf[i + 1] || '')) { i++; continue } // optional hyphen
            if (nextChar === '*') { // stray ignorable-destination marker: skip the rest of the group
                i = scanToGroupEnd(rtf, i + 1)
                continue
            }

            if (!/[a-zA-Z]/.test(nextChar)) {
                // Unknown control symbol (\| \: etc.)
                i++
                continue
            }

            let controlWord = ''
            while (i < len && /[a-zA-Z]/.test(rtf[i])) {
                controlWord += rtf[i]
                i++
            }
            controlWord = controlWord.toLowerCase()

            let param = ''
            if (i < len && (rtf[i] === '-' || /[0-9]/.test(rtf[i]))) {
                if (rtf[i] === '-') { param += '-'; i++ }
                while (i < len && /[0-9]/.test(rtf[i])) {
                    param += rtf[i]
                    i++
                }
            }

            if (i < len && rtf[i] === ' ') i++

            const paramNum = param && param !== '-' ? parseInt(param, 10) : null
            const on = paramNum !== 0

            switch (controlWord) {
                // ----- paragraphs -----
                case 'par':
                case 'sect':
                    endParagraph()
                    break

                case 'pard':
                    flushBuffer()
                    par = newPara()
                    break

                case 'plain':
                    flushBuffer()
                    state = {
                        bold: false, italic: false, underline: false, strike: false,
                        superscript: false, subscript: false, hidden: false,
                        uc: state.uc, font: state.font, hyperlinkUrl: state.hyperlinkUrl,
                    }
                    break

                case 'page':
                    emitBlock('<div data-page-break=""></div>')
                    paraHadBlock = false
                    break

                case 'ql': par.align = 'left'; break
                case 'qr': par.align = 'right'; break
                case 'qc': par.align = 'center'; break
                case 'qj': par.align = 'justify'; break

                case 's':
                    if (paramNum !== null) par.styleNum = paramNum
                    break
                case 'ls':
                    par.ls = paramNum
                    break
                case 'ilvl':
                    par.ilvl = paramNum ?? 0
                    break

                case 'line':
                    addInline('<br>')
                    break

                case 'tab':
                    textBuffer += '\t'
                    break

                // ----- tables -----
                case 'trowd':
                    flushBuffer()
                    par.inTbl = true
                    break
                case 'intbl':
                    par.inTbl = true
                    break
                case 'itap':
                    par.inTbl = (paramNum ?? 1) > 0
                    break
                case 'cell':
                case 'nestcell':
                    flushBuffer()
                    if (!ctx.table) {
                        par.inTbl = true
                        syncTable()
                    }
                    if (ctx.table) {
                        ctx.table.row.push(trimCell(ctx.table.cell))
                        ctx.table.cell = ''
                    }
                    paraListMarker = null
                    break
                case 'row':
                    flushBuffer()
                    if (ctx.table) {
                        if (ctx.table.cell.trim()) ctx.table.row.push(trimCell(ctx.table.cell))
                        ctx.table.cell = ''
                        if (ctx.table.row.length > 0) ctx.table.rows.push(ctx.table.row)
                        ctx.table.row = []
                    }
                    break

                // ----- character formatting -----
                case 'b':
                    flushBuffer(); state.bold = on; break
                case 'i':
                    flushBuffer(); state.italic = on; break
                case 'ul': case 'uld': case 'uldb': case 'ulw': case 'uldash':
                case 'uldashd': case 'uldashdd': case 'ulth': case 'ulwave':
                    flushBuffer(); state.underline = on; break
                case 'ulnone':
                    flushBuffer(); state.underline = false; break
                case 'strike': case 'striked':
                    flushBuffer(); state.strike = on; break
                case 'super':
                    flushBuffer(); state.superscript = on; state.subscript = false; break
                case 'sub':
                    flushBuffer(); state.subscript = on; state.superscript = false; break
                case 'nosupersub':
                    flushBuffer(); state.superscript = false; state.subscript = false; break
                case 'v':
                    flushBuffer(); state.hidden = on; break
                case 'f':
                    flushBuffer(); if (paramNum !== null) state.font = paramNum; break

                case 'cf':
                    flushBuffer()
                    state.foregroundColor = paramNum ? usableForeground(colorTable[paramNum]) : undefined
                    break
                case 'cb':
                case 'chcbpat':
                    flushBuffer()
                    state.backgroundColor = paramNum ? usableBackground(colorTable[paramNum]) : undefined
                    break
                case 'highlight':
                    flushBuffer()
                    state.backgroundColor = paramNum ? usableBackground(HIGHLIGHT_PALETTE[paramNum]) : undefined
                    break

                // ----- unicode -----
                case 'uc':
                    state.uc = paramNum !== null && paramNum >= 0 ? paramNum : 1
                    break

                case 'u':
                    if (paramNum !== null) {
                        const code = paramNum < 0 ? paramNum + 65536 : paramNum
                        if (code === 0x2028) {
                            addInline('<br>') // line separator = soft line break
                        } else if (code === 0x2029) {
                            endParagraph()
                        } else {
                            textBuffer += String.fromCharCode(code)
                        }
                        // Skip the \ucN fallback characters that follow
                        for (let skip = state.uc; skip > 0 && i < len; skip--) {
                            if (rtf[i] === '\\' && rtf[i + 1] === "'") i += 4
                            else if (rtf[i] === '\\' || rtf[i] === '{' || rtf[i] === '}') break
                            else i++
                        }
                    }
                    break

                // ----- fields / links -----
                case 'fldrslt':
                    if (pendingHyperlinkUrl) {
                        flushBuffer()
                        state.hyperlinkUrl = pendingHyperlinkUrl
                        pendingHyperlinkUrl = ''
                    }
                    break

                // ----- images -----
                case 'pict': {
                    const pict = parsePict(i)
                    i = pict.end
                    if (pict.html) emitBlock(pict.html)
                    break
                }

                case 'bin':
                    if (paramNum && paramNum > 0) i += paramNum
                    break

                default:
                    if (SPECIAL_CHARS[controlWord]) textBuffer += SPECIAL_CHARS[controlWord]
                    break
            }
            continue
        }

        if (char !== '\n' && char !== '\r') {
            textBuffer += char
        }
        i++
    }

    // Flush remaining content
    flushBuffer()
    if (ctx.table) closeTable()
    if (stripTags(paraHtml).trim() || /<img/i.test(paraHtml)) pushParagraph()

    let html = renderBlocks(blocks, options?.styleNames)

    // Post-processing - pass imageLookup for $SCRImageLink resolution
    html = cleanScrivenerContent(html, imageLookup)
    html = detectAndConvertMath(html)

    // Handle image references from lookup
    if (imageLookup && docUuid && imageLookup.has(docUuid)) {
        // If we found an image file for this document, add it
        const imgSrc = imageLookup.get(docUuid)!
        if (!html.includes('<img')) {
            html += `<img src="${imgSrc}" alt="Document image" />`
        }
    }

    return html
}

// ============================================================
// BLOCK RENDERING
// ============================================================

const SCR_MARKER = /&lt;(!?)\$Scr_(Ps|Cs|H)::(\d+)&gt;/g
const SCR_MARKER_ANY = /&lt;!?\$Scr_[A-Za-z]+::\d+&gt;/g

function removeEmptyInlineTags(html: string): string {
    let prev: string
    do {
        prev = html
        html = html.replace(/<(strong|em|u|s|sup|sub|code)>(\s*)<\/\1>/g, '$2')
            .replace(/<span[^>]*>(\s*)<\/span>/g, '$1')
    } while (html !== prev)
    return html
}

/**
 * Resolve Scrivener 3 style markers. A style applies from its opening marker up to its
 * closing marker, which Scrivener writes at the START of the following paragraph.
 */
function resolveScrivenerMarkers(blocks: Block[], styleNames?: string[]): void {
    let activePs: number | null = null
    let activeH: number | null = null

    for (const block of blocks) {
        if (block.t !== 'p' || !block.html.includes('$Scr_')) {
            if (block.t === 'p') {
                // Paragraph in the middle of a multi-paragraph styled range
                if (activeH !== null) block.kind = { kind: 'heading', level: Math.min(Math.max(activeH, 1), 6) }
                else if (activePs !== null) block.kind = classifyParagraphStyle(styleNames?.[activePs])
            }
            continue
        }

        let decided = false
        let last = 0
        let m: RegExpExecArray | null
        const decide = (segment: string) => {
            if (decided || !stripTags(segment).trim()) return
            decided = true
            if (activeH !== null) block.kind = { kind: 'heading', level: Math.min(Math.max(activeH, 1), 6) }
            else if (activePs !== null) block.kind = classifyParagraphStyle(styleNames?.[activePs])
        }
        SCR_MARKER.lastIndex = 0
        while ((m = SCR_MARKER.exec(block.html)) !== null) {
            decide(block.html.slice(last, m.index))
            last = m.index + m[0].length
            const closing = m[1] === '!'
            const index = parseInt(m[3], 10)
            if (m[2] === 'Ps') activePs = closing ? null : index
            else if (m[2] === 'H') activeH = closing ? null : index
        }
        decide(block.html.slice(last))

        // Character styles: wrap the marked range, then drop every marker
        let html = block.html.replace(
            /&lt;\$Scr_Cs::(\d+)&gt;([\s\S]*?)&lt;!\$Scr_Cs::\1&gt;/g,
            (_match, idx: string, inner: string) => {
                const tags = classifyCharacterStyle(styleNames?.[parseInt(idx, 10)])
                    .filter(tag => !inner.includes(`<${tag}>`))
                return tags.reduceRight((acc, tag) => `<${tag}>${acc}</${tag}>`, inner)
            }
        )
        html = removeEmptyInlineTags(html.replace(SCR_MARKER_ANY, '')).trim()
        block.html = html
    }
}

function renderList(items: Array<{ level: number; ordered: boolean; html: string }>): string {
    const out: string[] = []
    const stack: boolean[] = [] // ordered flag for each open list
    const open = (ordered: boolean) => (ordered ? '<ol>' : '<ul>')
    const close = (ordered: boolean) => (ordered ? '</ol>' : '</ul>')

    for (const item of items) {
        const level = Math.min(item.level, stack.length) // never jump more than one level deeper
        while (stack.length > level + 1) {
            out.push('</li>', close(stack.pop()!))
        }
        if (stack.length === level + 1) {
            out.push('</li>')
            if (stack[level] !== item.ordered) out.push(close(stack.pop()!))
        }
        if (stack.length === level) {
            out.push(open(item.ordered))
            stack.push(item.ordered)
        }
        out.push(`<li><p>${item.html}</p>`)
    }
    while (stack.length > 0) {
        out.push('</li>', close(stack.pop()!))
    }
    return out.join('')
}

function renderBlocks(blocks: Block[], styleNames?: string[]): string {
    resolveScrivenerMarkers(blocks, styleNames)

    // Paragraphs that only contained markers are now empty
    const cleaned: Block[] = blocks.map(b =>
        b.t === 'p' && !stripTags(b.html).trim() && !/<img/i.test(b.html) ? { t: 'blank' } as Block : b
    )

    // Resolve block kinds from the RTF stylesheet when no Scrivener marker decided it
    for (const b of cleaned) {
        if (b.t === 'p' && b.kind === undefined) b.kind = classifyParagraphStyle(b.styleName)
    }

    const out: string[] = []
    let pendingBlank = false
    let n = 0

    const isStructural = (b: Block | undefined): boolean =>
        !b || b.t === 'raw' || (b.t === 'p' && (!!b.list || b.kind?.kind === 'heading'))

    while (n < cleaned.length) {
        const block = cleaned[n]

        if (block.t === 'blank') {
            pendingBlank = out.length > 0
            n++
            continue
        }

        // An empty paragraph between two text paragraphs is kept (scene breaks, stanzas)
        if (pendingBlank) {
            const prev = cleaned.slice(0, n).reverse().find(b => b.t !== 'blank')
            if (!isStructural(prev) && !isStructural(block)) out.push('<p></p>')
            pendingBlank = false
        }

        if (block.t === 'raw') {
            out.push(block.html)
            n++
            continue
        }

        if (block.list) {
            const items: Array<{ level: number; ordered: boolean; html: string }> = []
            while (n < cleaned.length) {
                const b = cleaned[n]
                if (b.t === 'p' && b.list) {
                    items.push({ level: b.list.level, ordered: b.list.ordered, html: b.html })
                    n++
                } else if (b.t === 'blank' && cleaned[n + 1]?.t === 'p' && (cleaned[n + 1] as { list?: unknown }).list) {
                    n++ // blank line between list items
                } else {
                    break
                }
            }
            out.push(renderList(items))
            continue
        }

        const kind = block.kind
        if (kind?.kind === 'heading') {
            let inner = block.html.replace(/<\/?strong>/g, '')
            const wholeEm = inner.match(/^<em>([\s\S]*)<\/em>$/)
            if (wholeEm && !wholeEm[1].includes('<em>')) inner = wholeEm[1]
            const align = block.align !== 'left' ? ` style="text-align: ${block.align}"` : ''
            out.push(`<h${kind.level}${align}>${inner}</h${kind.level}>`)
            n++
            continue
        }

        if (kind?.kind === 'code') {
            const lines: string[] = []
            const language = kind.language
            while (n < cleaned.length) {
                const b = cleaned[n]
                if (b.t === 'p' && b.kind?.kind === 'code' && b.kind.language === language && !b.list) {
                    lines.push(stripTags(b.html.replace(/<br\s*\/?>/gi, '\n')))
                    n++
                } else if (b.t === 'blank' && cleaned[n + 1]?.t === 'p' &&
                    (cleaned[n + 1] as { kind?: ParaKind }).kind?.kind === 'code') {
                    lines.push('')
                    n++
                } else {
                    break
                }
            }
            const cls = language ? ` class="language-${language}"` : ''
            out.push(`<pre><code${cls}>${lines.join('\n')}</code></pre>`)
            continue
        }

        if (kind?.kind === 'blockquote') {
            const paras: string[] = []
            while (n < cleaned.length) {
                const b = cleaned[n]
                if (b.t === 'p' && b.kind?.kind === 'blockquote' && !b.list) {
                    paras.push(`<p>${b.html}</p>`)
                    n++
                } else {
                    break
                }
            }
            out.push(`<blockquote>${paras.join('')}</blockquote>`)
            continue
        }

        if (block.align !== 'left') {
            out.push(`<p style="text-align: ${block.align}">${block.html}</p>`)
        } else {
            out.push(`<p>${block.html}</p>`)
        }
        n++
    }

    return out.join('')
}

// ============================================================
// POST-PROCESSING
// ============================================================

/** Apply `fn` to everything except <pre> blocks */
function outsidePre(html: string, fn: (chunk: string) => string): string {
    return html
        .split(/(<pre>[\s\S]*?<\/pre>|<pre\s[^>]*>[\s\S]*?<\/pre>)/g)
        .map(chunk => (chunk.startsWith('<pre') ? chunk : fn(chunk)))
        .join('')
}

/**
 * Detect LaTeX equations in content and convert to TipTap math blocks
 */
function detectAndConvertMath(html: string): string {
    const toMath = (formula: string): string => {
        const clean = stripTags(formula).trim().replace(/"/g, '&quot;')
        return `<div data-type="math-block" formula="${clean}"></div>`
    }

    return outsidePre(html, chunk => {
        // A paragraph that is only a display formula becomes the block itself
        chunk = chunk.replace(/<p[^>]*>\s*\$\$([^$]+)\$\$\s*<\/p>/g, (_match, formula: string) => toMath(formula))

        // Detect display math: $$ ... $$ or \[ ... \]
        chunk = chunk.replace(/\$\$([^$]+)\$\$/g, (_match, formula: string) => toMath(formula))
        chunk = chunk.replace(/\\\[([^\]]+)\\\]/g, (_match, formula: string) => toMath(formula))

        // Detect inline math: $ ... $ (single dollar signs)
        // Be careful not to match things like "$5.00" - require LaTeX commands
        chunk = chunk.replace(/\$([^$<]+\\[a-zA-Z]+[^$<]*)\$/g, (_match, formula: string) => toMath(formula))

        return chunk
    })
}

/**
 * Clean Scrivener-specific content from HTML
 */
function cleanScrivenerContent(html: string, imageLookup?: ImageLookup): string {
    // Convert Scrivener image references: {$SCRImageLink[w:NNN;h:NNN]=$PROJECT://UUID.ext}
    html = html.replace(
        /\{\$SCRImageLink\[([^\]]*)\]=\$PROJECT:\/\/([A-F0-9-]+)\.(\w+)\}/gi,
        (_match, dimensions: string, uuid: string, ext: string) => {
            debugLog(`[ScrivenerImporter] Found image link: UUID=${uuid}, ext=${ext}`)

            // Extract width and height if present
            const widthMatch = dimensions.match(/w:(\d+)/)
            const heightMatch = dimensions.match(/h:(\d+)/)

            // Check if we have this image in the lookup
            const src = imageLookup?.get(uuid) ?? imageLookup?.get(uuid.toUpperCase())
            if (src) {
                let attrs = `src="${src}" alt="Imported image"`
                if (widthMatch) attrs += ` width="${widthMatch[1]}"`
                if (heightMatch) attrs += ` height="${heightMatch[1]}"`
                debugLog(`[ScrivenerImporter] Resolved image: ${uuid}`)
                return `<img ${attrs} />`
            }

            console.warn(`[ScrivenerImporter] Image not found in lookup: ${uuid}`)
            // Fallback - leave a placeholder that can be resolved later
            return `<img data-scrivener-uuid="${uuid}" alt="Image: ${uuid}" />`
        }
    )

    html = outsidePre(html, chunk => {
        // ===== DIAGRAM DETECTION (Mermaid / Graphviz) =====

        // Detect Mermaid diagrams: %%{init...}%% or lines starting with graph/flowchart/sequenceDiagram
        chunk = chunk.replace(
            /%%\{[^}]*\}%%[\s\S]*?(?=<\/p>|<p>|$)/g,
            match => `<pre><code class="language-mermaid">${match.trim()}</code></pre>`
        )

        // Detect common Mermaid diagram types
        chunk = chunk.replace(
            /<p>((?:graph|flowchart)\s+(?:TD|TB|BT|RL|LR)\b(?:(?!<\/p>)[\s\S])*)<\/p>/gi,
            (_m, body: string) => `<pre><code class="language-mermaid">${stripTags(body.replace(/<br\s*\/?>/gi, '\n'))}</code></pre>`
        )
        chunk = chunk.replace(
            /<p>(sequenceDiagram(?:(?!<\/p>)[\s\S])*)<\/p>/gi,
            (_m, body: string) => `<pre><code class="language-mermaid">${stripTags(body.replace(/<br\s*\/?>/gi, '\n'))}</code></pre>`
        )

        // Detect Graphviz: digraph or graph { ... }
        chunk = chunk.replace(
            /<p>((?:di)?graph\s+\w*\s*\{(?:(?!<\/p>)[\s\S])*?\})<\/p>/gi,
            (_m, body: string) => `<pre><code class="language-graphviz">${stripTags(body.replace(/<br\s*\/?>/gi, '\n'))}</code></pre>`
        )
        return chunk
    })

    html = outsidePre(html, chunk => {
        // ===== CITATION MARKERS =====

        // Convert Pandoc/Quarto citation markers: [@author2023] → <span class="citation">[@author2023]</span>
        // Also handles multiple citations: [@smith2020; @jones2021]
        chunk = chunk.replace(
            /\[@([a-zA-Z0-9_-]+(?:;\s*@[a-zA-Z0-9_-]+)*)\]/g,
            '<span class="citation" data-citations="$1">[$1]</span>'
        )

        // Handle natbib-style citations: \citep{author2023}, \citet{author2023}
        chunk = chunk.replace(
            /\\cite[pt]?\{([^}<]+)\}/g,
            '<span class="citation" data-citations="$1">[$1]</span>'
        )

        // ===== CLEANUP =====
        return chunk
            // Remove any remaining Scrivener style markers and <$placeholder> tags
            .replace(SCR_MARKER_ANY, '')
            .replace(/&lt;\$[^&<>]{1,80}?&gt;/g, '')
            // Remove Quarto/Pandoc ID references but keep the content
            .replace(/\{#[^}<]*\}/g, '')
    })

    return html.trim()
}

/**
 * Fallback plain text extractor
 */
function extractPlainTextFromRTF(rtfContent: string): string {
    let result = ''
    let i = 0
    let depth = 0
    let skipDepth = 0

    while (i < rtfContent.length) {
        const char = rtfContent[i]

        if (char === '{') {
            depth++
            const lookahead = rtfContent.substring(i + 1, i + 20).toLowerCase()
            if (skipDepth === 0 && (lookahead.includes('\\fonttbl') || lookahead.includes('\\colortbl') ||
                lookahead.includes('\\stylesheet') || lookahead.startsWith('\\*') ||
                lookahead.includes('\\pict'))) {
                skipDepth = depth
            }
            i++
            continue
        }

        if (char === '}') {
            if (skipDepth === depth) skipDepth = 0
            depth--
            i++
            continue
        }

        if (skipDepth > 0) { i++; continue }

        if (char === '\\') {
            i++
            if (i >= rtfContent.length) break

            if (rtfContent[i] === "'") {
                i++
                if (i + 1 < rtfContent.length) {
                    result += decode1252Byte(parseInt(rtfContent.substring(i, i + 2), 16) || 0x20)
                    i += 2
                }
                continue
            }

            if ('\\{}'.includes(rtfContent[i])) {
                result += rtfContent[i]
                i++
                continue
            }

            if (rtfContent[i] === '\n' || rtfContent[i] === '\r') {
                result += '\n'
                i++
                continue
            }

            let word = ''
            while (i < rtfContent.length && /[a-zA-Z]/.test(rtfContent[i])) {
                word += rtfContent[i].toLowerCase()
                i++
            }

            while (i < rtfContent.length && /[-0-9]/.test(rtfContent[i])) i++
            if (i < rtfContent.length && rtfContent[i] === ' ') i++

            if (word === 'par' || word === 'line') result += '\n'
            else if (word === 'tab') result += '\t'
            else if (word === '') i++
            continue
        }

        if (char !== '\n' && char !== '\r') result += char
        i++
    }

    return result
        .split(/\n+/)
        .map(p => p.trim())
        .filter(p => p.length > 0)
        .map(p => `<p>${escapeHtml(p)}</p>`)
        .join('')
}
