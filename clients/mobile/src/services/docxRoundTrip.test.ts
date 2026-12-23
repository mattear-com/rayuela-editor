/**
 * Word round trip: editor HTML → .docx (docxBuilder) → unzip and inspect the XML →
 * back to editor HTML (docxImporter).
 *
 * Set DOCX_OUT=/some/dir to keep the generated files for inspection with Word,
 * LibreOffice or `textutil`.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
import JSZip from 'jszip'
import { Packer } from 'docx'
import { buildDocx, detectLanguage, toLanguageTag, cssColorToHex, readImageSize, sniffImageType, type DocxPart, type DocxBuildOptions } from './docxBuilder'
import { importDocx, splitIntoChapters } from './docxImporter'

// ───────────────────────────── Fixtures ─────────────────────────────

function crc32(buf: Uint8Array): number {
    let c = ~0
    for (let i = 0; i < buf.length; i++) {
        c ^= buf[i]
        for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
    return ~c >>> 0
}

function makePng(width: number, height: number, rgb: [number, number, number]): string {
    const raw = Buffer.alloc((width * 3 + 1) * height)
    for (let y = 0; y < height; y++) {
        const o = y * (width * 3 + 1)
        for (let x = 0; x < width; x++) raw.set(rgb, o + 1 + x * 3)
    }
    const chunk = (type: string, data: Buffer) => {
        const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
        const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
        const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body))
        return Buffer.concat([len, body, crc])
    }
    const ihdr = Buffer.alloc(13)
    ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4)
    ihdr[8] = 8; ihdr[9] = 2
    const png = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))
    ])
    return `data:image/png;base64,${png.toString('base64')}`
}

const SMALL_PNG = makePng(200, 100, [30, 120, 200])
// Wider than the page: must be scaled down keeping 3:1
const WIDE_PNG = makePng(1200, 400, [200, 60, 60])
const COVER_PNG = makePng(600, 900, [40, 40, 40])

const CHAPTER_1 = `
<h1>Capítulo uno</h1>
<p>Había una vez un <strong>texto en negrita</strong>, otro <em>en cursiva</em>, uno <u>subrayado</u>, uno <s>tachado</s>,
x<sup>2</sup> y H<sub>2</sub>O, <code>código en línea</code>, <span style="color: #c0392b">rojo</span> y
<mark>resaltado</mark>. Un enlace a <a href="https://example.com/a?b=1&amp;c=2">la página</a>.</p>
<p></p>
<p></p>
<p></p>
<p style="text-align: center">Párrafo centrado con una nota[^1] y otra[^nota].</p>
<p style="text-align: right">A la derecha</p>
<p style="text-align: justify">Justificado, con salto<br>de línea, 日本語のテキスト, emoji 😀 y símbolos &lt;&amp;&gt;.</p>
<h2>Listas</h2>
<ul><li><p>Uno</p><ul><li><p>Uno punto a</p><ol><li><p>Profundo</p></li></ol></li></ul></li><li><p>Dos</p><p>Segundo párrafo del dos</p></li></ul>
<ol><li><p>Primero</p></li><li><p>Segundo</p><ol><li><p>Segundo a</p></li><li><p>Segundo b</p></li></ol></li><li><p>Tercero</p></li></ol>
<p>Entre listas</p>
<ol><li><p>Reinicia en uno</p></li><li><p>Sigue en dos</p></li></ol>
<ol start="5" type="a"><li><p>Letra e</p></li></ol>
<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Hecho</p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Pendiente</p></div></li></ul>
<blockquote><p>Primera línea de la cita.</p><p>Segunda línea de la cita.</p></blockquote>
<pre><code class="language-js">function hola() {
    return "mundo" // &lt;tag&gt;
}</code></pre>
<hr>
<p>Después de la escena. Este fragmento tiene un comentario del editor.</p>
<table><tbody><tr><th><p>Nombre</p></th><th><p>Valor</p></th></tr><tr><td><p>Alfa</p></td><td><p><strong>1</strong></p></td></tr><tr><td colspan="2"><p>Celda combinada</p></td></tr></tbody></table>
<p><img src="${SMALL_PNG}" alt="Mapa pequeño" width="100%"></p>
<p><img src="${WIDE_PNG}" alt="Panorámica"></p>
<div data-page-break="" class="page-break-node"></div>
<p>Tras el salto de página.</p>
<hr>
<p>[^1]: Texto de la <em>primera</em> nota.</p>
<p>[^nota]: Segunda nota al pie.</p>
`

const CHAPTER_2 = `
<h1>Capítulo dos</h1>
<h3 style="text-align: center">Subtítulo centrado</h3>
<p>El segundo capítulo empieza en una página nueva.</p>
`

const OPTIONS: DocxBuildOptions = {
    title: 'La novela',
    includeTitle: true,
    pageNumbers: true,
    generateToc: true,
    chapterBreak: true,
    pageSize: 'a4',
    headerTemplate: '{author} — {title}',
    footerTemplate: 'Página {pageNumber}',
    metadata: {
        title: 'La novela',
        author: 'Ana Pérez',
        description: 'Una novela de prueba',
        isbn: '',
        publisher: 'Editorial Ñandú',
        publicationDate: '2026-03-01',
        genre: 'Ficción',
        coverImage: COVER_PNG,
        hideBranding: false
    }
}

const PARTS: DocxPart[] = [
    {
        title: 'Capítulo uno',
        html: CHAPTER_1,
        comments: [
            { author: 'Editora', date: '2026-05-01T10:00:00.000Z', content: 'Revisar este fragmento.\nSegunda línea.', selectedText: 'tiene un comentario', replies: [{ author: 'Ana', content: 'Hecho.' }] },
            { author: 'Editora', content: 'El texto ancla ya no existe', selectedText: 'esto no aparece en ninguna parte' }
        ]
    },
    { title: 'Capítulo dos', html: CHAPTER_2 }
]

async function unzip(bytes: Uint8Array): Promise<Record<string, string>> {
    const zip = await JSZip.loadAsync(bytes)
    const out: Record<string, string> = {}
    for (const name of Object.keys(zip.files)) {
        if (zip.files[name].dir) continue
        out[name] = /\.(xml|rels)$/.test(name) ? await zip.files[name].async('string') : `binary:${(await zip.files[name].async('uint8array')).length}`
    }
    return out
}

function parse(xml: string): Document {
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    expect(doc.getElementsByTagName('parsererror').length, xml.slice(0, 200)).toBe(0)
    return doc
}

function all(root: Document | Element, name: string): Element[] {
    return Array.from(root.getElementsByTagName(name))
}

// ───────────────────────────── Export ─────────────────────────────

describe('docx export', () => {
    let bytes: Uint8Array
    let files: Record<string, string>
    let doc: Document

    beforeAll(async () => {
        const built = await buildDocx(PARTS, OPTIONS)
        bytes = new Uint8Array(await Packer.toBuffer(built))
        if (process.env.DOCX_OUT) writeFileSync(`${process.env.DOCX_OUT}/roundtrip.docx`, bytes)
        files = await unzip(bytes)
        doc = parse(files['word/document.xml'])
    })

    it('produces a package whose parts are all well-formed and declared', () => {
        const types = parse(files['[Content_Types].xml'])
        const overrides = all(types, 'Override').map(o => o.getAttribute('PartName'))
        const defaults = all(types, 'Default').map(d => d.getAttribute('Extension'))
        for (const name of Object.keys(files)) {
            if (/\.(xml|rels)$/.test(name)) parse(files[name])
            if (name === '[Content_Types].xml') continue
            const ext = name.split('.').pop()!
            expect(overrides.includes(`/${name}`) || defaults.includes(ext), `content type for ${name}`).toBe(true)
        }
        for (const required of ['word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/footnotes.xml', 'word/comments.xml', 'word/settings.xml', 'docProps/core.xml']) {
            expect(files[required], required).toBeTruthy()
        }
    })

    it('resolves every relationship used by the document', () => {
        const rels = parse(files['word/_rels/document.xml.rels'])
        const byId = new Map(all(rels, 'Relationship').map(r => [r.getAttribute('Id')!, r]))
        const used = new Set<string>()
        for (const el of all(doc, '*')) {
            for (const a of Array.from(el.attributes)) {
                if (a.name === 'r:id' || a.name === 'r:embed') used.add(a.value)
            }
        }
        expect(used.size).toBeGreaterThan(3)
        for (const id of used) {
            const rel = byId.get(id)
            expect(rel, `relationship ${id}`).toBeTruthy()
            if (rel!.getAttribute('TargetMode') !== 'External') {
                expect(files[`word/${rel!.getAttribute('Target')}`], `target of ${id}`).toBeTruthy()
            }
        }
        const link = Array.from(byId.values()).find(r => r.getAttribute('TargetMode') === 'External')
        expect(link?.getAttribute('Target')).toBe('https://example.com/a?b=1&c=2')
    })

    it('uses real styles that exist in styles.xml', () => {
        const styles = parse(files['word/styles.xml'])
        const ids = new Set(all(styles, 'w:style').map(s => s.getAttribute('w:styleId')))
        const used = new Set<string>()
        for (const part of ['word/document.xml', 'word/footnotes.xml', 'word/comments.xml']) {
            const d = parse(files[part])
            for (const tag of ['w:pStyle', 'w:rStyle', 'w:tblStyle']) all(d, tag).forEach(s => used.add(s.getAttribute('w:val')!))
        }
        for (const id of used) expect(ids.has(id), `style ${id} is defined`).toBe(true)
        for (const id of ['Title', 'Subtitle', 'Heading1', 'Heading2', 'Heading3', 'Quote', 'Code', 'ListParagraph', 'SceneBreak', 'FootnoteText', 'Hyperlink', 'TOC1']) {
            expect(used.has(id), `style ${id} is used`).toBe(true)
        }
        // basedOn chains must not dangle either
        for (const s of all(styles, 'w:basedOn')) expect(ids.has(s.getAttribute('w:val'))).toBe(true)
        // Proofing language detected from the Spanish text
        expect(all(styles, 'w:lang')[0]?.getAttribute('w:val')).toBe('es-ES')
    })

    it('writes headings as outline paragraphs with bookmarks and a pre-filled TOC field', () => {
        const paragraphs = all(doc, 'w:p')
        const styleOf = (p: Element) => all(p, 'w:pStyle')[0]?.getAttribute('w:val')
        const h1 = paragraphs.filter(p => styleOf(p) === 'Heading1')
        expect(h1.map(p => p.textContent)).toEqual(['Capítulo uno', 'Capítulo dos'])
        // Chapters start on a new page without an empty paragraph in between
        for (const p of h1) expect(all(p, 'w:pageBreakBefore').length).toBe(1)
        const bookmarks = all(doc, 'w:bookmarkStart').map(b => b.getAttribute('w:name'))
        const anchors = all(doc, 'w:hyperlink').map(h => h.getAttribute('w:anchor')).filter(Boolean)
        expect(anchors.length).toBe(4) // 2 × h1, h2 "Listas", h3 (within tocDepth 3)
        for (const a of anchors) expect(bookmarks).toContain(a)
        const instr = all(doc, 'w:instrText').map(i => i.textContent).join('|')
        expect(instr).toContain('TOC \\o "1-3" \\h \\z \\u')
        const fld = all(doc, 'w:fldChar').map(f => f.getAttribute('w:fldCharType'))
        expect(fld.filter(t => t === 'begin').length).toBe(fld.filter(t => t === 'end').length)
        // Title page
        expect(paragraphs.find(p => styleOf(p) === 'Title')?.textContent).toBe('La novela')
        expect(paragraphs.find(p => styleOf(p) === 'Subtitle')?.textContent).toBe('Ana Pérez')
    })

    it('writes real lists with consistent numbering definitions and a restart per list', () => {
        const numbering = parse(files['word/numbering.xml'])
        const abstract = new Map(all(numbering, 'w:abstractNum').map(a => [a.getAttribute('w:abstractNumId')!, a]))
        const nums = new Map(all(numbering, 'w:num').map(n => [n.getAttribute('w:numId')!, n]))
        const usedNumIds: string[] = []
        const items: Array<{ text: string; numId: string; level: string }> = []
        for (const p of all(doc, 'w:p')) {
            const numPr = all(p, 'w:numPr')[0]
            if (!numPr) continue
            const numId = all(numPr, 'w:numId')[0].getAttribute('w:val')!
            usedNumIds.push(numId)
            items.push({ text: p.textContent || '', numId, level: all(numPr, 'w:ilvl')[0].getAttribute('w:val')! })
        }
        for (const id of usedNumIds) {
            const num = nums.get(id)
            expect(num, `w:num ${id}`).toBeTruthy()
            const abs = all(num!, 'w:abstractNumId')[0].getAttribute('w:val')!
            expect(abstract.get(abs), `abstractNum ${abs}`).toBeTruthy()
        }
        const find = (text: string) => items.find(i => i.text === text)!
        const fmtOf = (text: string) => {
            const item = find(text)
            const abs = abstract.get(all(nums.get(item.numId)!, 'w:abstractNumId')[0].getAttribute('w:val')!)!
            const lvl = all(abs, 'w:lvl').find(l => l.getAttribute('w:ilvl') === item.level)!
            return all(lvl, 'w:numFmt')[0].getAttribute('w:val')
        }
        expect(find('Uno').level).toBe('0')
        expect(find('Uno punto a').level).toBe('1')
        expect(find('Profundo').level).toBe('2')
        expect(fmtOf('Uno')).toBe('bullet')
        expect(fmtOf('Profundo')).toBe('lowerRoman')
        expect(fmtOf('Primero')).toBe('decimal')
        expect(fmtOf('Segundo a')).toBe('lowerLetter')
        expect(fmtOf('Letra e')).toBe('lowerLetter')
        // Same list → same w:num; the list after "Entre listas" restarts with its own w:num
        expect(find('Primero').numId).toBe(find('Tercero').numId)
        expect(find('Segundo a').numId).toBe(find('Primero').numId)
        expect(find('Reinicia en uno').numId).not.toBe(find('Primero').numId)
        // The continuation paragraph of an item carries no number
        expect(items.some(i => i.text === 'Segundo párrafo del dos')).toBe(false)
        expect(files['word/document.xml']).toContain('☒ ')
    })

    it('writes footnotes and comments as native Word objects', () => {
        const footnotes = parse(files['word/footnotes.xml'])
        const notes = all(footnotes, 'w:footnote').filter(n => !n.getAttribute('w:type'))
        expect(notes.map(n => (n.textContent || '').trim())).toEqual(['Texto de la primera nota.', 'Segunda nota al pie.'])
        const refs = all(doc, 'w:footnoteReference').map(r => r.getAttribute('w:id'))
        expect(refs).toEqual(notes.map(n => n.getAttribute('w:id')))
        // The "[^1]: …" definition paragraphs are gone from the body
        expect(doc.documentElement.textContent).not.toContain('[^')

        const comments = parse(files['word/comments.xml'])
        const defs = all(comments, 'w:comment')
        expect(defs.length).toBe(2)
        expect(defs[0].getAttribute('w:author')).toBe('Editora')
        expect(defs[0].textContent).toContain('Revisar este fragmento.')
        expect(defs[0].textContent).toContain('Ana: Hecho.')
        const ids = defs.map(d => d.getAttribute('w:id'))
        for (const tag of ['w:commentRangeStart', 'w:commentRangeEnd', 'w:commentReference']) {
            expect(all(doc, tag).map(e => e.getAttribute('w:id')).sort()).toEqual([...ids].sort())
        }
    })

    it('embeds images at their own aspect ratio, fitted to the text column', () => {
        const extents = all(doc, 'wp:extent').map(e => ({ cx: Number(e.getAttribute('cx')), cy: Number(e.getAttribute('cy')) }))
        expect(extents.length).toBe(3) // cover, small, wide
        const columnEmu = (11906 - 2 * Math.round(25 * 56.7)) * 635
        const [cover, small, wide] = extents
        expect(cover.cy / cover.cx).toBeCloseTo(1.5, 1)
        expect(small.cx).toBe(200 * 9525)
        expect(small.cy).toBe(100 * 9525)
        expect(wide.cx).toBeLessThanOrEqual(columnEmu)
        expect(wide.cx).toBeGreaterThan(columnEmu * 0.95)
        expect(wide.cx / wide.cy).toBeCloseTo(3, 1)
        expect(files['word/document.xml']).toContain('descr="Mapa pequeño"')
    })

    it('writes tables with a repeating header row, merged cells and fixed grid', () => {
        const tbl = all(doc, 'w:tbl')[0]
        const rows = all(tbl, 'w:tr')
        expect(rows.length).toBe(3)
        expect(all(rows[0], 'w:tblHeader').length).toBe(1)
        expect(all(rows[1], 'w:tblHeader').length).toBe(0)
        expect(all(tbl, 'w:gridCol').length).toBe(2)
        expect(all(rows[2], 'w:gridSpan')[0].getAttribute('w:val')).toBe('2')
        expect(all(tbl, 'w:tblBorders').length).toBe(1)
    })

    it('collapses runs of empty paragraphs and keeps inline formatting', () => {
        const body = all(doc, 'w:body')[0]
        const paras = Array.from(body.children).filter(c => c.tagName === 'w:p')
        const idx = paras.findIndex(p => (p.textContent || '').startsWith('Había una vez'))
        expect(paras[idx + 1].textContent).toBe('')
        expect(paras[idx + 2].textContent).toContain('Párrafo centrado')
        expect(all(paras[idx + 2], 'w:jc')[0].getAttribute('w:val')).toBe('center')
        const first = paras[idx]
        const has = (tag: string) => all(first, tag).length > 0
        for (const tag of ['w:b', 'w:i', 'w:u', 'w:strike', 'w:vertAlign', 'w:highlight', 'w:color']) expect(has(tag), tag).toBe(true)
        expect(first.textContent).not.toMatch(/\s{2,}/)
        // No paragraph is made only of a page break run (which would leave a blank line on the next page)
        expect(all(doc, 'w:br').filter(b => b.getAttribute('w:type') === 'page').length).toBe(0)
    })

    it('fills the document properties, header and footer', () => {
        const core = files['docProps/core.xml']
        expect(core).toContain('<dc:title>La novela</dc:title>')
        expect(core).toContain('<dc:creator>Ana Pérez</dc:creator>')
        const header = Object.keys(files).filter(n => /^word\/header\d+\.xml$/.test(n)).map(n => files[n]).join('')
        expect(header).toContain('Ana Pérez — La novela')
        const footer = Object.keys(files).filter(n => /^word\/footer\d+\.xml$/.test(n)).map(n => files[n]).join('')
        expect(footer).toContain('Página ')
        expect(footer).toContain('PAGE')
        // The title page has its own (empty) header and footer
        expect(all(doc, 'w:titlePg').length).toBe(1)
    })

    // ───────────────────────────── Import of our own export ─────────────────────────────

    it('survives the round trip back into the editor', async () => {
        const result = await importDocx(bytes)
        const html = result.html
        if (process.env.DOCX_OUT) writeFileSync(`${process.env.DOCX_OUT}/roundtrip.html`, html)
        const dom = new DOMParser().parseFromString(html, 'text/html').body

        expect(Array.from(dom.querySelectorAll('h1')).map(h => h.textContent)).toEqual(['La novela', 'Capítulo uno', 'Capítulo dos'])
        expect(dom.querySelector('h2')?.textContent).toBe('Listas')
        expect(dom.querySelector('h3')?.getAttribute('style')).toContain('center')
        // The generated table of contents is not imported as text
        expect(html).not.toContain('Table of Contents')
        expect(dom.querySelectorAll('a[href^="#"]').length).toBe(0)

        expect(html).toContain('<strong>texto en negrita</strong>')
        expect(html).toContain('<em>en cursiva</em>')
        expect(html).toContain('<u>subrayado</u>')
        expect(html).toContain('<s>tachado</s>')
        expect(html).toContain('x<sup>2</sup>')
        expect(html).toContain('H<sub>2</sub>O')
        expect(html).toContain('<code>código en línea</code>')
        expect(html).toContain('<span style="color: #c0392b">rojo</span>')
        expect(html).toMatch(/<mark[^>]*>resaltado<\/mark>/)
        expect(html).toContain('<a href="https://example.com/a?b=1&amp;c=2">la página</a>')
        expect(html).toContain('salto<br>de línea, 日本語のテキスト, emoji 😀 y símbolos &lt;&amp;&gt;.')
        expect(dom.querySelector('p[style*="right"]')?.textContent).toBe('A la derecha')
        expect(dom.querySelector('p[style*="justify"]')).toBeTruthy()

        // Lists: nesting, kind and restart
        const lists = Array.from(dom.children).filter(el => el.tagName === 'UL' || el.tagName === 'OL')
        expect(lists[0].outerHTML).toBe('<ul><li><p>Uno</p><ul><li><p>Uno punto a</p><ol type="i"><li><p>Profundo</p></li></ol></li></ul></li><li><p>Dos</p><p>Segundo párrafo del dos</p></li></ul>')
        expect(lists[1].outerHTML).toBe('<ol><li><p>Primero</p></li><li><p>Segundo</p><ol type="a"><li><p>Segundo a</p></li><li><p>Segundo b</p></li></ol></li><li><p>Tercero</p></li></ol>')
        expect(lists[2].outerHTML).toBe('<ol><li><p>Reinicia en uno</p></li><li><p>Sigue en dos</p></li></ol>')
        expect(lists[3].outerHTML).toBe('<ol type="a" start="5"><li><p>Letra e</p></li></ol>')
        expect(lists[4].outerHTML).toBe('<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Hecho</p></li><li data-type="taskItem" data-checked="false"><p>Pendiente</p></li></ul>')

        expect(dom.querySelector('blockquote')?.outerHTML).toBe('<blockquote><p>Primera línea de la cita.</p><p>Segunda línea de la cita.</p></blockquote>')
        expect(dom.querySelector('pre')?.textContent).toBe('function hola() {\n    return "mundo" // <tag>\n}')
        expect(dom.querySelectorAll('hr').length).toBe(2) // scene break + rule before the notes

        const table = dom.querySelector('table')!
        expect(table.querySelectorAll('tr').length).toBe(3)
        expect(table.querySelectorAll('th').length).toBe(2)
        expect(table.querySelector('td[colspan="2"]')?.textContent).toBe('Celda combinada')

        const imgs = Array.from(dom.querySelectorAll('img'))
        expect(imgs.length).toBe(3)
        expect(imgs[1].getAttribute('src')).toBe(SMALL_PNG)
        expect(imgs[1].getAttribute('alt')).toBe('Mapa pequeño')
        expect(imgs[1].getAttribute('width')).toBe('200px')

        // One page break per chapter boundary / explicit break, never doubled, none trailing
        expect(dom.querySelectorAll('div[data-page-break]').length).toBe(3)
        expect(html).not.toMatch(/<p[^>]*>\s*<\/p>/)

        // Footnotes come back in the app's notation, definitions at the end
        expect(html).toContain('una nota[^1] y otra[^2].')
        expect(html).toContain('<p>[^1]: Texto de la <em>primera</em> nota.</p>')
        expect(html).toContain('<p>[^2]: Segunda nota al pie.</p>')

        expect(result.comments.length).toBe(2)
        // The comment whose anchor text no longer exists was attached to the start of its document
        expect(result.comments[0]).toMatchObject({ author: 'Editora', selectedText: 'Capítulo', content: 'El texto ancla ya no existe' })
        expect(result.comments[1]).toMatchObject({ author: 'Editora', selectedText: 'tiene un comentario' })
        expect(result.comments[1].content).toBe('Revisar este fragmento.\nSegunda línea.\nAna: Hecho.')
        expect(result.title).toBe('La novela')
        expect(result.author).toBe('Ana Pérez')

        // …and a second export of the imported HTML still yields the same structure
        const again = await buildDocx([{ title: 'x', html }], { title: 'x' })
        const files2 = await unzip(new Uint8Array(await Packer.toBuffer(again)))
        const doc2 = parse(files2['word/document.xml'])
        expect(all(doc2, 'w:footnoteReference').length).toBe(2)
        expect(all(doc2, 'w:tbl').length).toBe(1)
        expect(all(doc2, 'w:numPr').length).toBe(all(doc, 'w:numPr').length)
    })

    it('splits the imported manuscript into chapters', async () => {
        const { html } = await importDocx(bytes)
        const chapters = splitIntoChapters(html, 'La novela')
        expect(chapters.map(c => c.title)).toEqual(['La novela', 'Capítulo uno', 'Capítulo dos'])
        expect(chapters[1].html.startsWith('<h1>Capítulo uno</h1>')).toBe(true)
        expect(chapters[1].html).toContain('<p>[^1]: Texto de la <em>primera</em> nota.</p>')
        expect(chapters[2].html).not.toContain('[^1]')
        // Page breaks at chapter boundaries are redundant once the text is split
        for (const c of chapters) expect(c.html).not.toMatch(/^<div data-page-break|<div data-page-break=""><\/div>$/)
    })
})

describe('docx export edge cases', () => {
    async function build(parts: DocxPart[], options: DocxBuildOptions = { title: 'T' }) {
        const files = await unzip(new Uint8Array(await Packer.toBuffer(await buildDocx(parts, options))))
        for (const name of Object.keys(files)) if (/\.(xml|rels)$/.test(name)) parse(files[name])
        return { files, doc: parse(files['word/document.xml']) }
    }
    const styleOf = (p: Element) => all(p, 'w:pStyle')[0]?.getAttribute('w:val')

    it('shifts headings under document titles and breaks pages between documents only', async () => {
        const { doc } = await build([
            { title: 'Uno', html: '<h1>Dentro</h1><p>a</p>' },
            { title: 'Dos', html: '<p>b</p>' }
        ], { title: 'T', includeDocTitles: true })
        const paras = all(doc, 'w:p')
        expect(paras.map(p => `${styleOf(p) || 'Normal'}:${p.textContent}`)).toEqual(['Heading1:Uno', 'Heading2:Dentro', 'Normal:a', 'Heading1:Dos', 'Normal:b'])
        // No title page and no TOC: the first page does not start with a break
        expect(paras.map(p => all(p, 'w:pageBreakBefore').length)).toEqual([0, 0, 0, 1, 0])
        expect(all(doc, 'w:fldChar').length).toBe(0)
    })

    it('keeps documents flowing when chapter breaks are off', async () => {
        const { doc } = await build([{ title: 'a', html: '<p>a</p>' }, { title: 'b', html: '<p>b</p>' }], { title: 'T', chapterBreak: false })
        expect(all(doc, 'w:pageBreakBefore').length).toBe(0)
    })

    it('copes with empty, malformed and unusual content', async () => {
        const { doc, files } = await build([{
            title: 'x',
            html: `
                <p>   </p><p><br></p>
                <p>
                    Texto con espacios al borde
                </p>
                Texto suelto sin párrafo <b>con negrita</b>
                <p><img src="rayuela-img://no-existe" alt="Foto perdida"></p>
                <p><img src="data:image/webp;base64,UklGRg=="></p>
                <ul><li>Sin párrafo<ol><li>Anidada uno</li></ol></li><li><ol><li>Anidada otra</li></ol></li></ul>
                <ul><li><p>Con tabla</p><table><tr><td>celda</td></tr></table></li></ul>
                <table><tr><td><p>a</p><table><tr><td>interna</td></tr></table></td></tr></table>
                <table><tr><td rowspan="2">alto</td><td>1</td></tr><tr><td>2</td></tr></table>
                <div data-page-break=""></div>
                <table><tr><td>tras salto</td></tr></table>
                <p><a href="https://example.com">enlace <strong>comentado</strong> aquí</a> y <a href="#interno">ancla</a> y <a href="javascript:alert(1)">malo</a></p>
                <p>Control \u0001 char, nota sin definición[^9]</p>
                <div data-type="math-block" formula="E = mc^2"></div>
                <p><span data-revision="2" class="revision-mark" style="background-color: rgba(239, 68, 68, 0.15); border-bottom: 2px solid #ef4444;">revisado</span></p>
                <pre><code>a\n\n\tb</code></pre>
                <p>[^huerfana]: definición que nadie cita</p>`,
            comments: [{ author: 'E', content: 'c', selectedText: 'comentado aquí' }]
        }])
        const text = doc.documentElement.textContent || ''
        expect(text).toContain('Texto suelto sin párrafo con negrita')
        expect(text).toContain('[Foto perdida]')
        expect(text).toContain('nota sin definición[^9]')
        expect(text).toContain('[^huerfana]: definición que nadie cita')
        expect(text).toContain('E = mc^2')
        expect(files['word/document.xml']).not.toContain('\u0001')
        const edge = all(doc, 'w:p').find(p => (p.textContent || '').includes('espacios al borde'))!
        expect(edge.textContent).toBe('Texto con espacios al borde')
        // Nested numbered lists under different bullets restart: each has its own definition
        const numIdOf = (t: string) => all(all(doc, 'w:p').find(p => p.textContent === t)!, 'w:numId')[0].getAttribute('w:val')
        expect(numIdOf('Anidada uno')).not.toBe(numIdOf('Anidada otra'))
        // Every table cell ends with a paragraph (Word refuses the file otherwise)
        for (const tc of all(doc, 'w:tc')) expect(tc.lastElementChild?.tagName).toBe('w:p')
        expect(all(doc, 'w:vMerge').length).toBe(2)
        // The comment range may cross the bold run inside the link and stays balanced
        expect(all(doc, 'w:commentRangeStart').length).toBe(1)
        expect(all(doc, 'w:commentRangeEnd').length).toBe(1)
        expect(all(doc, 'w:commentReference').length).toBe(1)
        // Only the safe link is a hyperlink
        const rels = files['word/_rels/document.xml.rels']
        expect(rels).toContain('https://example.com')
        expect(rels).not.toContain('javascript')
        // Revision tint is blended on white instead of becoming a saturated block
        expect(files['word/document.xml']).toContain('w:fill="FDE3E3"')
        const code = all(doc, 'w:p').filter(p => styleOf(p) === 'Code').map(p => p.textContent)
        expect(code).toEqual(['a', '', '    b'])
    })

    it('leaves the table of contents out when the text has no headings', async () => {
        const { doc, files } = await build([{ title: 'Uno', html: '<p>Solo texto</p>' }], { title: 'T', generateToc: true })
        expect(all(doc, 'w:fldChar').length).toBe(0)
        expect(all(doc, 'w:pageBreakBefore').length).toBe(0)
        expect(files['word/settings.xml']).not.toContain('updateFields')
        // …but document titles count as headings when they are included
        const titled = await build([{ title: 'Uno', html: '<p>Solo texto</p>' }], { title: 'T', generateToc: true, includeDocTitles: true })
        expect(all(titled.doc, 'w:hyperlink').length).toBe(1)
        expect(all(titled.doc, 'w:pageBreakBefore').length).toBe(1)
    })

    it('exports an empty project as a valid document', async () => {
        const { doc } = await build([{ title: '', html: '' }])
        expect(all(doc, 'w:p').length).toBe(1)
    })
})

// ───────────────────────────── Import of Word-authored structures ─────────────────────────────

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'

async function wordFile(body: string, extra: Record<string, string> = {}): Promise<Uint8Array> {
    const zip = new JSZip()
    zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>')
    zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    zip.file('word/document.xml', `<?xml version="1.0"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`)
    for (const [name, content] of Object.entries(extra)) zip.file(name, content)
    return zip.generateAsync({ type: 'uint8array' })
}

describe('docx import of files written in Word', () => {
    it('recognises localised and custom heading styles, and outline levels', async () => {
        const styles = `<?xml version="1.0"?><w:styles ${W}>
            <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
            <w:style w:type="paragraph" w:styleId="Ttulo1"><w:name w:val="Título 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/></w:rPr></w:style>
            <w:style w:type="paragraph" w:styleId="berschrift2"><w:name w:val="Überschrift 2"/></w:style>
            <w:style w:type="paragraph" w:styleId="Cap"><w:name w:val="Nombre de capítulo"/><w:pPr><w:outlineLvl w:val="0"/><w:jc w:val="center"/></w:pPr></w:style>
            <w:style w:type="paragraph" w:styleId="Derivado"><w:name w:val="Mi encabezado"/><w:basedOn w:val="Ttulo1"/></w:style>
            <w:style w:type="paragraph" w:styleId="Cita"><w:name w:val="Cita"/></w:style>
        </w:styles>`
        const para = (style: string, text: string, extra = '') => `<w:p><w:pPr><w:pStyle w:val="${style}"/>${extra}</w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>${text}</w:t></w:r></w:p>`
        const bytes = await wordFile(
            para('Ttulo1', 'Uno') + para('berschrift2', 'Dos') + para('Cap', 'Tres') + para('Derivado', 'Cuatro') +
            para('Normal', 'Cinco', '<w:outlineLvl w:val="2"/>') + para('Cita', 'Seis') + para('Heading3', 'Siete'),
            {
                'word/styles.xml': styles,
                'word/_rels/document.xml.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'
            })
        const { html } = await importDocx(bytes)
        // Headings are not double-bolded, the custom style keeps its centred alignment
        expect(html).toBe('<h1>Uno</h1><h2>Dos</h2><h1 style="text-align: center">Tres</h1><h1>Cuatro</h1><h3>Cinco</h3><blockquote><p><strong>Seis</strong></p></blockquote><h3>Siete</h3>')
    })

    it('accepts tracked changes: insertions kept, deletions and deleted paragraph marks dropped', async () => {
        const bytes = await wordFile(`
            <w:p><w:r><w:t xml:space="preserve">El gato </w:t></w:r>
                <w:del w:id="1" w:author="A"><w:r><w:delText>negro </w:delText></w:r></w:del>
                <w:ins w:id="2" w:author="A"><w:r><w:t xml:space="preserve">blanco </w:t></w:r></w:ins>
                <w:moveFrom w:id="3"><w:r><w:t>movido </w:t></w:r></w:moveFrom>
                <w:r><w:t>duerme</w:t></w:r></w:p>
            <w:p><w:pPr><w:rPr><w:del w:id="4" w:author="A"/></w:rPr></w:pPr><w:r><w:t xml:space="preserve">Unido </w:t></w:r></w:p>
            <w:p><w:r><w:t>al siguiente.</w:t></w:r></w:p>
            <w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>oculto</w:t></w:r></w:p>
            <w:p/><w:p><w:r><w:t xml:space="preserve">   </w:t></w:r></w:p>`)
        const { html } = await importDocx(bytes)
        expect(html).toBe('<p>El gato blanco duerme</p><p>Unido al siguiente.</p>')
    })

    it('reads field hyperlinks, page breaks, scene breaks, merged cells and drops the TOC', async () => {
        const fld = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`
        const bytes = await wordFile(`
            <w:p>${fld('begin')}<w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" </w:instrText></w:r>${fld('separate')}<w:r><w:t>Capítulo 1</w:t></w:r><w:r><w:tab/><w:t>3</w:t></w:r></w:p>
            <w:p><w:r><w:t>Capítulo 2</w:t></w:r>${fld('end')}</w:p>
            <w:p><w:r><w:t xml:space="preserve">Ver </w:t></w:r>${fld('begin')}<w:r><w:instrText> HYPERLINK "https://rayuela.example/x" </w:instrText></w:r>${fld('separate')}<w:r><w:rPr><w:u w:val="single"/><w:color w:val="0563C1"/></w:rPr><w:t>el sitio</w:t></w:r>${fld('end')}<w:r><w:t>.</w:t></w:r></w:p>
            <w:p><w:r><w:t>Antes</w:t></w:r><w:r><w:br w:type="page"/></w:r><w:r><w:t>Después</w:t></w:r></w:p>
            <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>* * *</w:t></w:r></w:p>
            <w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:tab/><w:t>Con sangría de tabulador</w:t></w:r></w:p>
            <w:tbl><w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr>
                <w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>alto</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc></w:tr>
                <w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc><w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`)
        const { html } = await importDocx(bytes)
        expect(html).toBe(
            '<p>Ver <a href="https://rayuela.example/x">el sitio</a>.</p>' +
            '<p>Antes</p><div data-page-break=""></div><p>Después</p><hr>' +
            '<div data-page-break=""></div><p>Con sangría de tabulador</p>' +
            '<table><tbody><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td rowspan="2"><p>alto</p></td><td><p>1</p></td></tr><tr><td><p>2</p></td></tr></tbody></table>')
    })

    it('reads endnotes and comments with their anchor text', async () => {
        const bytes = await wordFile(`
            <w:p><w:r><w:t xml:space="preserve">Una frase </w:t></w:r><w:commentRangeStart w:id="7"/><w:r><w:t>comentada</w:t></w:r><w:commentRangeEnd w:id="7"/><w:r><w:commentReference w:id="7"/></w:r><w:r><w:t xml:space="preserve"> con nota</w:t></w:r><w:r><w:endnoteReference w:id="2"/></w:r><w:r><w:t>.</w:t></w:r></w:p>`,
            {
                'word/comments.xml': `<?xml version="1.0"?><w:comments ${W}><w:comment w:id="7" w:author="Julio" w:date="2026-01-02T03:04:05Z"><w:p><w:r><w:annotationRef/></w:r><w:r><w:t>¿Seguro?</w:t></w:r></w:p></w:comment></w:comments>`,
                'word/endnotes.xml': `<?xml version="1.0"?><w:endnotes ${W}><w:endnote w:type="separator" w:id="0"><w:p><w:r><w:separator/></w:r></w:p></w:endnote><w:endnote w:id="2"><w:p><w:r><w:endnoteRef/></w:r><w:r><w:t xml:space="preserve"> Nota final.</w:t></w:r></w:p></w:endnote></w:endnotes>`
            })
        const result = await importDocx(bytes)
        expect(result.html).toBe('<p>Una frase comentada con nota[^1].</p><hr><p>[^1]: Nota final.</p>')
        expect(result.comments).toEqual([{ author: 'Julio', date: '2026-01-02T03:04:05Z', content: '¿Seguro?', selectedText: 'comentada' }])
    })
})

describe('chapter splitting', () => {
    it('splits on Heading 1 and falls back to "Capítulo N" paragraphs', () => {
        const byHeading = splitIntoChapters('<p>Dedicatoria</p><h1>Uno</h1><p>a</p><h1>Dos</h1><p>b</p>', 'Libro')
        expect(byHeading.map(c => c.title)).toEqual(['Libro', 'Uno', 'Dos'])

        const byText = splitIntoChapters('<p style="text-align: center">Capítulo 1</p><p>Era tarde.</p><p><strong>CAPÍTULO II: El regreso</strong></p><p>Volvió.</p><p>Prólogo de otra cosa, que sigue.</p>', 'Libro')
        expect(byText.map(c => c.title)).toEqual(['Capítulo 1', 'CAPÍTULO II: El regreso'])
        expect(byText[1].html).toContain('Prólogo de otra cosa')

        // Book title as the only Heading 1, chapters as Heading 2
        const byH2 = splitIntoChapters('<h1>Libro</h1><h2>Uno</h2><p>a</p><h2>Dos</h2><p>b</p>', 'Libro')
        expect(byH2.map(c => c.title)).toEqual(['Libro', 'Uno', 'Dos'])

        expect(splitIntoChapters('<h1>Solo</h1><p>a</p>', 'Libro')).toEqual([{ title: 'Libro', html: '<h1>Solo</h1><p>a</p>' }])
    })
})

describe('docx helpers', () => {
    it('detects the manuscript language and maps it to a proofing tag', () => {
        expect(detectLanguage('El hombre que estaba en la casa no había visto a los niños que jugaban con el perro en la calle, pero lo sabía.')).toBe('es')
        expect(detectLanguage('The man who was in the house had not seen the children playing with the dog in the street, but he knew it.')).toBe('en')
        expect(detectLanguage('Hola')).toBeUndefined()
        expect(toLanguageTag('es')).toBe('es-ES')
        expect(toLanguageTag('pt_br')).toBe('pt-BR')
    })

    it('normalises CSS colours and reads image headers', () => {
        expect(cssColorToHex('#abc')).toBe('AABBCC')
        expect(cssColorToHex('rgb(255, 0, 10)')).toBe('FF000A')
        expect(cssColorToHex('rgba(59, 130, 246, 0.15)')).toBe('E2ECFE')
        expect(cssColorToHex('var(--x)')).toBeUndefined()
        const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x02, 0x58, 0x03, 0, 0, 0, 0])
        expect(sniffImageType(jpeg)).toBe('jpg')
        expect(readImageSize(jpeg, 'jpg')).toEqual({ width: 600, height: 300 })
    })
})
