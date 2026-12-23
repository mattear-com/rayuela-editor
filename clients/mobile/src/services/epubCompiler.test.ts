import { describe, it, expect, beforeAll } from 'vitest'
import JSZip from 'jszip'
import type { BinderNode, Document, ProjectMetadata } from '../stores/editor'
import {
    buildEpub, buildBookCss, planEpubChapters, suggestEpubFilename, normalizeIsbn,
    EpubBuildError, type EpubBuildResult
} from './epubCompiler'
import { runEpubPreflight, canExportEpub } from './epubPreflight'

// 1×1 PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

function makeDoc(id: string, title: string, content: string, extra: Partial<Document> = {}): Document {
    return { id, title, content, synopsis: '', status: 'draft', wordCount: 0, createdAt: '', updatedAt: '', ...extra } as unknown as Document
}

function fixture() {
    const docs = new Map<string, Document>()
    const add = (d: Document) => docs.set(d.id, d)

    add(makeDoc('d-root', 'Manuscrito', ''))
    add(makeDoc('d-part', 'Primera parte', ''))
    add(makeDoc('d-1', 'El comienzo & el fin', [
        '<p style="color: rgb(0, 0, 0); font-family: Arial">Era una mañana <strong>fría</strong> — «¿quién <em>llama</em>?»&nbsp;dijo.[^1]</p>',
        '<p>Segundo párrafo con <a href="example.com/x?a=1&b=2">enlace</a> y <a href="rayuela://doc/9">interno</a>.<br>Salto.</p>',
        '<hr>',
        '<p>Tras la pausa <span data-foo="1" onclick="x()">texto</span> <font color="red">rojo</font>.</p>',
        `<p><img src="${PNG}" width="50%" data-id="7" colwidth="3"></p>`,
        '<p>***</p>',
        '<p style="text-align: right">A la derecha.[^nota]</p>',
        '<div data-page-break="" class="page-break-node"><div class="page-break-end"></div></div>',
        '<table><tbody><tr><td colspan="2" colwidth="120"><p>a</p></td></tr><tr><td>b</td><td>c</td></tr></tbody></table>',
        '<pre><code class="language-js">if (a < b && c) { x = "[^1]" }</code></pre>',
        '<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked><span></span></label><div><p>Hecho</p></div></li></ul>',
        '<script>alert(1)</script><iframe src="https://evil.example"></iframe>',
        '<!-- comentario -- con guiones -->',
        '<p>Control\u0001char y <unknown-tag attr@bad="1">desconocido</unknown-tag>.</p>',
        '<p>[^1]: Primera nota con <em>énfasis</em>.</p>',
        '<p>[^nota]: Segunda nota.</p>',
        '<p>[^huerfana]: Nadie me cita.</p>'
    ].join('')))
    add(makeDoc('d-2', 'Dos', '<h1>Título propio</h1><p>Texto del capítulo dos. [^x]</p><p></p><p></p><p>Más.</p>'))
    add(makeDoc('d-3', 'Tres', '<p>Capítulo tres.</p>'))
    add(makeDoc('d-empty', 'Vacío', '<p></p>'))
    add(makeDoc('d-excluded', 'Excluido', '<p>No debe salir.</p>', { includeInCompile: false } as Partial<Document>))
    add(makeDoc('d-trash', 'Basura', '<p>Eliminado.</p>'))

    const binder: BinderNode = {
        type: 'folder', id: 'root', name: 'Manuscrito', documentId: 'd-root',
        children: [
            {
                type: 'folder', id: 'part1', name: 'Primera parte', documentId: 'd-part',
                children: [
                    { type: 'document', id: 'n1', title: 'El comienzo & el fin', documentId: 'd-1' },
                    { type: 'document', id: 'n2', title: 'Dos', documentId: 'd-2' }
                ]
            },
            { type: 'document', id: 'd-3', title: 'Tres' }, // legacy leaf: node id is the document id
            { type: 'document', id: 'n-empty', title: 'Vacío', documentId: 'd-empty' },
            { type: 'document', id: 'n-ex', title: 'Excluido', documentId: 'd-excluded' },
            { type: 'image', id: 'img-node', name: 'foto', imageData: PNG },
            { type: 'folder', id: 'trash', name: 'Trash', children: [{ type: 'document', id: 'nt', documentId: 'd-trash' }] }
        ]
    }

    const metadata: ProjectMetadata = {
        title: 'La <novela> & yo', author: 'Ana "Pérez"', description: 'Una historia.', isbn: '978-3-16-148410-0',
        publisher: 'Ediciones Sur', publicationDate: '2026-03-01', genre: 'literary_fiction', coverImage: PNG,
        hideBranding: false, language: 'es', subtitle: 'Un subtítulo', dedication: 'A mi madre.\nY a mi padre.', copyright: ''
    }
    return { docs, binder, metadata }
}

const parseXml = (text: string, type: DOMParserSupportedType = 'application/xhtml+xml') => {
    const doc = new DOMParser().parseFromString(text, type)
    const error = doc.getElementsByTagName('parsererror')[0]
    if (error) throw new Error('Not well-formed: ' + error.textContent)
    return doc
}

describe('buildEpub', () => {
    let result: EpubBuildResult
    let zip: JSZip
    let files: Record<string, string>
    const modified = new Date('2026-12-23T10:11:12.345Z')

    beforeAll(async () => {
        const { docs, binder, metadata } = fixture()
        result = await buildEpub(binder, docs, { title: 'Manuscrito', metadata, modified, dropCaps: 'simple', textJustify: 'justify' })
        zip = await JSZip.loadAsync(result.bytes)
        files = {}
        for (const [name, entry] of Object.entries(zip.files)) {
            if (!entry.dir && !/\.(png|jpg|gif)$/.test(name)) files[name] = await entry.async('string')
        }
    })

    it('stores the mimetype first and uncompressed', () => {
        const bytes = result.bytes
        // local file header: signature, …, compression method at offset 8, name at offset 30
        expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04])
        expect(bytes[8] | (bytes[9] << 8)).toBe(0) // STORED
        expect(bytes[28] | (bytes[29] << 8)).toBe(0) // no extra field
        expect(new TextDecoder().decode(bytes.slice(30, 38))).toBe('mimetype')
        expect(new TextDecoder().decode(bytes.slice(38, 58))).toBe('application/epub+zip')
        expect(result.blob.type).toBe('application/epub+zip')
    })

    it('has a container that points at the package document', () => {
        const container = parseXml(files['META-INF/container.xml'], 'application/xml')
        const rootfile = container.getElementsByTagName('rootfile')[0]
        expect(rootfile.getAttribute('full-path')).toBe('OEBPS/package.opf')
        expect(rootfile.getAttribute('media-type')).toBe('application/oebps-package+xml')
        expect(files['OEBPS/package.opf']).toBeTruthy()
    })

    it('writes EPUB 3 metadata', () => {
        const opf = parseXml(files['OEBPS/package.opf'], 'application/xml')
        const pkg = opf.documentElement
        expect(pkg.getAttribute('version')).toBe('3.0')
        const text = (tag: string) => opf.getElementsByTagName(tag)[0]?.textContent
        const idEl = opf.getElementsByTagName('dc:identifier')[0]
        expect(idEl.getAttribute('id')).toBe(pkg.getAttribute('unique-identifier'))
        expect(text('dc:identifier')).toBe('urn:isbn:9783161484100')
        expect(text('dc:title')).toBe('La <novela> & yo')
        expect(text('dc:creator')).toBe('Ana "Pérez"')
        expect(text('dc:language')).toBe('es')
        expect(text('dc:publisher')).toBe('Ediciones Sur')
        expect(text('dc:date')).toBe('2026-03-01')
        expect(text('dc:description')).toBe('Una historia.')
        const metas = Array.from(opf.getElementsByTagName('meta'))
        expect(metas.find(m => m.getAttribute('property') === 'dcterms:modified')?.textContent).toBe('2026-12-23T10:11:12Z')
        expect(metas.find(m => m.getAttribute('name') === 'cover')?.getAttribute('content')).toBe('cover-image')
    })

    it('declares every file in the manifest, and every manifest item exists', () => {
        const opf = parseXml(files['OEBPS/package.opf'], 'application/xml')
        const items = Array.from(opf.getElementsByTagName('item'))
        const hrefs = items.map(i => 'OEBPS/' + i.getAttribute('href'))
        const ids = items.map(i => i.getAttribute('id'))
        expect(new Set(ids).size).toBe(ids.length)
        for (const href of hrefs) expect(zip.files[href], href).toBeTruthy()
        const packaged = Object.keys(zip.files).filter(n => !zip.files[n].dir && n.startsWith('OEBPS/') && n !== 'OEBPS/package.opf')
        expect(packaged.sort()).toEqual([...hrefs].sort())

        expect(items.filter(i => i.getAttribute('properties') === 'nav')).toHaveLength(1)
        const cover = items.find(i => i.getAttribute('properties') === 'cover-image')!
        expect(cover.getAttribute('media-type')).toBe('image/png')
        expect(cover.getAttribute('id')).toBe('cover-image')
        expect(items.find(i => i.getAttribute('href') === 'toc.ncx')?.getAttribute('media-type')).toBe('application/x-dtbncx+xml')
        expect(items.find(i => /img001\.png$/.test(i.getAttribute('href')!))?.getAttribute('media-type')).toBe('image/png')

        // spine only references manifest items
        const refs = Array.from(opf.getElementsByTagName('itemref')).map(r => r.getAttribute('idref'))
        for (const ref of refs) expect(ids).toContain(ref)
        expect(opf.getElementsByTagName('spine')[0].getAttribute('toc')).toBe('ncx')
    })

    it('orders the spine: cover, front matter, contents, chapters', () => {
        expect(result.spine.map(s => s.kind)).toEqual(['cover', 'title', 'copyright', 'dedication', 'toc', 'part', 'chapter', 'chapter', 'chapter'])
        expect(result.spine.filter(s => s.docId).map(s => s.docId)).toEqual(['d-1', 'd-2', 'd-3'])
    })

    it('produces well-formed XHTML for every content document', () => {
        const xhtmlFiles = Object.keys(files).filter(n => n.endsWith('.xhtml'))
        expect(xhtmlFiles.length).toBe(result.spine.length)
        for (const name of xhtmlFiles) {
            const doc = parseXml(files[name])
            expect(doc.documentElement.namespaceURI, name).toBe('http://www.w3.org/1999/xhtml')
            expect(doc.documentElement.getAttribute('xml:lang'), name).toBe('es')
            expect(doc.getElementsByTagName('title')[0].textContent, name).toBeTruthy()
            // ids are unique inside a file and fragment links resolve
            const ids = Array.from(doc.querySelectorAll('[id]')).map(e => e.getAttribute('id'))
            expect(new Set(ids).size, name).toBe(ids.length)
            for (const a of Array.from(doc.querySelectorAll('a[href^="#"]'))) {
                expect(ids, name).toContain(a.getAttribute('href')!.slice(1))
            }
            // every local reference points at a packaged file
            for (const el of Array.from(doc.querySelectorAll('img[src], link[href]'))) {
                const ref = el.getAttribute('src') || el.getAttribute('href')!
                const base = name.split('/').slice(0, -1)
                for (const part of ref.split('/')) part === '..' ? base.pop() : base.push(part)
                expect(zip.files[base.join('/')], `${name} → ${ref}`).toBeTruthy()
            }
        }
    })

    it('cleans editor markup out of the chapters', () => {
        const ch = files['OEBPS/text/ch002.xhtml']
        expect(ch).not.toMatch(/<script|<iframe|onclick|data-|colwidth|<font|unknown-tag|comentario|\u0001/)
        expect(ch).not.toMatch(/font-family|rgb\(0, 0, 0\)/)
        expect(ch).toContain('<br />')
        expect(ch).toContain('href="https://example.com/x?a=1&amp;b=2"')
        expect(ch).not.toContain('rayuela://')
        expect(ch).toContain('interno') // the text of a dropped link stays
        expect(ch).toContain('colspan="2"')
        expect(ch).toContain('if (a &lt; b &amp;&amp; c) { x = "[^1]" }')
        expect(ch).toContain('☑ Hecho')
        expect(ch).toContain('<h1 class="chapter-title">El comienzo &amp; el fin</h1>')

        const doc = parseXml(ch)
        expect(doc.querySelectorAll('hr.scene-break')).toHaveLength(2) // <hr> and "***"
        expect(doc.querySelectorAll('div.page-break')).toHaveLength(1)
        const img = doc.querySelector('div.image img')!
        expect(img.getAttribute('src')).toBe('../images/img001.png')
        expect(img.hasAttribute('alt')).toBe(true)
        expect(img.getAttribute('style')).toBe('width: 50%')
        expect(doc.querySelector('p[style="text-align: right"]')).toBeTruthy()
        // opening paragraph: no indent class + drop cap on the first letter
        const first = doc.querySelector('h1 + p')!
        expect(first.getAttribute('class')).toContain('first')
        expect(first.querySelector('span.dropcap')!.textContent).toBe('E')
        expect(first.textContent!.startsWith('Era una mañana')).toBe(true)
    })

    it('links footnotes both ways and keeps unreferenced notes', () => {
        const doc = parseXml(files['OEBPS/text/ch002.xhtml'])
        const refs = Array.from(doc.querySelectorAll('a.noteref'))
        expect(refs.map(a => a.getAttribute('href'))).toEqual(['#fn-1', '#fn-2'])
        expect(refs[0].getAttribute('epub:type')).toBe('noteref')
        const notes = Array.from(doc.querySelectorAll('section.footnotes li'))
        expect(notes.map(n => n.getAttribute('id'))).toEqual(['fn-1', 'fn-2', 'fn-3'])
        expect(notes[0].textContent).toContain('Primera nota con énfasis.')
        expect(notes[0].querySelector('a.fn-back')!.getAttribute('href')).toBe('#fnref-1')
        expect(notes[2].textContent).toContain('Nadie me cita.')
        expect(notes[2].querySelector('a')).toBeNull()
        expect(doc.querySelector('section.footnotes h2')!.textContent).toBe('Notas')

        const codes = result.warnings.map(w => `${w.code}:${w.detail}`)
        expect(codes).toContain('footnote-unused:huerfana')
        expect(codes).toContain('footnote-undefined:x')
    })

    it('uses a leading H1 as the chapter heading and collapses blank paragraphs', () => {
        const doc = parseXml(files['OEBPS/text/ch003.xhtml'])
        expect(doc.querySelectorAll('h1')).toHaveLength(1)
        expect(doc.querySelector('h1')!.textContent).toBe('Título propio')
        expect(doc.querySelectorAll('p.blank')).toHaveLength(1)
        expect(files['OEBPS/text/ch003.xhtml']).toContain('[^x]') // undefined reference is left as written
    })

    it('builds a nested table of contents in nav.xhtml and toc.ncx', () => {
        expect(result.toc).toEqual([
            {
                title: 'Primera parte', href: 'text/ch001.xhtml', children: [
                    { title: 'El comienzo & el fin', href: 'text/ch002.xhtml', children: [] },
                    { title: 'Dos', href: 'text/ch003.xhtml', children: [] }
                ]
            },
            { title: 'Tres', href: 'text/ch004.xhtml', children: [] }
        ])

        const nav = parseXml(files['OEBPS/nav.xhtml'])
        const tocNav = Array.from(nav.getElementsByTagName('nav')).find(n => n.getAttribute('epub:type') === 'toc')!
        expect(tocNav.querySelector('h1')!.textContent).toBe('Índice')
        const top = Array.from(tocNav.querySelectorAll(':scope > ol > li'))
        expect(top).toHaveLength(2)
        expect(Array.from(top[0].querySelectorAll('ol a')).map(a => a.getAttribute('href'))).toEqual(['text/ch002.xhtml', 'text/ch003.xhtml'])
        for (const a of Array.from(nav.querySelectorAll('a'))) {
            expect(zip.files['OEBPS/' + a.getAttribute('href')], a.getAttribute('href')!).toBeTruthy()
        }
        const landmarks = Array.from(nav.getElementsByTagName('nav')).find(n => n.getAttribute('epub:type') === 'landmarks')!
        expect(Array.from(landmarks.querySelectorAll('a')).map(a => a.getAttribute('epub:type'))).toEqual(['cover', 'toc', 'bodymatter'])

        const ncx = parseXml(files['OEBPS/toc.ncx'], 'application/xml')
        const points = Array.from(ncx.getElementsByTagName('navPoint'))
        expect(points.map(p => p.getAttribute('playOrder'))).toEqual(['1', '2', '3', '4'])
        expect(points[1].parentElement).toBe(points[0])
        expect(ncx.querySelector('meta[name="dtb:uid"]')!.getAttribute('content')).toBe('urn:isbn:9783161484100')
        expect(ncx.querySelector('meta[name="dtb:depth"]')!.getAttribute('content')).toBe('2')
    })

    it('adds cover and front matter pages from the metadata', () => {
        const cover = parseXml(files['OEBPS/text/cover.xhtml'])
        expect(cover.querySelector('img')!.getAttribute('src')).toBe('../images/cover.png')
        const title = parseXml(files['OEBPS/text/title.xhtml'])
        expect(title.querySelector('h1')!.textContent).toBe('La <novela> & yo')
        expect(title.querySelector('.book-author')!.textContent).toBe('Ana "Pérez"')
        expect(title.querySelector('.book-subtitle')!.textContent).toBe('Un subtítulo')
        const copyright = parseXml(files['OEBPS/text/copyright.xhtml'])
        expect(copyright.body.textContent).toContain('© 2026 Ana "Pérez"')
        expect(copyright.body.textContent).toContain('ISBN 9783161484100')
        const dedication = parseXml(files['OEBPS/text/dedication.xhtml'])
        expect(dedication.querySelectorAll('p')).toHaveLength(2)
    })

    it('leaves out trashed, excluded and empty documents', () => {
        const all = Object.values(files).join('\n')
        expect(all).not.toContain('Eliminado.')
        expect(all).not.toContain('No debe salir.')
        expect(result.spine.some(s => s.title === 'Vacío')).toBe(false)
    })

    it('exposes the same documents it packaged', () => {
        for (const item of result.spine) expect(files['OEBPS/' + item.href]).toBe(item.xhtml)
        expect(files['OEBPS/css/book.css']).toBe(result.css)
    })
})

describe('buildEpub variants', () => {
    it('works without metadata: no front matter, uuid identifier, stable between builds', async () => {
        const { docs, binder } = fixture()
        const a = await buildEpub(binder, docs, { title: 'Borrador' })
        const b = await buildEpub(binder, docs, { title: 'Borrador' })
        expect(a.spine.map(s => s.kind)).toEqual(['toc', 'part', 'chapter', 'chapter', 'chapter'])
        expect(a.identifier).toMatch(/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
        expect(b.identifier).toBe(a.identifier)
        expect(a.title).toBe('Borrador')
        expect(a.language).toBe('en')
        const zip = await JSZip.loadAsync(a.bytes)
        const opf = await zip.file('OEBPS/package.opf')!.async('string')
        expect(opf).not.toContain('cover-image')
        expect(opf).not.toContain('dc:creator')
        parseXml(opf, 'application/xml')
    })

    it('folder mode merges the documents of a folder into one chapter with scene breaks', async () => {
        const { docs, binder } = fixture()
        const result = await buildEpub(binder, docs, { title: 'x', chapterMode: 'folder', sectionOrnament: 'fleuron' })
        expect(result.toc.map(t => t.title)).toEqual(['Primera parte', 'Tres'])
        const first = result.spine.find(s => s.title === 'Primera parte')!
        expect(first.kind).toBe('chapter')
        const doc = parseXml(first.xhtml)
        expect(doc.body.textContent).toContain('Era una mañana')
        expect(doc.body.textContent).toContain('Texto del capítulo dos.')
        expect(doc.querySelectorAll('p.scene-break').length).toBeGreaterThanOrEqual(1)
        expect(doc.querySelector('p.scene-break')!.textContent).toBe('❧')
    })

    it('throws a typed error when there is nothing to publish', async () => {
        const docs = new Map<string, Document>([['a', makeDoc('a', 'A', '<p> </p>')]])
        const binder: BinderNode = { type: 'folder', id: 'r', name: 'R', children: [{ type: 'document', id: 'a', title: 'A' }] }
        await expect(buildEpub(binder, docs, { title: 'x' })).rejects.toBeInstanceOf(EpubBuildError)
    })

    it('reports images it could not embed', async () => {
        const docs = new Map<string, Document>([['a', makeDoc('a', 'A', '<p>Texto</p><p><img src="data:text/plain;base64,aGk="></p>')]])
        const binder: BinderNode = { type: 'folder', id: 'r', name: 'R', children: [{ type: 'document', id: 'a', title: 'A' }] }
        const result = await buildEpub(binder, docs, { title: 'x' })
        expect(result.warnings.map(w => w.code)).toContain('image-missing')
        expect(result.spine[0].xhtml).not.toContain('<img')
    })
})

describe('stylesheet', () => {
    it('uses relative units and no fixed text or page colours', () => {
        const css = buildBookCss({ dropCaps: 'block', textJustify: 'justify', paragraphIndent: 'small' })
        expect(css).not.toMatch(/\d(px|pt)\b(?<!1px)/)
        expect(css).not.toMatch(/(^|[;{\s])color\s*:/m)
        expect(css).not.toMatch(/#[0-9a-f]{3,6}\b/i)
        expect(css).not.toMatch(/background(-color)?\s*:\s*(white|#fff)/i)
        expect(css).toContain('text-indent: 1.5em')
        expect(css).toContain('hyphens: auto')
    })
})

describe('helpers', () => {
    it('plans chapters from the binder', () => {
        const { docs, binder } = fixture()
        const plan = planEpubChapters(binder, docs)
        expect(plan.emptyDocIds).toEqual(['d-empty'])
        expect(plan.excludedDocIds).toEqual(['d-excluded'])
        expect(plan.chapters.map(c => c.kind)).toEqual(['part', 'chapter'])
    })

    it('validates ISBNs', () => {
        expect(normalizeIsbn('978-3-16-148410-0')).toBe('9783161484100')
        expect(normalizeIsbn('0-306-40615-2')).toBe('0306406152')
        expect(normalizeIsbn('978-3-16-148410-1')).toBeNull()
        expect(normalizeIsbn('')).toBeNull()
    })

    it('suggests a readable file name', () => {
        expect(suggestEpubFilename({ title: 'El niño: ¿quién?', author: 'Ana Pérez' })).toBe('El niño ¿quién - Ana Pérez.epub')
        expect(suggestEpubFilename({ title: '', author: '' }, 'Manuscrito')).toBe('Manuscrito.epub')
        expect(suggestEpubFilename(undefined)).toBe('book.epub')
    })
})

describe('preflight', () => {
    it('flags missing metadata and structural problems', async () => {
        const { docs, binder } = fixture()
        const build = await buildEpub(binder, docs, { title: 'x' })
        const issues = runEpubPreflight({ folderNode: binder, documents: docs, metadata: { isbn: '123', publicationDate: 'mañana' }, build })
        const codes = issues.map(i => i.code)
        for (const code of ['title-missing', 'author-missing', 'language-missing', 'cover-missing', 'isbn-invalid', 'date-invalid',
            'chapters-empty', 'chapters-excluded', 'footnotes-undefined', 'footnotes-unused']) {
            expect(codes, code).toContain(code)
        }
        expect(issues.find(i => i.code === 'chapters-empty')!.docIds).toEqual(['d-empty'])
        expect(canExportEpub(issues)).toBe(true)
        // most severe first
        const order = issues.map(i => i.severity)
        expect(order.indexOf('info')).toBeGreaterThan(order.lastIndexOf('warning'))
    })

    it('is clean for a complete book and blocks an empty one', () => {
        const { docs, binder, metadata } = fixture()
        docs.delete('d-empty')
        docs.get('d-excluded')!.includeInCompile = true
        const ok = runEpubPreflight({ folderNode: binder, documents: docs, metadata, coverSize: { width: 1600, height: 2560 } })
        expect(ok).toEqual([])
        const small = runEpubPreflight({ folderNode: binder, documents: docs, metadata, coverSize: { width: 400, height: 600 } })
        expect(small.map(i => i.code)).toEqual(['cover-small'])

        const empty: BinderNode = { type: 'folder', id: 'e', name: 'E', children: [] }
        const blocked = runEpubPreflight({ folderNode: empty, documents: docs, metadata })
        expect(blocked[0].code).toBe('no-content')
        expect(canExportEpub(blocked)).toBe(false)
    })

    it('warns about heavy images', async () => {
        const { docs, binder, metadata } = fixture()
        const build = await buildEpub(binder, docs, { title: 'x', metadata })
        build.resources[0].data = new Uint8Array(3 * 1024 * 1024)
        const issues = runEpubPreflight({ folderNode: binder, documents: docs, metadata, build })
        expect(issues.find(i => i.code === 'images-heavy')).toMatchObject({ count: 1, detail: '3.0' })
    })
})
