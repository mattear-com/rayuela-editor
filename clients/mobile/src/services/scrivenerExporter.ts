/**
 * Scrivener Export Service
 *
 * Writes a Rayuela project as a Scrivener 3 package (.scriv, zipped).
 *
 * A project that was imported from Scrivener is exported by PATCHING its original
 * package (kept by the importer, see scrivenerPackage.ts): the original .scrivx is
 * edited in place and only the files of the documents that changed in Rayuela are
 * rewritten. Everything Rayuela does not model — fonts and styles of untouched
 * documents, compile settings, snapshots, research files, collections, section types —
 * goes back exactly as it came, with the same UUIDs, so the same project can be
 * worked on alternately in Scrivener and in Rayuela.
 *
 * A project born in Rayuela goes through the same pipeline starting from an empty
 * package.
 */

import JSZip from 'jszip'
import { debugLog } from '../utils/debug'
import { htmlToRTF } from './htmlToRtf'
import { rayuelaNotesToScrivener } from './scrivenerInlineNotes'
import type { Project, BinderNode, Document as RayDoc } from '../stores/editor'
import type { Entity } from '../stores/entities'
import type { Comment as StoreComment } from '../stores/comments'
import { trackScrivenerExport } from './telemetry'
import {
    loadScrivenerSource, openScrivenerPackage, docSyncSnapshot, formatScrivenerDate,
    hexToScrivenerColor, newScrivenerUUID, fingerprint, RAYUELA_CARD_COLORS,
    type ScrivenerPackage, type SyncableComment,
} from './scrivenerPackage'

export interface ScrivenerExportResult {
    blob: Blob
    filename: string
    documentCount: number
    entityCount: number
    /** Scrivener item and synced values of every exported document (document id → item) */
    items: Map<string, { uuid: string; itemType: string; sync: Record<string, string> }>
}

export interface ScrivenerExportOptions {
    /** Do not add the entity sheets and project assets to Research */
    skipEntities?: boolean
}

// ── Small helpers ───────────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TEXT_TYPES = new Set(['Text', 'Folder', 'DraftFolder', 'ResearchFolder', 'TrashFolder', 'Root'])

/** Stable Scrivener UUID for a Rayuela id, so repeated exports produce the same items */
function stableUUID(id: string): string {
    if (UUID_RE.test(id)) return id.toUpperCase()
    let hex = ''
    for (let salt = 0; hex.length < 32; salt++) {
        hex += fingerprint(`${salt}:${id}`).split(':')[1].padStart(8, '0')
    }
    hex = hex.slice(0, 32).toUpperCase()
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-A${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

function sanitizeProjectName(name: string): string {
    const safe = name
        .normalize('NFC')
        // eslint-disable-next-line no-control-regex
        .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^\.+|\.+$/g, '')
        .slice(0, 80)
    return safe || 'Untitled'
}

function child(parent: Element, name: string): Element | null {
    for (const el of Array.from(parent.children)) {
        if (el.tagName === name) return el
    }
    return null
}

/**
 * The order in which Scrivener 3 writes the children of these elements (taken from projects
 * saved by Scrivener 3.5). A new element goes where Scrivener would put it, so opening the
 * project there does not reshuffle the file.
 */
const CHILD_ORDER: Record<string, string[]> = {
    ScrivenerProject: ['Binder', 'Collections', 'Keywords', 'SectionTypes', 'LabelSettings', 'StatusSettings',
        'CustomMetaDataSettings', 'ProjectBookmarks', 'ProjectTargets', 'RecentWritingHistory',
        'TemplateFolderUUID', 'BackupSettings', 'PrintSettings'],
    BinderItem: ['Title', 'MetaData', 'TextSettings', 'MediaSettings', 'CorkboardAndOutliner', 'Keywords',
        'Bookmarks', 'Children'],
    MetaData: ['SectionType', 'LabelID', 'StatusID', 'FileExtension', 'ShowSynopsisImage',
        'PreferredExternalApplication', 'IncludeInCompile', 'NotesTextSelection', 'IconFileName', 'CustomMetaData'],
}

function ensureChild(parent: Element, name: string): Element {
    let el = child(parent, name)
    if (!el) {
        el = parent.ownerDocument.createElement(name)
        const order = CHILD_ORDER[parent.tagName]
        const rank = order ? order.indexOf(name) : -1
        let before: Element | null = null
        if (order && rank !== -1) {
            for (const sibling of Array.from(parent.children)) {
                const siblingRank = order.indexOf(sibling.tagName)
                if (siblingRank > rank) { before = sibling; break }
            }
        }
        parent.insertBefore(el, before)
    }
    return el
}

function setChildText(parent: Element, name: string, value: string | null): void {
    const existing = child(parent, name)
    if (value === null) {
        existing?.remove()
        return
    }
    ensureChild(parent, name).textContent = value
}

function parseDataUri(dataUri: string): { ext: string; base64: string } | null {
    const match = dataUri.match(/^data:([\w.+-]+)\/([\w.+-]+);base64,(.+)$/s)
    if (!match) return null
    const subtype = match[2].toLowerCase()
    const ext = subtype === 'jpeg' ? 'jpg' : subtype === 'svg+xml' ? 'svg' : subtype
    return { ext, base64: match[3] }
}

function rtfEscape(text: string): string {
    let out = ''
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i)
        const ch = text[i]
        if (ch === '\\' || ch === '{' || ch === '}') out += '\\' + ch
        else if (code === 9) out += '\\tab '
        else if (code < 32) continue
        else if (code < 127) out += ch
        else if (code >= 0xA0 && code <= 0xFF) out += "\\'" + code.toString(16)
        else out += `\\u${code > 32767 ? code - 65536 : code}?`
    }
    return out
}

/** Minimal RTF for plain text (comment bodies) */
function textToRTF(text: string): string {
    const body = text.split(/\r?\n/).map(rtfEscape).join('\\par\n')
    return `{\\rtf1\\ansi\\ansicpg1252\\uc1\\deff0{\\fonttbl{\\f0\\fnil\\fcharset0 Helvetica;}}\n\\pard\\f0\\fs24 ${body}}`
}

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function xmlAttr(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
}

/** Notes may be HTML (imported) or plain text (typed in Rayuela) */
function notesToHtml(notes: string): string {
    if (/<\w+[^>]*>/.test(notes)) return notes
    return notes.split(/\r?\n/).map(line => `<p>${escapeHtml(line)}</p>`).join('')
}

// ── Export tree ─────────────────────────────────────────────────────

interface ExportNode {
    uuid: string
    title: string
    /** Type for an item that does not exist in the package yet */
    newType: string
    doc?: RayDoc
    children: ExportNode[]
    /** Binary file for new Image items */
    file?: { ext: string; base64: string }
}

interface ExportComment extends SyncableComment {
    author?: string
    color?: string
}

/** Comments of a document: the comments store (it is what the user edits) plus imported footnotes */
function collectComments(doc: RayDoc, commentsMap?: Map<string, StoreComment[]>): ExportComment[] {
    const legacy = doc.comments || []
    const stored = commentsMap?.get(doc.id)
    if (!stored) {
        return legacy.map(c => ({
            id: c.id, content: c.content, selectedText: c.selectedText, isFootnote: c.isFootnote,
            author: c.author, color: c.color,
        }))
    }
    const colors = new Map(legacy.map(c => [c.id, c.color]))
    const result: ExportComment[] = stored.map(c => ({
        id: c.id,
        content: [c.content, ...(c.replies || []).map(r => `— ${r.author}: ${r.content}`)].join('\n'),
        selectedText: c.selectedText || undefined,
        isFootnote: false,
        author: c.author,
        color: colors.get(c.id),
    }))
    for (const c of legacy) {
        if (c.isFootnote) {
            result.push({
                id: c.id, content: c.content, selectedText: c.selectedText, isFootnote: true,
                author: c.author, color: c.color,
            })
        }
    }
    return result
}

/** Wrap the commented text of each comment in a `scrivcmt://ID` link (Scrivener's anchor) */
function injectCommentAnchors(html: string, comments: ExportComment[]): string {
    if (comments.length === 0) return html
    const parsed = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html')
    const container = parsed.body.firstElementChild
    if (!container) return html

    const textNodes = (): Text[] => {
        const nodes: Text[] = []
        const walk = (node: Node) => {
            for (const c of Array.from(node.childNodes)) {
                if (c.nodeType === 3) nodes.push(c as Text)
                else if (c.nodeType === 1) {
                    const tag = (c as Element).tagName.toLowerCase()
                    if (tag === 'a' && /^scrivcmt:/i.test((c as Element).getAttribute('href') || '')) continue
                    if (tag === 'pre' || tag === 'script' || tag === 'style') continue
                    walk(c)
                }
            }
        }
        walk(container)
        return nodes
    }

    const wrap = (node: Text, start: number, length: number, id: string) => {
        const target = start > 0 ? node.splitText(start) : node
        if (target.length > length) target.splitText(length)
        const link = parsed.createElement('a')
        link.setAttribute('href', `scrivcmt://${id}`)
        target.replaceWith(link)
        link.appendChild(target)
    }

    const anchorAt = (needle: string, id: string): boolean => {
        if (!needle) return false
        for (const node of textNodes()) {
            const at = (node.textContent || '').indexOf(needle)
            if (at >= 0) {
                wrap(node, at, needle.length, id)
                return true
            }
        }
        return false
    }

    for (const comment of comments) {
        const needle = (comment.selectedText || '').trim()
        // Whole selection; else (it spans formatting) its first word; else the first word
        // of the document, because a comment without an anchor is invisible in Scrivener
        if (anchorAt(needle, comment.id) || anchorAt(needle.split(/\s+/)[0], comment.id)) continue
        const first = textNodes().find(n => /\S/.test(n.textContent || ''))
        if (first) {
            const m = (first.textContent || '').match(/\S+/)!
            wrap(first, m.index || 0, m[0].length, comment.id)
        }
    }
    return container.innerHTML
}

// ── Empty package (projects born in Rayuela) ────────────────────────

const EMPTY_PROJECT_STATUSES = ['To Do', 'In Progress', 'First Draft', 'Revised Draft', 'Final Draft', 'Done']

function emptyScrivx(now: string): string {
    const statuses = EMPTY_PROJECT_STATUSES
        .map((name, i) => `            <Status ID="${i}">${name}</Status>`)
        .join('\n')
    return `<?xml version="1.0" encoding="UTF-8"?>
<ScrivenerProject Identifier="${newScrivenerUUID()}" Version="2.0" Creator="SCRMAC-3.3.1-15588" Device="Rayuela" Author="" Modified="${now}" ModID="${newScrivenerUUID()}">
    <Binder>
    </Binder>
    <LabelSettings>
        <Title>Label</Title>
        <DefaultLabelID>-1</DefaultLabelID>
        <Labels>
            <Label ID="-1">No Label</Label>
        </Labels>
    </LabelSettings>
    <StatusSettings>
        <Title>Status</Title>
        <DefaultStatusID>-1</DefaultStatusID>
        <StatusItems>
            <Status ID="-1">No Status</Status>
${statuses}
        </StatusItems>
    </StatusSettings>
</ScrivenerProject>
`
}

// ── Main Export Function ────────────────────────────────────────────

/**
 * Export a Rayuela project as a zipped Scrivener 3 package
 */
export async function exportToScrivenerZip(
    project: Project,
    documents: Map<string, RayDoc>,
    entities?: Entity[],
    commentsMap?: Map<string, StoreComment[]>,
    onProgress?: (message: string, percent: number) => void,
    options: ScrivenerExportOptions = {}
): Promise<ScrivenerExportResult> {
    const projectName = project.name || project.metadata?.title || 'Untitled'
    const now = formatScrivenerDate(new Date().toISOString())

    onProgress?.('Opening package...', 5)

    // ── 1. The package to patch ─────────────────────────────────────
    const sourceBytes = project.scrivener ? await loadScrivenerSource(project.scrivener.sourceId) : null
    const isNative = !sourceBytes
    let zip: JSZip
    if (sourceBytes) {
        zip = await JSZip.loadAsync(sourceBytes)
    } else {
        // Contents at the ZIP root: the download is named "<Project>.scriv.zip", so
        // extracting it gives the "<Project>.scriv" package folder.
        zip = new JSZip()
        zip.file(`${sanitizeProjectName(projectName)}.scrivx`, emptyScrivx(now))
        zip.file('Files/version.txt', '23')
        zip.file('Settings/compile.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<CompileSettings />\n')
    }
    let pkg: ScrivenerPackage = openScrivenerPackage(zip)
    debugLog('[ScrivenerExporter] Exporting', projectName, isNative ? '(new package)' : '(patching original package)')

    const scrivxText = await zip.file(pkg.scrivxPath)!.async('string')
    const xmlDeclaration = scrivxText.match(/^\s*<\?xml[^>]*\?>/)?.[0].trim() || '<?xml version="1.0" encoding="UTF-8"?>'
    const xml = new DOMParser().parseFromString(scrivxText, 'application/xml')
    const root = xml.documentElement
    const binderEl = child(root, 'Binder')
    if (xml.querySelector('parsererror') || !binderEl) {
        throw new Error('The original Scrivener project file could not be read')
    }

    let scrivxDirty = isNative
    let textChanged = false

    const existing = new Map<string, Element>()
    for (const el of Array.from(binderEl.getElementsByTagName('BinderItem'))) {
        const uuid = el.getAttribute('UUID') || el.getAttribute('ID')
        if (uuid) existing.set(uuid, el)
    }

    const path = (relative: string): string => pkg.resolve(relative) ?? pkg.basePath + relative
    const readFile = async (relative: string): Promise<string | null> => {
        const real = pkg.resolve(relative)
        return real ? (await zip.file(real)?.async('string')) ?? null : null
    }
    const writeFile = (relative: string, data: string, options?: JSZip.JSZipFileOptions) => {
        zip.file(path(relative), data, options)
    }
    const removeFile = (relative: string) => {
        const real = pkg.resolve(relative)
        if (real) zip.remove(real)
    }

    // ── 2. Rayuela binder → export tree ─────────────────────────────
    const imageData = new Map<string, string>()
    const collectImages = (node: BinderNode) => {
        if (node.imageData) imageData.set(node.id, node.imageData)
        node.children?.forEach(collectImages)
    }
    collectImages(project.binder)

    const usedUUIDs = new Set<string>()
    const uuidByDocId = new Map<string, string>()
    let documentCount = 0
    let entityCount = 0

    const claimUUID = (preferred: string | undefined, fallbackId: string): string => {
        let uuid = preferred && existing.has(preferred) && !usedUUIDs.has(preferred) ? preferred : stableUUID(fallbackId)
        // A stable id can only collide with a duplicated document
        while (usedUUIDs.has(uuid)) uuid = newScrivenerUUID()
        usedUUIDs.add(uuid)
        return uuid
    }

    const convertNode = (node: BinderNode): ExportNode => {
        const docId = node.documentId || (node.type === 'document' ? node.id : undefined)
        const doc = docId ? documents.get(docId) : undefined
        const title = node.name || node.title || doc?.title || 'Untitled'
        const uuid = claimUUID(doc?.scrivenerMeta?.uuid, docId || node.id)
        if (docId) uuidByDocId.set(docId, uuid)
        uuidByDocId.set(node.id, uuid)
        if (doc) documentCount++

        const children = (node.children || []).map(convertNode)
        if (node.type === 'image') {
            return {
                uuid, title, newType: 'Image', children,
                file: node.imageData ? parseDataUri(node.imageData) ?? undefined : undefined,
            }
        }
        return { uuid, title, newType: node.type === 'folder' ? 'Folder' : 'Text', doc, children }
    }

    let tree = (project.binder.children || []).map(convertNode)

    if (isNative) {
        // Scrivener needs exactly one Draft, one Research and one Trash folder
        const named = (re: RegExp) => tree.find(n => n.newType === 'Folder' && re.test(n.title.trim()))
        let draft = named(/^(manuscript|manuscrito|draft|borrador)$/i)
        let research = named(/^(research|investigaci[oó]n)$/i)
        let trash = named(/^(trash|papelera)$/i)
        const synthetic = (key: string, title: string, type: string): ExportNode => ({
            uuid: claimUUID(undefined, `${project.id}:${key}`), title, newType: type, children: [],
        })
        let others: ExportNode[] = []
        if (!draft) {
            draft = synthetic('draft', 'Draft', 'DraftFolder')
            draft.children = tree.filter(n => n !== research && n !== trash)
        } else {
            draft.newType = 'DraftFolder'
            others = tree.filter(n => n !== draft && n !== research && n !== trash)
        }
        if (!research) research = synthetic('research', 'Research', 'ResearchFolder')
        if (!trash) trash = synthetic('trash', 'Trash', 'TrashFolder')
        research.newType = 'ResearchFolder'
        trash.newType = 'TrashFolder'

        // Entities and project assets live in Research
        const entityFolders: Array<[string, string]> = [
            ['character', 'Characters'], ['place', 'Places'], ['thing', 'Things'], ['memory', 'Memories'],
        ]
        const timestamp = new Date().toISOString()
        for (const [type, folderName] of entityFolders) {
            const ofType = options.skipEntities ? [] : (entities || []).filter(e => e.type === type)
            if (ofType.length === 0) continue
            const folder = synthetic(`entities:${type}`, folderName, 'Folder')
            for (const entity of ofType) {
                const image = entity.image && /^data:image\/(png|jpe?g);/i.test(entity.image)
                    ? `<p><img src="${entity.image}"></p>` : ''
                const parts = [
                    entity.description ? entity.description.split(/\r?\n/).map(l => `<p>${escapeHtml(l)}</p>`).join('') : '',
                    entity.tags && entity.tags.length > 0 ? `<p><em>${escapeHtml(entity.tags.join(', '))}</em></p>` : '',
                    ...(entity.urls || []).map(url => `<p><a href="${escapeHtml(url).replace(/"/g, '&quot;')}">${escapeHtml(url)}</a></p>`),
                ]
                folder.children.push({
                    uuid: claimUUID(undefined, `entity:${entity.id}`),
                    title: entity.name,
                    newType: 'Text',
                    children: [],
                    doc: {
                        id: `entity:${entity.id}`,
                        title: entity.name,
                        content: image + parts.join(''),
                        notes: entity.notes || undefined,
                        includeInCompile: false,
                        wordCount: 0,
                        charCount: 0,
                        createdAt: entity.createdAt || timestamp,
                        updatedAt: entity.updatedAt || timestamp,
                    } as RayDoc,
                })
                entityCount++
            }
            research.children.push(folder)
        }
        for (const asset of options.skipEntities ? [] : project.assets || []) {
            const file = parseDataUri(asset.data)
            if (!file) continue
            research.children.push({
                uuid: claimUUID(undefined, `asset:${asset.id}`),
                title: asset.name,
                newType: asset.type === 'image' ? 'Image' : asset.type === 'pdf' ? 'PDF' : 'Other',
                children: [],
                file,
            })
        }

        tree = [draft, research, ...others, trash]
    }

    // ── 3. Binder structure ─────────────────────────────────────────
    onProgress?.('Updating binder...', 20)

    const originalShape = (container: Element | null): unknown[] =>
        container
            ? Array.from(container.children)
                .filter(el => el.tagName === 'BinderItem')
                .map(el => [el.getAttribute('UUID') || el.getAttribute('ID'), originalShape(child(el, 'Children'))])
            : []
    const exportShape = (nodes: ExportNode[]): unknown[] => nodes.map(n => [n.uuid, exportShape(n.children)])

    const elements = new Map<string, Element>()
    const created = new Set<string>()

    const register = (nodes: ExportNode[]) => {
        for (const node of nodes) {
            let el = existing.get(node.uuid)
            if (!el) {
                el = xml.createElement('BinderItem')
                el.setAttribute('UUID', node.uuid)
                el.setAttribute('Type', node.newType)
                el.setAttribute('Created', node.doc?.createdAt ? formatScrivenerDate(node.doc.createdAt) : now)
                el.setAttribute('Modified', node.doc?.updatedAt ? formatScrivenerDate(node.doc.updatedAt) : now)
                ensureChild(el, 'Title').textContent = node.title
                const meta = ensureChild(el, 'MetaData')
                ensureChild(meta, 'IncludeInCompile').textContent = node.doc?.includeInCompile === false ? 'No' : 'Yes'
                if (node.file) ensureChild(meta, 'FileExtension').textContent = node.file.ext
                if (TEXT_TYPES.has(node.newType)) {
                    ensureChild(ensureChild(el, 'TextSettings'), 'TextSelection').textContent = '0,0'
                }
                created.add(node.uuid)
            }
            elements.set(node.uuid, el)
            register(node.children)
        }
    }
    register(tree)

    if (JSON.stringify(originalShape(binderEl)) !== JSON.stringify(exportShape(tree))) {
        scrivxDirty = true
        const place = (container: Element, nodes: ExportNode[]) => {
            for (const el of Array.from(container.children)) {
                if (el.tagName === 'BinderItem') el.remove()
            }
            for (const node of nodes) {
                const el = elements.get(node.uuid)!
                const childrenEl = child(el, 'Children')
                if (node.children.length > 0) {
                    place(childrenEl ?? ensureChild(el, 'Children'), node.children)
                } else if (childrenEl) {
                    childrenEl.remove()
                }
                container.appendChild(el)
            }
        }
        place(binderEl, tree)

        // Items deleted in Rayuela leave the package with their files
        for (const uuid of existing.keys()) {
            if (usedUUIDs.has(uuid)) continue
            const prefix = (pkg.basePath + `Files/Data/${uuid}/`).toLowerCase()
            for (const file of Object.keys(zip.files)) {
                // Files and the folder entry itself
                if (file.toLowerCase().startsWith(prefix)) zip.remove(file)
            }
            textChanged = true
        }
    }

    // ── 4. Project-level definitions (created on demand) ────────────
    const nextId = (els: Element[]): string =>
        String(els.reduce((max, el) => Math.max(max, parseInt(el.getAttribute('ID') || '-1', 10) || 0), -1) + 1)

    const findByText = (els: Element[], name: string): Element | undefined =>
        els.find(el => (el.textContent || '').trim().toLowerCase() === name.trim().toLowerCase())

    const statusId = (name: string): string => {
        const container = ensureChild(ensureChild(root, 'StatusSettings'), 'StatusItems')
        const items = Array.from(container.children).filter(el => el.tagName === 'Status')
        const found = findByText(items, name)
        if (found) return found.getAttribute('ID') || '-1'
        const el = xml.createElement('Status')
        el.setAttribute('ID', nextId(items))
        el.textContent = name
        container.appendChild(el)
        return el.getAttribute('ID')!
    }

    const labelId = (name: string, hex: string): string => {
        const container = ensureChild(ensureChild(root, 'LabelSettings'), 'Labels')
        const items = Array.from(container.children).filter(el => el.tagName === 'Label')
        const found = findByText(items, name)
        if (found) return found.getAttribute('ID') || '-1'
        const el = xml.createElement('Label')
        el.setAttribute('ID', nextId(items))
        el.setAttribute('Color', hexToScrivenerColor(hex))
        el.textContent = name
        container.appendChild(el)
        return el.getAttribute('ID')!
    }

    const keywordId = (name: string): string => {
        const container = ensureChild(root, 'Keywords')
        const items = Array.from(container.children).filter(el => el.tagName === 'Keyword')
        const found = items.find(el => (child(el, 'Title')?.textContent || '').trim().toLowerCase() === name.trim().toLowerCase())
        if (found) return found.getAttribute('ID') || '0'
        const el = xml.createElement('Keyword')
        el.setAttribute('ID', nextId(items))
        ensureChild(el, 'Title').textContent = name
        ensureChild(el, 'Color').textContent = '0.5 0.5 0.5'
        container.appendChild(el)
        return el.getAttribute('ID')!
    }

    const ensureCustomField = (fieldId: string) => {
        const container = ensureChild(root, 'CustomMetaDataSettings')
        const items = Array.from(container.children).filter(el => el.tagName === 'MetaDataField')
        if (items.some(el => (el.getAttribute('ID') || child(el, 'ID')?.textContent) === fieldId)) return
        const field = project.metadata?.customFields?.find(f => f.id === fieldId)
        const el = xml.createElement('MetaDataField')
        el.setAttribute('ID', fieldId)
        el.setAttribute('Type', field?.type === 'checkbox' ? 'Checkbox' : field?.type === 'date' ? 'Date' : 'Text')
        el.setAttribute('Wraps', 'No')
        el.setAttribute('Align', 'Left')
        ensureChild(el, 'Title').textContent = field?.name || fieldId
        container.appendChild(el)
    }

    /** LabelID for a document: its first label, else a label named after its card color */
    const documentLabelId = (doc: RayDoc): string => {
        const first = doc.labels?.[0]
        if (first) {
            const original = first.match(/^scriv-label-(-?\d+)$/)
            if (original && !isNative) return original[1]
            const label = project.metadata?.labels?.find(l => l.id === first)
            if (label) return labelId(label.name, label.color)
        }
        if (doc.cardColor) {
            const color = RAYUELA_CARD_COLORS.find(c => c.value.toLowerCase() === doc.cardColor!.toLowerCase())
            return labelId(color?.name || doc.cardColor, doc.cardColor)
        }
        return '-1'
    }

    // ── 5. Scrivener styles available in the package ────────────────
    const styleIdByName = new Map<string, string>()
    const stylesXml = await readFile('Files/styles.xml')
    if (stylesXml) {
        const stylesDoc = new DOMParser().parseFromString(stylesXml, 'application/xml')
        for (const style of Array.from(stylesDoc.getElementsByTagName('Style'))) {
            const name = style.getAttribute('Name')
            const id = style.getAttribute('ID')
            // Character-only styles cannot be used as paragraph styles
            if (name && id && style.getAttribute('Type') !== 'Char') styleIdByName.set(name.toLowerCase(), id)
        }
    }
    const STYLE_NAMES: Record<string, string[]> = {
        h1: ['heading 1'], h2: ['heading 2'], h3: ['heading 3'], h4: ['heading 4'], h5: ['heading 5'], h6: ['heading 6'],
        blockquote: ['block quote', 'blockquote', 'quote'],
        code: ['code block', 'code'],
    }

    /** HTML → <file>.rtf (+ <file>.styles when the package has matching styles) */
    const writeRichText = (uuid: string, file: 'content' | 'notes', html: string) => {
        const styleIds: string[] = []
        const resolved = html.replace(/src=(["'])rayuela-img:\/\/([^"']+)\1/g, (match, _q, nodeId: string) => {
            const data = imageData.get(nodeId)
            return data ? `src="${data}"` : match
        })
        const rtf = htmlToRTF(rayuelaNotesToScrivener(resolved), {
            styleIndex: kind => {
                const id = (STYLE_NAMES[kind] || []).map(n => styleIdByName.get(n)).find(Boolean)
                if (!id) return undefined
                let index = styleIds.indexOf(id)
                if (index === -1) index = styleIds.push(id) - 1
                return index
            },
        })
        writeFile(`Files/Data/${uuid}/${file}.rtf`, rtf)
        if (styleIds.length > 0 && rtf.includes('<$Scr_Ps::')) {
            writeFile(`Files/Data/${uuid}/${file}.styles`, styleIds.join(','))
        } else {
            removeFile(`Files/Data/${uuid}/${file}.styles`)
        }
    }

    // ── 6. Per-item fields and files ────────────────────────────────
    onProgress?.('Writing documents...', 35)

    const writeItem = async (node: ExportNode) => {
        const el = elements.get(node.uuid)!
        const isNew = created.has(node.uuid)
        const dir = `Files/Data/${node.uuid}`

        if (isNew && node.file) {
            writeFile(`${dir}/content.${node.file.ext}`, node.file.base64, { base64: true })
        }

        const doc = node.doc
        if (!doc) return

        const comments = collectComments(doc, commentsMap)
        const current = docSyncSnapshot(doc, node.title, comments)
        items.set(doc.id, { uuid: node.uuid, itemType: el.getAttribute('Type') || node.newType, sync: current })
        const base: Record<string, string> = isNew ? {} : (doc.scrivenerMeta?.sync || current)
        const changed = (key: string) => base[key] !== current[key]
        const meta = () => ensureChild(el, 'MetaData')
        let touched = false

        if (!isNew && changed('title')) {
            setChildText(el, 'Title', node.title)
            touched = true
        }

        if (changed('status') && !(isNew && !current.status)) {
            setChildText(meta(), 'StatusID', current.status ? statusId(current.status) : null)
            touched = true
        }

        if ((changed('labels') || changed('cardColor')) && !(isNew && !current.labels && !current.cardColor)) {
            const id = documentLabelId(doc)
            setChildText(meta(), 'LabelID', id === '-1' ? null : id)
            touched = true
        }

        if (!isNew && changed('include')) {
            setChildText(meta(), 'IncludeInCompile', current.include === 'no' ? 'No' : 'Yes')
            touched = true
        }

        if (changed('keywords') && !(isNew && !current.keywords)) {
            child(el, 'Keywords')?.remove()
            if (doc.keywords && doc.keywords.length > 0) {
                const container = ensureChild(el, 'Keywords')
                for (const keyword of doc.keywords) {
                    const item = xml.createElement('KeywordID')
                    item.textContent = keywordId(keyword)
                    container.appendChild(item)
                }
            }
            touched = true
        }

        if (changed('custom') && !(isNew && current.custom === '[]')) {
            child(meta(), 'CustomMetaData')?.remove()
            const entries = Object.entries(doc.customMetadata || {})
                .filter(([, value]) => value !== '' && value !== undefined && value !== null)
            if (entries.length > 0) {
                const container = ensureChild(meta(), 'CustomMetaData')
                for (const [fieldId, value] of entries) {
                    ensureCustomField(fieldId)
                    const item = xml.createElement('MetaDataItem')
                    ensureChild(item, 'FieldID').textContent = fieldId
                    ensureChild(item, 'Value').textContent = typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value)
                    container.appendChild(item)
                }
            }
            touched = true
        }

        if (changed('related') && !(isNew && !current.related)) {
            child(el, 'Bookmarks')?.remove()
            const targets = (doc.relatedDocuments || [])
                .map(id => uuidByDocId.get(id))
                .filter((uuid): uuid is string => !!uuid)
            if (targets.length > 0) {
                const container = ensureChild(el, 'Bookmarks')
                for (const uuid of targets) {
                    const bookmark = xml.createElement('Bookmark')
                    bookmark.setAttribute('BinderUUID', uuid)
                    container.appendChild(bookmark)
                }
            }
            touched = true
        }

        // ── Files ──
        if (changed('synopsis') && !(isNew && !(doc.synopsis || '').trim())) {
            const synopsis = (doc.synopsis || '').trim()
            if (synopsis) writeFile(`${dir}/synopsis.txt`, synopsis)
            else removeFile(`${dir}/synopsis.txt`)
            touched = true
            textChanged = true
        }

        if (changed('notes') && !(isNew && !doc.notes)) {
            if (doc.notes && doc.notes.trim()) writeRichText(node.uuid, 'notes', notesToHtml(doc.notes))
            else {
                removeFile(`${dir}/notes.rtf`)
                removeFile(`${dir}/notes.styles`)
            }
            touched = true
            textChanged = true
        }

        const isText = TEXT_TYPES.has(el.getAttribute('Type') || 'Text')
        let rewriteContent = isText && changed('content') && !(isNew && !doc.content)

        if (changed('comments') && !(isNew && comments.length === 0)) {
            // Attributes Rayuela does not edit come from the original file
            const originalAttrs = new Map<string, { author?: string; color?: string }>()
            const originalXml = await readFile(`${dir}/content.comments`)
            if (originalXml) {
                const parsed = new DOMParser().parseFromString(originalXml, 'application/xml')
                for (const c of Array.from(parsed.querySelectorAll('Comment, Footnote'))) {
                    const id = c.getAttribute('ID')
                    if (id) originalAttrs.set(id, { author: c.getAttribute('Author') || undefined, color: c.getAttribute('Color') || undefined })
                }
            }

            if (comments.length > 0) {
                const body = comments.map(c => {
                    const original = originalAttrs.get(c.id)
                    const author = original?.author || c.author
                    const color = [original?.color, c.color].find(v => v && /^[\d.]+ [\d.]+ [\d.]+$/.test(v))
                        || (c.isFootnote ? '0.949769 0.949769 0.949769' : '0.992157 0.960784 0.611765')
                    const attrs = [
                        `ID="${xmlAttr(c.id)}"`,
                        ...(author ? [`Author="${xmlAttr(author)}"`] : []),
                        ...(c.isFootnote ? ['Footnote="Yes"'] : []),
                        `Color="${color}"`,
                    ]
                    const rtf = textToRTF(c.content || '').replace(/]]>/g, ']]]]><![CDATA[>')
                    return `    <Comment ${attrs.join(' ')}><![CDATA[${rtf}]]></Comment>`
                }).join('\n')
                writeFile(`${dir}/content.comments`, `<?xml version="1.0" encoding="UTF-8"?>\n<Comments>\n${body}\n</Comments>\n`)
            } else {
                removeFile(`${dir}/content.comments`)
            }

            if (isText && !rewriteContent) {
                const currentIds = new Set(comments.map(c => c.id))
                const onlyRemovals = comments.every(c => originalAttrs.has(c.id))
                const originalRtf = onlyRemovals ? await readFile(`${dir}/content.rtf`) : null
                if (originalRtf !== null) {
                    // Drop the anchors of deleted comments without touching the rest of the text
                    let patched = originalRtf
                    for (const id of originalAttrs.keys()) {
                        if (currentIds.has(id)) continue
                        const anchor = new RegExp(
                            `\\{\\\\field\\{\\\\\\*\\\\fldinst\\{HYPERLINK "scrivcmt://${id}"\\}\\}\\{\\\\fldrslt ((?:[^{}\\\\]|\\\\[\\s\\S])*)\\}\\}`, 'g')
                        patched = patched.replace(anchor, '$1')
                    }
                    if (patched !== originalRtf) writeFile(`${dir}/content.rtf`, patched)
                } else {
                    rewriteContent = true
                }
            }
            touched = true
            textChanged = true
        }

        if (rewriteContent) {
            writeRichText(node.uuid, 'content', injectCommentAnchors(doc.content || '', comments))
            touched = true
            textChanged = true
        }

        if (touched) {
            scrivxDirty = true
            if (!isNew) el.setAttribute('Modified', now)
        }
    }

    const items: ScrivenerExportResult['items'] = new Map()
    const all: ExportNode[] = []
    const flatten = (nodes: ExportNode[]) => nodes.forEach(n => { all.push(n); flatten(n.children) })
    flatten(tree)
    for (let i = 0; i < all.length; i++) {
        await writeItem(all[i])
        if (i % 25 === 0) onProgress?.('Writing documents...', 35 + Math.round((i / all.length) * 45))
    }

    // ── 7. Project bookmarks ────────────────────────────────────────
    try {
        const { useSnapshotStore } = await import('../stores/snapshots')
        const wanted = [...new Set(
            useSnapshotStore.getState().bookmarks
                .filter(b => b.projectId === project.id)
                .map(b => uuidByDocId.get(b.id))
                .filter((uuid): uuid is string => !!uuid)
        )]
        const container = child(root, 'ProjectBookmarks')
        // Bookmarks to files or web pages are not Rayuela's to change
        const isInternal = (b: Element) => {
            const uuid = b.getAttribute('BinderUUID')
            return !!uuid && (existing.has(uuid) || usedUUIDs.has(uuid))
        }
        const original = container
            ? Array.from(container.children).filter(isInternal).map(b => b.getAttribute('BinderUUID')!)
            : []
        if ([...original].sort().join('|') !== [...wanted].sort().join('|')) {
            const target = container ?? ensureChild(root, 'ProjectBookmarks')
            for (const b of Array.from(target.children)) {
                if (isInternal(b)) b.remove()
            }
            for (const uuid of wanted) {
                const bookmark = xml.createElement('Bookmark')
                bookmark.setAttribute('BinderUUID', uuid)
                target.appendChild(bookmark)
            }
            if (target.children.length === 0) target.remove()
            scrivxDirty = true
        }
    } catch (err) {
        debugLog('[ScrivenerExporter] Bookmarks not available:', err)
    }

    // ── 8. Project file ─────────────────────────────────────────────
    onProgress?.('Writing project file...', 85)
    if (scrivxDirty) {
        if (!isNative) {
            root.setAttribute('Modified', now)
            root.setAttribute('ModID', newScrivenerUUID())
        }
        const serialized = new XMLSerializer().serializeToString(xml).replace(/^\s*<\?xml[^>]*\?>\s*/, '')
        zip.file(pkg.scrivxPath, `${xmlDeclaration}\n${serialized}\n`)
    }
    if (textChanged && !isNative) {
        // Scrivener rebuilds its search index when it is missing
        pkg = openScrivenerPackage(zip)
        removeFile('Files/search.indexes')
    }

    onProgress?.('Creating ZIP file...', 90)
    const blob = await zip.generateAsync({
        type: 'blob',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
        mimeType: 'application/zip',
    })

    const packageName = sanitizeProjectName(isNative ? projectName : project.scrivener?.projectName || projectName)
    debugLog(`[ScrivenerExporter] Export complete: ${documentCount} documents, ${entityCount} entities, ${blob.size} bytes`)
    onProgress?.('Export complete!', 100)
    trackScrivenerExport()

    return { blob, filename: `${packageName}.scriv.zip`, documentCount, entityCount, items }
}
