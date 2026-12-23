// Desktop only: work directly on a Scrivener project on disk.
//
// A Scrivener project is a folder ("Novel.scriv", a package on macOS). Opening it reads
// the whole folder; saving writes back ONLY the files Rayuela changed, so the same
// project can be opened in Scrivener one day and in Rayuela the next.
//
// Safety rules:
//  - never write while Scrivener has the project open (user.lock present);
//  - never write over changes made in Scrivener after Rayuela read the project
//    (the caller decides: reload or overwrite);
//  - before each save, the previous state of the project is kept in a ZIP next to it.

import JSZip from 'jszip'
import { parseScrivenerZip, type ImportResult } from '../services/scrivenerImporter'
import { exportToScrivenerZip } from '../services/scrivenerExporter'
import { loadScrivenerSource, openScrivenerPackage, saveScrivenerSource } from '../services/scrivenerPackage'
import { useEditorStore, type Document } from '../stores/editor'
import { useEntitiesStore } from '../stores/entities'
import { useCommentsStore } from '../stores/comments'
import { mergeScrivenerProject, scrivxTree, type MergeConflict, type MergeResult, type MergeSide } from '../services/scrivenerMerge'

export type ScrivenerFolderError = 'open-in-scrivener' | 'changed-in-scrivener' | 'not-a-project' | 'edited-meanwhile'

export class ScrivenerFolderProblem extends Error {
    constructor(public readonly kind: ScrivenerFolderError) {
        super(kind)
    }
}

const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent)
const baseName = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'Project.scriv'
const join = (dir: string, relative: string) => `${dir.replace(/[\\/]+$/, '')}/${relative}`

/** Native picker for a Scrivener project: the .scriv package (macOS) or folder, or a zipped one */
export async function pickScrivenerProject(): Promise<string | null> {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const selected = isMac
        // On macOS a .scriv package is picked like a file
        ? await open({ multiple: false, directory: false, filters: [{ name: 'Scrivener', extensions: ['scriv', 'zip'] }] })
        : await open({ multiple: false, directory: true })
    if (!selected || Array.isArray(selected)) return null
    return selected as string
}

/** Read a project folder into the bytes of a ZIP laid out as "<Name>.scriv/…" */
async function readFolderAsZip(folder: string): Promise<Uint8Array> {
    const { readDir, readFile } = await import('@tauri-apps/plugin-fs')
    const zip = new JSZip()
    const prefix = baseName(folder)

    const walk = async (dir: string, relative: string) => {
        for (const entry of await readDir(dir)) {
            if (entry.name === '.DS_Store' || entry.name === 'user.lock') continue
            const full = join(dir, entry.name)
            const rel = relative ? `${relative}/${entry.name}` : entry.name
            if (entry.isDirectory) await walk(full, rel)
            else if (entry.isFile) zip.file(`${prefix}/${rel}`, await readFile(full))
        }
    }
    await walk(folder, '')

    if (!Object.keys(zip.files).some(p => /\.scrivx$/i.test(p))) throw new ScrivenerFolderProblem('not-a-project')
    return zip.generateAsync({ type: 'uint8array', compression: 'STORE' })
}

async function isDirectory(path: string): Promise<boolean> {
    const { readDir } = await import('@tauri-apps/plugin-fs')
    try {
        await readDir(path)
        return true
    } catch {
        return false
    }
}

/** Scrivener keeps Files/user.lock in the project for as long as it has it open */
export async function isOpenInScrivener(folder: string): Promise<boolean> {
    const { exists } = await import('@tauri-apps/plugin-fs')
    return (await exists(join(folder, 'Files/user.lock'))) || (await exists(join(folder, 'user.lock')))
}

/**
 * Import a Scrivener project from disk. A folder stays linked to the project, so
 * `saveToScrivenerFolder` can write the changes back.
 */
export async function importScrivenerFromDisk(path: string): Promise<ImportResult & { openInScrivener: boolean }> {
    const { readFile } = await import('@tauri-apps/plugin-fs')

    if (!(await isDirectory(path))) {
        const result = await parseScrivenerZip(await readFile(path), baseName(path))
        return { ...result, openInScrivener: false }
    }

    const bytes = await readFolderAsZip(path)
    const result = await parseScrivenerZip(bytes, baseName(path))
    if (result.project.scrivener) result.project.scrivener.folderPath = path
    return { ...result, openInScrivener: await isOpenInScrivener(path) }
}

/** The project file of the folder, to detect changes made in Scrivener */
async function readProjectFile(folder: string): Promise<string | null> {
    const { readDir, readFile } = await import('@tauri-apps/plugin-fs')
    const scrivx = (await readDir(folder)).find(e => e.isFile && /\.scrivx$/i.test(e.name))
    return scrivx ? new TextDecoder().decode(await readFile(join(folder, scrivx.name))) : null
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
}

export interface ScrivenerFolderSaveResult {
    folder: string
    written: number
    removed: number
    /** Changes made in Scrivener were brought into Rayuela */
    pulled?: boolean
}

/** Relative path → bytes of a package */
async function packageContents(zip: JSZip): Promise<Map<string, Uint8Array>> {
    const base = openScrivenerPackage(zip).basePath
    const map = new Map<string, Uint8Array>()
    for (const [path, entry] of Object.entries(zip.files)) {
        if (entry.dir || !path.startsWith(base)) continue
        map.set(path.substring(base.length), await entry.async('uint8array'))
    }
    return map
}

/** Write what the export changes with respect to `before` (the folder as it is now) */
async function pushToFolder(projectId: string, folder: string, before: Map<string, Uint8Array>, backup: Uint8Array | null): Promise<ScrivenerFolderSaveResult> {
    const fs = await import('@tauri-apps/plugin-fs')
    const state = useEditorStore.getState()
    const project = state.projects.find(p => p.id === projectId)!

    const exported = await exportToScrivenerZip(
        project,
        state.documents,
        useEntitiesStore.getState().entities.filter(e => e.projectId === project.id),
        useCommentsStore.getState().comments,
        undefined,
        { skipEntities: true },
    )
    const exportedBytes = new Uint8Array(await new Response(exported.blob).arrayBuffer())
    const after = await packageContents(await JSZip.loadAsync(exportedBytes))

    const toWrite = [...after].filter(([path, data]) => {
        const old = before.get(path)
        return !old || !sameBytes(old, data)
    })
    const toRemove = [...before.keys()].filter(path => !after.has(path))
    if (toWrite.length === 0 && toRemove.length === 0) return { folder, written: 0, removed: 0 }

    // Safety copy of the project as it was before this save
    if (backup) {
        try {
            await fs.writeFile(`${folder.replace(/[\\/]+$/, '')}.rayuela-backup.zip`, backup)
        } catch (err) {
            console.warn('[Scrivener] Could not write the safety copy:', err)
        }
    }

    await fs.mkdir(folder, { recursive: true })
    const madeDirs = new Set<string>()
    // The project file goes last: until it is written Scrivener still sees the old project
    toWrite.sort(([a], [b]) => Number(/\.scrivx$/i.test(a)) - Number(/\.scrivx$/i.test(b)))
    for (const [relative, data] of toWrite) {
        const dir = relative.includes('/') ? relative.substring(0, relative.lastIndexOf('/')) : ''
        if (dir && !madeDirs.has(dir)) {
            await fs.mkdir(join(folder, dir), { recursive: true })
            madeDirs.add(dir)
        }
        await fs.writeFile(join(folder, relative), data)
    }
    for (const relative of toRemove) {
        try {
            await fs.remove(join(folder, relative))
        } catch { /* already gone */ }
    }

    // The folder now equals the export: it becomes the new reference
    await saveScrivenerSource(project.scrivener!.sourceId, exportedBytes)
    const documents = new Map(useEditorStore.getState().documents)
    for (const [docId, item] of exported.items) {
        const doc = documents.get(docId)
        if (!doc) continue
        const updated: Document = {
            ...doc,
            scrivenerMeta: { ...doc.scrivenerMeta, uuid: item.uuid, itemType: item.itemType, sync: item.sync },
        }
        documents.set(docId, updated)
    }
    useEditorStore.setState({ documents })

    return { folder, written: toWrite.length, removed: toRemove.length }
}

/** Put a merged project into the stores, keeping the document the user is on */
function applyMerged(merged: MergeResult): void {
    const comments = useCommentsStore.getState()
    const kept = new Map<string, ReturnType<typeof comments.comments.get>>()
    const next = new Map(comments.comments)
    for (const doc of merged.documents) {
        if (merged.keepComments.has(doc.id)) kept.set(doc.id, next.get(doc.id))
        else next.delete(doc.id)
    }
    useCommentsStore.setState({ comments: next })

    const currentDocumentId = useEditorStore.getState().currentDocumentId
    useEditorStore.getState().importProjectData(merged.project, merged.documents.map(d => ({ ...d })))

    const restored = new Map(useCommentsStore.getState().comments)
    for (const [docId, list] of kept) {
        if (list) restored.set(docId, list)
        else restored.delete(docId)
    }
    useCommentsStore.setState({ comments: restored })
    if (currentDocumentId && useEditorStore.getState().documents.has(currentDocumentId)) {
        useEditorStore.setState({ currentDocumentId })
    }
}

export type ScrivenerSyncOutcome =
    | ({ status: 'synced' } & ScrivenerFolderSaveResult)
    | { status: 'conflict'; conflicts: MergeConflict[] }

/**
 * Bring the Rayuela project and its Scrivener folder to the same state.
 *
 * Changes made in Scrivener since the last sync are read back, changes made in Rayuela are
 * written, and both are combined document by document. When the same thing changed on both
 * sides nothing is touched and the conflicts are returned, unless `prefer` says who wins.
 * @throws ScrivenerFolderProblem('open-in-scrivener') while Scrivener has the project open
 */
export async function syncScrivenerFolder(projectId: string, prefer?: MergeSide): Promise<ScrivenerSyncOutcome> {
    // Reading the folder takes a moment and the writer may keep typing meanwhile. What comes
    // from Scrivener is only put into the project if nothing changed here since the merge was
    // computed; otherwise the merge is done again over the newer text.
    for (let attempt = 0; attempt < 4; attempt++) {
        const outcome = await syncOnce(projectId, prefer)
        if (outcome !== 'edited-meanwhile') return outcome
    }
    throw new ScrivenerFolderProblem('edited-meanwhile')
}

async function syncOnce(projectId: string, prefer?: MergeSide): Promise<ScrivenerSyncOutcome | 'edited-meanwhile'> {
    const state = useEditorStore.getState()
    const project = state.projects.find(p => p.id === projectId)
    const folder = project?.scrivener?.folderPath
    if (!project || !folder) throw new ScrivenerFolderProblem('not-a-project')

    if (await isOpenInScrivener(folder)) throw new ScrivenerFolderProblem('open-in-scrivener')

    const sourceId = project.scrivener!.sourceId
    const baseBytes = await loadScrivenerSource(sourceId)
    const onDisk = (await isDirectory(folder)) ? await readProjectFile(folder) : null

    // A folder that does not exist yet (or lost its project file) is written whole
    if (onDisk === null || !baseBytes) {
        return { status: 'synced', ...(await pushToFolder(projectId, folder, new Map(), null)) }
    }

    const baseZip = await JSZip.loadAsync(baseBytes)
    const base = await packageContents(baseZip)
    const baseScrivx = await baseZip.file(openScrivenerPackage(baseZip).scrivxPath)!.async('string')

    // Scrivener rewrites the project file on every save: same file, nothing happened there
    if (onDisk === baseScrivx) {
        return { status: 'synced', ...(await pushToFolder(projectId, folder, base, baseBytes)) }
    }

    // ── The folder changed in Scrivener: merge ──────────────────
    const diskBytes = await readFolderAsZip(folder)
    const disk = await packageContents(await JSZip.loadAsync(diskBytes))
    const comments = useCommentsStore.getState().comments

    const mine = await exportToScrivenerZip(project, state.documents, undefined, comments, undefined, { skipEntities: true })
    const mineZip = await JSZip.loadAsync(new Uint8Array(await new Response(mine.blob).arrayBuffer()))
    const mineScrivx = await mineZip.file(openScrivenerPackage(mineZip).scrivxPath)!.async('string')

    const documentIds = new Map<string, string>()
    for (const [docId, item] of mine.items) documentIds.set(item.uuid, docId)
    const imported = await parseScrivenerZip(diskBytes, baseName(folder), {
        projectId: project.id, documentIds, sourceId, keepSource: false,
    })

    const baseTree = scrivxTree(baseScrivx)
    const FILES = { content: 'content.rtf', notes: 'notes.rtf', synopsis: 'synopsis.txt', comments: 'content.comments' }
    const merged = mergeScrivenerProject({
        project,
        documents: state.documents,
        current: new Map([...mine.items].map(([docId, item]) => [docId, item.sync])),
        disk: imported,
        trees: { base: baseTree.tree, rayuela: scrivxTree(mineScrivx).tree, disk: scrivxTree(onDisk).tree },
        baseUuids: baseTree.uuids,
        fileChanged: (uuid, file) => {
            const path = `Files/Data/${uuid}/${FILES[file]}`
            const a = base.get(path)
            const b = disk.get(path)
            return a && b ? !sameBytes(a, b) : !!a !== !!b
        },
        prefer,
    })
    if (merged.conflicts.length > 0 && !prefer) return { status: 'conflict', conflicts: merged.conflicts }

    // Typed, renamed or moved something while the folder was being read: merge again
    const now = useEditorStore.getState()
    if (now.documents !== state.documents || now.projects.find(p => p.id === projectId) !== project
        || useCommentsStore.getState().comments !== comments) {
        return 'edited-meanwhile'
    }

    // From here on the folder as it is now is the common copy
    merged.project.scrivener = { ...merged.project.scrivener!, sourceId, folderPath: folder }
    if (merged.diskChanged || merged.conflicts.length > 0) applyMerged(merged)
    await saveScrivenerSource(sourceId, diskBytes)

    const pushed = await pushToFolder(projectId, folder, disk, diskBytes)
    return { status: 'synced', ...pushed, pulled: merged.diskChanged }
}

/**
 * Write the project's changes into its Scrivener folder.
 * @param overwrite when both sides changed the same thing, Rayuela's version wins
 * @throws ScrivenerFolderProblem when it is not safe to write
 */
export async function saveToScrivenerFolder(projectId: string, overwrite = false): Promise<ScrivenerFolderSaveResult> {
    const outcome = await syncScrivenerFolder(projectId, overwrite ? 'rayuela' : undefined)
    if (outcome.status === 'conflict') throw new ScrivenerFolderProblem('changed-in-scrivener')
    return outcome
}

/**
 * Link a project born in Rayuela to a new .scriv folder chosen by the user and write it.
 * Returns null if the user cancels.
 */
export async function saveAsScrivenerFolder(projectId: string): Promise<ScrivenerFolderSaveResult | null> {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const state = useEditorStore.getState()
    const project = state.projects.find(p => p.id === projectId)
    if (!project) return null

    const name = (project.name || 'Untitled').replace(/[\\/:*?"<>|]/g, '').trim() || 'Untitled'
    let folder = await save({ defaultPath: `${name}.scriv`, filters: [{ name: 'Scrivener', extensions: ['scriv'] }] })
    if (!folder) return null
    if (!/\.scriv$/i.test(folder)) folder += '.scriv'

    const scrivener = {
        sourceId: project.scrivener?.sourceId || project.id,
        projectName: baseName(folder).replace(/\.scriv$/i, ''),
        folderPath: folder,
    }
    state.updateProject(project.id, { scrivener })
    // A new folder has nothing to protect; an existing one is checked as usual
    return saveToScrivenerFolder(project.id)
}

/** Save a zipped Scrivener export through the native Save dialog. Returns false if cancelled. */
export async function saveScrivenerZipNative(blob: Blob, filename: string): Promise<boolean> {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const { writeFile } = await import('@tauri-apps/plugin-fs')
    const path = await save({ defaultPath: filename, filters: [{ name: 'Scrivener (ZIP)', extensions: ['zip'] }] })
    if (!path) return false
    await writeFile(path, new Uint8Array(await new Response(blob).arrayBuffer()))
    return true
}

export interface ScrivenerSyncMessages {
    openInScrivener: string
    /** Both sides changed the same documents; {list} is replaced by their titles */
    changedInScrivener: string
    keepRayuela: string
    keepScrivener: string
    cancel: string
}

/**
 * "Sync with Scrivener": bring the project and its linked .scriv folder to the same state
 * (asking for a folder the first time), talking to the user when a choice is needed.
 * Returns null if nothing was done.
 */
export async function syncWithScrivener(projectId: string, messages: ScrivenerSyncMessages): Promise<ScrivenerFolderSaveResult | null> {
    if (busy) return null
    busy = true
    try {
        return await syncInteractively(projectId, messages)
    } finally {
        busy = false
    }
}

/** One sync at a time: the dialogs of an interactive sync make the window lose and regain focus */
let busy = false

async function syncInteractively(projectId: string, messages: ScrivenerSyncMessages): Promise<ScrivenerFolderSaveResult | null> {
    const { message } = await import('@tauri-apps/plugin-dialog')
    const project = useEditorStore.getState().projects.find(p => p.id === projectId)
    if (!project) return null
    if (!project.scrivener?.folderPath) return saveAsScrivenerFolder(projectId)

    try {
        const outcome = await syncScrivenerFolder(projectId)
        if (outcome.status === 'synced') return outcome

        const titles = [...new Set(outcome.conflicts.map(c => c.title))]
        const list = titles.slice(0, 8).join(', ') + (titles.length > 8 ? '…' : '')
        const answer = await message(messages.changedInScrivener.replace('{list}', list), {
            kind: 'warning',
            buttons: { yes: messages.keepRayuela, no: messages.keepScrivener, cancel: messages.cancel },
        })
        const prefer: MergeSide | null = answer === messages.keepRayuela || answer === 'Yes'
            ? 'rayuela'
            : answer === messages.keepScrivener || answer === 'No' ? 'scrivener' : null
        if (!prefer) return null
        const resolved = await syncScrivenerFolder(projectId, prefer)
        return resolved.status === 'synced' ? resolved : null
    } catch (err) {
        if (err instanceof ScrivenerFolderProblem && err.kind === 'open-in-scrivener') {
            await message(messages.openInScrivener, { kind: 'warning' })
            return null
        }
        if (err instanceof ScrivenerFolderProblem && err.kind === 'edited-meanwhile') return null
        throw err
    }
}

/**
 * Sync without asking anything: used when the window gains or loses focus.
 * Conflicts and a project open in Scrivener are reported, never resolved.
 */
export async function autoSyncScrivener(projectId: string): Promise<
    | { status: 'synced'; written: number; pulled: boolean }
    | { status: 'conflict' | 'open-in-scrivener' | 'unlinked' | 'busy' }
> {
    const project = useEditorStore.getState().projects.find(p => p.id === projectId)
    if (!project?.scrivener?.folderPath) return { status: 'unlinked' }
    if (busy) return { status: 'busy' }
    busy = true
    try {
        const outcome = await syncScrivenerFolder(projectId)
        if (outcome.status === 'conflict') return { status: 'conflict' }
        return { status: 'synced', written: outcome.written + outcome.removed, pulled: !!outcome.pulled }
    } catch (err) {
        if (err instanceof ScrivenerFolderProblem && err.kind === 'open-in-scrivener') return { status: 'open-in-scrivener' }
        if (err instanceof ScrivenerFolderProblem && err.kind === 'edited-meanwhile') return { status: 'busy' }
        throw err
    } finally {
        busy = false
    }
}
