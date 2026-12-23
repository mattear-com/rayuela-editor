/**
 * Three-way merge between a project as Rayuela has it and the same project as Scrivener
 * left it on disk, both measured against the copy they last had in common.
 *
 * - What changed on one side only is taken from that side.
 * - The same field of the same document changed on both sides → a conflict, settled by `prefer`.
 * - The binder order/nesting is taken from the side that changed it; if both did, it is a conflict.
 *
 * "Changed in Rayuela" is read from the sync snapshots the exporter computes; "changed on
 * disk" is read from the files themselves, so text that merely went through an
 * HTML → RTF → HTML round trip is not mistaken for an edit.
 */
import type { BinderNode, Document, Project } from '../stores/editor'

export type MergeSide = 'rayuela' | 'scrivener'

export interface MergeConflict {
    title: string
    /** A document field, or "structure" for the binder */
    field: string
}

export interface MergeInput {
    project: Project
    documents: Map<string, Document>
    /** Per document: what the exporter would write now (docId → field snapshot) */
    current: Map<string, Record<string, string>>
    disk: { project: Project; documents: Document[] }
    /** Binder as nested Scrivener UUIDs: common copy, Rayuela now, disk now */
    trees: { base: string; rayuela: string; disk: string }
    /** UUIDs of the common copy */
    baseUuids: Set<string>
    /** Did this file of this item change on disk? */
    fileChanged: (uuid: string, file: 'content' | 'notes' | 'synopsis' | 'comments') => boolean
    prefer?: MergeSide
}

export interface MergeResult {
    project: Project
    documents: Document[]
    conflicts: MergeConflict[]
    /** Documents whose comments in Rayuela's comment store must be kept */
    keepComments: Set<string>
    /** Anything to bring into Rayuela from disk */
    diskChanged: boolean
    /** Anything Rayuela has that the disk does not */
    rayuelaChanged: boolean
}

const FIELDS: Record<string, (keyof Document)[]> = {
    title: ['title'],
    content: ['content', 'wordCount', 'charCount'],
    synopsis: ['synopsis'],
    notes: ['notes'],
    status: ['status'],
    cardColor: ['cardColor'],
    labels: ['labels'],
    keywords: ['keywords'],
    include: ['includeInCompile'],
    custom: ['customMetadata'],
    related: ['relatedDocuments'],
    comments: ['comments'],
}
const FILE_FIELDS = new Set(['content', 'notes', 'synopsis', 'comments'])

const docIdOf = (node: BinderNode): string => node.documentId || node.id

function walk(node: BinderNode, visit: (node: BinderNode, parent: BinderNode | null) => void, parent: BinderNode | null = null): void {
    visit(node, parent)
    for (const child of node.children || []) walk(child, visit, node)
}

export function mergeScrivenerProject(input: MergeInput): MergeResult {
    const { project, documents, current, disk, trees, baseUuids, fileChanged, prefer } = input
    const conflicts: MergeConflict[] = []
    const keepComments = new Set<string>()
    const diskDocs = new Map(disk.documents.map(d => [d.id, d]))

    // ── Binder ──────────────────────────────────────────────────
    const rayStructure = trees.rayuela !== trees.base
    const diskStructure = trees.disk !== trees.base
    let useRayuelaBinder = rayStructure
    if (rayStructure && diskStructure && trees.rayuela !== trees.disk) {
        conflicts.push({ title: project.name, field: 'structure' })
        useRayuelaBinder = prefer !== 'scrivener'
    }

    const rayNodes = new Map<string, BinderNode>()
    walk(project.binder, node => { rayNodes.set(docIdOf(node), node) })

    let binder: BinderNode
    if (useRayuelaBinder) {
        binder = structuredClone(project.binder)
        if (diskStructure) {
            // Items Scrivener added are never dropped: they join the same parent, or the root
            const present = new Set<string>()
            walk(binder, node => { present.add(docIdOf(node)) })
            const byId = new Map<string, BinderNode>()
            walk(binder, node => { byId.set(docIdOf(node), node) })
            walk(disk.project.binder, (node, parent) => {
                const id = docIdOf(node)
                const uuid = diskDocs.get(id)?.scrivenerMeta?.uuid
                if (!uuid || baseUuids.has(uuid) || present.has(id)) return
                const target = (parent && byId.get(docIdOf(parent))) || binder
                const copy = structuredClone(node)
                target.children = [...(target.children || []), copy]
                walk(copy, n => { present.add(docIdOf(n)); byId.set(docIdOf(n), n) })
            })
        }
    } else {
        // Scrivener's binder, keeping what only Rayuela knows about each node
        const adopt = (node: BinderNode): BinderNode => {
            const mine = rayNodes.get(docIdOf(node))
            return {
                ...(mine || {}),
                ...node,
                id: mine?.id || node.id,
                expanded: mine?.expanded ?? node.expanded,
                children: node.children?.map(adopt),
            }
        }
        binder = { ...project.binder, children: (disk.project.binder.children || []).map(adopt) }
    }

    // ── Documents ───────────────────────────────────────────────
    const merged: Document[] = []
    let diskChanged = !useRayuelaBinder && diskStructure
    let rayuelaChanged = useRayuelaBinder && rayStructure
    const seen = new Set<string>()

    walk(binder, node => {
        const id = docIdOf(node)
        if (seen.has(id)) return
        seen.add(id)
        const mine = documents.get(id)
        const theirs = diskDocs.get(id)
        if (!mine && !theirs) return

        if (!theirs) {
            // Only in Rayuela: new there, or deleted in Scrivener and kept by the user's choice
            const fresh = mine!.scrivenerMeta?.sync
                ? { ...mine!, scrivenerMeta: { ...mine!.scrivenerMeta, sync: undefined } }
                : mine!
            merged.push(fresh)
            keepComments.add(id)
            rayuelaChanged = true
            return
        }
        if (!mine) {
            merged.push(theirs)
            diskChanged = true
            return
        }

        const base = mine.scrivenerMeta?.sync
        const now = current.get(id)
        const uuid = theirs.scrivenerMeta?.uuid || ''
        const theirSync = theirs.scrivenerMeta?.sync || {}
        const result: Document = { ...mine, scrivenerMeta: theirs.scrivenerMeta }
        let tookDisk = false

        for (const [field, props] of Object.entries(FIELDS)) {
            const inRayuela = !base || !now ? !base : base[field] !== now[field]
            const onDisk = !base
                ? false
                : FILE_FIELDS.has(field)
                    ? fileChanged(uuid, field as 'content' | 'notes' | 'synopsis' | 'comments')
                    : base[field] !== theirSync[field]
            let takeDisk = onDisk && !inRayuela
            if (onDisk && inRayuela) {
                if (now && now[field] === theirSync[field]) {
                    takeDisk = true // both sides made the same change
                } else {
                    conflicts.push({ title: mine.title, field })
                    takeDisk = prefer === 'scrivener'
                }
            }
            if (takeDisk) {
                for (const prop of props) (result as unknown as Record<string, unknown>)[prop] = theirs[prop]
                tookDisk = true
            } else if (inRayuela) {
                rayuelaChanged = true
                if (field === 'comments') keepComments.add(id)
            } else if (!base) {
                keepComments.add(id)
            }
        }
        if (tookDisk) {
            result.updatedAt = theirs.updatedAt
            diskChanged = true
        }
        merged.push(result)
    })

    // Titles live on the binder nodes too
    const titles = new Map(merged.map(d => [d.id, d.title]))
    walk(binder, node => {
        const title = titles.get(docIdOf(node))
        if (title === undefined || node === binder) return
        if (node.type === 'folder') node.name = title
        else node.title = title
    })

    // Labels and custom fields defined in Scrivener since the last sync
    const metadata: Record<string, unknown> = { ...(project.metadata || {}) }
    const theirMeta = (disk.project.metadata || {}) as unknown as Record<string, unknown>
    for (const key of ['labels', 'customFields']) {
        const mineList = (metadata[key] as { id: string }[] | undefined) || []
        const theirList = (theirMeta[key] as { id: string }[] | undefined) || []
        const extra = theirList.filter(item => !mineList.some(m => m.id === item.id))
        if (extra.length > 0) metadata[key] = [...mineList, ...extra]
    }

    return {
        project: { ...project, binder, metadata: metadata as unknown as Project['metadata'], scrivener: { ...disk.project.scrivener!, ...project.scrivener! } },
        documents: merged,
        conflicts,
        keepComments,
        diskChanged,
        rayuelaChanged,
    }
}

/** The binder of a .scrivx as nested UUIDs, plus the flat set of them */
export function scrivxTree(scrivx: string): { tree: string; uuids: Set<string> } {
    const xml = new DOMParser().parseFromString(scrivx, 'application/xml')
    const uuids = new Set<string>()
    const items = (parent: Element): unknown[] =>
        Array.from(parent.children).filter(el => el.tagName === 'BinderItem').map(el => {
            const uuid = el.getAttribute('UUID') || ''
            uuids.add(uuid)
            const children = Array.from(el.children).find(c => c.tagName === 'Children')
            return [uuid, children ? items(children) : []]
        })
    const binder = xml.getElementsByTagName('Binder')[0]
    return { tree: JSON.stringify(binder ? items(binder) : []), uuids }
}
