/**
 * DOCX Importer — reads the WordprocessingML of a .docx directly and produces HTML the
 * editor understands.
 *
 * Compared with a generic converter it keeps what a manuscript needs: headings by style
 * (including localised style names and outline levels), alignment, nested lists with their
 * numbering kind and start, tables with merged cells, images, hyperlinks (relationship and
 * field based), footnotes/endnotes (as the app's `[^n]` notation), comments, page breaks,
 * block quotes and code. Tracked changes are accepted: insertions are kept, deletions dropped.
 */
import JSZip from 'jszip'

export interface DocxImportedComment {
    author: string
    date?: string
    content: string
    selectedText: string
}

export interface DocxImportResult {
    html: string
    comments: DocxImportedComment[]
    title?: string
    author?: string
    warnings: string[]
}

export interface ImportedChapter {
    title: string
    html: string
}

// ───────────────────────────── XML helpers ─────────────────────────────

function kids(el: Element | null | undefined, name?: string): Element[] {
    if (!el) return []
    const out: Element[] = []
    for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 1 && (!name || (n as Element).localName === name)) out.push(n as Element)
    }
    return out
}

function kid(el: Element | null | undefined, name: string): Element | null {
    if (!el) return null
    for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 1 && (n as Element).localName === name) return n as Element
    }
    return null
}

function attr(el: Element | null | undefined, name: string): string | null {
    if (!el) return null
    const direct = el.getAttribute(`w:${name}`)
    if (direct !== null) return direct
    for (const a of Array.from(el.attributes)) {
        if (a.localName === name) return a.value
    }
    return null
}

function val(el: Element | null | undefined): string | null {
    return attr(el, 'val')
}

/** OOXML on/off property: present without value means true. */
function toggle(el: Element | null): boolean | undefined {
    if (!el) return undefined
    const v = val(el)
    if (v === null) return true
    return !(v === '0' || v === 'false' || v === 'off' || v === 'none')
}

function descendants(el: Element, name: string): Element[] {
    const out: Element[] = []
    const all = el.getElementsByTagName('*')
    for (let i = 0; i < all.length; i++) if (all[i].localName === name) out.push(all[i])
    return out
}

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escAttr(text: string): string {
    return esc(text).replace(/"/g, '&quot;')
}

function parseXml(text: string): Document | null {
    try {
        const doc = new DOMParser().parseFromString(text, 'application/xml')
        if (doc.getElementsByTagName('parsererror').length > 0) return null
        return doc
    } catch {
        return null
    }
}

// ───────────────────────────── Styles ─────────────────────────────

interface StyleInfo {
    id: string
    name: string
    type: string
    basedOn?: string
    pPr: Element | null
    rPr: Element | null
}

type ParaKind = 'p' | 'heading' | 'title' | 'quote' | 'code' | 'caption' | 'toc' | 'listcont'

const HEADING_NAME = /^(heading|t[ií]tulo|titre|[üu]berschrift|ueberschrift|titolo|encabezado|cabe[çc]alho|kop|rubrik|overskrift|otsikko|nag[łl][óo]wek|заголовок|nadpis)\s*([1-9])$/i
const HEADING_ID = /^(heading|t[ií]?tulo|titre|[üu]?berschrift|titolo|encabezado|cabealho|kop|rubrik)([1-9])$/i
const TITLE_NAME = /^(title|t[ií]tulo|titre|titel|titolo|puesto)$/i
const QUOTE_NAME = /(quote|^cita\b|^cita$|citation|zitat|citazione|cita[çc][ãa]o|block text|texto de bloque)/i
const CODE_NAME = /^(code|html preformatted|preformatted text|source code|plain text|macro text|verbatim|c[óo]digo|codice|texto sin formato|html con formato previo)/i
const CAPTION_NAME = /^(caption|descripci[óo]n|ep[íi]grafe|l[ée]gende|beschriftung|didascalia|legenda)$/i
const TOC_NAME = /^(toc|tdc|tm|[íi]ndice|verzeichnis|sommario|sum[áa]rio|contents)\s*(heading|\d)|^(toc heading|t[ií]tulo (de )?tdc|titre tm|inhaltsverzeichnis[üu]berschrift|table of figures)/i
const LISTCONT_NAME = /^(list paragraph|p[áa]rrafo de lista|paragraphe de liste|listenabsatz|paragrafo elenco|par[áa]grafo da lista|list continue.*|continuar lista.*)$/i
const CODE_CHAR_NAME = /(code|c[óo]digo|verbatim|source text|teletype|typewriter|keyboard)/i
const MONO_FONT = /(courier|consolas|menlo|monaco|monospace|lucida console|source code|fira code|jetbrains mono|dejavu sans mono|liberation mono)/i

class Styles {
    private byId = new Map<string, StyleInfo>()
    defaultParagraph: string | undefined

    constructor(doc: Document | null) {
        if (!doc) return
        for (const s of descendants(doc.documentElement, 'style')) {
            const id = attr(s, 'styleId')
            if (!id) continue
            const info: StyleInfo = {
                id,
                name: val(kid(s, 'name')) || id,
                type: attr(s, 'type') || 'paragraph',
                basedOn: val(kid(s, 'basedOn')) || undefined,
                pPr: kid(s, 'pPr'),
                rPr: kid(s, 'rPr')
            }
            this.byId.set(id, info)
            const isDefault = attr(s, 'default')
            if (info.type === 'paragraph' && (isDefault === '1' || isDefault === 'true')) this.defaultParagraph = id
        }
    }

    chain(id: string | null | undefined): StyleInfo[] {
        const out: StyleInfo[] = []
        const seen = new Set<string>()
        let cur = id || undefined
        while (cur && !seen.has(cur)) {
            seen.add(cur)
            const s = this.byId.get(cur)
            if (!s) break
            out.push(s)
            cur = s.basedOn
        }
        return out
    }

    /** First value found walking the style and its ancestors. */
    lookup<T>(id: string | null | undefined, pick: (s: StyleInfo) => T | undefined | null): T | undefined {
        for (const s of this.chain(id)) {
            const v = pick(s)
            if (v !== undefined && v !== null) return v
        }
        return undefined
    }

    classify(id: string | null | undefined): { kind: ParaKind; level?: number } {
        const chain = this.chain(id)
        // Unknown style id (styles.xml missing or foreign): the id itself often says enough
        if (chain.length === 0 && id) {
            const m = id.match(HEADING_ID)
            if (m) return { kind: 'heading', level: Number(m[2]) }
            if (TITLE_NAME.test(id)) return { kind: 'title' }
        }
        for (const s of chain) {
            if (s.type !== 'paragraph') continue
            const name = s.name.trim()
            let m = name.match(HEADING_NAME)
            if (m) return { kind: 'heading', level: Math.min(6, Number(m[2])) }
            m = s.id.match(HEADING_ID)
            if (m) return { kind: 'heading', level: Math.min(6, Number(m[2])) }
            if (TOC_NAME.test(name)) return { kind: 'toc' }
            if (TITLE_NAME.test(name)) return { kind: 'title' }
            if (CAPTION_NAME.test(name)) return { kind: 'caption' }
            if (CODE_NAME.test(name)) return { kind: 'code' }
            if (QUOTE_NAME.test(name)) return { kind: 'quote' }
            if (LISTCONT_NAME.test(name)) return { kind: 'listcont' }
        }
        // Custom styles that are headings by outline level ("Capítulo", "Chapter Title"…)
        const outline = this.lookup(id, s => val(kid(s.pPr, 'outlineLvl')))
        if (outline !== undefined && /^[0-8]$/.test(outline)) return { kind: 'heading', level: Math.min(6, Number(outline) + 1) }
        const font = this.lookup(id, s => attr(kid(s.rPr, 'rFonts'), 'ascii'))
        if (font && MONO_FONT.test(font) && id !== this.defaultParagraph) return { kind: 'code' }
        return { kind: 'p' }
    }

    isCodeChar(id: string | null | undefined): boolean {
        for (const s of this.chain(id)) {
            if (CODE_CHAR_NAME.test(s.name)) return true
            const font = attr(kid(s.rPr, 'rFonts'), 'ascii')
            if (font && MONO_FONT.test(font)) return true
        }
        return false
    }
}

// ───────────────────────────── Numbering ─────────────────────────────

interface LevelInfo { format: string; start: number }

class Numbering {
    private abstracts = new Map<string, Map<number, LevelInfo>>()
    private nums = new Map<string, { abstractId: string; overrides: Map<number, Partial<LevelInfo>> }>()

    constructor(doc: Document | null) {
        if (!doc) return
        const root = doc.documentElement
        const readLevel = (lvl: Element): Partial<LevelInfo> => {
            const out: Partial<LevelInfo> = {}
            const fmt = val(kid(lvl, 'numFmt'))
            if (fmt) out.format = fmt
            const start = val(kid(lvl, 'start'))
            if (start && /^\d+$/.test(start)) out.start = Number(start)
            return out
        }
        for (const a of kids(root, 'abstractNum')) {
            const id = attr(a, 'abstractNumId')
            if (id === null) continue
            const levels = new Map<number, LevelInfo>()
            for (const lvl of kids(a, 'lvl')) {
                const info = readLevel(lvl)
                levels.set(Number(attr(lvl, 'ilvl') || 0), { format: info.format || 'decimal', start: info.start ?? 1 })
            }
            this.abstracts.set(id, levels)
        }
        for (const n of kids(root, 'num')) {
            const id = attr(n, 'numId')
            const abstractId = val(kid(n, 'abstractNumId'))
            if (id === null || abstractId === null) continue
            const overrides = new Map<number, Partial<LevelInfo>>()
            for (const o of kids(n, 'lvlOverride')) {
                const ilvl = Number(attr(o, 'ilvl') || 0)
                const info: Partial<LevelInfo> = kid(o, 'lvl') ? readLevel(kid(o, 'lvl')!) : {}
                const startOverride = val(kid(o, 'startOverride'))
                if (startOverride && /^\d+$/.test(startOverride)) info.start = Number(startOverride)
                overrides.set(ilvl, info)
            }
            this.nums.set(id, { abstractId, overrides })
        }
    }

    level(numId: string, ilvl: number): LevelInfo {
        const num = this.nums.get(numId)
        const base = num ? this.abstracts.get(num.abstractId)?.get(ilvl) : undefined
        const over = num?.overrides.get(ilvl)
        return {
            format: over?.format || base?.format || 'bullet',
            start: over?.start ?? base?.start ?? 1
        }
    }
}

// ───────────────────────────── Intermediate model ─────────────────────────────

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
    href?: string
}

interface Seg { html: string; fmt: Fmt; text: string }

interface ListInfo { numId: string; level: number; ordered: boolean; format: string; start: number }

type Block =
    | { t: 'p'; kind: ParaKind; level?: number; segs: Seg[]; align?: string; list?: ListInfo }
    | { t: 'raw'; html: string }
    | { t: 'pagebreak' }
    | { t: 'hr' }

const HIGHLIGHT_COLORS: Record<string, string> = {
    yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff', red: '#ff0000',
    darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000',
    darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0', black: '#000000', white: '#ffffff'
}

const IMAGE_MIME: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', gif: 'image/gif',
    bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml'
}

const TASK_BOX = /^([☐☒☑])\s*/
const SCENE_BREAK = /^\s*(?:(?:\*\s*){3,}|#|[⁂❧❦✽✻]|(?:[—–-]\s*){3,}|(?:[•·]\s*){3,})\s*$/

interface FieldState { instr: string; phase: 'instr' | 'result'; href?: string; toc?: boolean }

interface PartContext {
    rels: Map<string, { target: string; external: boolean }>
    /** Folder of the part, used to resolve relative relationship targets */
    base: string
}

// ───────────────────────────── Importer ─────────────────────────────

class Importer {
    warnings: string[] = []
    comments: DocxImportedComment[] = []
    private styles = new Styles(null)
    private numbering = new Numbering(null)
    private notes = new Map<string, Element>()       // "fn:1" / "en:1" → note element
    private commentDefs = new Map<string, { author: string; date?: string; content: string }>()
    private openComments = new Map<string, string[]>()
    private commentOrder: string[] = []
    private commentText = new Map<string, string>()
    private noteDefs: string[] = []
    private noteCount = 0
    private fields: FieldState[] = []
    private images = new Map<string, string | null>()
    private inNote = false
    private textWidthPx = 624

    constructor(private zip: JSZip) { }

    private async text(path: string): Promise<string | null> {
        const file = this.zip.file(path.replace(/^\//, ''))
        return file ? file.async('string') : null
    }

    private async xml(path: string): Promise<Document | null> {
        const text = await this.text(path)
        return text ? parseXml(text) : null
    }

    private async rels(partPath: string): Promise<PartContext> {
        const slash = partPath.lastIndexOf('/')
        const base = slash >= 0 ? partPath.slice(0, slash + 1) : ''
        const name = partPath.slice(slash + 1)
        const map = new Map<string, { target: string; external: boolean }>()
        const doc = await this.xml(`${base}_rels/${name}.rels`)
        if (doc) {
            for (const r of kids(doc.documentElement, 'Relationship')) {
                const id = r.getAttribute('Id')
                const target = r.getAttribute('Target')
                if (id && target) map.set(id, { target, external: r.getAttribute('TargetMode') === 'External' })
            }
        }
        return { rels: map, base }
    }

    private resolve(ctx: PartContext, target: string): string {
        if (target.startsWith('/')) return target.slice(1)
        const parts = (ctx.base + target).split('/')
        const out: string[] = []
        for (const p of parts) {
            if (p === '..') out.pop()
            else if (p !== '.' && p !== '') out.push(p)
        }
        return out.join('/')
    }

    async run(): Promise<DocxImportResult> {
        // Locate the main document part (not always word/document.xml)
        let mainPath = 'word/document.xml'
        const rootRels = await this.xml('_rels/.rels')
        if (rootRels) {
            for (const r of kids(rootRels.documentElement, 'Relationship')) {
                if ((r.getAttribute('Type') || '').endsWith('/officeDocument')) {
                    mainPath = (r.getAttribute('Target') || mainPath).replace(/^\//, '')
                    break
                }
            }
        }
        const main = await this.xml(mainPath)
        if (!main) throw new Error('Not a Word document (main part missing)')
        const ctx = await this.rels(mainPath)

        const partOfType = (suffix: string, fallback: string): string => {
            for (const r of ctx.rels.values()) {
                if (!r.external && r.target.toLowerCase().includes(suffix)) return this.resolve(ctx, r.target)
            }
            return ctx.base + fallback
        }
        this.styles = new Styles(await this.xml(partOfType('styles.xml', 'styles.xml')))
        this.numbering = new Numbering(await this.xml(partOfType('numbering.xml', 'numbering.xml')))

        const footnotesPath = partOfType('footnotes.xml', 'footnotes.xml')
        const endnotesPath = partOfType('endnotes.xml', 'endnotes.xml')
        const noteParts: Array<[string, string, string]> = [['fn', footnotesPath, 'footnote'], ['en', endnotesPath, 'endnote']]
        const noteCtx = new Map<string, PartContext>()
        for (const [prefix, path, tag] of noteParts) {
            const doc = await this.xml(path)
            if (!doc) continue
            noteCtx.set(prefix, await this.rels(path))
            for (const n of kids(doc.documentElement, tag)) {
                const type = attr(n, 'type')
                if (type && type !== 'normal') continue
                const id = attr(n, 'id')
                if (id !== null) this.notes.set(`${prefix}:${id}`, n)
            }
        }
        this.noteContexts = noteCtx

        const commentsDoc = await this.xml(partOfType('comments.xml', 'comments.xml'))
        if (commentsDoc) {
            for (const c of kids(commentsDoc.documentElement, 'comment')) {
                const id = attr(c, 'id')
                if (id === null) continue
                const content = descendants(c, 'p')
                    .map(p => descendants(p, 't').map(t => t.textContent || '').join(''))
                    .filter(line => line.trim() !== '')
                    .join('\n')
                this.commentDefs.set(id, { author: attr(c, 'author') || '', date: attr(c, 'date') || undefined, content })
            }
        }

        const body = kid(main.documentElement, 'body')
        if (!body) throw new Error('Not a Word document (body missing)')

        // Width of the text column, so image sizes can be kept relative to the page
        const sect = kids(body, 'sectPr').pop()
        const pgSz = kid(sect, 'pgSz')
        const pgMar = kid(sect, 'pgMar')
        const pageW = Number(attr(pgSz, 'w')) || 11906
        const textW = pageW - (Number(attr(pgMar, 'left')) || 1440) - (Number(attr(pgMar, 'right')) || 1440)
        if (textW > 1000) this.textWidthPx = Math.round(textW / 15)

        await this.preloadImages(main.documentElement, ctx)
        for (const [prefix, c] of noteCtx) {
            for (const [key, el] of this.notes) if (key.startsWith(prefix + ':')) await this.preloadImages(el, c)
        }

        let blocks = this.blocksOf(body, ctx)
        if (this.fields.some(f => f.toc)) {
            // A table-of-contents field that never closes would swallow the rest of the text:
            // read the document again without dropping anything
            this.warnings.push('Unterminated table of contents field')
            this.keepToc = true
            this.fields = []
            this.noteDefs = []
            this.noteCount = 0
            this.openComments.clear()
            this.commentOrder = []
            this.commentText.clear()
            blocks = this.blocksOf(body, ctx)
        }
        let html = this.render(blocks)
        if (this.noteDefs.length > 0) {
            html += '<hr>' + this.noteDefs.join('')
        }

        for (const id of this.commentOrder) {
            const def = this.commentDefs.get(id)
            if (!def || !def.content.trim()) continue
            this.comments.push({
                author: def.author,
                date: def.date,
                content: def.content,
                selectedText: (this.commentText.get(id) || '').replace(/\s+/g, ' ').trim()
            })
        }

        let title: string | undefined
        let author: string | undefined
        const core = await this.xml('docProps/core.xml')
        if (core) {
            title = descendants(core.documentElement, 'title')[0]?.textContent?.trim() || undefined
            author = descendants(core.documentElement, 'creator')[0]?.textContent?.trim() || undefined
        }
        return { html, comments: this.comments, title, author, warnings: this.warnings }
    }

    private noteContexts = new Map<string, PartContext>()
    private keepToc = false

    /** Images are read up front so that the conversion itself can stay synchronous. */
    private async preloadImages(root: Element, ctx: PartContext): Promise<void> {
        const ids = new Set<string>()
        for (const blip of descendants(root, 'blip')) {
            const id = blip.getAttribute('r:embed') || attr(blip, 'embed')
            if (id) ids.add(id)
        }
        for (const img of descendants(root, 'imagedata')) {
            const id = img.getAttribute('r:id') || attr(img, 'id')
            if (id) ids.add(id)
        }
        for (const id of ids) {
            const key = ctx.base + id
            if (this.images.has(key)) continue
            const rel = ctx.rels.get(id)
            if (!rel || rel.external) { this.images.set(key, null); continue }
            const path = this.resolve(ctx, rel.target)
            const ext = (path.split('.').pop() || '').toLowerCase()
            const mime = IMAGE_MIME[ext]
            const file = this.zip.file(path)
            if (!mime || !file) {
                if (!mime) this.warnings.push(`Unsupported image format: ${ext || 'unknown'}`)
                this.images.set(key, null)
                continue
            }
            this.images.set(key, `data:${mime};base64,${await file.async('base64')}`)
        }
    }

    // ── Run formatting ──

    private fmtOf(rPr: Element | null, base: Fmt): Fmt {
        const fmt: Fmt = { ...base }
        const apply = (props: Element | null, fromStyle: boolean) => {
            if (!props) return
            const b = toggle(kid(props, 'b')); if (b !== undefined) fmt.bold = b
            const i = toggle(kid(props, 'i')); if (i !== undefined) fmt.italic = i
            const u = kid(props, 'u'); if (u) fmt.underline = (val(u) || 'single') !== 'none'
            const s = toggle(kid(props, 'strike')); if (s !== undefined) fmt.strike = s
            const ds = toggle(kid(props, 'dstrike')); if (ds !== undefined) fmt.strike = ds || fmt.strike
            const va = val(kid(props, 'vertAlign'))
            if (va === 'superscript') { fmt.sup = true; fmt.sub = false }
            else if (va === 'subscript') { fmt.sub = true; fmt.sup = false }
            else if (va === 'baseline') { fmt.sup = false; fmt.sub = false }
            const color = val(kid(props, 'color'))
            if (color && /^[0-9a-fA-F]{6}$/.test(color)) fmt.color = color.toUpperCase() === '000000' ? undefined : `#${color.toLowerCase()}`
            else if (color === 'auto') fmt.color = undefined
            if (!fromStyle) {
                const hl = val(kid(props, 'highlight'))
                if (hl && hl !== 'none' && HIGHLIGHT_COLORS[hl]) fmt.fill = HIGHLIGHT_COLORS[hl]
                else if (hl === 'none') fmt.fill = undefined
                else {
                    const fill = attr(kid(props, 'shd'), 'fill')
                    if (fill && /^[0-9a-fA-F]{6}$/.test(fill) && fill.toUpperCase() !== 'FFFFFF') fmt.fill = `#${fill.toLowerCase()}`
                }
                const font = attr(kid(props, 'rFonts'), 'ascii')
                if (font && MONO_FONT.test(font)) fmt.code = true
            }
        }
        const styleId = val(kid(rPr, 'rStyle'))
        if (styleId) {
            if (this.styles.isCodeChar(styleId)) fmt.code = true
            // Base-most style first so derived styles override it
            for (const s of this.styles.chain(styleId).reverse()) apply(s.rPr, true)
        }
        apply(rPr, false)
        if (fmt.code) fmt.fill = undefined
        return fmt
    }

    // ── Inline walking ──

    private pushText(segs: Seg[], text: string, fmt: Fmt): void {
        if (!text) return
        if (this.fields.some(f => f.phase === 'instr')) return
        const field = [...this.fields].reverse().find(f => f.href)
        const f = field?.href && !fmt.href ? { ...fmt, href: field.href } : fmt
        segs.push({ html: esc(text), fmt: f, text })
        if (!this.inNote) for (const parts of this.openComments.values()) parts.push(text)
    }

    private inline(parent: Element, ctx: PartContext, segs: Seg[], base: Fmt, state: { breaks: number[]; extra: Block[] }): void {
        for (const node of kids(parent)) {
            switch (node.localName) {
                case 'r':
                    this.runContent(node, ctx, segs, base, state)
                    break
                case 'hyperlink': {
                    const rid = node.getAttribute('r:id') || attr(node, 'id')
                    const rel = rid ? ctx.rels.get(rid) : undefined
                    let href = rel?.external ? rel.target : undefined
                    const anchor = attr(node, 'anchor')
                    if (href && anchor) href += `#${anchor}`
                    if (href && !/^(https?:|mailto:|tel:|ftp:)/i.test(href)) href = undefined
                    this.inline(node, ctx, segs, href ? { ...base, href } : base, state)
                    break
                }
                case 'fldSimple': {
                    const instr = attr(node, 'instr') || ''
                    const link = instr.match(/^\s*HYPERLINK\s+"([^"]+)"/i)
                    if (/^\s*TOC\b/i.test(instr)) break
                    this.inline(node, ctx, segs, link && /^(https?:|mailto:)/i.test(link[1]) ? { ...base, href: link[1] } : base, state)
                    break
                }
                case 'ins': case 'moveTo': case 'smartTag': case 'customXml': case 'bdo': case 'dir':
                    this.inline(node, ctx, segs, base, state)
                    break
                case 'sdt':
                    this.inline(kid(node, 'sdtContent') || node, ctx, segs, base, state)
                    break
                case 'sdtContent':
                    this.inline(node, ctx, segs, base, state)
                    break
                case 'del': case 'moveFrom':
                    // Tracked deletion: accepted, i.e. the text is gone
                    break
                case 'commentRangeStart': {
                    const id = attr(node, 'id')
                    if (id !== null && !this.inNote) {
                        this.openComments.set(id, [])
                        if (!this.commentOrder.includes(id)) this.commentOrder.push(id)
                    }
                    break
                }
                case 'commentRangeEnd': {
                    const id = attr(node, 'id')
                    if (id !== null && this.openComments.has(id)) {
                        this.commentText.set(id, this.openComments.get(id)!.join(''))
                        this.openComments.delete(id)
                    }
                    break
                }
                case 'AlternateContent': {
                    const choice = kid(node, 'Choice')
                    const fallback = kid(node, 'Fallback')
                    const pick = choice && descendants(choice, 'blip').length > 0 ? choice : (fallback || choice)
                    if (pick) this.inline(pick, ctx, segs, base, state)
                    break
                }
            }
        }
    }

    private runContent(run: Element, ctx: PartContext, segs: Seg[], base: Fmt, state: { breaks: number[]; extra: Block[] }): void {
        const rPr = kid(run, 'rPr')
        if (rPr && (kid(rPr, 'del') || kid(rPr, 'moveFrom'))) return
        if (toggle(kid(rPr, 'vanish'))) return
        const fmt = this.fmtOf(rPr, base)
        const upper = toggle(kid(rPr, 'caps')) === true
        for (const node of kids(run)) {
            switch (node.localName) {
                case 't': {
                    const text = node.textContent || ''
                    this.pushText(segs, upper ? text.toUpperCase() : text, fmt)
                    break
                }
                case 'tab':
                    this.pushText(segs, '\t', fmt)
                    break
                case 'noBreakHyphen':
                    this.pushText(segs, '\u2011', fmt)
                    break
                case 'sym': {
                    const code = attr(node, 'char')
                    const font = attr(node, 'font') || ''
                    // Private-use code points of Symbol/Wingdings fonts have no Unicode meaning
                    if (code && !/symbol|wingdings|webdings/i.test(font)) {
                        const cp = parseInt(code, 16)
                        if (cp > 0x1f && (cp < 0xe000 || cp > 0xf8ff)) this.pushText(segs, String.fromCodePoint(cp), fmt)
                    }
                    break
                }
                case 'br': case 'cr': {
                    const type = attr(node, 'type')
                    if (type === 'page' || type === 'column') {
                        state.breaks.push(segs.length)
                    } else if (!this.fields.some(f => f.phase === 'instr')) {
                        segs.push({ html: '<br>', fmt: {}, text: '\n' })
                    }
                    break
                }
                case 'fldChar': {
                    const type = attr(node, 'fldCharType')
                    if (type === 'begin') this.fields.push({ instr: '', phase: 'instr' })
                    else if (type === 'separate') {
                        const f = this.fields[this.fields.length - 1]
                        if (f) {
                            f.phase = 'result'
                            const link = f.instr.match(/^\s*HYPERLINK\s+(?:\\l\s+)?"([^"]+)"/i)
                            if (link && /^(https?:|mailto:|tel:|ftp:)/i.test(link[1])) f.href = link[1]
                            if (!this.keepToc && /^\s*(TOC|INDEX)\b/i.test(f.instr)) f.toc = true
                        }
                    } else if (type === 'end') this.fields.pop()
                    break
                }
                case 'instrText': {
                    const f = this.fields[this.fields.length - 1]
                    if (f && f.phase === 'instr') f.instr += node.textContent || ''
                    break
                }
                case 'footnoteReference': case 'endnoteReference': {
                    if (this.inNote) break
                    const key = `${node.localName === 'footnoteReference' ? 'fn' : 'en'}:${attr(node, 'id')}`
                    const note = this.notes.get(key)
                    if (!note) break
                    const n = ++this.noteCount
                    const noteHtml = this.noteHtml(note, this.noteContexts.get(key.slice(0, 2)) || ctx)
                    this.noteDefs.push(`<p>[^${n}]: ${noteHtml}</p>`)
                    segs.push({ html: `[^${n}]`, fmt: {}, text: '' })
                    break
                }
                case 'commentReference': {
                    const id = attr(node, 'id')
                    if (id !== null && !this.inNote && !this.commentOrder.includes(id)) this.commentOrder.push(id)
                    break
                }
                case 'drawing': case 'pict': case 'object':
                    this.drawing(node, ctx, segs, fmt, state)
                    break
                case 'AlternateContent': {
                    const choice = kid(node, 'Choice')
                    const fallback = kid(node, 'Fallback')
                    const pick = choice && descendants(choice, 'blip').length > 0 ? choice : (fallback || choice)
                    for (const d of kids(pick)) {
                        if (d.localName === 'drawing' || d.localName === 'pict') this.drawing(d, ctx, segs, fmt, state)
                    }
                    break
                }
            }
        }
    }

    private drawing(node: Element, ctx: PartContext, segs: Seg[], fmt: Fmt, state: { breaks: number[]; extra: Block[] }): void {
        const blips = descendants(node, 'blip')
        const vml = descendants(node, 'imagedata')
        const emit = (id: string | null, widthPx: number | undefined, alt: string) => {
            if (!id) return
            const src = this.images.get(ctx.base + id)
            if (!src) return
            const width = widthPx && widthPx > 0 ? ` width="${Math.max(16, Math.min(Math.round(widthPx), this.textWidthPx))}px"` : ''
            segs.push({ html: `<img src="${src}" alt="${escAttr(alt)}"${width}>`, fmt: fmt.href ? { href: fmt.href } : {}, text: '' })
        }
        if (blips.length > 0) {
            const extent = descendants(node, 'extent')[0]
            const cx = extent ? Number(extent.getAttribute('cx')) : 0
            const docPr = descendants(node, 'docPr')[0]
            const alt = docPr?.getAttribute('descr') || docPr?.getAttribute('title') || ''
            blips.forEach((blip, i) => emit(blip.getAttribute('r:embed') || attr(blip, 'embed'), i === 0 && cx > 0 ? cx / 9525 : undefined, alt))
        } else if (vml.length > 0) {
            for (const img of vml) emit(img.getAttribute('r:id') || attr(img, 'id'), undefined, img.getAttribute('o:title') || '')
        }
        // Text boxes: their paragraphs follow the paragraph that anchors them
        for (const box of descendants(node, 'txbxContent')) {
            // Only the outermost text box (nested ones are reached through it)
            let p = box.parentElement
            let nested = false
            while (p && p !== node) { if (p.localName === 'txbxContent') { nested = true; break } p = p.parentElement }
            if (!nested) state.extra.push(...this.blocksOf(box, ctx))
        }
    }

    private noteHtml(note: Element, ctx: PartContext): string {
        const wasInNote = this.inNote
        const savedFields = this.fields
        this.inNote = true
        this.fields = []
        const parts: string[] = []
        for (const b of this.blocksOf(note, ctx)) {
            if (b.t === 'p') {
                const html = this.segsHtml(trimSegs(b.segs))
                if (html) parts.push(html)
            }
        }
        this.inNote = wasInNote
        this.fields = savedFields
        return parts.join(' ')
    }

    // ── Blocks ──

    private blocksOf(container: Element, ctx: PartContext): Block[] {
        const blocks: Block[] = []
        let carry: Seg[] = []
        const walk = (parent: Element) => {
            for (const node of kids(parent)) {
                switch (node.localName) {
                    case 'p':
                        carry = this.paragraph(node, ctx, blocks, carry)
                        break
                    case 'tbl':
                        blocks.push({ t: 'raw', html: this.table(node, ctx) })
                        break
                    case 'sdt': {
                        const gallery = descendants(kid(node, 'sdtPr') || node, 'docPartGallery')[0]
                        if (gallery && kid(node, 'sdtPr') && /table of contents/i.test(val(gallery) || '')) {
                            // Generated table of contents: the binder plays that role; still track its fields
                            this.skipFields(node)
                            break
                        }
                        const content = kid(node, 'sdtContent')
                        if (content) walk(content)
                        break
                    }
                    case 'ins': case 'moveTo': case 'customXml': case 'smartTag':
                        walk(node)
                        break
                    case 'AlternateContent': {
                        const pick = kid(node, 'Choice') || kid(node, 'Fallback')
                        if (pick) walk(pick)
                        break
                    }
                }
            }
        }
        walk(container)
        if (carry.length > 0) blocks.push({ t: 'p', kind: 'p', segs: carry })
        return blocks
    }

    /** Keep the field stack balanced when a region is dropped wholesale. */
    private skipFields(root: Element): void {
        for (const f of descendants(root, 'fldChar')) {
            const type = attr(f, 'fldCharType')
            if (type === 'begin') this.fields.push({ instr: '', phase: 'instr', toc: !this.keepToc })
            else if (type === 'end') this.fields.pop()
        }
    }

    private paragraph(p: Element, ctx: PartContext, blocks: Block[], carry: Seg[]): Seg[] {
        const pPr = kid(p, 'pPr')
        const styleId = val(kid(pPr, 'pStyle')) || this.styles.defaultParagraph
        let { kind, level } = this.styles.classify(styleId)

        const outline = val(kid(pPr, 'outlineLvl'))
        if (kind === 'p' && outline && /^[0-8]$/.test(outline)) {
            kind = 'heading'
            level = Math.min(6, Number(outline) + 1)
        }

        const tocBefore = this.fields.some(f => f.toc)
        const segs: Seg[] = carry
        const state = { breaks: [] as number[], extra: [] as Block[] }
        this.inline(p, ctx, segs, {}, state)
        const tocAfter = this.fields.some(f => f.toc)

        // Paragraph mark deleted with change tracking: this paragraph joins the next one
        const markDeleted = !!kid(kid(pPr, 'rPr'), 'del')
        if (markDeleted && !tocBefore && !tocAfter) return segs

        if (kind === 'toc' || tocBefore || tocAfter) {
            blocks.push(...state.extra)
            return []
        }

        // Alignment: direct, else from the style chain
        const jc = val(kid(pPr, 'jc')) || this.styles.lookup(styleId, s => val(kid(s.pPr, 'jc')))
        let align: string | undefined
        if (jc === 'center') align = 'center'
        else if (jc === 'right' || jc === 'end') align = 'right'
        else if (jc === 'both' || jc === 'distribute') align = 'justify'

        // List membership: direct numPr, else the style's (numId 0 switches numbering off)
        let list: ListInfo | undefined
        const numPr = kid(pPr, 'numPr') || this.styles.lookup(styleId, s => kid(s.pPr, 'numPr'))
        if (numPr && kind !== 'heading' && kind !== 'title') {
            const numId = val(kid(numPr, 'numId'))
            const ilvl = Number(val(kid(numPr, 'ilvl')) || 0)
            if (numId && numId !== '0') {
                const info = this.numbering.level(numId, ilvl)
                if (info.format !== 'none') {
                    list = { numId, level: Math.max(0, Math.min(8, ilvl)), ordered: info.format !== 'bullet', format: info.format, start: info.start }
                }
            }
        }

        const pageBreakBefore = toggle(kid(pPr, 'pageBreakBefore')) === true
        if (pageBreakBefore) blocks.push({ t: 'pagebreak' })

        const hasBorderRule = !!kid(kid(pPr, 'pBdr'), 'bottom') || !!kid(kid(pPr, 'pBdr'), 'top')
        const emit = (part: Seg[], first: boolean) => {
            if (kind === 'code') {
                // Indentation and blank lines are part of the code
                blocks.push({ t: 'p', kind, segs: part })
                return
            }
            const trimmed = trimSegs(part)
            const text = trimmed.map(s => s.text).join('')
            const hasImage = trimmed.some(s => s.html.startsWith('<img'))
            if (!hasImage && text.trim() === '' && !trimmed.some(s => s.html.startsWith('[^'))) {
                // Word's "---" autoformat leaves an empty paragraph with a border: that is a rule
                if (first && hasBorderRule && kind === 'p') blocks.push({ t: 'hr' })
                return
            }
            if (!hasImage && SCENE_BREAK.test(text)) {
                blocks.push({ t: 'hr' })
                return
            }
            blocks.push({ t: 'p', kind, level, segs: trimmed, align, list: first ? list : undefined })
            if (!first && list) (blocks[blocks.length - 1] as any).kind = 'listcont'
        }
        // Explicit page breaks split the paragraph
        let from = 0
        let first = true
        for (const at of state.breaks) {
            emit(segs.slice(from, at), first)
            first = false
            blocks.push({ t: 'pagebreak' })
            from = at
        }
        emit(segs.slice(from), first)
        blocks.push(...state.extra)

        // A section that starts on a new page is a page break for the reader
        const sectPr = kid(pPr, 'sectPr')
        if (sectPr) {
            const type = val(kid(sectPr, 'type'))
            if (type !== 'continuous') blocks.push({ t: 'pagebreak' })
        }
        return []
    }

    private table(tbl: Element, ctx: PartContext): string {
        interface Cell { html: string; colspan: number; rowspan: number; col: number; header: boolean; align?: string; skip?: boolean }
        const tblPr = kid(tbl, 'tblPr')
        const look = kid(tblPr, 'tblLook')
        const styleId = val(kid(tblPr, 'tblStyle')) || ''
        const lookFirstRow = look
            ? (attr(look, 'firstRow') === '1' || ((parseInt(val(look) || '0', 16) & 0x20) !== 0 && attr(look, 'firstRow') === null))
            : false
        // "Table Grid"/"Table Normal" have no special first row even when the flag is set
        const styledHeader = lookFirstRow && styleId !== '' && !/^(TableGrid|TableNormal|Tablaconcuadrcula|Tablanormal|Grilledutableau|Tabellenraster)$/i.test(styleId)

        const rows: Cell[][] = []
        const open = new Map<number, Cell>()   // column → cell whose vertical merge is still running
        let rowIndex = 0
        const rowEls: Element[] = []
        const collectRows = (parent: Element) => {
            for (const node of kids(parent)) {
                if (node.localName === 'tr') rowEls.push(node)
                else if (node.localName === 'sdt') collectRows(kid(node, 'sdtContent') || node)
                else if (node.localName === 'ins' || node.localName === 'customXml') collectRows(node)
            }
        }
        collectRows(tbl)

        for (const tr of rowEls) {
            const trPr = kid(tr, 'trPr')
            if (trPr && kid(trPr, 'del')) continue
            const isHeaderRow = toggle(kid(trPr, 'tblHeader')) === true || (rowIndex === 0 && styledHeader)
            const cells: Cell[] = []
            let col = Number(val(kid(trPr, 'gridBefore')) || 0) || 0
            const cellEls: Element[] = []
            for (const node of kids(tr)) {
                if (node.localName === 'tc') cellEls.push(node)
                else if (node.localName === 'sdt') cellEls.push(...kids(kid(node, 'sdtContent'), 'tc'))
            }
            for (const tc of cellEls) {
                const tcPr = kid(tc, 'tcPr')
                const colspan = Math.max(1, Number(val(kid(tcPr, 'gridSpan')) || 1) || 1)
                const vMerge = kid(tcPr, 'vMerge')
                const merge = vMerge ? (val(vMerge) === 'restart' ? 'restart' : 'continue') : null
                if (merge === 'continue' && open.has(col)) {
                    open.get(col)!.rowspan++
                    // Still consume the cell's content so fields/comments stay balanced
                    this.blocksOf(tc, ctx)
                    col += colspan
                    continue
                }
                const inner = this.render(this.blocksOf(tc, ctx), true, isHeaderRow)
                const cell: Cell = { html: inner || '<p></p>', colspan, rowspan: 1, col, header: isHeaderRow }
                if (merge === 'restart') open.set(col, cell)
                else open.delete(col)
                cells.push(cell)
                col += colspan
            }
            if (cells.length > 0) rows.push(cells)
            rowIndex++
        }
        if (rows.length === 0) return ''
        let html = '<table><tbody>'
        for (const cells of rows) {
            html += '<tr>'
            for (const c of cells) {
                const tag = c.header ? 'th' : 'td'
                html += `<${tag}${c.colspan > 1 ? ` colspan="${c.colspan}"` : ''}${c.rowspan > 1 ? ` rowspan="${c.rowspan}"` : ''}>${c.html}</${tag}>`
            }
            html += '</tr>'
        }
        return html + '</tbody></table>'
    }

    // ── Rendering ──

    private segsHtml(segs: Seg[], opts: { noBold?: boolean; plain?: boolean; noColor?: boolean } = {}): string {
        // Merge neighbours with identical formatting so "<strong>a</strong><strong>b</strong>" never appears
        const merged: Array<{ html: string; fmt: Fmt; key: string }> = []
        for (const seg of segs) {
            const fmt: Fmt = opts.plain ? { href: seg.fmt.href } : { ...seg.fmt }
            if (opts.noBold) fmt.bold = false
            if (opts.noColor || fmt.href) fmt.color = undefined
            if (fmt.href) fmt.underline = false
            const key = [fmt.href || '', fmt.bold ? 'b' : '', fmt.italic ? 'i' : '', fmt.underline ? 'u' : '', fmt.strike ? 's' : '',
                fmt.sup ? 'sup' : '', fmt.sub ? 'sub' : '', fmt.code ? 'c' : '', fmt.color || '', fmt.fill || ''].join('|')
            const last = merged[merged.length - 1]
            if (last && last.key === key) last.html += seg.html
            else merged.push({ html: seg.html, fmt, key })
        }
        let out = ''
        let openHref: string | undefined
        for (const m of merged) {
            let html = m.html.replace(/\t/g, ' ')
            const f = m.fmt
            if (f.code) html = `<code>${html}</code>`
            if (f.fill) html = `<mark data-color="${f.fill}" style="background-color: ${f.fill}">${html}</mark>`
            if (f.color) html = `<span style="color: ${f.color}">${html}</span>`
            if (f.sup) html = `<sup>${html}</sup>`
            if (f.sub) html = `<sub>${html}</sub>`
            if (f.strike) html = `<s>${html}</s>`
            if (f.underline) html = `<u>${html}</u>`
            if (f.italic) html = `<em>${html}</em>`
            if (f.bold) html = `<strong>${html}</strong>`
            // One <a> around consecutive runs of the same link
            if (f.href !== openHref) {
                if (openHref) out += '</a>'
                if (f.href) out += `<a href="${escAttr(f.href)}">`
                openHref = f.href
            }
            out += html
        }
        if (openHref) out += '</a>'
        return out
    }

    private render(blocks: Block[], inCell = false, headerCell = false): string {
        let out = ''
        const lists: Array<{ tag: string; numId: string; ordered: boolean; liOpen: boolean }> = []
        const closeLists = (toDepth: number) => {
            while (lists.length > toDepth) {
                const l = lists.pop()!
                if (l.liOpen) out += '</li>'
                out += `</${l.tag}>`
            }
        }
        let i = 0
        while (i < blocks.length) {
            const b = blocks[i]

            if (b.t === 'p' && b.list) {
                const li = b.list
                closeLists(li.level + 1)
                const top = lists[li.level]
                if (top && lists.length === li.level + 1 && (top.ordered !== li.ordered || (top.numId !== li.numId && li.level === 0))) {
                    closeLists(li.level)
                }
                while (lists.length < li.level + 1) {
                    const parent = lists[lists.length - 1]
                    if (parent && !parent.liOpen) { out += '<li>'; parent.liOpen = true }
                    const opening = lists.length === li.level
                    const ordered = opening ? li.ordered : false
                    let attrs = ''
                    if (opening && ordered) {
                        const type = li.format === 'lowerLetter' ? 'a' : li.format === 'upperLetter' ? 'A'
                            : li.format === 'lowerRoman' ? 'i' : li.format === 'upperRoman' ? 'I' : ''
                        if (type) attrs += ` type="${type}"`
                        if (li.start > 1) attrs += ` start="${li.start}"`
                    }
                    const tag = ordered ? 'ol' : 'ul'
                    out += `<${tag}${attrs}>`
                    lists.push({ tag, numId: opening ? li.numId : '', ordered, liOpen: false })
                }
                const cur = lists[lists.length - 1]
                if (cur.liOpen) out += '</li>'
                out += `<li><p${alignAttr(b.align)}>${this.segsHtml(b.segs)}</p>`
                cur.liOpen = true
                i++
                continue
            }

            if (b.t === 'p' && b.kind === 'listcont' && lists.length > 0 && lists[lists.length - 1].liOpen) {
                // Unnumbered paragraph inside a list item
                out += `<p${alignAttr(b.align)}>${this.segsHtml(b.segs)}</p>`
                i++
                continue
            }

            closeLists(0)

            if (b.t === 'pagebreak') {
                if (!inCell && !out.endsWith('<div data-page-break=""></div>') && out !== '') out += '<div data-page-break=""></div>'
                i++
                continue
            }
            if (b.t === 'hr') {
                if (!out.endsWith('<hr>')) out += '<hr>'
                i++
                continue
            }
            if (b.t === 'raw') {
                out += b.html
                i++
                continue
            }

            // "☐ item" / "☒ item" paragraphs are a checklist
            if (b.kind === 'p' && TASK_BOX.test(b.segs[0]?.text || '')) {
                out += '<ul data-type="taskList">'
                while (i < blocks.length) {
                    const task = blocks[i]
                    if (task.t !== 'p' || task.kind !== 'p' || task.list) break
                    const m = (task.segs[0]?.text || '').match(TASK_BOX)
                    if (!m) break
                    const first = { ...task.segs[0], html: task.segs[0].html.replace(TASK_BOX, ''), text: task.segs[0].text.replace(TASK_BOX, '') }
                    const rest = first.html ? [first, ...task.segs.slice(1)] : task.segs.slice(1)
                    out += `<li data-type="taskItem" data-checked="${m[1] === '☐' ? 'false' : 'true'}"><p>${this.segsHtml(rest)}</p></li>`
                    i++
                }
                out += '</ul>'
                continue
            }

            if (b.kind === 'quote') {
                out += '<blockquote>'
                while (i < blocks.length) {
                    const q = blocks[i]
                    if (q.t !== 'p' || q.kind !== 'quote' || q.list) break
                    out += `<p${alignAttr(q.align)}>${this.segsHtml(q.segs)}</p>`
                    i++
                }
                out += '</blockquote>'
                continue
            }
            if (b.kind === 'code') {
                const lines: string[] = []
                while (i < blocks.length) {
                    const c = blocks[i]
                    if (c.t !== 'p' || c.kind !== 'code' || c.list) break
                    lines.push(c.segs.map(s => (s.html === '<br>' ? '\n' : s.html.startsWith('<img') ? '' : s.html)).join(''))
                    i++
                }
                while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
                while (lines.length > 0 && lines[0].trim() === '') lines.shift()
                if (lines.length === 0) continue
                out += `<pre><code>${lines.join('\n')}</code></pre>`
                continue
            }
            if (b.kind === 'heading' || b.kind === 'title') {
                const lvl = b.kind === 'title' ? 1 : Math.max(1, Math.min(6, b.level || 1))
                out += `<h${lvl}${alignAttr(b.align)}>${this.segsHtml(b.segs, { noBold: true, noColor: true })}</h${lvl}>`
                i++
                continue
            }
            if (b.kind === 'caption') {
                out += `<p style="text-align: center"><em>${this.segsHtml(b.segs.map(s => ({ ...s, fmt: { ...s.fmt, italic: false } })), { noColor: true })}</em></p>`
                i++
                continue
            }
            // Header cells are bold by nature: <th><strong>…</strong></th> would be noise
            out += `<p${alignAttr(b.align)}>${this.segsHtml(b.segs, headerCell ? { noBold: true } : {})}</p>`
            i++
        }
        closeLists(0)
        // A page break as the very last thing separates nothing
        return out.replace(/(?:<div data-page-break=""><\/div>)+$/, '')
    }
}

function alignAttr(align?: string): string {
    return align ? ` style="text-align: ${align}"` : ''
}

/** Drop leading/trailing whitespace and line breaks of a paragraph (tabs used as indents, stray breaks). */
function trimSegs(segs: Seg[]): Seg[] {
    const out = segs.map(s => ({ ...s }))
    while (out.length > 0) {
        const first = out[0]
        if (first.html === '<br>') { out.shift(); continue }
        if (first.html.startsWith('<img') || first.html.startsWith('[^')) break
        const trimmed = first.html.replace(/^[\s\u00a0]+/, '')
        if (trimmed === '') { out.shift(); continue }
        first.html = trimmed
        first.text = first.text.replace(/^[\s\u00a0]+/, '')
        break
    }
    while (out.length > 0) {
        const last = out[out.length - 1]
        if (last.html === '<br>') { out.pop(); continue }
        if (last.html.startsWith('<img') || last.html.startsWith('[^')) break
        const trimmed = last.html.replace(/[\s\u00a0]+$/, '')
        if (trimmed === '') { out.pop(); continue }
        last.html = trimmed
        last.text = last.text.replace(/[\s\u00a0]+$/, '')
        break
    }
    return out
}

/** Convert a .docx file to editor HTML plus the comments it carries. */
export async function importDocx(data: ArrayBuffer | Uint8Array): Promise<DocxImportResult> {
    const zip = await JSZip.loadAsync(data)
    return new Importer(zip).run()
}

// ───────────────────────────── Chapter splitting ─────────────────────────────

const CHAPTER_TEXT = /^(cap[ií]tulo|chapter|chapitre|kapitel|capitolo|parte|part|partie|teil|libro|book|pr[óo]logo|prologue|ep[íi]logo|epilogue|introducci[óo]n|introduction|prefacio|preface|pref[áa]cio|introdu[çc][ãa]o)(\s+(\d+|[ivxlcdm]+|\p{L}+))?\s*([.:—–-]\s*.*)?$/iu
const NOTE_DEF = /^\s*\[\^([^\]\s]+)\]:/

function visibleText(el: Element): string {
    return (el.textContent || '').replace(/[\s\u00a0]+/g, ' ').trim()
}

/**
 * Split imported HTML into chapters.
 *
 * The split points are, in order of preference: the shallowest heading level that occurs at
 * least twice (Heading 1 in a normal manuscript; Heading 2 when Heading 1 is only the book
 * title), or — for manuscripts typed without styles — short paragraphs that read like a
 * chapter title ("Capítulo 3", "Chapter Four", "Prólogo"). Returns a single chapter when the
 * document has no such structure. Footnote definitions travel with the chapter that cites them.
 */
export function splitIntoChapters(html: string, fallbackTitle: string): ImportedChapter[] {
    const dom = new DOMParser().parseFromString(`<!DOCTYPE html><html><body>${html}</body></html>`, 'text/html')
    const body = dom.body
    const whole = (): ImportedChapter[] => [{ title: fallbackTitle, html }]

    // Footnote definitions sit at the end of the document, after a rule
    const defs: Element[] = []
    while (body.lastElementChild && body.lastElementChild.tagName === 'P' && NOTE_DEF.test(body.lastElementChild.textContent || '')) {
        defs.unshift(body.lastElementChild)
        body.lastElementChild.remove()
    }
    if (defs.length > 0 && body.lastElementChild?.tagName === 'HR') body.lastElementChild.remove()

    const top = Array.from(body.children)
    let isMarker: ((el: Element) => boolean) | null = null
    for (let level = 1; level <= 3 && !isMarker; level++) {
        const tag = `H${level}`
        if (top.filter(el => el.tagName === tag && visibleText(el) !== '').length >= 2) {
            isMarker = el => el.tagName === tag && visibleText(el) !== ''
        }
    }
    if (!isMarker) {
        const looksLikeChapter = (el: Element) => {
            if (!/^(P|H[1-6])$/.test(el.tagName)) return false
            const text = visibleText(el)
            return text.length > 0 && text.length <= 60 && CHAPTER_TEXT.test(text) && !/[.;,]$/.test(text)
        }
        if (top.filter(looksLikeChapter).length >= 2) isMarker = looksLikeChapter
    }
    if (!isMarker) return whole()

    const groups: Array<{ title: string; nodes: Element[] }> = [{ title: fallbackTitle, nodes: [] }]
    for (const el of top) {
        if (isMarker(el)) groups.push({ title: visibleText(el).slice(0, 120), nodes: [el] })
        else groups[groups.length - 1].nodes.push(el)
    }

    // A preamble without text (a cover image) belongs to the title page that follows it
    if (groups.length > 1 && groups[0].nodes.every(n => visibleText(n) === '')) {
        groups[1].nodes.unshift(...groups[0].nodes)
        groups.shift()
    }

    const isBreak = (el: Element) => el.hasAttribute('data-page-break') || (el.tagName === 'P' && visibleText(el) === '' && !el.querySelector('img'))
    const chapters: ImportedChapter[] = []
    for (const group of groups) {
        const nodes = [...group.nodes]
        while (nodes.length && isBreak(nodes[0])) nodes.shift()
        while (nodes.length && isBreak(nodes[nodes.length - 1])) nodes.pop()
        if (nodes.length === 0) continue
        chapters.push({ title: group.title, html: nodes.map(n => n.outerHTML).join('') })
    }
    if (chapters.length < 2) return whole()

    // Hand each footnote definition to the chapter that references it
    const leftovers: Element[] = []
    const perChapter = chapters.map(() => [] as Element[])
    for (const def of defs) {
        const ref = (def.textContent || '').match(NOTE_DEF)![1]
        const marker = `[^${ref}]`
        const idx = chapters.findIndex(c => c.html.includes(marker))
        if (idx >= 0) perChapter[idx].push(def)
        else leftovers.push(def)
    }
    chapters.forEach((c, i) => {
        const mine = i === chapters.length - 1 ? [...perChapter[i], ...leftovers] : perChapter[i]
        if (mine.length > 0) c.html += '<hr>' + mine.map(d => d.outerHTML).join('')
    })
    return chapters
}
