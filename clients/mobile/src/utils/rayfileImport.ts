
import { importProject } from '../stores/rayfile'
import { useEditorStore } from '../stores/editor'
import { useEntitiesStore } from '../stores/entities'
import { useCommentsStore, type Comment } from '../stores/comments'
import { useSnapshotStore, type Snapshot } from '../stores/snapshots'
import { debugLog } from '../utils/debug'
import JSZip from 'jszip'

/**
 * Detect if a file is a zip archive by checking its magic bytes (PK\x03\x04)
 */
async function isZipFile(file: File): Promise<boolean> {
    const header = await file.slice(0, 4).arrayBuffer()
    const bytes = new Uint8Array(header)
    return bytes[0] === 0x50 && bytes[1] === 0x4B && bytes[2] === 0x03 && bytes[3] === 0x04
}

/**
 * Import a .ray or .ray.zip file and all its data (project, documents, entities,
 * comments, snapshots, bookmarks).
 * Automatically detects zip format and decompresses before importing.
 * The project name is updated to match the filename (without extension).
 */
export async function importRayFile(file: File, password?: string): Promise<string> {
    let rayFile: File = file

    // Check if the file is a zip archive (regardless of extension)
    if (await isZipFile(file)) {
        debugLog('📂 Detected zip archive, decompressing...')
        const zip = await JSZip.loadAsync(file)

        // Find the .ray file inside the zip
        let rayEntry: JSZip.JSZipObject | null = null
        zip.forEach((relativePath, entry) => {
            if (relativePath.endsWith('.ray') && !entry.dir) {
                rayEntry = entry
            }
        })

        if (!rayEntry) {
            throw new Error('No .ray file found inside the zip archive')
        }

        const rayBlob = await (rayEntry as JSZip.JSZipObject).async('blob')
        const rayName = (rayEntry as JSZip.JSZipObject).name
        rayFile = new File([rayBlob], rayName, { type: 'application/x-rayuela' })
        debugLog(`📂 Extracted: ${rayName} (${(rayBlob.size / 1024).toFixed(1)} KB)`)
    }

    // Import from .ray file
    const imported = await importProject(rayFile, password)

    // Extract filename without extension to use as project name
    // Handle both .ray.zip and .ray extensions
    const fileNameWithoutExt = file.name.replace(/\.(ray\.zip|ray)$/i, '')

    // Update project name to match filename if different
    if (fileNameWithoutExt && fileNameWithoutExt !== imported.project.name) {
        debugLog(`📂 Renaming project from "${imported.project.name}" to "${fileNameWithoutExt}"`)
        imported.project.name = fileNameWithoutExt
    }

    debugLog('📂 Imported:', imported.project.name)

    // Import project and documents
    const { importProjectData } = useEditorStore.getState()
    importProjectData(imported.project, imported.documents)

    // Import entities if any
    if (imported.entities && imported.entities.length > 0) {
        const entitiesStore = useEntitiesStore.getState()
        // Since entities is an array, we use setEntities to replace all
        const existingEntities = entitiesStore.entities.filter(
            e => e.projectId !== imported.project.id
        )
        entitiesStore.setEntities([...existingEntities, ...imported.entities])
        debugLog(`📂 Imported ${imported.entities.length} entities`)
    }

    // Import comments: the file is the source of truth for its documents.
    // (Antes se ignoraban: al cerrar y reabrir el proyecto se perdían y el siguiente
    // guardado los borraba también del archivo.)
    const commentsByDoc = new Map<string, Comment[]>()
    for (const comment of imported.comments || []) {
        const docComments = commentsByDoc.get(comment.documentId) || []
        docComments.push(comment)
        commentsByDoc.set(comment.documentId, docComments)
    }
    const commentsStore = useCommentsStore.getState()
    for (const doc of imported.documents) {
        const fileComments = commentsByDoc.get(doc.id)
        if (fileComments) {
            commentsStore.setDocumentComments(doc.id, fileComments)
        } else if (doc.comments && doc.comments.some(c => !c.isFootnote)) {
            // importProjectData re-bridged doc.comments, but the file's comments table
            // has none for this doc (they were deleted) — don't resurrect them
            commentsStore.setDocumentComments(doc.id, [])
        }
    }

    // Import snapshots: merge by id with whatever is already stored locally
    if (imported.snapshots && imported.snapshots.length > 0) {
        const merged = new Map(useSnapshotStore.getState().snapshots)
        const touched = new Set<string>()
        for (const snapshot of imported.snapshots) {
            const docSnapshots: Snapshot[] = merged.get(snapshot.documentId) || []
            if (docSnapshots.some(s => s.id === snapshot.id)) continue
            merged.set(snapshot.documentId, [...docSnapshots, snapshot])
            touched.add(snapshot.documentId)
        }
        for (const docId of touched) {
            merged.set(docId, [...(merged.get(docId) || [])].sort(
                (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
            ))
        }
        if (touched.size > 0) useSnapshotStore.setState({ snapshots: merged })
    }

    // Import bookmarks (closing a project clears them, so restore from the file)
    if (imported.bookmarks && imported.bookmarks.length > 0) {
        const existing = useSnapshotStore.getState().bookmarks
        const missing = imported.bookmarks.filter(b => !existing.some(e => e.id === b.id))
        if (missing.length > 0) useSnapshotStore.setState({ bookmarks: [...existing, ...missing] })
    }

    return imported.project.id
}
