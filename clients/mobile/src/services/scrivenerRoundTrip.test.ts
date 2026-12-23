/**
 * Round trip Scrivener → Rayuela → Scrivener against real Scrivener 3 projects.
 * The sample packages live in the repository root; tests are skipped when they are absent.
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import JSZip from 'jszip'
import { parseScrivenerZip } from './scrivenerImporter'
import { exportToScrivenerZip } from './scrivenerExporter'
import { htmlToRTF } from './htmlToRtf'
import { parseRTF } from './rtfParser'
import type { BinderNode, Document, Project } from '../stores/editor'

const ROOT = resolve(__dirname, '../../../..')
const sample = (name: string) => resolve(ROOT, `${name}.scriv.zip`)
/** The interactive tutorial that ships inside Scrivener 3: used when the app is installed */
const TUTORIAL = '/Applications/Scrivener.app/Contents/Resources/Tutorial.scriv'
const SAMPLES = ['Quarto', 'TufteBook', 'Old_House_Woods', 'ray_test'].filter(n => existsSync(sample(n)))
if (existsSync(TUTORIAL)) SAMPLES.push('Tutorial')
const REAL = ['Quarto', 'TufteBook', 'Tutorial'].filter(n => SAMPLES.includes(n))

let tutorialZip: Promise<Uint8Array> | null = null
function zipTutorial(): Promise<Uint8Array> {
    if (!tutorialZip) {
        const zip = new JSZip()
        const walk = (dir: string, rel: string) => {
            for (const name of readdirSync(dir)) {
                const full = join(dir, name)
                if (statSync(full).isDirectory()) walk(full, `${rel}/${name}`)
                else zip.file(`${rel}/${name}`, readFileSync(full))
            }
        }
        walk(TUTORIAL, 'Tutorial.scriv')
        tutorialZip = zip.generateAsync({ type: 'uint8array', compression: 'STORE' })
    }
    return tutorialZip
}

async function load(name: string) {
    const bytes = name === 'Tutorial' ? await zipTutorial() : new Uint8Array(readFileSync(sample(name)))
    const result = await parseScrivenerZip(bytes, `${name}.scriv.zip`)
    return { bytes, project: result.project, docs: new Map(result.documents.map(d => [d.id, d])) }
}

async function exportZip(project: Project, docs: Map<string, Document>) {
    const { blob, filename } = await exportToScrivenerZip(project, docs)
    // jsdom's Blob has no arrayBuffer()
    const bytes = await new Promise<Uint8Array>((ok, fail) => {
        const reader = new FileReader()
        reader.onload = () => ok(new Uint8Array(reader.result as ArrayBuffer))
        reader.onerror = () => fail(reader.error)
        reader.readAsArrayBuffer(blob)
    })
    return { bytes, filename, zip: await JSZip.loadAsync(bytes) }
}

async function fileMap(zip: JSZip): Promise<Map<string, string>> {
    const map = new Map<string, string>()
    for (const [path, entry] of Object.entries(zip.files)) {
        if (entry.dir || path.includes('__MACOSX') || /(^|\/)\._/.test(path) || path.endsWith('.DS_Store')) continue
        map.set(path, await entry.async('base64'))
    }
    return map
}

const shape = (node: BinderNode, docs: Map<string, Document>): unknown => {
    const doc = docs.get(node.documentId || node.id)
    return [doc?.scrivenerMeta?.uuid, node.name || node.title, (node.children || []).map(c => shape(c, docs))]
}

const findNode = (node: BinderNode, test: (n: BinderNode) => boolean): BinderNode | null => {
    if (test(node)) return node
    for (const c of node.children || []) {
        const found = findNode(c, test)
        if (found) return found
    }
    return null
}

describe.skipIf(SAMPLES.length === 0)('Scrivener round trip', () => {
    it.each(SAMPLES)('%s: an untouched project is exported byte for byte', async (name) => {
        const { bytes, project, docs } = await load(name)
        const original = await fileMap(await JSZip.loadAsync(bytes))
        const exported = await fileMap((await exportZip(project, docs)).zip)

        expect([...exported.keys()].sort()).toEqual([...original.keys()].sort())
        for (const [path, data] of original) {
            expect(exported.get(path) === data, `${path} changed`).toBe(true)
        }
    }, 120000)

    it.each(SAMPLES)('%s: every binder item is imported with its UUID', async (name) => {
        const { bytes, docs } = await load(name)
        const zip = await JSZip.loadAsync(bytes)
        const scrivxPath = Object.keys(zip.files)
            .filter(p => /\.scrivx$/i.test(p) && !p.includes('__MACOSX') && !/(^|\/)\._/.test(p))
            .sort((a, b) => a.split('/').length - b.split('/').length)[0]
        const xml = await zip.file(scrivxPath)!.async('string')
        const binder = xml.slice(xml.indexOf('<Binder>'), xml.indexOf('</Binder>'))
        const uuids = [...binder.matchAll(/<BinderItem [^>]*?(?:UUID|ID)="([^"]+)"/g)].map(m => m[1])
        const imported = new Set([...docs.values()].map(d => d.scrivenerMeta?.uuid))
        expect(uuids.length).toBeGreaterThan(0)
        expect(uuids.filter(u => !imported.has(u))).toEqual([])
        expect(docs.size).toBe(uuids.length)
    }, 120000)

    it.each(REAL)('%s: pictures embedded in the text are imported', async (name) => {
        const { bytes, docs } = await load(name)
        const zip = await JSZip.loadAsync(bytes)
        let checked = 0
        for (const doc of docs.values()) {
            const path = Object.keys(zip.files).find(p => p.endsWith(`Files/Data/${doc.scrivenerMeta!.uuid}/content.rtf`) && !p.includes('__MACOSX'))
            if (!path) continue
            const rtf = await zip.file(path)!.async('string')
            const embedded = (rtf.match(/\\(png|jpeg)blip/g) || []).length
            if (embedded === 0) continue
            checked++
            const images = (doc.content.match(/<img [^>]*src="data:image/g) || []).length
            expect(images, `pictures of "${doc.title}"`).toBeGreaterThanOrEqual(embedded)
        }
        if (name === 'Quarto') expect(checked).toBeGreaterThan(0)
    }, 120000)

    it.each(REAL)('%s: editing one document rewrites only that document', async (name) => {
        const { bytes, project, docs } = await load(name)
        const original = await fileMap(await JSZip.loadAsync(bytes))

        const target = [...docs.values()].find(d =>
            d.scrivenerMeta?.itemType === 'Text' && d.content.length > 400 && !(d.comments?.length))!
        const uuid = target.scrivenerMeta!.uuid!
        const edited = new Map(docs)
        edited.set(target.id, {
            ...target,
            content: target.content + '<h2>Capítulo añadido</h2><p>Un párrafo <strong>nuevo</strong> escrito en Rayuela — “ñandú”.</p><ul><li><p>uno</p></li><li><p>dos</p></li></ul><p>Fin.</p>',
            synopsis: 'Sinopsis nueva',
        })

        const out = await exportZip(project, edited)
        const exported = await fileMap(out.zip)
        const changed = [...new Set([...original.keys(), ...exported.keys()])]
            .filter(p => original.get(p) !== exported.get(p))
        for (const path of changed) {
            const ok = path.includes(`/Files/Data/${uuid}/`) || /\.scrivx$/.test(path) || path.endsWith('Files/search.indexes')
            expect(ok, `unexpected change in ${path}`).toBe(true)
        }
        expect(changed.some(p => p.endsWith(`${uuid}/content.rtf`))).toBe(true)
        expect(changed.some(p => p.endsWith(`${uuid}/synopsis.txt`))).toBe(true)

        // Scrivener's side: same binder, same UUIDs, only this item touched
        const again = await parseScrivenerZip(out.bytes, out.filename)
        const againDocs = new Map(again.documents.map(d => [d.id, d]))
        expect(shape(again.project.binder, againDocs)).toEqual(shape(project.binder, docs))
        const byUuid = new Map(again.documents.map(d => [d.scrivenerMeta!.uuid!, d]))
        for (const doc of docs.values()) {
            const back = byUuid.get(doc.scrivenerMeta!.uuid!)!
            if (doc.id === target.id) {
                expect(back.content).toContain('Capítulo añadido')
                expect(back.content).toContain('<strong>nuevo</strong>')
                expect(back.content).toContain('“ñandú”')
                expect(back.content).toMatch(/<ul>[\s\S]*uno[\s\S]*dos[\s\S]*<\/ul>/)
                expect(back.synopsis).toBe('Sinopsis nueva')
            } else {
                expect(back.content === doc.content, `content of "${doc.title}" changed`).toBe(true)
                expect(back.synopsis).toBe(doc.synopsis)
                expect(back.notes).toBe(doc.notes)
            }
            expect(back.status).toBe(doc.status)
            expect(back.labels).toEqual(doc.labels)
            expect(back.customMetadata).toEqual(doc.customMetadata)
            expect(back.createdAt).toBe(doc.createdAt)
        }
    }, 120000)

    it.each(REAL)('%s: metadata, binder and comment changes reach Scrivener', async (name) => {
        const { bytes, project, docs } = await load(name)
        const edited = new Map(docs)
        const texts = [...docs.values()].filter(d => d.scrivenerMeta?.itemType === 'Text')
        const [a, b] = texts
        edited.set(a.id, { ...a, status: 'Done', keywords: ['mar', 'niebla'], includeInCompile: !(a.includeInCompile !== false) })
        const withComment = [...docs.values()].find(d => d.comments?.length)
        if (withComment) edited.set(withComment.id, { ...withComment, comments: [] })

        // Rename a, delete b, add a new document at the end of the first folder
        const binder: BinderNode = JSON.parse(JSON.stringify(project.binder))
        const nodeA = findNode(binder, n => (n.documentId || n.id) === a.id)!
        if (nodeA.type === 'folder') nodeA.name = 'Renombrado'
        else nodeA.title = 'Renombrado'
        const dropB = (node: BinderNode) => {
            node.children = (node.children || []).filter(c => (c.documentId || c.id) !== b.id)
            node.children.forEach(dropB)
        }
        dropB(binder)
        const collectIds = (node: BinderNode, out: string[] = []): string[] => {
            out.push(node.documentId || node.id)
            ;(node.children || []).forEach(c => collectIds(c, out))
            return out
        }
        const removedB = new Set(collectIds(findNode(project.binder, n => (n.documentId || n.id) === b.id)!))
        const folder = findNode(binder, n => n.type === 'folder' && n.id !== 'root' && (n.name || '') !== 'Trash')!
        const newId = '11111111-2222-4333-8444-555555555555'
        folder.children = [...(folder.children || []), { type: 'document', id: newId, title: 'Escena nueva' }]
        const now = new Date().toISOString()
        edited.set(newId, {
            id: newId, title: 'Escena nueva', content: '<p>Texto de la escena nueva.</p>', synopsis: 'Nace en Rayuela',
            notes: 'Nota en texto plano', wordCount: 5, charCount: 26, createdAt: now, updatedAt: now,
        } as Document)

        const out = await exportZip({ ...project, binder }, edited)
        const again = await parseScrivenerZip(out.bytes, out.filename)
        const byUuid = new Map(again.documents.map(d => [d.scrivenerMeta!.uuid!, d]))

        const backA = byUuid.get(a.scrivenerMeta!.uuid!)!
        expect(backA.title).toBe('Renombrado')
        expect(backA.status).toBe('Done')
        expect(backA.keywords).toEqual(['mar', 'niebla'])
        expect(backA.content).toBe(a.content)

        for (const doc of docs.values()) {
            expect(byUuid.has(doc.scrivenerMeta!.uuid!)).toBe(!removedB.has(doc.id))
        }
        const scrivx = Object.keys(out.zip.files).find(p => /\.scrivx$/.test(p) && !p.includes('Files/'))!
        const base = scrivx.slice(0, scrivx.lastIndexOf('/') + 1)
        expect(Object.keys(out.zip.files).some(p => p.startsWith(`${base}Files/Data/${b.scrivenerMeta!.uuid}/`))).toBe(false)

        const added = byUuid.get(newId.toUpperCase())!
        expect(added.title).toBe('Escena nueva')
        expect(added.content).toContain('Texto de la escena nueva.')
        expect(added.synopsis).toBe('Nace en Rayuela')
        expect(added.notes).toContain('Nota en texto plano')
        expect(again.documents.length).toBe(docs.size - removedB.size + 1)

        if (withComment) {
            const back = byUuid.get(withComment.scrivenerMeta!.uuid!)!
            expect(back.comments).toBeUndefined()
            const rtf = await out.zip.file(`${base}Files/Data/${withComment.scrivenerMeta!.uuid}/content.rtf`)!.async('string')
            expect(rtf).not.toContain('scrivcmt://')
            // The text itself is still Scrivener's own RTF
            expect(rtf).toContain('\\cocoartf')
        }

        // The project file is still well-formed and keeps what Rayuela does not model
        const xml = await out.zip.file(scrivx)!.async('string')
        const parsed = new DOMParser().parseFromString(xml, 'application/xml')
        expect(parsed.querySelector('parsererror')).toBeNull()
        const before = new DOMParser().parseFromString(
            await (await JSZip.loadAsync(bytes)).file(scrivx)!.async('string'), 'application/xml')
        for (const tag of ['Collections', 'SectionTypes', 'LabelSettings', 'StatusSettings', 'CustomMetaDataSettings',
            'ProjectBookmarks', 'ProjectTargets', 'PrintSettings']) {
            if (before.getElementsByTagName(tag).length === 0) continue
            expect(parsed.getElementsByTagName(tag).length, tag).toBeGreaterThan(0)
        }
    }, 120000)
})

describe.skipIf(!existsSync(TUTORIAL))('Scrivener tutorial: inline notes', () => {
    it('inline footnotes and annotations become notes and go back unchanged', async () => {
        const { project, docs } = await load('Tutorial')
        const doc = [...docs.values()].find(d => d.title === 'Inline Notes')!
        expect(doc.content).not.toContain('Scrv_')
        expect(doc.content).toMatch(/footnote after it\.\[\^1\]/)
        expect(doc.content).toContain('<p>[^1]: This is a footnote.')
        expect(doc.content).toMatch(/<span style="color: #9e0b03">⟦And this is an annotation\./)

        // Edit the document in Rayuela: the notes must reach Scrivener in its own notation
        const edited = new Map(docs)
        edited.set(doc.id, { ...doc, content: '<p>Nuevo párrafo.</p>' + doc.content })
        const out = await exportZip(project, edited)
        const path = Object.keys(out.zip.files).find(p => p.endsWith(`Files/Data/${doc.scrivenerMeta!.uuid}/content.rtf`))!
        const rtf = await out.zip.file(path)!.async('string')
        expect(rtf).toContain('\\{\\\\Scrv_fn= This is a footnote.')
        expect(rtf).toContain('\\\\end_Scrv_fn\\}')
        expect(rtf).toContain('\\{\\\\Scrv_annot \\\\color=\\{\\\\R=0.619608\\\\G=0.043137\\\\B=0.011765\\} \\\\text=And this is an annotation.')
        expect(rtf).not.toContain('[^1]')

        // And importing that export gives the same text again
        const back = await parseScrivenerZip(out.bytes, out.filename)
        const again = back.documents.find(d => d.title === 'Inline Notes')!
        expect(again.content).toBe('<p>Nuevo párrafo.</p>' + doc.content)
    }, 120000)
})

describe.skipIf(!existsSync(TUTORIAL))('Scrivener tutorial: snapshots', () => {
    it('snapshots are imported into the version history', async () => {
        const result = await parseScrivenerZip(await zipTutorial(), 'Tutorial.scriv.zip')
        expect(result.snapshots?.length).toBe(1)
        const snapshot = result.snapshots![0]
        expect(snapshot.label).toBe('Sample Snapshot')
        expect(snapshot.createdAt).toBe('2006-08-23T18:33:44.000Z')
        expect(snapshot.content.length).toBeGreaterThan(100)
        const owner = result.documents.find(d => d.id === snapshot.documentId)!
        expect(owner.scrivenerMeta?.uuid).toBe('B478BFC5-CE63-4B7C-86FB-9739CFC58710')
    }, 120000)
})

describe('Rayuela project → Scrivener', () => {
    it('exports a native project that imports back identically', async () => {
        const now = new Date().toISOString()
        const mk = (id: string, title: string, content: string, extra: Partial<Document> = {}): Document =>
            ({ id, title, content, wordCount: 0, charCount: 0, createdAt: now, updatedAt: now, ...extra } as Document)
        const docs = new Map<string, Document>([
            ['d-man', mk('d-man', 'Manuscript', '')],
            ['d-c1', mk('d-c1', 'Capítulo 1', '<h1>Uno</h1><p>Había una vez — “algo”.</p>', {
                synopsis: 'Empieza', status: 'First Draft', keywords: ['inicio'], cardColor: '#ef4444',
                comments: [{ id: 'AAAAAAAA-0000-4000-8000-000000000001', author: 'Ana', content: 'Revisar', selectedText: 'una vez', isFootnote: false }],
            })],
            ['d-c2', mk('d-c2', 'Capítulo 2', '<p>Dos.</p><ol><li><p>a</p></li><li><p>b</p></li></ol>', { includeInCompile: false })],
            ['d-res', mk('d-res', 'Research', '')],
            ['d-tr', mk('d-tr', 'Trash', '')],
        ])
        const project = {
            id: 'p1', name: 'Mi Novela: “borrador”', projectNotes: '',
            binder: {
                type: 'folder', id: 'root', name: 'Root', children: [
                    { type: 'folder', id: 'f-man', name: 'Manuscript', documentId: 'd-man', children: [
                        { type: 'document', id: 'd-c1', title: 'Capítulo 1' },
                        { type: 'document', id: 'd-c2', title: 'Capítulo 2' },
                    ] },
                    { type: 'folder', id: 'f-res', name: 'Research', documentId: 'd-res', children: [] },
                    { type: 'folder', id: 'f-tr', name: 'Trash', documentId: 'd-tr', children: [] },
                ],
            },
            metadata: { title: 'Mi Novela' }, createdAt: now, updatedAt: now,
        } as unknown as Project

        const first = await exportZip(project, docs)
        expect(first.filename).toBe('Mi Novela “borrador”.scriv.zip')
        const xml = await first.zip.file('Mi Novela “borrador”.scrivx')!.async('string')
        expect(xml.match(/Type="DraftFolder"/g)?.length).toBe(1)
        expect(xml.match(/Type="ResearchFolder"/g)?.length).toBe(1)
        expect(xml.match(/Type="TrashFolder"/g)?.length).toBe(1)
        expect(xml).toMatch(/Created="\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \+0000"/)
        expect(await first.zip.file('Files/version.txt')!.async('string')).toBe('23')

        // Same items on every export
        const second = await exportZip(project, docs)
        const uuids = (text: string) => [...text.matchAll(/<BinderItem UUID="([^"]+)"/g)].map(m => m[1])
        expect(uuids(await second.zip.file('Mi Novela “borrador”.scrivx')!.async('string'))).toEqual(uuids(xml))

        const back = await parseScrivenerZip(first.bytes, first.filename)
        expect(back.project.binder.children!.map(c => c.name)).toEqual(['Manuscript', 'Research', 'Trash'])
        const byTitle = new Map(back.documents.map(d => [d.title, d]))
        const c1 = byTitle.get('Capítulo 1')!
        expect(c1.content).toContain('<h1>Uno</h1>')
        expect(c1.content).toContain('Había una vez — “algo”.')
        expect(c1.content).not.toContain('scrivcmt')
        expect(c1.synopsis).toBe('Empieza')
        expect(c1.status).toBe('First Draft')
        expect(c1.keywords).toEqual(['inicio'])
        expect(c1.cardColor).toBe('#ef4444')
        expect(c1.comments).toEqual([expect.objectContaining({ content: 'Revisar', selectedText: 'una vez', author: 'Ana', isFootnote: false })])
        const c2 = byTitle.get('Capítulo 2')!
        expect(c2.includeInCompile).toBe(false)
        expect(c2.content).toMatch(/<ol>[\s\S]*a[\s\S]*b[\s\S]*<\/ol>/)
    })
})

describe('HTML ⇄ RTF', () => {
    const cases: Array<[string, string]> = [
        ['paragraphs', '<p>Uno</p><p>Dos</p>'],
        ['inline', '<p>a <strong>b</strong> <em>c</em> <u>d</u> <s>e</s> x<sup>2</sup> H<sub>2</sub>O</p>'],
        ['headings', '<h1>A</h1><h2>B</h2><h3>C</h3><p>fin</p>'],
        ['unicode', '<p>ñandú — “comillas” … 日本語 😀 &lt;tag&gt; &amp; {llaves} \\barra</p>'],
        ['link', '<p><a href="https://example.com/a?b=1&amp;c=2">enlace</a> y <a href="scrivlnk://AAAAAAAA-0000-4000-8000-000000000001">interno</a></p>'],
        ['nested list', '<ul><li><p>Uno</p><ul><li><p>Uno.a</p></li></ul></li><li><p>Dos</p></li></ul>'],
        ['ordered list', '<ol><li><p>Primero</p></li><li><p>Segundo</p></li></ol>'],
        ['blockquote', '<blockquote><p>Cita</p></blockquote><p>fin</p>'],
        ['table', '<table><tbody><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></tbody></table><p>después</p>'],
        ['soft break', '<p>Línea<br>suave</p>'],
        ['image', '<p>antes</p><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="><p>después</p>'],
        ['alignment', '<p style="text-align: center">centro</p><p style="text-align: right">derecha</p>'],
    ]
    const norm = (html: string) => {
        const div = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').body.firstElementChild!
        div.querySelectorAll('*').forEach(el => {
            for (const attr of Array.from(el.attributes)) {
                if (!['href', 'style', 'src'].includes(attr.name)) el.removeAttribute(attr.name)
                else if (attr.name === 'style') el.setAttribute('style', attr.value.replace(/\s+/g, '').replace(/;$/, ''))
            }
        })
        return div.innerHTML.replace(/>\s+</g, '><').replace(/<tbody>|<\/tbody>/g, '').trim()
    }
    it.each(cases)('%s survives a round trip', async (_name, html) => {
        const back = await parseRTF(htmlToRTF(html))
        expect(norm(back)).toBe(norm(html))
        // and a second pass is stable
        expect(norm(await parseRTF(htmlToRTF(back)))).toBe(norm(back))
    })
})
