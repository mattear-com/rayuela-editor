import { useEditorStore, type BinderNode } from '../stores/editor'
import { characterName } from '../services/fdxService'

/**
 * Project knowledge for the Screenplay extension (kept out of the extension itself so the
 * extension has no dependency on the app stores).
 */

/** Name of the script folder in the screenplay template and its usual translations */
const SCRIPT_FOLDER_RE = /^(screenplay|script|teleplay|guion|guión|guion cinematográfico|guión cinematográfico|roteiro|sceneggiatura)$/i

function nodeDocId(node: BinderNode): string {
    return node.documentId || node.id
}

function pathTo(node: BinderNode, docId: string, trail: BinderNode[] = []): BinderNode[] | null {
    const here = [...trail, node]
    if (node.id === docId || node.documentId === docId) return here
    for (const child of node.children || []) {
        const found = pathTo(child, docId, here)
        if (found) return found
    }
    return null
}

function currentBinder(): { binder: BinderNode; docId: string } | null {
    const state = useEditorStore.getState()
    const docId = state.currentDocumentId
    if (!docId) return null
    const project = state.projects.find(p => p.id === state.currentProjectId)
    if (!project?.binder) return null
    return { binder: project.binder, docId }
}

/**
 * Should the (empty) current document start in screenplay format?
 * Yes inside the script folder of a screenplay project, and next to documents that are
 * already written as a screenplay.
 */
export function shouldAutoStartScreenplay(): boolean {
    const current = currentBinder()
    if (!current) return false
    const path = pathTo(current.binder, current.docId)
    if (!path || path.length < 2) return false

    const top = path[1]
    if (SCRIPT_FOLDER_RE.test((top.name || top.title || '').trim())) return true

    if (path.length < 3) return false
    const parent = path[path.length - 2]
    const documents = useEditorStore.getState().documents
    return (parent.children || []).some(sibling => {
        if (sibling.type === 'image') return false
        const id = nodeDocId(sibling)
        return id !== current.docId && !!documents.get(id)?.content?.includes('data-sp="')
    })
}

let namesCache: { at: number; projectId: string | null; names: string[] } | null = null
const CUE_RE = /<p[^>]*\sdata-sp="character"[^>]*>([\s\S]*?)<\/p>/g

function decodeEntities(text: string): string {
    return text
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&amp;/g, '&')
}

/** Character names used anywhere in the current project (refreshed every few seconds) */
export function projectCharacterNames(): string[] {
    const state = useEditorStore.getState()
    const now = Date.now()
    if (namesCache && namesCache.projectId === state.currentProjectId && now - namesCache.at < 5000) {
        return namesCache.names
    }
    const names = new Set<string>()
    const project = state.projects.find(p => p.id === state.currentProjectId)
    const visit = (node: BinderNode) => {
        if (node.type !== 'image') {
            const content = state.documents.get(nodeDocId(node))?.content
            if (content && content.includes('data-sp="character"')) {
                CUE_RE.lastIndex = 0
                let match: RegExpExecArray | null
                while ((match = CUE_RE.exec(content))) {
                    const name = characterName(decodeEntities(match[1].replace(/<[^>]+>/g, '')))
                    if (name) names.add(name)
                }
            }
        }
        (node.children || []).forEach(visit)
    }
    if (project?.binder) visit(project.binder)
    namesCache = { at: now, projectId: state.currentProjectId, names: [...names] }
    return namesCache.names
}
