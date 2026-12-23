/**
 * Scrivener Importer Service
 *
 * Handles transparent import of:
 * - .ray files (Rayuela native JSON)
 * - .scriv projects (Scrivener 3 packages, zipped or as a folder)
 *
 * The binder is mirrored 1:1 (every BinderItem becomes a node, including research
 * files Rayuela cannot edit) and each document remembers its Scrivener UUID plus a
 * snapshot of the imported values. Together with the original package, which is kept
 * aside, this lets the exporter write changes back without losing anything.
 */

import JSZip from 'jszip'
import type {
    Project, Document, BinderNode, DocumentComment, ScrivenerDocMeta,
    BibliographyEntry, ProjectAsset, CustomField, Label,
} from '../stores/editor'
import { createEmptyMetadata, createEmptyCorkboard } from '../stores/editor'
import type { Entity, EntityType } from '../stores/entities'
import { debugLog } from '../utils/debug'
import type { Snapshot } from '../stores/snapshots'
import { scrivenerNotesToRayuela } from './scrivenerInlineNotes'
import { parseRTF } from './rtfParser'
import type { ImageLookup } from './rtfParser'
import { isMetadataDocument, extractMetadataFromContent, detectEntityType } from './scrivenerMetadata'
import type { ExtractedMetadata } from './scrivenerMetadata'
import { trackScrivenerImport, trackProjectImport } from './telemetry'
import {
    openScrivenerPackage, saveScrivenerSource, parseScrivenerDate, scrivenerColorToHex,
    nearestCardColor, mapScrivenerStatusToRayuela, docSyncSnapshot,
} from './scrivenerPackage'
import type { ScrivenerPackage } from './scrivenerPackage'

// ============================================================
// TYPES
// ============================================================

export interface ScrivenerBinderItem {
    uuid: string
    numericId?: string  // Scrivener 2 numeric ID attribute, used for file paths in Files/Docs/
    type: string        // Text, Folder, DraftFolder, ResearchFolder, TrashFolder, Image, PDF, Other…
    title: string
    children: ScrivenerBinderItem[]
    created?: string
    modified?: string
    // Scrivener metadata
    labelId?: string
    statusId?: string
    sectionType?: string
    includeInCompile?: boolean
    iconFileName?: string
    customMetadata?: Record<string, string>
    fileExtension?: string  // For non-text items
    keywordIds?: string[]
    // Bookmarks (internal references)
    bookmarks?: string[]  // Array of BinderUUIDs
    // Media settings for images
    mediaSettings?: {
        scaleFactor?: number
        rotation?: number
    }
}

interface ImportResult {
    project: Project
    documents: Document[]
    entities?: Entity[]  // Extracted entities from Scrivener
    /** Document IDs of Scrivener project bookmarks */
    bookmarks?: string[]
    /** Scrivener snapshots, as entries for the version history */
    snapshots?: Snapshot[]
}

/** Parsed project-level settings from .scrivx */
interface ScrivxSettings {
    labels: Map<string, { name: string; color?: string }>   // ID → {name, color "r g b"}
    statuses: Map<string, string>                            // ID → name
    customMetaFields: Map<string, string>                    // fieldID → title
    customMetaTypes: Map<string, string>                     // fieldID → Scrivener type
    keywords: Map<string, string>                            // ID → title
    projectBookmarks: string[]                               // BinderUUIDs of project-level bookmarks
}

// Re-export types used by consumers
export type { ImportResult, ImageLookup, ExtractedMetadata }

const FOLDER_TYPES = new Set(['Folder', 'DraftFolder', 'ResearchFolder', 'TrashFolder', 'Root'])
const IMAGE_EXTENSIONS: Record<string, string> = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
    webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml',
}
const TEXT_EXTENSIONS = new Set([
    'txt', 'md', 'markdown', 'yaml', 'yml', 'json', 'xml', 'html', 'htm', 'css', 'js', 'ts',
    'tex', 'latex', 'bib', 'cls', 'sty', 'def', 'csv', 'tsv', 'lua', 'py', 'rb', 'sh', 'r',
    'qmd', 'rmd', 'opml', 'fountain', 'ini', 'toml', 'csl',
])

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function plainText(html: string): string {
    return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
}

// ============================================================
// SCRIVX XML PARSER
// ============================================================

function childElement(parent: Element, name: string): Element | null {
    for (const child of Array.from(parent.children)) {
        if (child.tagName === name) return child
    }
    return null
}

function childText(parent: Element | null, name: string): string | undefined {
    if (!parent) return undefined
    const value = childElement(parent, name)?.textContent?.trim()
    return value || undefined
}

export function parseScrivxXML(xmlContent: string): ScrivenerBinderItem[] {
    const parser = new DOMParser()
    const doc = parser.parseFromString(xmlContent, 'application/xml')

    const parseError = doc.querySelector('parsererror')
    if (parseError) {
        console.error('[ScrivenerImporter] XML parse error:', parseError.textContent)
        throw new Error('Invalid Scrivener XML file')
    }

    const binderElement = doc.querySelector('Binder')
    if (!binderElement) {
        console.warn('[ScrivenerImporter] No Binder element found')
        return []
    }

    function parseBinderItem(element: Element): ScrivenerBinderItem {
        const uuid = element.getAttribute('UUID') || element.getAttribute('ID') || ''
        const numericId = element.getAttribute('ID') || undefined
        const type = element.getAttribute('Type') || 'Text'
        const title = childElement(element, 'Title')?.textContent?.trim() || 'Untitled'

        const metaElement = childElement(element, 'MetaData')
        let includeInCompile: boolean | undefined
        const customMetadata: Record<string, string> = {}

        const includeText = childText(metaElement, 'IncludeInCompile')
        if (includeText) includeInCompile = includeText.toLowerCase() === 'yes'

        const customMeta = metaElement ? childElement(metaElement, 'CustomMetaData') : null
        if (customMeta) {
            for (const item of Array.from(customMeta.children)) {
                const fieldId = childText(item, 'FieldID')
                const value = childText(item, 'Value')
                if (fieldId && value) customMetadata[fieldId] = value
            }
        }

        // Media settings live next to MetaData in Scrivener 3 (inside it in older files)
        const mediaEl = childElement(element, 'MediaSettings') || (metaElement && childElement(metaElement, 'MediaSettings'))
        let mediaSettings: { scaleFactor?: number; rotation?: number } | undefined
        if (mediaEl) {
            const scale = parseFloat(childText(mediaEl, 'ImageScaleFactor') || '')
            const rotation = parseInt(childText(mediaEl, 'ImageRotation') || '', 10)
            mediaSettings = {}
            if (!isNaN(scale)) mediaSettings.scaleFactor = scale
            if (!isNaN(rotation)) mediaSettings.rotation = rotation
        }

        const bookmarksEl = childElement(element, 'Bookmarks')
        const bookmarks = bookmarksEl
            ? Array.from(bookmarksEl.children)
                .map(bm => bm.getAttribute('BinderUUID'))
                .filter((v): v is string => !!v)
            : []

        const keywordsEl = childElement(element, 'Keywords')
        const keywordIds = keywordsEl
            ? Array.from(keywordsEl.children)
                .map(k => k.textContent?.trim())
                .filter((v): v is string => !!v)
            : []

        const childrenContainer = childElement(element, 'Children')
        const children = childrenContainer
            ? Array.from(childrenContainer.children).filter(c => c.tagName === 'BinderItem').map(parseBinderItem)
            : []

        return {
            uuid,
            numericId,
            type,
            title,
            children,
            created: element.getAttribute('Created') || undefined,
            modified: element.getAttribute('Modified') || undefined,
            labelId: childText(metaElement, 'LabelID'),
            statusId: childText(metaElement, 'StatusID'),
            sectionType: childText(metaElement, 'SectionType'),
            includeInCompile,
            iconFileName: childText(metaElement, 'IconFileName'),
            customMetadata: Object.keys(customMetadata).length > 0 ? customMetadata : undefined,
            fileExtension: childText(metaElement, 'FileExtension'),
            keywordIds: keywordIds.length > 0 ? keywordIds : undefined,
            bookmarks: bookmarks.length > 0 ? bookmarks : undefined,
            mediaSettings,
        }
    }

    return Array.from(binderElement.children)
        .filter(c => c.tagName === 'BinderItem')
        .map(parseBinderItem)
}

/**
 * Parse project-level settings from .scrivx XML:
 * LabelSettings, StatusSettings, CustomMetaDataSettings, Keywords, ProjectBookmarks
 */
export function parseScrivxSettings(xmlContent: string): ScrivxSettings {
    const parser = new DOMParser()
    const doc = parser.parseFromString(xmlContent, 'application/xml')

    const labels = new Map<string, { name: string; color?: string }>()
    const statuses = new Map<string, string>()
    const customMetaFields = new Map<string, string>()
    const customMetaTypes = new Map<string, string>()
    const keywords = new Map<string, string>()

    for (const el of Array.from(doc.querySelectorAll('LabelSettings Label'))) {
        const id = el.getAttribute('ID')
        if (id) labels.set(id, { name: el.textContent?.trim() || '', color: el.getAttribute('Color') || undefined })
    }

    for (const el of Array.from(doc.querySelectorAll('StatusSettings Status'))) {
        const id = el.getAttribute('ID')
        if (id) statuses.set(id, el.textContent?.trim() || '')
    }

    // Scrivener 3: <MetaDataField ID="x" Type="Text"><Title>…</Title></MetaDataField>
    // (older Rayuela exports wrote ID/Type as child elements)
    for (const el of Array.from(doc.querySelectorAll('CustomMetaDataSettings MetaDataField'))) {
        const id = el.getAttribute('ID') || childText(el, 'ID')
        const title = childText(el, 'Title')
        if (id) {
            customMetaFields.set(id, title || id)
            customMetaTypes.set(id, el.getAttribute('Type') || childText(el, 'Type') || 'Text')
        }
    }

    // Project keywords: <Keywords><Keyword ID="1"><Title>…</Title></Keyword></Keywords>
    for (const el of Array.from(doc.querySelectorAll('ScrivenerProject > Keywords Keyword'))) {
        const id = el.getAttribute('ID')
        const title = childText(el, 'Title') || (el.children.length === 0 ? el.textContent?.trim() : undefined)
        if (id && title) keywords.set(id, title)
    }

    const projectBookmarks: string[] = []
    for (const el of Array.from(doc.querySelectorAll('ProjectBookmarks Bookmark'))) {
        const binderUUID = el.getAttribute('BinderUUID')
        if (binderUUID) projectBookmarks.push(binderUUID)
    }

    debugLog('[ScrivenerImporter] Parsed settings:', {
        labels: labels.size,
        statuses: statuses.size,
        customMetaFields: customMetaFields.size,
        keywords: keywords.size,
        projectBookmarks: projectBookmarks.length
    })

    return { labels, statuses, customMetaFields, customMetaTypes, keywords, projectBookmarks }
}

// ============================================================
// PACKAGE READERS
// ============================================================

async function readText(pkg: ScrivenerPackage, relativePaths: string[]): Promise<string | undefined> {
    for (const rel of relativePaths) {
        const real = pkg.resolve(rel)
        if (!real) continue
        try {
            const content = await pkg.zip.file(real)?.async('string')
            if (content !== undefined && content !== null) return content
        } catch { /* try next */ }
    }
    return undefined
}

function dataPaths(item: ScrivenerBinderItem, file: string, legacySuffix?: string): string[] {
    const paths = [`Files/Data/${item.uuid}/${file}`]
    if (item.numericId && item.numericId !== item.uuid) {
        paths.push(`Files/Data/${item.numericId}/${file}`)
    }
    if (legacySuffix !== undefined) {
        // Scrivener 2 layout: Files/Docs/12.rtf, 12_notes.rtf, 12_synopsis.txt
        for (const id of [item.uuid, item.numericId]) {
            if (id) paths.push(`Files/Docs/${id}${legacySuffix}`, `Docs/${id}${legacySuffix}`)
        }
    }
    return paths
}

/**
 * Load all images from the package into a lookup map (UUID → data URL)
 */
async function loadImages(pkg: ScrivenerPackage): Promise<ImageLookup> {
    const imageLookup: ImageLookup = new Map()

    for (const path of pkg.files) {
        const match = path.replace(/\\/g, '/').match(/Files\/Data\/([^/]+)\/content\.(\w+)$/i)
        if (!match) continue
        const mimeType = IMAGE_EXTENSIONS[match[2].toLowerCase()]
        if (!mimeType) continue
        try {
            const imgData = await pkg.zip.file(path)?.async('base64')
            if (imgData) imageLookup.set(match[1], `data:${mimeType};base64,${imgData}`)
        } catch (err) {
            console.warn(`[ScrivenerImporter] Failed to load image: ${path}`, err)
        }
    }

    return imageLookup
}

/** Files/styles.xml: style ID → style name */
async function loadStyleNames(pkg: ScrivenerPackage): Promise<Map<string, string>> {
    const names = new Map<string, string>()
    const xml = await readText(pkg, ['Files/styles.xml'])
    if (!xml) return names
    try {
        const doc = new DOMParser().parseFromString(xml, 'application/xml')
        for (const el of Array.from(doc.querySelectorAll('Style'))) {
            const id = el.getAttribute('ID')
            const name = el.getAttribute('Name')
            if (id && name) names.set(id, name)
        }
    } catch { /* styles are optional */ }
    return names
}

/**
 * Parse content.comments. In Scrivener the comment body is RTF and the commented text
 * is the `scrivcmt://ID` link in content.rtf; older Rayuela exports put the quoted
 * selection in the first paragraph of the body.
 */
async function loadComments(pkg: ScrivenerPackage, item: ScrivenerBinderItem): Promise<DocumentComment[] | undefined> {
    const xmlContent = await readText(pkg, dataPaths(item, 'content.comments'))
    if (!xmlContent) return undefined

    try {
        const doc = new DOMParser().parseFromString(xmlContent, 'application/xml')
        if (doc.querySelector('parsererror')) {
            console.warn('[ScrivenerImporter] Comments XML parse error')
            return undefined
        }

        const comments: DocumentComment[] = []
        for (const el of Array.from(doc.querySelectorAll('Comment, Footnote'))) {
            const id = el.getAttribute('ID') || crypto.randomUUID()
            const author = el.getAttribute('Author') || 'Unknown'
            const isFootnote = el.tagName === 'Footnote' || el.getAttribute('Footnote')?.toLowerCase() === 'yes'
            const color = el.getAttribute('Color') || undefined

            let content = el.textContent || ''
            let selectedText: string | undefined

            if (content.includes('{\\rtf')) {
                try {
                    const html = await parseRTF(content)
                    const tmp = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').body.firstElementChild!
                    const paragraphs = Array.from(tmp.children).filter(p => (p.textContent || '').trim())
                    const first = (paragraphs[0]?.textContent || '').trim()
                    const quoted = first.match(/^"([\s\S]+)"$/)
                    if (quoted && paragraphs.length > 1) {
                        selectedText = quoted[1].trim()
                        paragraphs.shift()
                    }
                    content = paragraphs.map(p => (p.textContent || '').trim()).join('\n')
                } catch {
                    content = content.replace(/{\\rtf[\s\S]*}/, '').trim()
                }
            } else {
                content = content.trim()
            }

            comments.push({ id, author, content, selectedText, isFootnote, color })
        }

        return comments.length > 0 ? comments : undefined
    } catch {
        return undefined
    }
}

/**
 * Remove the `scrivcmt://` anchors from the HTML (Rayuela stores the commented text on
 * the comment itself) and return the anchored text per comment ID.
 */
function extractCommentAnchors(html: string): { html: string; anchors: Map<string, string> } {
    const anchors = new Map<string, string>()
    if (!html.includes('scrivcmt://')) return { html, anchors }

    const parsed = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html')
    const container = parsed.body.firstElementChild
    if (!container) return { html, anchors }

    for (const link of Array.from(container.querySelectorAll('a[href^="scrivcmt://"]'))) {
        const id = (link.getAttribute('href') || '').replace('scrivcmt://', '')
        const text = link.textContent || ''
        if (id && text) anchors.set(id, (anchors.get(id) || '') + text)
        link.replaceWith(...Array.from(link.childNodes))
    }
    return { html: container.innerHTML, anchors }
}

/**
 * Load bibliography from CSL-JSON files
 */
async function loadBibliography(pkg: ScrivenerPackage): Promise<BibliographyEntry[] | undefined> {
    const bibliography: BibliographyEntry[] = []

    for (const path of pkg.files) {
        if (!path.endsWith('.json') || !path.includes('Data')) continue
        try {
            const content = await pkg.zip.file(path)?.async('string')
            if (!content) continue

            const data = JSON.parse(content)
            const entries = Array.isArray(data) ? data : [data]

            for (const entry of entries) {
                // Validate it looks like a CSL-JSON entry
                if (entry && entry.id && entry.title) {
                    const year = entry.issued?.['date-parts']?.[0]?.[0] || parseInt(entry.issued?.literal, 10)
                    bibliography.push({
                        id: String(entry.id),
                        type: mapCSLType(entry.type),
                        title: entry.title,
                        authors: (entry.author || []).map((a: { family?: string; given?: string }) => ({
                            family: a.family || '',
                            given: a.given || ''
                        })),
                        year: typeof year === 'number' && !isNaN(year) ? year : undefined,
                        journal: entry['container-title'],
                        publisher: entry.publisher,
                        doi: entry.DOI,
                        url: entry.URL
                    })
                }
            }
        } catch {
            // Not valid JSON or not CSL format - skip
        }
    }

    return bibliography.length > 0 ? bibliography : undefined
}

/**
 * Map CSL type to our simplified types
 */
function mapCSLType(cslType: string | undefined): BibliographyEntry['type'] {
    const typeMap: Record<string, BibliographyEntry['type']> = {
        'article-journal': 'article',
        'article': 'article',
        'book': 'book',
        'chapter': 'chapter',
        'paper-conference': 'conference',
        'thesis': 'thesis',
        'webpage': 'web'
    }
    return typeMap[cslType || ''] || 'other'
}

// ============================================================
// PACKAGE → PROJECT
// ============================================================

/** Options for reading a project again over one that is already open in Rayuela */
export interface ScrivenerImportOptions {
    /** Use this id for the project instead of a new one */
    projectId?: string
    /** Scrivener UUID → Rayuela document id to reuse for that item */
    documentIds?: Map<string, string>
    /** Id under which the original package is kept (defaults to the project id) */
    sourceId?: string
    /** false: do not store the package as the project's reference copy (the caller will) */
    keepSource?: boolean
}

async function parseScrivenerPackage(zip: JSZip, fallbackName: string, options: ScrivenerImportOptions = {}): Promise<ImportResult> {
    const pkg = openScrivenerPackage(zip)
    debugLog('[ScrivenerImporter] Found scrivx at:', pkg.scrivxPath, 'basePath:', pkg.basePath)

    const scrivxContent = await zip.file(pkg.scrivxPath)?.async('string')
    if (!scrivxContent) {
        throw new Error('Could not read project.scrivx file')
    }

    const binderItems = parseScrivxXML(scrivxContent)
    const settings = parseScrivxSettings(scrivxContent)
    const [imageLookup, styleNamesById] = await Promise.all([loadImages(pkg), loadStyleNames(pkg)])
    debugLog('[ScrivenerImporter] Binder items:', binderItems.length, 'images:', imageLookup.size)

    const scrivxName = pkg.scrivxPath.substring(pkg.basePath.length).replace(/\.scrivx$/i, '')
    const projectTitle = scrivxName && scrivxName.toLowerCase() !== 'project'
        ? scrivxName
        : fallbackName.replace(/\.zip$/i, '').replace(/\.scriv$/i, '') || 'Untitled'
    const now = new Date().toISOString()
    const projectId = options.projectId || crypto.randomUUID()

    const documents: Document[] = []
    const importedSnapshots: Snapshot[] = []
    const documentMap = new Map<string, string>()          // Scrivener UUID → document ID
    const itemsByDocId = new Map<string, ScrivenerBinderItem>()
    const nodeTitles = new Map<string, string>()           // document ID → title shown in the binder
    const extractedMeta: ExtractedMetadata = {}
    const extractedEntities: Entity[] = []
    const assets: ProjectAsset[] = []

    // ── Project-level definitions ──
    const projectLabels: Label[] = []
    for (const [id, label] of settings.labels) {
        if (id === '-1') continue
        const hex = scrivenerColorToHex(label.color)
        projectLabels.push({ id: `scriv-label-${id}`, name: label.name || `Label ${id}`, color: hex || '#78716c' })
    }

    const customFields: CustomField[] = []
    for (const [id, title] of settings.customMetaFields) {
        const type = (settings.customMetaTypes.get(id) || 'Text').toLowerCase()
        customFields.push({
            id,
            name: title,
            type: type === 'checkbox' ? 'checkbox' : type === 'date' ? 'date' : 'text',
        })
    }

    interface Context {
        inDraft: boolean
        inResearch: boolean
        entity: EntityType | null
    }

    async function loadStyledRtf(item: ScrivenerBinderItem, file: string, legacySuffix: string): Promise<string> {
        const rtf = await readText(pkg, dataPaths(item, file, legacySuffix))
        if (!rtf) return ''
        let styleNames: string[] | undefined
        const stylesFile = await readText(pkg, dataPaths(item, file.replace(/\.rtf$/, '.styles')))
        if (stylesFile) {
            styleNames = stylesFile.trim().split(',').map(id => styleNamesById.get(id.trim()) || '')
        }
        try {
            return scrivenerNotesToRayuela(await parseRTF(rtf, imageLookup, undefined, { styleNames }))
        } catch (err) {
            console.warn(`[ScrivenerImporter] Failed to parse ${file} of "${item.title}"`, err)
            return ''
        }
    }

    /** Scrivener snapshots: Snapshots/<UUID>.snapshots/index.xml + one RTF per snapshot, named after its date */
    async function loadSnapshots(item: ScrivenerBinderItem, docId: string): Promise<void> {
        const folder = `Snapshots/${item.uuid}.snapshots`
        const index = await readText(pkg, [`${folder}/index.xml`])
        if (!index) return
        const xml = new DOMParser().parseFromString(index, 'application/xml')
        if (xml.querySelector('parsererror')) return
        for (const el of Array.from(xml.getElementsByTagName('Snapshot'))) {
            const date = el.getElementsByTagName('Date')[0]?.textContent?.trim() || ''
            const title = el.getElementsByTagName('Title')[0]?.textContent?.trim() || ''
            const file = date.replace(/[ :]/g, '-').replace(/-([+-]\d{4})$/, '$1')
            const rtf = file ? await readText(pkg, [`${folder}/${file}.rtf`]) : undefined
            if (!rtf) continue
            try {
                const content = scrivenerNotesToRayuela(await parseRTF(rtf, imageLookup))
                const text = plainText(content)
                importedSnapshots.push({
                    id: `scriv-${item.uuid}-${file}`,
                    documentId: docId,
                    title: item.title,
                    content,
                    wordCount: text.split(/\s+/).filter(Boolean).length,
                    charCount: content.length,
                    createdAt: parseScrivenerDate(date) || new Date().toISOString(),
                    type: 'manual',
                    label: title || undefined,
                })
            } catch (err) {
                console.warn(`[ScrivenerImporter] Failed to read a snapshot of "${item.title}"`, err)
            }
        }
    }

    async function convertBinderItem(item: ScrivenerBinderItem, depth: number, parent: Context): Promise<BinderNode> {
        const isFolder = FOLDER_TYPES.has(item.type)
        const isText = item.type === 'Text'
        const ext = (item.fileExtension || '').toLowerCase()
        const ctx: Context = {
            inDraft: parent.inDraft || item.type === 'DraftFolder',
            inResearch: parent.inResearch || item.type === 'ResearchFolder',
            entity: (isFolder ? detectEntityType(item.title) : null) || parent.entity,
        }

        // Rayuela identifies its trash by name
        const title = item.type === 'TrashFolder' ? 'Trash' : item.title

        const docId = options.documentIds?.get(item.uuid) || crypto.randomUUID()
        documentMap.set(item.uuid, docId)

        // ── Content ──
        let content = ''
        if (isFolder || isText) {
            content = await loadStyledRtf(item, 'content.rtf', '.rtf')
        } else if (imageLookup.has(item.uuid)) {
            content = `<img src="${imageLookup.get(item.uuid)!}" alt="${escapeHtml(item.title).replace(/"/g, '&quot;')}" />`
            if (ctx.inResearch) {
                assets.push({
                    id: item.uuid,
                    name: item.title,
                    type: 'image',
                    data: imageLookup.get(item.uuid)!,
                    metadata: item.mediaSettings,
                })
            }
        } else if (TEXT_EXTENSIONS.has(ext)) {
            const text = await readText(pkg, dataPaths(item, `content.${ext}`))
            if (text) content = `<pre><code class="language-${ext}">${escapeHtml(text)}</code></pre>`
        }
        if (!content && !isFolder && !isText) {
            // File Rayuela cannot show (PDF, media…): it stays inside the Scrivener package
            const fileName = ext ? `${item.title}.${ext}` : item.title
            content = `<p><em>📎 ${escapeHtml(fileName)} — Scrivener ${escapeHtml(item.type)}</em></p>`
        }

        // ── Synopsis, notes, comments ──
        const [synopsisRaw, notes, comments] = await Promise.all([
            readText(pkg, dataPaths(item, 'synopsis.txt', '_synopsis.txt')),
            loadStyledRtf(item, 'notes.rtf', '_notes.rtf'),
            loadComments(pkg, item),
        ])
        const synopsis = synopsisRaw?.trim() || undefined

        const anchored = extractCommentAnchors(content)
        content = anchored.html
        if (comments) {
            for (const comment of comments) {
                if (!comment.selectedText) comment.selectedText = anchored.anchors.get(comment.id)
            }
        }

        // ── Metadata ──
        const statusName = item.statusId ? settings.statuses.get(item.statusId) : undefined
        let status = statusName !== undefined ? mapScrivenerStatusToRayuela(statusName) : undefined
        if (status === 'None') status = undefined

        const label = item.labelId && item.labelId !== '-1' ? settings.labels.get(item.labelId) : undefined
        const cardColor = label ? nearestCardColor(scrivenerColorToHex(label.color)) : undefined

        let customMetadata: Record<string, string | boolean | number> | undefined
        let namedCustomMetadata: Record<string, string> | undefined
        if (item.customMetadata) {
            customMetadata = {}
            namedCustomMetadata = {}
            for (const [fieldId, value] of Object.entries(item.customMetadata)) {
                const isCheckbox = (settings.customMetaTypes.get(fieldId) || '').toLowerCase() === 'checkbox'
                customMetadata[fieldId] = isCheckbox ? /^(yes|true|1)$/i.test(value) : value
                namedCustomMetadata[settings.customMetaFields.get(fieldId) || fieldId] = value
            }
        }

        const keywords = item.keywordIds
            ?.map(id => settings.keywords.get(id))
            .filter((k): k is string => !!k)

        const scrivenerMeta: ScrivenerDocMeta = {
            labelId: item.labelId,
            statusId: item.statusId,
            sectionType: item.sectionType,
            includeInCompile: item.includeInCompile,
            iconFileName: item.iconFileName,
            customMetadata: namedCustomMetadata,
            uuid: item.uuid,
            itemType: item.type,
            fileExtension: item.fileExtension,
            statusName,
            labelName: label?.name,
        }

        const text = plainText(content)
        const doc: Document = {
            id: docId,
            title,
            content,
            synopsis,
            notes: notes || undefined,
            comments,
            status,
            cardColor,
            // Scrivener only compiles the Draft folder
            // …and writes <IncludeInCompile> only when it is Yes: a missing element means No
            includeInCompile: ctx.inDraft && (isFolder || isText) ? item.includeInCompile === true : false,
            scrivenerMeta,
            wordCount: text.split(/\s+/).filter(Boolean).length,
            charCount: text.length,
            createdAt: parseScrivenerDate(item.created) || now,
            updatedAt: parseScrivenerDate(item.modified) || now,
            customMetadata,
            labels: label ? [`scriv-label-${item.labelId}`] : undefined,
            keywords: keywords && keywords.length > 0 ? keywords : undefined,
        }
        documents.push(doc)
        if (isText) await loadSnapshots(item, docId)
        itemsByDocId.set(docId, item)
        nodeTitles.set(docId, title)

        // ── Project metadata & entities (extracted, the documents are always kept) ──
        if (isText && isMetadataDocument(item.title)) {
            const meta = extractMetadataFromContent(content, item.title, imageLookup, item.uuid)
            if (meta.author && !extractedMeta.author) extractedMeta.author = meta.author
            if (meta.isbn && !extractedMeta.isbn) extractedMeta.isbn = meta.isbn
            if (meta.publisher && !extractedMeta.publisher) extractedMeta.publisher = meta.publisher
            if (meta.coverImage && !extractedMeta.coverImage) extractedMeta.coverImage = meta.coverImage
            if (meta.title && !extractedMeta.title) extractedMeta.title = meta.title
        }

        if (isText && parent.entity) {
            extractedEntities.push({
                id: crypto.randomUUID(),
                name: item.title,
                type: parent.entity,
                description: text.slice(0, 500),
                notes: synopsis || '',
                tags: item.customMetadata ? Object.values(item.customMetadata).filter(v => v.length < 50) : [],
                urls: [],
                projectId,
                createdAt: now,
                updatedAt: now
            })
        }

        // ── Binder node ──
        const children: BinderNode[] = []
        for (const child of item.children) {
            children.push(await convertBinderItem(child, depth + 1, ctx))
        }

        if (isFolder || children.length > 0) {
            return {
                type: 'folder',
                id: crypto.randomUUID(),
                name: title,
                children,
                documentId: docId,
                expanded: isFolder && depth < 1 && item.type !== 'TrashFolder',
            }
        }
        return { type: 'document', id: docId, title }
    }

    const binderChildren: BinderNode[] = []
    for (const item of binderItems) {
        binderChildren.push(await convertBinderItem(item, 0, { inDraft: false, inResearch: false, entity: null }))
    }

    // ── Bookmarks: per-item → related documents, project-level → Rayuela bookmarks ──
    for (const doc of documents) {
        const item = itemsByDocId.get(doc.id)
        const related = (item?.bookmarks || [])
            .map(uuid => documentMap.get(uuid))
            .filter((id): id is string => !!id && id !== doc.id)
        if (related.length > 0) doc.relatedDocuments = [...new Set(related)]
    }
    const projectBookmarks = settings.projectBookmarks
        .map(uuid => documentMap.get(uuid))
        .filter((id): id is string => !!id)

    // ── Snapshot of the imported values (see scrivenerPackage.docSyncSnapshot) ──
    for (const doc of documents) {
        doc.scrivenerMeta!.sync = docSyncSnapshot(doc, nodeTitles.get(doc.id) || doc.title, doc.comments || [])
    }

    const bibliography = await loadBibliography(pkg)

    const project: Project = {
        id: projectId,
        name: projectTitle,
        binder: {
            type: 'folder',
            id: 'root',
            name: 'Root',
            children: binderChildren,
            expanded: true
        },
        projectNotes: '',
        metadata: {
            ...createEmptyMetadata(),
            title: extractedMeta.title || projectTitle,
            author: extractedMeta.author || '',
            isbn: extractedMeta.isbn || '',
            publisher: extractedMeta.publisher || '',
            coverImage: extractedMeta.coverImage || '',
            genre: extractedMeta.genre || '',
            description: extractedMeta.description || '',
            customFields: customFields.length > 0 ? customFields : undefined,
            labels: projectLabels.length > 0 ? projectLabels : undefined,
        },
        corkboard: createEmptyCorkboard(),
        assets: assets.length > 0 ? assets : undefined,
        bibliography,
        scrivener: { sourceId: options.sourceId || projectId, projectName: projectTitle },
        createdAt: now,
        updatedAt: now
    }

    debugLog(`[ScrivenerImporter] Created project "${projectTitle}" with ${documents.length} documents`)

    return {
        project,
        documents,
        entities: extractedEntities.length > 0 ? extractedEntities : undefined,
        bookmarks: projectBookmarks.length > 0 ? projectBookmarks : undefined,
        snapshots: importedSnapshots.length > 0 ? importedSnapshots : undefined,
    }
}

/** Keep the original package and register the project bookmarks */
async function finishScrivenerImport(result: ImportResult, sourceBytes: Uint8Array, keepSource = true): Promise<ImportResult> {
    if (keepSource && result.project.scrivener) {
        await saveScrivenerSource(result.project.scrivener.sourceId, sourceBytes)
    }
    if (result.bookmarks && result.bookmarks.length > 0) {
        try {
            const { useSnapshotStore } = await import('../stores/snapshots')
            const titles = new Map(result.documents.map(d => [d.id, d.title]))
            const store = useSnapshotStore.getState()
            for (const docId of result.bookmarks) {
                if (!store.isBookmarked(docId)) {
                    store.toggleBookmark(docId, titles.get(docId) || '', result.project.id)
                }
            }
        } catch (err) {
            console.warn('[ScrivenerImporter] Could not register bookmarks:', err)
        }
    }
    if (result.snapshots && result.snapshots.length > 0) {
        try {
            const { useSnapshotStore } = await import('../stores/snapshots')
            useSnapshotStore.setState(state => {
                const next = new Map(state.snapshots)
                for (const snapshot of result.snapshots!) {
                    const list = next.get(snapshot.documentId) || []
                    if (list.some(s => s.id === snapshot.id)) continue
                    next.set(snapshot.documentId, [...list, snapshot]
                        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()))
                }
                return { snapshots: next }
            })
        } catch (err) {
            console.warn('[ScrivenerImporter] Could not register snapshots:', err)
        }
    }
    return result
}

export async function parseScrivenerZip(
    file: File | Blob | Uint8Array | ArrayBuffer,
    name?: string,
    options: ScrivenerImportOptions = {},
): Promise<ImportResult> {
    const fileName = name ?? (typeof File !== 'undefined' && file instanceof File ? file.name : 'Untitled')
    debugLog('[ScrivenerImporter] Parsing ZIP file:', fileName)

    const bytes = file instanceof Uint8Array
        ? file
        : new Uint8Array(file instanceof ArrayBuffer ? file : await (file as Blob).arrayBuffer())
    const zip = await JSZip.loadAsync(bytes)
    const result = await parseScrivenerPackage(zip, fileName, options)
    return finishScrivenerImport(result, bytes, options.keepSource !== false)
}

// ============================================================
// UNIFIED PROJECT IMPORTER
// ============================================================

export async function importProject(file: File): Promise<ImportResult> {
    const name = file.name.toLowerCase()

    if (name.endsWith('.ray')) {
        const result = await importRayFile(file)
        trackProjectImport('ray')
        return result
    }

    if (name.endsWith('.scriv') || name.endsWith('.scriv.zip') || name.endsWith('.zip')) {
        const result = await parseScrivenerZip(file)
        trackScrivenerImport()
        return result
    }

    throw new Error(`Unsupported file type: ${file.name}. Please use .ray, .scriv, or .zip files.`)
}

async function importRayFile(file: File): Promise<ImportResult> {
    const text = await file.text()
    const data = JSON.parse(text)

    if (!data.project || !data.documents) {
        throw new Error('Invalid .ray file format')
    }

    return {
        project: data.project,
        documents: data.documents
    }
}

// ============================================================
// FOLDER IMPORT (.scriv is a plain folder on Windows, a package on macOS)
// ============================================================

/** Import an unzipped .scriv folder given its files and their paths relative to the folder */
export async function importScrivenerFiles(
    entries: Array<{ path: string; data: Blob | Uint8Array | ArrayBuffer }>,
    folderName: string
): Promise<ImportResult> {
    const zip = new JSZip()
    const root = folderName.replace(/[\\/]+$/, '') || 'Project.scriv'
    for (const entry of entries) {
        const relative = entry.path.replace(/\\/g, '/').replace(/^\/+/, '')
        zip.file(`${root}/${relative}`, entry.data)
    }
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' })
    const result = await parseScrivenerZip(bytes, root)
    trackScrivenerImport()
    return result
}

/** Import from an `<input type="file" webkitdirectory>` selection */
export async function importScrivenerFileList(files: File[]): Promise<ImportResult> {
    if (files.length === 0) throw new Error('No files selected')
    const first = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath || files[0].name
    const folderName = first.includes('/') ? first.split('/')[0] : 'Project.scriv'
    return importScrivenerFiles(
        files.map(f => {
            const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name
            return { path: rel.includes('/') ? rel.substring(rel.indexOf('/') + 1) : rel, data: f }
        }),
        folderName
    )
}

export function isDirectoryPickerSupported(): boolean {
    return typeof window !== 'undefined' && 'showDirectoryPicker' in window
}

export async function importFromDirectory(): Promise<ImportResult> {
    if (!isDirectoryPickerSupported()) {
        throw new Error('Directory picker not supported in this browser')
    }

    const dirHandle = await window.showDirectoryPicker()
    const entries: Array<{ path: string; data: Blob }> = []

    async function walk(handle: FileSystemDirectoryHandle, prefix: string): Promise<void> {
        for await (const entry of handle.values()) {
            if (entry.kind === 'file') {
                entries.push({ path: prefix + entry.name, data: await (entry as FileSystemFileHandle).getFile() })
            } else {
                await walk(entry as FileSystemDirectoryHandle, `${prefix}${entry.name}/`)
            }
        }
    }
    await walk(dirHandle, '')

    if (!entries.some(e => /\.scrivx$/i.test(e.path))) {
        throw new Error('No .scrivx file found in directory')
    }
    return importScrivenerFiles(entries, dirHandle.name)
}
