/**
 * HTML → RTF Converter
 * 
 * Converts TipTap/ProseMirror HTML content to high-quality RTF format
 * compatible with macOS TextEdit, Word, Scrivener 3, and other RTF readers.
 *
 * Features:
 *   - Async image resolution (rayuela-img://, opfs:, blob:, data: URIs)
 *   - Proper page margins (1 inch)
 *   - Paragraph spacing & indentation
 *   - Full inline formatting (bold, italic, underline, strikethrough, etc.)
 *   - Tables, lists, blockquotes, code blocks
 *   - Hyperlinks, headings with styles
 *   - Unicode support
 */

import { debugLog } from '../utils/debug'

// ─── RTF Document Structure ─────────────────────────────────────────────────

/** Base colors: index 1 white, 2 black, 3 gray, 4 link blue (index 0 is "auto") */
const BASE_COLORS = ['#ffffff', '#000000', '#646464', '#0000ff']
const COLOR_GRAY = 3
const COLOR_LINK = 4

/** Named CSS colors TipTap/pasted content may use */
const CSS_COLORS: Record<string, string> = {
    black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
    yellow: '#ffff00', orange: '#ffa500', purple: '#800080', gray: '#808080', grey: '#808080',
    pink: '#ffc0cb', brown: '#a52a2a', cyan: '#00ffff', magenta: '#ff00ff',
}

type ListKind = 'bullet' | 'decimal'

interface RTFContext {
    colors: string[]
    /** One entry per top-level list; each holds the kind of every nesting level */
    lists: ListKind[][]
    /** Index (in the document's content.styles) of the Scrivener style for a block kind */
    styleIndex?: (kind: string) => number | undefined
}

export interface HtmlToRTFOptions {
    /**
     * Scrivener paragraph styles: return the index of the style to apply to a block kind
     * ('h1'…'h6', 'blockquote', 'code'). The paragraph is then wrapped in `<$Scr_Ps::N>` markers.
     */
    styleIndex?: (kind: string) => number | undefined
}

/** Sentinel replaced by Scrivener style markers once the whole body is built */
function mark(ctx: RTFContext, kind: string): string {
    return ctx.styleIndex && ctx.styleIndex(kind) !== undefined ? `\u0001${kind}\u0002` : ''
}

/**
 * Scrivener writes the opening marker at the start of the styled paragraph and the
 * closing one at the start of the paragraph that follows.
 */
function resolveStyleMarkers(body: string, ctx: RTFContext): string {
    if (!ctx.styleIndex || !body.includes('\u0001')) return body
    const out: string[] = []
    const re = /\u0001(\w+)\u0002|\\pard[^ \n]* /g
    let last = 0
    let pendingClose = ''
    let lastOpen = -1
    let m: RegExpExecArray | null
    while ((m = re.exec(body)) !== null) {
        out.push(body.slice(last, m.index))
        last = m.index + m[0].length
        if (m[1] === undefined) {
            out.push(m[0])
            if (pendingClose) { out.push(pendingClose); pendingClose = ''; lastOpen = -1 }
            continue
        }
        const kind = m[1]
        const index = ctx.styleIndex(kind)
        const heading = kind.match(/^h([1-6])$/)
        const open = (heading ? `<$Scr_H::${heading[1]}>` : '') + `<$Scr_Ps::${index}>`
        pendingClose = (heading ? `<!$Scr_H::${heading[1]}>` : '') + `<!$Scr_Ps::${index}>`
        lastOpen = out.length
        out.push(open)
    }
    out.push(body.slice(last))
    // A styled last paragraph has nowhere to put its closing marker: leave it unstyled
    if (pendingClose && lastOpen >= 0) out[lastOpen] = ''
    return out.join('')
}

function buildHeader(ctx: RTFContext): string {
    const colortbl = ctx.colors
        .map(hex => `\\red${parseInt(hex.slice(1, 3), 16)}\\green${parseInt(hex.slice(3, 5), 16)}\\blue${parseInt(hex.slice(5, 7), 16)};`)
        .join('')

    let listTables = ''
    if (ctx.lists.length > 0) {
        let table = '{\\*\\listtable'
        let overrides = '{\\*\\listoverridetable'
        ctx.lists.forEach((levels, index) => {
            const id = index + 1
            table += `{\\list\\listtemplateid${id}\\listhybrid`
            for (let lvl = 0; lvl < 9; lvl++) {
                const kind = levels[lvl] || levels[levels.length - 1] || 'bullet'
                const indent = 720 * (lvl + 1)
                const templateId = id * 100 + lvl + 1
                if (kind === 'decimal') {
                    table += `{\\listlevel\\levelnfc0\\levelnfcn0\\leveljc0\\leveljcn0\\levelfollow0\\levelstartat1\\levelspace360\\levelindent0` +
                        `{\\*\\levelmarker \\{decimal\\}.}{\\leveltext\\leveltemplateid${templateId}\\'02\\'0${lvl}.;}{\\levelnumbers\\'01;}\\fi-360\\li${indent}\\lin${indent} }`
                } else {
                    table += `{\\listlevel\\levelnfc23\\levelnfcn23\\leveljc0\\leveljcn0\\levelfollow0\\levelstartat1\\levelspace360\\levelindent0` +
                        `{\\*\\levelmarker \\{disc\\}}{\\leveltext\\leveltemplateid${templateId}\\'01\\u8226 ?;}{\\levelnumbers;}\\fi-360\\li${indent}\\lin${indent} }`
                }
            }
            table += `{\\listname ;}\\listid${id}}`
            overrides += `{\\listoverride\\listid${id}\\listoverridecount0\\ls${id}}`
        })
        listTables = `${table}}\n${overrides}}\n`
    }

    return `{\\rtf1\\ansi\\ansicpg1252\\deff1\\uc1
{\\fonttbl{\\f0\\fmodern\\fcharset0 Courier New;}{\\f1\\froman\\fcharset0 Georgia;}{\\f2\\fswiss\\fcharset0 Helvetica;}}
{\\colortbl;${colortbl}}
{\\stylesheet
{\\s0\\f1\\fs24\\sa120\\sb0\\widctlpar Normal;}
{\\s1\\b\\f1\\fs48\\sa240\\sb480\\keepn Heading 1;}
{\\s2\\b\\f1\\fs36\\sa200\\sb360\\keepn Heading 2;}
{\\s3\\b\\f1\\fs28\\sa160\\sb240\\keepn Heading 3;}
{\\s4\\b\\f1\\fs24\\sa120\\sb200\\keepn Heading 4;}
{\\s5\\b\\f1\\fs22\\sa100\\sb160\\keepn Heading 5;}
{\\s6\\b\\f1\\fs20\\sa80\\sb120\\keepn Heading 6;}
{\\s7\\li720\\ri720\\f1\\fs24\\sa100 Block Quote;}
{\\s8\\li360\\ri360\\f0\\fs20 Code Block;}
}
${listTables}\\margl1440\\margr1440\\margt1440\\margb1440
\\widowctrl\\ftnbj\\aenddoc\\ftnrstpg
\\viewkind1\\viewscale100
`
}

const RTF_FOOTER = `}`

const HEADING_FORMAT: Record<string, string> = {
    h1: '\\s1\\b\\f1\\fs48\\sa240\\sb480\\keepn',
    h2: '\\s2\\b\\f1\\fs36\\sa200\\sb360\\keepn',
    h3: '\\s3\\b\\f1\\fs28\\sa160\\sb240\\keepn',
    h4: '\\s4\\b\\f1\\fs24\\sa120\\sb200\\keepn',
    h5: '\\s5\\b\\f1\\fs22\\sa100\\sb160\\keepn',
    h6: '\\s6\\b\\f1\\fs20\\sa80\\sb120\\keepn',
}
const PARA_FORMAT = '\\s0\\f1\\fs24\\sa120'
const QUOTE_FORMAT = '\\s7\\li720\\ri720\\fi0\\f1\\fs24\\sa100'
const CODE_FORMAT = '\\s8\\li360\\ri360\\f0\\fs20'

// ─── Character/String Encoding ──────────────────────────────────────────────

/**
 * Encode a string for RTF
 * - ASCII printable: pass through (escape \, {, })
 * - Latin-1 (0xA0-0xFF): \'XX
 * - Everything else: \uN? (UTF-16 code units, signed 16-bit)
 */
function encodeRTFString(text: string): string {
    let result = ''
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i)
        const char = text[i]
        if (char === '\\') result += '\\\\'
        else if (char === '{') result += '\\{'
        else if (char === '}') result += '\\}'
        else if (code === 9) result += '\\tab '
        else if (code === 10) result += '\\line '
        else if (code === 13) continue
        else if (code === 0xA0) result += '\\~'
        else if (code >= 32 && code < 127) result += char
        else if (code < 32 || code === 127) continue
        else if (code >= 0xA1 && code <= 0xFF) result += "\\'" + code.toString(16).padStart(2, '0')
        else result += `\\u${code > 32767 ? code - 65536 : code}?`
    }
    return result
}

function decodeHtmlEntities(text: string): string {
    return text
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)))
        .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&amp;/g, '&')
}

// ─── Style Helpers ──────────────────────────────────────────────────────────

function getAlignment(el: Element): string {
    const style = el.getAttribute('style') || ''
    const match = style.match(/text-align:\s*(center|right|justify|left)/i)
    const value = (match?.[1] || el.getAttribute('align') || '').toLowerCase()
    switch (value) {
        case 'center': return '\\qc'
        case 'right': return '\\qr'
        case 'justify': return '\\qj'
        default: return ''
    }
}

function normalizeCssColor(value: string | undefined | null): string | null {
    if (!value) return null
    const v = value.trim().toLowerCase()
    if (CSS_COLORS[v]) return CSS_COLORS[v]
    let m = v.match(/^#([0-9a-f]{6})$/)
    if (m) return `#${m[1]}`
    m = v.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/)
    if (m) return `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`
    m = v.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/)
    if (m) {
        return '#' + [m[1], m[2], m[3]]
            .map(n => Math.min(parseInt(n, 10), 255).toString(16).padStart(2, '0'))
            .join('')
    }
    return null
}

function colorIndex(ctx: RTFContext, hex: string): number {
    let idx = ctx.colors.indexOf(hex)
    if (idx === -1) {
        ctx.colors.push(hex)
        idx = ctx.colors.length - 1
    }
    return idx + 1
}

function styleValue(el: Element, property: string): string | null {
    const style = el.getAttribute('style') || ''
    const m = style.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'i'))
    return m ? m[1].trim() : null
}

// ─── Image Processing ───────────────────────────────────────────────────────

/**
 * Pre-process HTML to resolve all image sources to data URIs.
 * Handles rayuela-img://, opfs:, blob:, and http(s) URLs.
 */
async function resolveImageSources(html: string): Promise<string> {
    // Find all <img> tags with their src attributes
    const imgRegex = /<img([^>]*?)src="([^"]*)"([^>]*?)>/gi
    const matches: Array<{ fullMatch: string; before: string; src: string; after: string }> = []
    let match
    while ((match = imgRegex.exec(html)) !== null) {
        matches.push({
            fullMatch: match[0],
            before: match[1],
            src: match[2],
            after: match[3]
        })
    }

    if (matches.length === 0) return html

    debugLog('[htmlToRtf] resolveImageSources: found', matches.length, 'images to resolve')

    // Dynamically import imageToBase64 to avoid circular deps
    const { imageToBase64 } = await import('./compileUtils')

    let result = html
    for (const m of matches) {
        // Skip if already a data URI
        if (m.src.startsWith('data:image/')) continue

        try {
            const base64 = await imageToBase64(m.src)
            if (base64) {
                debugLog('[htmlToRtf] Resolved image:', m.src.substring(0, 60))
                const newTag = `<img${m.before}src="${base64}"${m.after}>`
                result = result.replace(m.fullMatch, newTag)
            } else {
                debugLog('[htmlToRtf] Could not resolve image:', m.src.substring(0, 60))
            }
        } catch (err) {
            debugLog('[htmlToRtf] Failed to resolve image:', m.src, err)
        }
    }

    return result
}

// ─── Inline Conversion ──────────────────────────────────────────────────────

const BLOCK_TAGS = new Set([
    'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'ul', 'ol', 'li', 'pre',
    'table', 'figure', 'hr', 'section', 'article', 'header', 'footer', 'aside', 'main',
])

function inlineToRTF(node: Node, ctx: RTFContext, preserveWhitespace = false): string {
    if (node.nodeType === 3 /* text */) {
        let text = node.textContent || ''
        if (!preserveWhitespace) text = text.replace(/[\t\n\r ]+/g, ' ')
        return encodeRTFString(text)
    }
    if (node.nodeType !== 1) return ''

    const el = node as Element
    const tag = el.tagName.toLowerCase()
    const inner = () => Array.from(el.childNodes).map(child => inlineToRTF(child, ctx, preserveWhitespace)).join('')

    switch (tag) {
        case 'strong':
        case 'b':
            return `{\\b ${inner()}}`
        case 'em':
        case 'i':
            return `{\\i ${inner()}}`
        case 'u':
        case 'ins':
            return `{\\ul ${inner()}}`
        case 's':
        case 'strike':
        case 'del':
            return `{\\strike ${inner()}}`
        case 'sup':
            return `{\\super ${inner()}}`
        case 'sub':
            return `{\\sub ${inner()}}`
        case 'code':
        case 'kbd':
        case 'samp':
            return `{\\f0\\fs20 ${inner()}}`
        case 'br':
            return '\\line '
        case 'img':
            return convertImgToRTF(el)
        case 'a': {
            const href = el.getAttribute('href')
            const content = inner()
            if (!href) return content
            const url = href.replace(/\\/g, '\\\\').replace(/"/g, '%22').replace(/[{}]/g, c => (c === '{' ? '%7B' : '%7D'))
            // Scrivener draws its own comment / internal links
            const look = /^scriv(cmt|lnk):/i.test(href) ? '' : `\\cf${COLOR_LINK}\\ul `
            return `{\\field{\\*\\fldinst{HYPERLINK "${encodeRTFString(url).replace(/\\\\\\\\/g, '\\\\\\\\')}"}}{\\fldrslt ${look}${content}}}`
        }
        case 'mark': {
            const bg = normalizeCssColor(el.getAttribute('data-color') || styleValue(el, 'background-color')) || '#ffff00'
            const idx = colorIndex(ctx, bg)
            return `{\\cb${idx}\\chcbpat${idx} ${inner()}}`
        }
        case 'span':
        case 'font': {
            let prefix = ''
            const fg = normalizeCssColor(styleValue(el, 'color') || el.getAttribute('color'))
            if (fg) prefix += `\\cf${colorIndex(ctx, fg)}`
            const bg = normalizeCssColor(styleValue(el, 'background-color'))
            if (bg) {
                const idx = colorIndex(ctx, bg)
                prefix += `\\cb${idx}\\chcbpat${idx}`
            }
            if (/font-weight:\s*(bold|[6-9]00)/i.test(el.getAttribute('style') || '')) prefix += '\\b'
            if (/font-style:\s*italic/i.test(el.getAttribute('style') || '')) prefix += '\\i'
            if (/text-decoration[^;]*underline/i.test(el.getAttribute('style') || '')) prefix += '\\ul'
            if (/text-decoration[^;]*line-through/i.test(el.getAttribute('style') || '')) prefix += '\\strike'
            const content = inner()
            return prefix ? `{${prefix} ${content}}` : content
        }
        case 'input':
            // Task-list checkbox
            return el.hasAttribute('checked') ? '\\u9745? ' : '\\u9744? '
        case 'script':
        case 'style':
            return ''
        default:
            return inner()
    }
}

function hasBlockChildren(el: Element): boolean {
    return Array.from(el.children).some(child => BLOCK_TAGS.has(child.tagName.toLowerCase()))
}

// ─── Main Entry Points ──────────────────────────────────────────────────────

/**
 * Convert HTML to RTF (synchronous — images must already be data: URIs)
 */
export function htmlToRTF(html: string, options: HtmlToRTFOptions = {}): string {
    const ctx: RTFContext = { colors: [...BASE_COLORS], lists: [], styleIndex: options.styleIndex }

    if (!html || html.trim() === '') {
        return buildHeader(ctx) + `\\pard${PARA_FORMAT} \\par\n` + RTF_FOOTER
    }

    debugLog('[htmlToRtf] Converting HTML to RTF, length:', html.length)

    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
    let rtfBody = blocksToRTF(doc.body, ctx, PARA_FORMAT)

    if (!rtfBody.trim()) {
        const plainText = (doc.body.textContent || '').trim()
        rtfBody = `\\pard${PARA_FORMAT} ${encodeRTFString(plainText)}\\par\n`
    }

    return buildHeader(ctx) + resolveStyleMarkers(rtfBody, ctx) + RTF_FOOTER
}

/**
 * Convert HTML to RTF with full image resolution (async).
 * Use this for standalone RTF export where images must be embedded.
 */
export async function htmlToRTFAsync(html: string, options: HtmlToRTFOptions = {}): Promise<string> {
    if (!html || html.trim() === '') {
        return htmlToRTF('')
    }

    debugLog('[htmlToRtf] Converting HTML to RTF (async), resolving images...')

    // Pre-process: resolve all image sources to data URIs
    const resolvedHtml = await resolveImageSources(html)

    return htmlToRTF(resolvedHtml, options)
}

// ─── Block → RTF Conversion ─────────────────────────────────────────────────

/**
 * Convert the children of a container to RTF paragraphs. Loose inline content
 * (text and inline elements between blocks) becomes a paragraph of its own.
 */
function blocksToRTF(container: Element, ctx: RTFContext, paraFormat: string): string {
    let rtf = ''
    let inlineRun = ''

    const flushInline = () => {
        if (inlineRun.trim()) rtf += `\\pard${paraFormat} ${quoteMark(ctx, paraFormat)}${inlineRun.trim()}\\par\n`
        inlineRun = ''
    }

    for (const node of Array.from(container.childNodes)) {
        if (node.nodeType === 1 && isBlockLevel(node as Element)) {
            flushInline()
            rtf += blockToRTF(node as Element, ctx, paraFormat)
        } else {
            inlineRun += inlineToRTF(node, ctx)
        }
    }
    flushInline()
    return rtf
}

function quoteMark(ctx: RTFContext, paraFormat: string): string {
    return paraFormat === QUOTE_FORMAT ? mark(ctx, 'blockquote') : ''
}

function isBlockLevel(el: Element): boolean {
    const tag = el.tagName.toLowerCase()
    if (tag === 'img') return el.parentElement?.tagName.toLowerCase() === 'body'
    return BLOCK_TAGS.has(tag)
}

function blockToRTF(el: Element, ctx: RTFContext, paraFormat: string): string {
    const tag = el.tagName.toLowerCase()
    const alignment = getAlignment(el)

    switch (tag) {
        case 'p':
            return `\\pard${alignment}${paraFormat} ${quoteMark(ctx, paraFormat)}${inlineChildren(el, ctx)}\\par\n`

        case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
            return `\\pard${alignment}${HEADING_FORMAT[tag]} ${mark(ctx, tag)}${inlineChildren(el, ctx)}\\b0\\par\n`

        case 'blockquote':
            return blocksToRTF(el, ctx, QUOTE_FORMAT)

        case 'ul':
        case 'ol': {
            const levels: ListKind[] = []
            ctx.lists.push(levels)
            return listToRTF(el, ctx, ctx.lists.length, 0, levels)
        }

        case 'img': {
            const pict = convertImgToRTF(el)
            return pict ? `\\pard\\qc\\sa120\\sb60 ${pict}\\par\n` : ''
        }

        case 'hr':
            return el.classList.contains('page-break')
                ? '\\pard\\page\n'
                : '\\pard\\sa120\\sb120\\brdrb\\brdrs\\brdrw10\\brdrcf3 \\par\n'

        case 'pre': {
            const lines = (el.textContent || '').replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')
            return lines.map(line => `\\pard${CODE_FORMAT} ${mark(ctx, 'code')}${encodeRTFString(line)}\\par\n`).join('')
        }

        case 'table':
            return tableToRTF(el, ctx)

        case 'figure': {
            let out = ''
            for (const child of Array.from(el.children)) {
                const childTag = child.tagName.toLowerCase()
                if (childTag === 'img') {
                    const pict = convertImgToRTF(child)
                    if (pict) out += `\\pard\\qc\\sa120\\sb60 ${pict}\\par\n`
                } else if (childTag === 'figcaption') {
                    out += `\\pard\\qc\\f1\\fs20\\sa120\\cf${COLOR_GRAY} ${inlineChildren(child, ctx)}\\cf0\\par\n`
                } else {
                    out += isBlockLevel(child) ? blockToRTF(child, ctx, paraFormat) : `\\pard\\qc ${inlineToRTF(child, ctx)}\\par\n`
                }
            }
            return out
        }

        case 'div': {
            if (el.hasAttribute('data-page-break')) return '\\pard\\page\n'
            if (el.getAttribute('data-type') === 'math-block' || el.hasAttribute('formula')) {
                const formula = el.getAttribute('formula') || el.textContent || ''
                return `\\pard\\qc${paraFormat} ${encodeRTFString(`$$${formula}$$`)}\\par\n`
            }
            if (hasBlockChildren(el)) return blocksToRTF(el, ctx, paraFormat)
            return `\\pard${alignment}${paraFormat} ${inlineChildren(el, ctx)}\\par\n`
        }

        default:
            // section, article, li outside a list…
            return blocksToRTF(el, ctx, paraFormat)
    }
}

function inlineChildren(el: Element, ctx: RTFContext): string {
    return Array.from(el.childNodes).map(child => inlineToRTF(child, ctx)).join('').trim()
}

// ─── Lists & Tables ─────────────────────────────────────────────────────────

function listToRTF(list: Element, ctx: RTFContext, listId: number, level: number, levels: ListKind[]): string {
    const ordered = list.tagName.toLowerCase() === 'ol'
    if (levels[level] === undefined) levels[level] = ordered ? 'decimal' : 'bullet'
    const lvl = Math.min(level, 8)
    const indent = 720 * (lvl + 1)
    let counter = parseInt(list.getAttribute('start') || '1', 10) || 1
    let rtf = ''

    for (const li of Array.from(list.children)) {
        if (li.tagName.toLowerCase() !== 'li') continue

        // Split the item into its own text and nested lists / extra blocks
        let inline = ''
        const nested: Element[] = []
        let firstParagraphDone = false
        let extra = ''
        const walk = (parent: Element) => {
            for (const node of Array.from(parent.childNodes)) {
                if (node.nodeType === 1) {
                    const child = node as Element
                    const childTag = child.tagName.toLowerCase()
                    if (childTag === 'ul' || childTag === 'ol') { nested.push(child); continue }
                    if (childTag === 'p') {
                        if (!firstParagraphDone && !inline.trim()) {
                            inline += inlineChildren(child, ctx)
                            firstParagraphDone = true
                        } else {
                            extra += `\\pard\\li${indent}${PARA_FORMAT} ${inlineChildren(child, ctx)}\\par\n`
                        }
                        continue
                    }
                    if (childTag === 'div' || childTag === 'label') { walk(child); continue }
                    if (BLOCK_TAGS.has(childTag)) { extra += blockToRTF(child, ctx, PARA_FORMAT); continue }
                }
                inline += inlineToRTF(node, ctx)
            }
        }
        walk(li)

        // Task list items carry their state on the <li>
        if (li.hasAttribute('data-checked') && !/\\u974[45]\?/.test(inline)) {
            inline = (li.getAttribute('data-checked') === 'true' ? '\\u9745? ' : '\\u9744? ') + inline
        }

        const marker = ordered ? `${counter}.` : '\\u8226?'
        counter++
        rtf += `\\pard\\tx${indent - 500}\\tx${indent}\\li${indent}\\fi-${720}${PARA_FORMAT.replace('\\sa120', '\\sa60')}\\ls${listId}\\ilvl${lvl} ` +
            `{\\listtext\\tab ${marker}\\tab }${inline.trim()}\\par\n`
        rtf += extra
        for (const child of nested) {
            rtf += listToRTF(child, ctx, listId, level + 1, levels)
        }
    }

    return rtf
}

function tableToRTF(table: Element, ctx: RTFContext): string {
    const rows = Array.from(table.querySelectorAll('tr')).filter(tr => tr.closest('table') === table)
    let rtf = ''

    rows.forEach((row, rowIndex) => {
        const cells = Array.from(row.children).filter(c => /^t[hd]$/i.test(c.tagName))
        if (cells.length === 0) return
        const cellWidth = Math.floor(9000 / cells.length)
        const last = rowIndex === rows.length - 1

        rtf += `\\itap1\\trowd\\trgaph108\\trleft-108${last ? '\\lastrow' : ''}`
        for (let i = 0; i < cells.length; i++) {
            rtf += `\\clvertalt\\clbrdrt\\brdrs\\brdrw10\\clbrdrl\\brdrs\\brdrw10\\clbrdrb\\brdrs\\brdrw10\\clbrdrr\\brdrs\\brdrw10\\cellx${cellWidth * (i + 1)}`
        }
        rtf += '\n'

        for (const cell of cells) {
            const isHeader = cell.tagName.toLowerCase() === 'th'
            const parts: string[] = []
            let loose = ''
            for (const node of Array.from(cell.childNodes)) {
                if (node.nodeType === 1 && BLOCK_TAGS.has((node as Element).tagName.toLowerCase())) {
                    if (loose.trim()) { parts.push(loose.trim()); loose = '' }
                    const el = node as Element
                    const blockTag = el.tagName.toLowerCase()
                    if (blockTag === 'ul' || blockTag === 'ol') {
                        Array.from(el.querySelectorAll('li')).forEach(li => parts.push(`\\u8226? ${inlineChildren(li, ctx)}`))
                    } else {
                        parts.push(inlineChildren(el, ctx))
                    }
                } else {
                    loose += inlineToRTF(node, ctx)
                }
            }
            if (loose.trim()) parts.push(loose.trim())
            const content = parts.join('\\line ')
            rtf += `\\pard\\intbl\\itap1${getAlignment(cell)}\\f1\\fs22 ${isHeader ? `{\\b ${content}}` : content}\\cell\n`
        }
        rtf += '\\row\n'
    })

    return rtf
}

// ─── Image Conversion ───────────────────────────────────────────────────────

/** Natural pixel size of a PNG/JPEG from its binary data */
function imageNaturalSize(binary: string, type: 'png' | 'jpeg'): { width: number; height: number } | null {
    const byte = (i: number) => binary.charCodeAt(i) & 0xFF
    if (type === 'png') {
        if (binary.length < 24) return null
        const width = (byte(16) << 24) | (byte(17) << 16) | (byte(18) << 8) | byte(19)
        const height = (byte(20) << 24) | (byte(21) << 16) | (byte(22) << 8) | byte(23)
        return width > 0 && height > 0 ? { width, height } : null
    }
    // JPEG: walk the segments until a Start-Of-Frame marker
    let i = 2
    while (i + 9 < binary.length) {
        if (byte(i) !== 0xFF) { i++; continue }
        const marker = byte(i + 1)
        if (marker === 0xFF) { i++; continue }
        if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
            const height = (byte(i + 5) << 8) | byte(i + 6)
            const width = (byte(i + 7) << 8) | byte(i + 8)
            return width > 0 && height > 0 ? { width, height } : null
        }
        if (marker === 0xD8 || (marker >= 0xD0 && marker <= 0xD7) || marker === 0x01) { i += 2; continue }
        i += 2 + ((byte(i + 2) << 8) | byte(i + 3))
    }
    return null
}

/**
 * Convert an <img> element to an RTF {\pict} group.
 * Supports data URI images (base64 encoded JPEG/PNG).
 */
function convertImgToRTF(img: Element): string {
    const src = img.getAttribute('src') || ''
    const dataUriMatch = src.match(/^data:image\/(jpeg|jpg|png);base64,(.+)$/i)
    if (!dataUriMatch) {
        debugLog('[htmlToRtf] Skipping image that RTF cannot embed:', src.substring(0, 50))
        return ''
    }

    const type: 'png' | 'jpeg' = dataUriMatch[1].toLowerCase() === 'png' ? 'png' : 'jpeg'

    try {
        const binary = atob(dataUriMatch[2].replace(/\s+/g, ''))
        const natural = imageNaturalSize(binary, type)

        const numeric = (value: string | null): number => {
            const m = (value || '').match(/^(\d+(?:\.\d+)?)(px)?$/)
            return m ? parseFloat(m[1]) : 0
        }
        let widthPx = numeric(img.getAttribute('width')) || numeric(styleValue(img, 'width'))
        let heightPx = numeric(img.getAttribute('height')) || numeric(styleValue(img, 'height'))
        const percent = ((img.getAttribute('width') || styleValue(img, 'width') || '').match(/^(\d+(?:\.\d+)?)%$/) || [])[1]
        if (!widthPx && percent) widthPx = Math.round(576 * parseFloat(percent) / 100)

        const ratio = natural ? natural.height / natural.width : (widthPx && heightPx ? heightPx / widthPx : 0.75)
        if (!widthPx && !heightPx) {
            widthPx = natural?.width || 400
            heightPx = natural?.height || 300
        } else if (!heightPx) {
            heightPx = Math.round(widthPx * ratio)
        } else if (!widthPx) {
            widthPx = Math.round(heightPx / ratio)
        }

        // Clamp to the printable width (6 inches = 576px)
        if (widthPx > 576) {
            heightPx = Math.round(heightPx * 576 / widthPx)
            widthPx = 576
        }

        let hex = ''
        for (let i = 0; i < binary.length; i++) {
            hex += (binary.charCodeAt(i) & 0xFF).toString(16).padStart(2, '0')
            if ((i + 1) % 64 === 0) hex += '\n'
        }

        // \picw/\pich = natural size in pixels, \picwgoal/\pichgoal = display size in twips (1px = 15 twips)
        const picw = natural?.width || Math.round(widthPx)
        const pich = natural?.height || Math.round(heightPx)
        return `{\\pict\\${type}blip\\picw${picw}\\pich${pich}\\picwgoal${Math.round(widthPx * 15)}\\pichgoal${Math.round(heightPx * 15)}\n${hex}\n}`
    } catch (e) {
        debugLog('[htmlToRtf] Failed to convert image to RTF:', e)
        return ''
    }
}

// ─── Plain Text Helper ──────────────────────────────────────────────────────

/**
 * Convert HTML to plain text (for synopsis.txt)
 */
export function htmlToPlainText(html: string): string {
    if (!html) return ''
    return decodeHtmlEntities(
        html
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/p>/gi, '\n')
            .replace(/<\/h[1-6]>/gi, '\n')
            .replace(/<\/li>/gi, '\n')
            .replace(/<\/blockquote>/gi, '\n')
            .replace(/<[^>]+>/g, '')
    ).trim()
}
