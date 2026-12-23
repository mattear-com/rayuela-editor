/**
 * Screenplay ↔ project glue: title page data kept in the project metadata and the script
 * of a binder folder as one HTML document.
 */
import { useEditorStore, type BinderNode, type Document, type ProjectMetadata } from '../stores/editor'
import type { FdxTitlePage } from './fdxService'

/** Title page fields that have no place of their own in ProjectMetadata */
export interface ScreenplayProjectInfo {
    credit?: string
    source?: string
    draftDate?: string
    contact?: string
}

type MetadataWithScreenplay = Partial<ProjectMetadata> & { screenplay?: ScreenplayProjectInfo }

export function getScreenplayInfo(metadata: Partial<ProjectMetadata> | undefined | null): ScreenplayProjectInfo {
    return (metadata as MetadataWithScreenplay | undefined | null)?.screenplay || {}
}

export function setScreenplayInfo(projectId: string, info: ScreenplayProjectInfo): void {
    const clean: ScreenplayProjectInfo = {}
    for (const key of ['credit', 'source', 'draftDate', 'contact'] as const) {
        if (info[key]) clean[key] = info[key]
    }
    useEditorStore.getState().updateProjectMetadata(projectId, { screenplay: clean } as MetadataWithScreenplay)
}

/** Title page of a project: metadata title/author + the screenplay-only fields */
export function projectTitlePage(metadata: Partial<ProjectMetadata> | undefined | null, fallbackTitle = ''): FdxTitlePage {
    const info = getScreenplayInfo(metadata)
    const titlePage: FdxTitlePage = { title: metadata?.title?.trim() || fallbackTitle }
    if (metadata?.author?.trim()) titlePage.author = metadata.author.trim()
    if (info.credit) titlePage.credit = info.credit
    if (info.source) titlePage.source = info.source
    if (info.draftDate) titlePage.draftDate = info.draftDate
    if (info.contact) titlePage.contact = info.contact
    return titlePage
}

/**
 * Take the title page of an imported .fdx into the project. Only fills what the project
 * does not have yet: importing a second script never overwrites the writer's own data.
 */
export function applyImportedTitlePage(projectId: string, titlePage: FdxTitlePage | undefined): void {
    if (!titlePage) return
    const state = useEditorStore.getState()
    const project = state.projects.find(p => p.id === projectId)
    if (!project) return
    const metadata = (project.metadata || {}) as MetadataWithScreenplay
    const patch: MetadataWithScreenplay = {}
    if (titlePage.title && !metadata.title?.trim()) patch.title = titlePage.title
    if (titlePage.author && !metadata.author?.trim()) patch.author = titlePage.author

    const current = metadata.screenplay || {}
    const info: ScreenplayProjectInfo = { ...current }
    let changed = false
    for (const key of ['credit', 'source', 'draftDate', 'contact'] as const) {
        if (titlePage[key] && !current[key]) {
            info[key] = titlePage[key]
            changed = true
        }
    }
    if (changed) patch.screenplay = info
    if (Object.keys(patch).length) state.updateProjectMetadata(projectId, patch)
}

/**
 * HTML of a binder node as one script: its own text followed by its children in binder
 * order (documents excluded from compile are skipped).
 */
export function collectScreenplayHtml(node: BinderNode | undefined, documents: Map<string, Document>): string {
    if (!node) return ''
    const parts: string[] = []
    const visit = (current: BinderNode, isRoot: boolean) => {
        if (current.type === 'image') return
        const doc = documents.get(current.documentId || current.id)
        if (doc && (isRoot || doc.includeInCompile !== false) && doc.content?.trim()) parts.push(doc.content)
        for (const child of current.children || []) visit(child, false)
    }
    visit(node, true)
    return parts.join('\n')
}
