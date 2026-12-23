/**
 * Rayuela Project File (.ray) Export/Import
 * 
 * Format: SQLite database containing:
 * - projects table: project metadata and binder
 * - documents table: all documents with content
 * 
 * Encryption: Optional AES-GCM with password-derived key (PBKDF2)
 * 
 * File format:
 * - RAYUELA1 (encrypted): MAGIC + SALT + IV + ENCRYPTED_DATA
 * - RAYUELA2 (unencrypted): MAGIC + RAW_DB_DATA
 */

import initSqlJs from 'sql.js'
import type { Project, Document, BinderNode, ProjectMetadata, CorkboardState } from './editor'
import { createEmptyMetadata, createEmptyCorkboard } from './editor'
import { loadAudioBlob, saveAudioBlob } from './audioStore'
import { loadScrivenerSource, saveScrivenerSource } from '../services/scrivenerPackage'
import type { Entity } from './entities'
import { useEntitiesStore } from './entities'
import type { Comment } from './comments'
import { useCommentsStore } from './comments'
import type { Snapshot } from './snapshots'
import { useSnapshotStore } from './snapshots'
import { debugLog } from '../utils/debug'

// Constants
const RAYUELA_MAGIC_ENCRYPTED = 'RAYUELA1' // 8 bytes - encrypted format
const RAYUELA_MAGIC_PLAIN = 'RAYUELA2' // 8 bytes - plain format
const SALT_LENGTH = 16
const IV_LENGTH = 12
const PBKDF2_ITERATIONS = 100000

/**
 * Export a project to .ray format (optionally encrypted SQLite)
 */
export interface ExportOptions {
    skipSnapshots?: boolean
}

export async function exportProject(
    project: Project,
    documents: Map<string, Document>,
    password?: string, // Optional - if not provided, exports unencrypted
    entities?: Entity[], // Optional - entities to include
    options?: ExportOptions
): Promise<Blob> {
    // Initialize sql.js
    const SQL = await initSqlJs({
        locateFile: () => `${import.meta.env.BASE_URL}wasm/sql-wasm.wasm`
    })

    // Create in-memory database
    const db = new SQL.Database()

    // Create schema (use db.exec for multi-statement SQL — db.run only executes the first statement)
    db.exec(`
    CREATE TABLE meta (
      key TEXT PRIMARY KEY,
      value TEXT
    );
    
    CREATE TABLE projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      binder TEXT NOT NULL,
      project_notes TEXT,
      metadata TEXT,
      settings TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    
    CREATE TABLE documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      synopsis TEXT,
      word_count INTEGER DEFAULT 0,
      char_count INTEGER DEFAULT 0,
      metadata TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    
    CREATE TABLE entities (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      description TEXT,
      notes TEXT,
      image TEXT,
      tags TEXT,
      urls TEXT,
      project_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    
    CREATE TABLE comments (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      selected_text TEXT,
      highlight_id TEXT,
      content TEXT NOT NULL,
      author TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      resolved INTEGER DEFAULT 0,
      resolved_at TEXT,
      resolved_by TEXT,
      replies TEXT
    );
    
    CREATE TABLE snapshots (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      word_count INTEGER DEFAULT 0,
      char_count INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      type TEXT NOT NULL,
      label TEXT
    );
    
    CREATE TABLE bookmarks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      project_id TEXT NOT NULL,
      added_at TEXT NOT NULL
    );
    
    CREATE TABLE audio_files (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      duration INTEGER DEFAULT 0,
      data BLOB,
      transcript TEXT,
      ai_summary TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE scrivener_source (
      id TEXT PRIMARY KEY,
      data BLOB
    );
  `)

    // Helper: db.run() with params is broken in this sql.js build — use prepare/bind/step
    const runInsert = (sql: string, params: any[]) => {
        const s = db.prepare(sql)
        s.bind(params)
        s.step()
        s.free()
    }

    // Insert metadata
    runInsert('INSERT INTO meta VALUES (?, ?)', ['version', '1.0'])
    runInsert('INSERT INTO meta VALUES (?, ?)', ['exported_at', new Date().toISOString()])
    runInsert('INSERT INTO meta VALUES (?, ?)', ['app_version', __APP_VERSION__])
    runInsert('INSERT INTO meta VALUES (?, ?)', ['encrypted', password ? 'true' : 'false'])

    // Insert project
    const projectValues = [
        project.id || crypto.randomUUID(),
        project.name || 'Untitled Project',
        '',
        JSON.stringify(project.binder || []),
        project.projectNotes || '',
        JSON.stringify({ ...(project.metadata || {}), corkboard: project.corkboard }),
        // settings: project-level data that has no column of its own
        JSON.stringify({ assets: project.assets, bibliography: project.bibliography, scrivener: project.scrivener }),
        project.createdAt || new Date().toISOString(),
        project.updatedAt || new Date().toISOString()
    ]
    runInsert('INSERT INTO projects (id, name, description, binder, project_notes, metadata, settings, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', projectValues)
    console.log('[exportProject] ✅ projects INSERT OK')

    // FileGroup-unified: collect all document IDs from binder
    const collectDocIds = (node: BinderNode): string[] => {
        const ids: string[] = []
        if (node.documentId) {
            ids.push(node.documentId)
        } else if (!node.children || node.children.length === 0) {
            if (!node.imageData) ids.push(node.id)
        } else if (documents.has(node.id)) {
            // Legacy document node with children (e.g. images) but no documentId:
            // its text lives under node.id and must not be dropped from the file
            ids.push(node.id)
        }
        if (node.children) {
            for (const child of node.children) {
                ids.push(...collectDocIds(child))
            }
        }
        return ids
    }

    // Dedupe: a repeated id would violate the PRIMARY KEY and abort the whole export
    const docIds = Array.from(new Set(collectDocIds(project.binder)))

    // Insert documents
    for (const docId of docIds) {
        const doc = documents.get(docId)
        if (doc) {
            // Everything without a column of its own travels in `metadata`
            // (status, notes, labels, keywords, Scrivener meta...) — otherwise it is lost on reopen
            const docMeta = {
                status: doc.status,
                cardColor: doc.cardColor,
                notes: doc.notes,
                comments: doc.comments,
                includeInCompile: doc.includeInCompile,
                scrivenerMeta: doc.scrivenerMeta,
                relatedDocuments: doc.relatedDocuments,
                customMetadata: doc.customMetadata,
                labels: doc.labels,
                keywords: doc.keywords,
            }
            runInsert(
                'INSERT INTO documents (id, title, content, synopsis, word_count, char_count, metadata, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [docId, doc.title || '', doc.content || '', doc.synopsis || '', doc.wordCount ?? 0, doc.charCount ?? 0, JSON.stringify(docMeta), doc.createdAt || new Date().toISOString(), doc.updatedAt || new Date().toISOString()]
            )
        }
    }
    console.log('[exportProject] ✅ documents INSERT OK')

    // Insert entities
    const allEntities = entities || useEntitiesStore.getState().getEntitiesByProject(project.id)
    const seenEntityIds = new Set<string>()
    const projectEntities = allEntities.filter(e => {
        if (seenEntityIds.has(e.id)) return false
        seenEntityIds.add(e.id)
        return true
    })
    for (const entity of projectEntities) {
        runInsert(
            'INSERT OR REPLACE INTO entities (id, name, type, description, notes, image, tags, urls, project_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [entity.id || crypto.randomUUID(), entity.name || '', entity.type || 'character', entity.description || '', entity.notes || '', entity.image || null, JSON.stringify(entity.tags || []), JSON.stringify(entity.urls || []), entity.projectId || project.id, entity.createdAt || new Date().toISOString(), entity.updatedAt || new Date().toISOString()]
        )
    }

    // Insert comments
    const commentsStore = useCommentsStore.getState()
    for (const docId of docIds) {
        const docComments = commentsStore.getComments(docId)
        for (const comment of docComments) {
            runInsert(
                'INSERT OR REPLACE INTO comments (id, document_id, selected_text, highlight_id, content, author, created_at, updated_at, resolved, resolved_at, resolved_by, replies) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [comment.id || crypto.randomUUID(), comment.documentId || docId, comment.selectedText || '', comment.highlightId || '', comment.content || '', comment.author || '', comment.createdAt || new Date().toISOString(), comment.updatedAt || new Date().toISOString(), comment.resolved ? 1 : 0, comment.resolvedAt || '', comment.resolvedBy || '', JSON.stringify(comment.replies || [])]
            )
        }
    }

    // Insert snapshots
    const snapshotStore = useSnapshotStore.getState()
    if (!options?.skipSnapshots) {
        for (const docId of docIds) {
            const docSnapshots = snapshotStore.getSnapshots(docId)
            for (const snapshot of docSnapshots) {
                runInsert(
                    'INSERT OR REPLACE INTO snapshots (id, document_id, title, content, word_count, char_count, created_at, type, label) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    [snapshot.id || crypto.randomUUID(), snapshot.documentId || docId, snapshot.title || '', snapshot.content || '', snapshot.wordCount ?? 0, snapshot.charCount ?? 0, snapshot.createdAt || new Date().toISOString(), snapshot.type || 'manual', snapshot.label || '']
                )
            }
        }

    }

    // Insert bookmarks (independent of skipSnapshots — they are not snapshot data)
    const bookmarks = snapshotStore.bookmarks.filter(b => b.projectId === project.id)
    for (const bookmark of bookmarks) {
        runInsert(
            'INSERT OR REPLACE INTO bookmarks (id, title, project_id, added_at) VALUES (?, ?, ?, ?)',
            [bookmark.id || crypto.randomUUID(), bookmark.title || '', bookmark.projectId || project.id, bookmark.addedAt || new Date().toISOString()]
        )
    }

    // Insert audio files
    for (const docId of docIds) {
        const doc = documents.get(docId)
        if (doc?.audioFiles) {
            for (const af of doc.audioFiles) {
                const blob = await loadAudioBlob(af.id)
                let blobData: Uint8Array | null = null
                if (blob) {
                    const arrayBuf = await blob.arrayBuffer()
                    blobData = new Uint8Array(arrayBuf)
                }
                runInsert(
                    'INSERT OR REPLACE INTO audio_files (id, document_id, name, mime_type, duration, data, transcript, ai_summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    [af.id || crypto.randomUUID(), docId, af.name || 'audio', af.mimeType || 'audio/webm', af.duration ?? 0, blobData, af.transcript || '', af.aiSummary || '', af.createdAt || new Date().toISOString()]
                )
            }
        }
    }

    // Original Scrivener package (kept so the project can be written back losslessly)
    if (project.scrivener?.sourceId) {
        try {
            const source = await loadScrivenerSource(project.scrivener.sourceId)
            if (source) {
                runInsert('INSERT OR REPLACE INTO scrivener_source (id, data) VALUES (?, ?)', [project.scrivener.sourceId, source])
            }
        } catch (err) {
            console.warn('[exportProject] Could not store Scrivener source package:', err)
        }
    }

    // Export database to bytes
    const dbBytes = db.export()
    db.close()

    const encoder = new TextEncoder()

    if (password) {
        // ENCRYPTED FORMAT
        const encryptedData = await encryptData(new Uint8Array(dbBytes), password)

        // Create final file: MAGIC + SALT + IV + ENCRYPTED_DATA
        const finalBuffer = new Uint8Array(
            RAYUELA_MAGIC_ENCRYPTED.length + SALT_LENGTH + IV_LENGTH + encryptedData.encrypted.length
        )

        // Write magic header
        finalBuffer.set(encoder.encode(RAYUELA_MAGIC_ENCRYPTED), 0)

        // Write salt
        finalBuffer.set(encryptedData.salt, RAYUELA_MAGIC_ENCRYPTED.length)

        // Write IV
        finalBuffer.set(encryptedData.iv, RAYUELA_MAGIC_ENCRYPTED.length + SALT_LENGTH)

        // Write encrypted data
        finalBuffer.set(encryptedData.encrypted, RAYUELA_MAGIC_ENCRYPTED.length + SALT_LENGTH + IV_LENGTH)

        return new Blob([finalBuffer], { type: 'application/x-rayuela' })
    } else {
        // PLAIN FORMAT (no encryption)
        const finalBuffer = new Uint8Array(RAYUELA_MAGIC_PLAIN.length + dbBytes.length)

        // Write magic header
        finalBuffer.set(encoder.encode(RAYUELA_MAGIC_PLAIN), 0)

        // Write raw database
        finalBuffer.set(new Uint8Array(dbBytes), RAYUELA_MAGIC_PLAIN.length)

        return new Blob([finalBuffer], { type: 'application/x-rayuela' })
    }
}

/**
 * Import a project from .ray format
 * Returns whether the file is encrypted (for UI prompting)
 */
export async function checkIfEncrypted(file: Blob): Promise<boolean> {
    const buffer = await file.arrayBuffer()
    const data = new Uint8Array(buffer)
    const decoder = new TextDecoder()
    const magic = decoder.decode(data.slice(0, 8))

    if (magic === RAYUELA_MAGIC_ENCRYPTED) {
        return true
    } else if (magic === RAYUELA_MAGIC_PLAIN) {
        return false
    } else {
        throw new Error('Invalid .ray file format')
    }
}

/**
 * Import a project from .ray format
 */
export async function importProject(
    file: Blob,
    password?: string // Optional - only needed for encrypted files
): Promise<{
    project: Project;
    documents: Document[];
    entities: Entity[];
    comments: Comment[];
    snapshots: Snapshot[];
    bookmarks: { id: string; title: string; projectId: string; addedAt: string }[];
}> {
    const buffer = await file.arrayBuffer()
    const data = new Uint8Array(buffer)

    // Check magic header
    const decoder = new TextDecoder()
    const magic = decoder.decode(data.slice(0, 8))

    let dbBytes: Uint8Array

    if (magic === RAYUELA_MAGIC_ENCRYPTED) {
        // ENCRYPTED FORMAT - requires password
        if (!password) {
            throw new Error('Password required for encrypted file')
        }

        // Extract salt, IV, and encrypted data
        const salt = data.slice(RAYUELA_MAGIC_ENCRYPTED.length, RAYUELA_MAGIC_ENCRYPTED.length + SALT_LENGTH)
        const iv = data.slice(RAYUELA_MAGIC_ENCRYPTED.length + SALT_LENGTH, RAYUELA_MAGIC_ENCRYPTED.length + SALT_LENGTH + IV_LENGTH)
        const encrypted = data.slice(RAYUELA_MAGIC_ENCRYPTED.length + SALT_LENGTH + IV_LENGTH)

        // Decrypt
        dbBytes = await decryptData(encrypted, password, salt, iv)
    } else if (magic === RAYUELA_MAGIC_PLAIN) {
        // PLAIN FORMAT - no encryption
        dbBytes = data.slice(RAYUELA_MAGIC_PLAIN.length)
    } else {
        throw new Error('Invalid .ray file format')
    }

    // Initialize sql.js and load database
    const SQL = await initSqlJs({
        locateFile: () => `${import.meta.env.BASE_URL}wasm/sql-wasm.wasm`
    })

    const db = new SQL.Database(dbBytes)

    // sql.js v1.14.0 minified: column names are in `.lc` not `.columns`
    const getCols = (result: any) => result.columns ?? result.lc

    // Read project
    const projectResult = db.exec('SELECT * FROM projects LIMIT 1')
    if (!projectResult.length || !projectResult[0].values.length) {
        throw new Error('No project found in file')
    }

    const columns = getCols(projectResult[0])
    const values = projectResult[0].values[0]

    const getVal = (colName: string) => {
        const idx = columns.indexOf(colName)
        return idx !== -1 ? values[idx] : null
    }

    // Parse metadata with fallback for old files
    let metadata: ProjectMetadata = createEmptyMetadata()
    let corkboard: CorkboardState = createEmptyCorkboard()
    const metadataStr = getVal('metadata') as string | null
    if (metadataStr) {
        try {
            const parsed = JSON.parse(metadataStr)
            // Extract corkboard if present
            if (parsed.corkboard) {
                corkboard = { ...createEmptyCorkboard(), ...parsed.corkboard }
                delete parsed.corkboard
            }
            metadata = { ...metadata, ...parsed }
        } catch {
            // Keep default empty metadata
        }
    }

    const project: Project = {
        id: getVal('id') as string,
        name: getVal('name') as string,
        binder: JSON.parse(getVal('binder') as string),
        projectNotes: (getVal('project_notes') as string) || '',
        metadata,
        corkboard,
        createdAt: getVal('created_at') as string,
        updatedAt: getVal('updated_at') as string
    }

    // Project-level extras stored in `settings` (assets, bibliography)
    try {
        const settings = JSON.parse((getVal('settings') as string) || '{}')
        if (Array.isArray(settings?.assets)) project.assets = settings.assets
        if (Array.isArray(settings?.bibliography)) project.bibliography = settings.bibliography
        if (settings?.scrivener?.sourceId) project.scrivener = settings.scrivener
    } catch {
        // Old/invalid settings — ignore
    }

    // Read documents
    const docsResult = db.exec('SELECT * FROM documents')
    const documents: Document[] = []

    if (docsResult.length && docsResult[0].values.length) {
        for (const row of docsResult[0].values) {
            const [docId, title, content, synopsis, wordCount, charCount, docMetaStr, docCreatedAt, docUpdatedAt] = row
            // Extra document fields saved in `metadata` ('{}' / missing in old files)
            const docMeta: Partial<Document> = {}
            try {
                const parsed = JSON.parse((docMetaStr as string) || '{}')
                if (parsed && typeof parsed === 'object') {
                    for (const key of ['status', 'cardColor', 'notes', 'comments', 'includeInCompile', 'scrivenerMeta', 'relatedDocuments', 'customMetadata', 'labels', 'keywords'] as const) {
                        if (parsed[key] !== undefined && parsed[key] !== null) Object.assign(docMeta, { [key]: parsed[key] })
                    }
                }
            } catch {
                // Invalid metadata — keep the base fields only
            }
            documents.push({
                ...docMeta,
                id: docId as string,
                title: title as string,
                content: content as string,
                synopsis: (synopsis as string) || undefined,
                wordCount: wordCount as number,
                charCount: charCount as number,
                createdAt: docCreatedAt as string,
                updatedAt: docUpdatedAt as string
            })
        }
    }

    // Read entities (if table exists - for backwards compatibility)
    const entities: Entity[] = []
    try {
        const entitiesResult = db.exec('SELECT * FROM entities')
        if (entitiesResult.length && entitiesResult[0].values.length) {
            const entCols = getCols(entitiesResult[0])
            for (const row of entitiesResult[0].values) {
                const getEntVal = (colName: string) => {
                    const idx = entCols.indexOf(colName)
                    return idx !== -1 ? row[idx] : null
                }
                entities.push({
                    id: getEntVal('id') as string,
                    name: getEntVal('name') as string,
                    type: getEntVal('type') as 'character' | 'place' | 'memory' | 'thing',
                    description: (getEntVal('description') as string) || '',
                    notes: (getEntVal('notes') as string) || '',
                    image: (getEntVal('image') as string) || undefined,
                    tags: JSON.parse((getEntVal('tags') as string) || '[]'),
                    urls: JSON.parse((getEntVal('urls') as string) || '[]'),
                    projectId: getEntVal('project_id') as string,
                    createdAt: getEntVal('created_at') as string,
                    updatedAt: getEntVal('updated_at') as string
                })
            }
        }
    } catch {
        // Table doesn't exist in older files - ignore
    }

    // Read comments (if table exists - for backwards compatibility)
    const comments: Comment[] = []
    try {
        const commentsResult = db.exec('SELECT * FROM comments')
        if (commentsResult.length && commentsResult[0].values.length) {
            const comCols = getCols(commentsResult[0])
            for (const row of commentsResult[0].values) {
                const getComVal = (colName: string) => {
                    const idx = comCols.indexOf(colName)
                    return idx !== -1 ? row[idx] : null
                }
                comments.push({
                    id: getComVal('id') as string,
                    documentId: getComVal('document_id') as string,
                    selectedText: (getComVal('selected_text') as string) || '',
                    highlightId: (getComVal('highlight_id') as string) || '',
                    content: getComVal('content') as string,
                    author: (getComVal('author') as string) || '',
                    createdAt: getComVal('created_at') as string,
                    updatedAt: getComVal('updated_at') as string,
                    resolved: (getComVal('resolved') as number) === 1,
                    resolvedAt: (getComVal('resolved_at') as string) || undefined,
                    resolvedBy: (getComVal('resolved_by') as string) || undefined,
                    replies: JSON.parse((getComVal('replies') as string) || '[]')
                })
            }
        }
    } catch {
        // Table doesn't exist in older files - ignore
    }

    // Read snapshots (if table exists - for backwards compatibility)
    const snapshots: Snapshot[] = []
    try {
        const snapshotsResult = db.exec('SELECT * FROM snapshots')
        if (snapshotsResult.length && snapshotsResult[0].values.length) {
            const snapCols = getCols(snapshotsResult[0])
            for (const row of snapshotsResult[0].values) {
                const getSnapVal = (colName: string) => {
                    const idx = snapCols.indexOf(colName)
                    return idx !== -1 ? row[idx] : null
                }
                snapshots.push({
                    id: getSnapVal('id') as string,
                    documentId: getSnapVal('document_id') as string,
                    title: getSnapVal('title') as string,
                    content: getSnapVal('content') as string,
                    wordCount: (getSnapVal('word_count') as number) || 0,
                    charCount: (getSnapVal('char_count') as number) || 0,
                    createdAt: getSnapVal('created_at') as string,
                    type: getSnapVal('type') as 'manual' | 'auto',
                    label: (getSnapVal('label') as string) || undefined
                })
            }
        }
    } catch {
        // Table doesn't exist in older files - ignore
    }

    // Read bookmarks (if table exists - for backwards compatibility)
    const bookmarks: { id: string; title: string; projectId: string; addedAt: string }[] = []
    try {
        const bookmarksResult = db.exec('SELECT * FROM bookmarks')
        if (bookmarksResult.length && bookmarksResult[0].values.length) {
            const bmCols = getCols(bookmarksResult[0])
            for (const row of bookmarksResult[0].values) {
                const getBmVal = (colName: string) => {
                    const idx = bmCols.indexOf(colName)
                    return idx !== -1 ? row[idx] : null
                }
                bookmarks.push({
                    id: getBmVal('id') as string,
                    title: getBmVal('title') as string,
                    projectId: getBmVal('project_id') as string,
                    addedAt: getBmVal('added_at') as string
                })
            }
        }
    } catch {
        // Table doesn't exist in older files - ignore
    }

    // Restore the original Scrivener package (if the project came from one)
    try {
        const sourceResult = db.exec('SELECT id, data FROM scrivener_source')
        if (sourceResult.length) {
            for (const row of sourceResult[0].values) {
                if (row[0] && row[1] instanceof Uint8Array) {
                    await saveScrivenerSource(row[0] as string, row[1])
                }
            }
        }
    } catch {
        // Table doesn't exist in older files - ignore
    }

    // Read audio files (if table exists - for backwards compatibility)
    // Blobs are restored to IndexedDB, metadata is attached to documents
    try {
        const audioResult = db.exec('SELECT * FROM audio_files')
        if (audioResult.length && audioResult[0].values.length) {
            const audioCols = getCols(audioResult[0])
            for (const row of audioResult[0].values) {
                const getAudioVal = (colName: string) => {
                    const idx = audioCols.indexOf(colName)
                    return idx !== -1 ? row[idx] : null
                }
                const audioId = getAudioVal('id') as string
                const docId = getAudioVal('document_id') as string
                const blobData = getAudioVal('data') as Uint8Array | null
                const mimeType = (getAudioVal('mime_type') as string) || 'audio/webm'

                // Restore blob to IndexedDB
                if (blobData) {
                    const buf = new Uint8Array(blobData).buffer as ArrayBuffer
                    const blob = new Blob([buf], { type: mimeType })
                    await saveAudioBlob(audioId, blob)
                }

                // Attach metadata to the document
                const doc = documents.find(d => d.id === docId)
                if (doc) {
                    if (!doc.audioFiles) doc.audioFiles = []
                    doc.audioFiles.push({
                        id: audioId,
                        name: (getAudioVal('name') as string) || 'Recording',
                        mimeType,
                        duration: (getAudioVal('duration') as number) || 0,
                        transcript: (getAudioVal('transcript') as string) || undefined,
                        aiSummary: (getAudioVal('ai_summary') as string) || undefined,
                        createdAt: (getAudioVal('created_at') as string) || new Date().toISOString(),
                    })
                }
            }
            debugLog(`🎙️ Imported ${audioResult[0].values.length} audio files`)
        }
    } catch {
        // Table doesn't exist in older files - ignore
    }

    db.close()

    return { project, documents, entities, comments, snapshots, bookmarks }
}

/**
 * Encrypt data with AES-GCM
 */
async function encryptData(
    data: Uint8Array,
    password: string
): Promise<{ encrypted: Uint8Array; salt: Uint8Array; iv: Uint8Array }> {
    // Generate salt and IV
    const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH))
    const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH))

    // Derive key from password
    const key = await deriveKey(password, salt)

    // Encrypt - use ArrayBuffer to satisfy TypeScript
    const encrypted = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
        key,
        data.buffer as ArrayBuffer
    )

    return {
        encrypted: new Uint8Array(encrypted),
        salt,
        iv
    }
}

/**
 * Decrypt data with AES-GCM
 */
async function decryptData(
    encrypted: Uint8Array,
    password: string,
    salt: Uint8Array,
    iv: Uint8Array
): Promise<Uint8Array> {
    // Derive key from password
    const key = await deriveKey(password, salt)

    try {
        // Decrypt - use ArrayBuffer to satisfy TypeScript
        const decrypted = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
            key,
            encrypted.buffer as ArrayBuffer
        )

        return new Uint8Array(decrypted)
    } catch {
        throw new Error('Invalid password or corrupted file')
    }
}

/**
 * Derive AES key from password using PBKDF2
 */
async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
    const encoder = new TextEncoder()
    const passwordKey = await crypto.subtle.importKey(
        'raw',
        encoder.encode(password),
        'PBKDF2',
        false,
        ['deriveBits', 'deriveKey']
    )

    return crypto.subtle.deriveKey(
        {
            name: 'PBKDF2',
            salt: salt.buffer as ArrayBuffer,
            iterations: PBKDF2_ITERATIONS,
            hash: 'SHA-256'
        },
        passwordKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    )
}

/**
 * Download helper for browser
 */
export function downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
}

/**
 * Save project file with native dialog (Tauri) or fallback to download
 * Returns the saved filename (or null if cancelled)
 * Mobile version: always uses browser download (no Tauri)
 */
export async function saveProjectFile(blob: Blob, filename: string): Promise<string | null> {
    // Mobile/PWA: always use browser download
    debugLog('Mobile: Using browser download for', filename)
    downloadBlob(blob, filename)
    return filename
}

/**
 * Import a project from a Blob
 * Directly imports project from binary blob and saves to stores
 * The project name is updated to match the filename
 */
export async function importProjectFromContent(content: Blob, fileName: string): Promise<string> {
    // Import project directly from blob (handles both encrypted and plain formats)
    const imported = await importProject(content)

    // Extract filename without extension to use as project name
    const fileNameWithoutExt = fileName.replace(/\.ray$/i, '')

    // Update project name to match filename if different
    if (fileNameWithoutExt && fileNameWithoutExt !== imported.project.name) {
        debugLog(`📁 Renaming project from "${imported.project.name}" to "${fileNameWithoutExt}"`)
        imported.project.name = fileNameWithoutExt
    }

    // Import the useEditorStore lazily to avoid circular dependencies
    const { useEditorStore } = await import('./editor')
    const { importProjectData } = useEditorStore.getState()

    // Use the existing importProjectData method (same as rayfileImport.ts)
    importProjectData(imported.project, imported.documents)

    // Import entities if any
    if (imported.entities && imported.entities.length > 0) {
        const entitiesStore = useEntitiesStore.getState()
        const existingEntities = entitiesStore.entities.filter(
            e => e.projectId !== imported.project.id
        )
        entitiesStore.setEntities([...existingEntities, ...imported.entities])
        debugLog(`📁 Imported ${imported.entities.length} entities`)
    }

    // Import comments if any (REPLACE per-document, don't append with addComment)
    if (imported.comments && imported.comments.length > 0) {
        const commentsStore = useCommentsStore.getState()
        // Group comments by documentId
        const commentsByDoc = new Map<string, Comment[]>()
        for (const comment of imported.comments) {
            const docComments = commentsByDoc.get(comment.documentId) || []
            docComments.push(comment)
            commentsByDoc.set(comment.documentId, docComments)
        }
        // Bulk-replace comments per document (prevents appending duplicates on re-open)
        for (const [docId, docComments] of commentsByDoc.entries()) {
            commentsStore.setDocumentComments(docId, docComments)
        }
        debugLog(`📁 Imported ${imported.comments.length} comments (${commentsByDoc.size} docs)`)
    }

    debugLog(`📁 Imported project: ${imported.project.name}`)

    return imported.project.id
}

