/**
 * A project imported from Scrivener must survive being saved as .ray and reopened:
 * the original package and the per-document sync data are what make the export lossless.
 */
import { describe, it, expect, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import JSZip from 'jszip'

vi.mock('sql.js', async () => {
    const actual = await vi.importActual<{ default: (config?: unknown) => Promise<unknown> }>('sql.js')
    const dist = resolve(__dirname, '../../node_modules/sql.js/dist')
    return { default: () => actual.default({ locateFile: (file: string) => resolve(dist, file) }) }
})

import { parseScrivenerZip } from '../services/scrivenerImporter'
import { exportToScrivenerZip } from '../services/scrivenerExporter'
import { deleteScrivenerSource } from '../services/scrivenerPackage'
import { exportProject, importProject } from './rayfile'

// jsdom's Blob lacks arrayBuffer()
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

const SAMPLE = resolve(__dirname, '../../../../Quarto.scriv.zip')

describe.skipIf(!existsSync(SAMPLE))('.ray keeps a Scrivener project exportable', () => {
    it('restores the original package and metadata', async () => {
        const bytes = new Uint8Array(readFileSync(SAMPLE))
        const imported = await parseScrivenerZip(bytes, 'Quarto.scriv.zip')
        const docs = new Map(imported.documents.map(d => [d.id, d]))

        const ray = await exportProject(imported.project, docs)
        // A different machine: nothing but the .ray file
        await deleteScrivenerSource(imported.project.scrivener!.sourceId)

        const reopened = await importProject(ray)
        expect(reopened.project.scrivener?.sourceId).toBe(imported.project.scrivener!.sourceId)
        expect(reopened.documents.length).toBe(imported.documents.length)

        const byId = new Map(reopened.documents.map(d => [d.id, d]))
        for (const doc of imported.documents) {
            const back = byId.get(doc.id)!
            expect(back, doc.title).toBeDefined()
            expect(back.content).toBe(doc.content)
            expect(back.scrivenerMeta?.uuid).toBe(doc.scrivenerMeta?.uuid)
            expect(back.scrivenerMeta?.sync).toEqual(doc.scrivenerMeta?.sync)
            expect(back.status).toBe(doc.status)
            expect(back.labels).toEqual(doc.labels)
            expect(back.keywords).toEqual(doc.keywords)
            expect(back.customMetadata).toEqual(doc.customMetadata)
            expect(back.synopsis || undefined).toBe(doc.synopsis || undefined)
            expect(back.notes || undefined).toBe(doc.notes || undefined)
            expect(back.includeInCompile).toBe(doc.includeInCompile)
        }

        // Exporting the reopened project gives the original package back, byte for byte
        const out = await exportToScrivenerZip(reopened.project, byId)
        const exported = await JSZip.loadAsync(await out.blob.arrayBuffer())
        const original = await JSZip.loadAsync(bytes)
        const files = (zip: JSZip) => Object.keys(zip.files)
            .filter(p => !zip.files[p].dir && !p.includes('__MACOSX') && !/(^|\/)\._/.test(p) && !p.endsWith('.DS_Store'))
            .sort()
        expect(files(exported)).toEqual(files(original))
        for (const path of files(original)) {
            const a = await original.file(path)!.async('base64')
            const b = await exported.file(path)!.async('base64')
            expect(a === b, `${path} changed`).toBe(true)
        }
    }, 120000)
})
