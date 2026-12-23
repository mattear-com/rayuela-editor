/**
 * Working one day in Scrivener and the next in Rayuela, on the same .scriv folder.
 * The Tauri file-system plugin is replaced by Node's, so the real code runs against a real folder.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import JSZip from 'jszip'

vi.mock('@tauri-apps/plugin-fs', () => ({
    readDir: async (dir: string) => readdirSync(dir).map(name => {
        const dirent = statSync(join(dir, name))
        return { name, isDirectory: dirent.isDirectory(), isFile: dirent.isFile(), isSymlink: false }
    }),
    readFile: async (path: string) => {
        const hook = (globalThis as { __whileReading?: () => void }).__whileReading
        if (hook && path.endsWith('content.rtf')) {
            delete (globalThis as { __whileReading?: () => void }).__whileReading
            hook()
        }
        return new Uint8Array(readFileSync(path))
    },
    writeFile: async (path: string, data: Uint8Array) => writeFileSync(path, data),
    exists: async (path: string) => existsSync(path),
    mkdir: async (path: string, options?: { recursive?: boolean }) => { mkdirSync(path, { recursive: options?.recursive }) },
    remove: async (path: string) => rmSync(path, { force: true, recursive: true }),
}))

import { importScrivenerFromDisk, syncScrivenerFolder, ScrivenerFolderProblem } from './scrivenerFolder'
import { useEditorStore, type BinderNode, type Document } from '../stores/editor'
import { useCommentsStore } from '../stores/comments'

if (!Blob.prototype.arrayBuffer) {
    Blob.prototype.arrayBuffer = function (this: Blob) {
        return new Promise<ArrayBuffer>((ok, fail) => {
            const reader = new FileReader()
            reader.onload = () => ok(reader.result as ArrayBuffer)
            reader.onerror = () => fail(reader.error)
            reader.readAsArrayBuffer(this)
        })
    }
}
// jsdom's Response cannot read a jsdom Blob
vi.stubGlobal('Response', class { constructor(private body: Blob) {} arrayBuffer() { return this.body.arrayBuffer() } })

const SAMPLE = resolve(__dirname, '../../../../Quarto.scriv.zip')

/** Unpack the sample as a .scriv folder, the way it sits on a writer's disk */
async function freshFolder(): Promise<string> {
    const folder = join(mkdtempSync(join(tmpdir(), 'rayuela-scriv-')), 'Novela.scriv')
    const zip = await JSZip.loadAsync(readFileSync(SAMPLE))
    for (const [path, entry] of Object.entries(zip.files)) {
        if (entry.dir || path.includes('__MACOSX') || path.endsWith('.DS_Store')) continue
        const full = join(folder, path.split('/').slice(1).join('/'))
        mkdirSync(dirname(full), { recursive: true })
        writeFileSync(full, await entry.async('uint8array'))
    }
    return folder
}

const snapshot = (folder: string): Map<string, string> => {
    const files = new Map<string, string>()
    const walk = (dir: string, rel: string) => {
        for (const name of readdirSync(dir)) {
            const full = join(dir, name)
            if (statSync(full).isDirectory()) walk(full, rel ? `${rel}/${name}` : name)
            else files.set(rel ? `${rel}/${name}` : name, readFileSync(full).toString('base64'))
        }
    }
    walk(folder, '')
    return files
}
const changedFiles = (before: Map<string, string>, after: Map<string, string>): string[] =>
    [...new Set([...before.keys(), ...after.keys()])].filter(p => before.get(p) !== after.get(p)).sort()

const docs = () => useEditorStore.getState().documents
const byTitle = (title: string): Document => [...docs().values()].find(d => d.title === title)!
const edit = (title: string, patch: Partial<Document>) => {
    const doc = byTitle(title)
    useEditorStore.setState({ documents: new Map(docs()).set(doc.id, { ...doc, ...patch }) })
}
const project = () => useEditorStore.getState().projects[0]
const rtfPath = (folder: string, title: string) => join(folder, 'Files/Data', byTitle(title).scrivenerMeta!.uuid!, 'content.rtf')

/** What a Scrivener save does: rewrite a document and stamp the project file */
function scrivenerEdits(folder: string, title: string, from: string, to: string) {
    const path = rtfPath(folder, title)
    const rtf = readFileSync(path, 'latin1')
    expect(rtf).toContain(from)
    writeFileSync(path, rtf.replace(from, to), 'latin1')
    stampProjectFile(folder)
}
function stampProjectFile(folder: string, change: (xml: string) => string = x => x) {
    const scrivx = join(folder, readdirSync(folder).find(n => n.endsWith('.scrivx'))!)
    const xml = change(readFileSync(scrivx, 'utf8'))
    writeFileSync(scrivx, xml.replace(/ModID="[^"]*"/, `ModID="${crypto.randomUUID().toUpperCase()}"`))
}

async function open(folder: string) {
    const result = await importScrivenerFromDisk(folder)
    useCommentsStore.setState({ comments: new Map() })
    useEditorStore.getState().importProjectData(result.project, result.documents)
    return project().id
}

describe.skipIf(!existsSync(SAMPLE))('Scrivener folder sync', () => {
    let folder: string
    let id: string
    beforeEach(async () => {
        folder = await freshFolder()
        id = await open(folder)
    }, 120000)

    it('opening and syncing without changes writes nothing', async () => {
        const before = snapshot(folder)
        expect(project().scrivener?.folderPath).toBe(folder)
        const outcome = await syncScrivenerFolder(id)
        expect(outcome).toMatchObject({ status: 'synced', written: 0, removed: 0 })
        expect(changedFiles(before, snapshot(folder))).toEqual([])
    }, 120000)

    it('a change made in Rayuela reaches the folder, and only that', async () => {
        const before = snapshot(folder)
        edit('Introduction', { content: '<p>Escrito en Rayuela.</p>' + byTitle('Introduction').content })
        const uuid = byTitle('Introduction').scrivenerMeta!.uuid!
        const outcome = await syncScrivenerFolder(id)
        expect(outcome.status).toBe('synced')
        const changed = changedFiles(before, snapshot(folder)).filter(p => !p.endsWith('.rayuela-backup.zip'))
        expect(changed.filter(p => p.startsWith('Files/Data/'))).toEqual(
            [`Files/Data/${uuid}/content.rtf`, `Files/Data/${uuid}/content.styles`].filter(p => changed.includes(p)))
        expect(changed).toContain(`Files/Data/${uuid}/content.rtf`)
        expect(readFileSync(rtfPath(folder, 'Introduction'), 'latin1')).toContain('Escrito en Rayuela.')
        expect(existsSync(`${folder}.rayuela-backup.zip`)).toBe(true)

        // Nothing left to do afterwards
        const again = snapshot(folder)
        expect(await syncScrivenerFolder(id)).toMatchObject({ status: 'synced', written: 0 })
        expect(changedFiles(again, snapshot(folder))).toEqual([])
    }, 120000)

    it('a change made in Scrivener is read back without touching the folder', async () => {
        const current = byTitle('Introduction').id
        useEditorStore.setState({ currentDocumentId: current })
        scrivenerEdits(folder, 'Abstract', 'sample project', 'ESCRITO-EN-SCRIVENER')
        const before = snapshot(folder)

        const outcome = await syncScrivenerFolder(id)
        expect(outcome).toMatchObject({ status: 'synced', written: 0, removed: 0, pulled: true })
        expect(byTitle('Abstract').content).toContain('ESCRITO-EN-SCRIVENER')
        expect(changedFiles(before, snapshot(folder))).toEqual([])
        // Same project, same documents, same place
        expect(project().id).toBe(id)
        expect(byTitle('Introduction').id).toBe(current)
        expect(useEditorStore.getState().currentDocumentId).toBe(current)
    }, 120000)

    it('changes on both sides to different documents are combined', async () => {
        scrivenerEdits(folder, 'Abstract', 'sample project', 'ESCRITO-EN-SCRIVENER')
        const scrivenerFile = readFileSync(rtfPath(folder, 'Abstract'))
        edit('Introduction', { content: '<p>Escrito en Rayuela.</p>' + byTitle('Introduction').content, synopsis: 'Sinopsis de Rayuela' })

        const outcome = await syncScrivenerFolder(id)
        expect(outcome).toMatchObject({ status: 'synced', pulled: true })
        // Rayuela has Scrivener's text and kept its own
        expect(byTitle('Abstract').content).toContain('ESCRITO-EN-SCRIVENER')
        expect(byTitle('Introduction').content).toContain('Escrito en Rayuela.')
        // The folder has Rayuela's text and Scrivener's file is exactly as Scrivener left it
        expect(readFileSync(rtfPath(folder, 'Introduction'), 'latin1')).toContain('Escrito en Rayuela.')
        expect(readFileSync(join(dirname(rtfPath(folder, 'Introduction')), 'synopsis.txt'), 'utf8')).toBe('Sinopsis de Rayuela')
        expect(readFileSync(rtfPath(folder, 'Abstract')).equals(scrivenerFile)).toBe(true)

        const settled = snapshot(folder)
        expect(await syncScrivenerFolder(id)).toMatchObject({ status: 'synced', written: 0 })
        expect(changedFiles(settled, snapshot(folder))).toEqual([])
    }, 120000)

    it('the same document changed on both sides is a conflict until the user chooses', async () => {
        scrivenerEdits(folder, 'Abstract', 'sample project', 'VERSION-SCRIVENER')
        edit('Abstract', { content: '<p>VERSION-RAYUELA</p>' })
        const before = snapshot(folder)

        const outcome = await syncScrivenerFolder(id)
        expect(outcome.status).toBe('conflict')
        expect(outcome.status === 'conflict' && outcome.conflicts).toEqual([{ title: 'Abstract', field: 'content' }])
        expect(changedFiles(before, snapshot(folder))).toEqual([])
        expect(byTitle('Abstract').content).toBe('<p>VERSION-RAYUELA</p>')

        expect(await syncScrivenerFolder(id, 'scrivener')).toMatchObject({ status: 'synced', written: 0, pulled: true })
        expect(byTitle('Abstract').content).toContain('VERSION-SCRIVENER')
        expect(changedFiles(before, snapshot(folder))).toEqual([])
    }, 120000)

    it('choosing Rayuela in a conflict writes its version', async () => {
        scrivenerEdits(folder, 'Abstract', 'sample project', 'VERSION-SCRIVENER')
        edit('Abstract', { content: '<p>VERSION-RAYUELA</p>' })
        expect((await syncScrivenerFolder(id)).status).toBe('conflict')
        expect((await syncScrivenerFolder(id, 'rayuela')).status).toBe('synced')
        const rtf = readFileSync(rtfPath(folder, 'Abstract'), 'latin1')
        expect(rtf).toContain('VERSION-RAYUELA')
        expect(rtf).not.toContain('VERSION-SCRIVENER')
    }, 120000)

    it('a document added in Scrivener appears in Rayuela next to its siblings', async () => {
        const uuid = 'AAAAAAAA-1111-4222-8333-BBBBBBBBBBBB'
        mkdirSync(join(folder, 'Files/Data', uuid), { recursive: true })
        writeFileSync(join(folder, 'Files/Data', uuid, 'content.rtf'), '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Helvetica;}}\\f0\\fs24 Creado en Scrivener.}')
        const sibling = byTitle('Abstract').scrivenerMeta!.uuid!
        stampProjectFile(folder, xml => xml.replace(
            new RegExp(`(<BinderItem UUID="${sibling}")`),
            `<BinderItem UUID="${uuid}" Type="Text" Created="2026-12-23 10:00:00 +0000" Modified="2026-12-23 10:00:00 +0000"><Title>Nuevo en Scrivener</Title><MetaData><IncludeInCompile>Yes</IncludeInCompile></MetaData></BinderItem>$1`))
        edit('Introduction', { synopsis: 'Cambio simultáneo en Rayuela' })

        const outcome = await syncScrivenerFolder(id)
        expect(outcome).toMatchObject({ status: 'synced', pulled: true })
        expect(byTitle('Nuevo en Scrivener').content).toContain('Creado en Scrivener.')
        const find = (node: BinderNode, docId: string): BinderNode | null =>
            (node.children || []).some(c => (c.documentId || c.id) === docId) ? node
                : (node.children || []).map(c => find(c, docId)).find(Boolean) || null
        const parent = find(project().binder, byTitle('Nuevo en Scrivener').id)!
        expect(parent.children!.map(c => c.title || c.name).slice(0, 2)).toEqual(['Nuevo en Scrivener', 'Abstract'])
        expect(byTitle('Introduction').synopsis).toBe('Cambio simultáneo en Rayuela')
        expect(existsSync(join(folder, 'Files/Data', uuid, 'content.rtf'))).toBe(true)
    }, 120000)

    it('text typed while the folder is being read is not lost', async () => {
        scrivenerEdits(folder, 'Abstract', 'sample project', 'ESCRITO-EN-SCRIVENER')
        ;(globalThis as { __whileReading?: () => void }).__whileReading = () =>
            edit('Introduction', { content: '<p>Tecleado durante la sincronización.</p>' + byTitle('Introduction').content })

        const outcome = await syncScrivenerFolder(id)
        expect(outcome).toMatchObject({ status: 'synced', pulled: true })
        expect(byTitle('Abstract').content).toContain('ESCRITO-EN-SCRIVENER')
        expect(byTitle('Introduction').content).toContain('Tecleado durante la sincronización.')
        expect(readFileSync(rtfPath(folder, 'Introduction'), 'latin1')).toContain('Tecleado durante la sincronizaci')
    }, 120000)

    it('never writes while Scrivener has the project open', async () => {
        writeFileSync(join(folder, 'Files/user.lock'), 'app=Scrivener')
        edit('Introduction', { content: '<p>x</p>' })
        const before = snapshot(folder)
        await expect(syncScrivenerFolder(id)).rejects.toBeInstanceOf(ScrivenerFolderProblem)
        expect(changedFiles(before, snapshot(folder))).toEqual([])
    }, 120000)
})
