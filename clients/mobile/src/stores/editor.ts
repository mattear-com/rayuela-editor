import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { indexedDBStorage, migrateFromLocalStorage } from './indexeddb-storage'
import { deleteAudioBlob } from './audioStore'
import { useSnapshotStore } from './snapshots'
import { debugLog } from '../utils/debug'
import { useCommentsStore } from './comments'
import { useEntitiesStore } from './entities'
import { trackDocEdit } from '../services/telemetry'

// Migrate from localStorage to IndexedDB on load
migrateFromLocalStorage('rayuela-editor-storage')

// Types
export interface DocumentComment {
    id: string
    author: string
    content: string           // Plain text content of the comment
    selectedText?: string     // Referenced/highlighted text from the document
    isFootnote: boolean
    color?: string
}

export interface ScrivenerDocMeta {
    labelId?: string
    statusId?: string
    sectionType?: string
    includeInCompile?: boolean
    iconFileName?: string
    customMetadata?: Record<string, string>
    // Round-trip data: lets the exporter write back into the original .scriv package
    uuid?: string               // Original BinderItem UUID
    itemType?: string           // Original BinderItem Type (Text, Folder, DraftFolder, PDF…)
    fileExtension?: string      // For non-text items (Image, PDF, Other)
    statusName?: string         // Original Scrivener status title
    labelName?: string          // Original Scrivener label title
    /** Values as they were right after import; a field is only rewritten if it differs */
    sync?: Record<string, string>
}

export interface AudioFile {
    id: string
    name: string           // e.g. "Interview_2026-02-09"
    mimeType: string       // e.g. "audio/webm;codecs=opus"
    duration: number       // seconds
    transcript?: string    // Auto-transcribed text from speech recognition
    aiSummary?: string     // AI-generated summary/analysis from Ollama
    createdAt: string
}

export interface Document {
    id: string
    title: string
    content: string
    synopsis?: string           // Short summary (from synopsis.txt)
    status?: string             // Document status (None, To Do, First Draft, etc.)
    cardColor?: string          // Card color for corkboard/cards views
    notes?: string              // Document notes (from notes.rtf)
    comments?: DocumentComment[] // Comments and footnotes
    includeInCompile?: boolean  // Whether to include in PDF/Word/EPUB compilation (default true)
    scrivenerMeta?: ScrivenerDocMeta // Scrivener-specific metadata
    relatedDocuments?: string[] // IDs of related documents (from Scrivener bookmarks)
    wordCount: number
    charCount: number
    createdAt: string
    updatedAt: string
    // Sprint 3 — Organization
    customMetadata?: Record<string, string | boolean | number> // Custom field values
    labels?: string[]           // Label IDs
    keywords?: string[]         // Free-text tags
    audioFiles?: AudioFile[]    // Audio recordings attached to this document
}

// Hotspot for interactive maps on folder images
export interface Hotspot {
    id: string
    x: number  // Percentage 0-100 from left
    y: number  // Percentage 0-100 from top
    label: string
    targetType: 'document' | 'entity'
    targetId: string
    targetName?: string  // Cached name for display
}

// Image attached to a folder with optional hotspots
export interface FolderImage {
    id: string
    name: string
    data: string  // Base64 data URI
    hotspots: Hotspot[]
    createdAt: string
}

export interface BinderNode {
    type: 'folder' | 'document' | 'image'  // Added 'image' type for tree-based images
    id: string
    name?: string
    title?: string
    children?: BinderNode[]
    expanded?: boolean
    icon?: string  // Custom emoji icon for folders
    documentId?: string  // For folders/file-groups that have their own text content
    images?: FolderImage[]  // Legacy: images stored in folder (deprecated)
    // Image node specific properties (for type: 'image')
    imageData?: string  // Base64 data URI (for image nodes)
    hotspots?: Hotspot[]  // Hotspots for this image (for image nodes)
    // Per-node background overrides (inherit from parent → root → global settings)
    bgType?: 'default' | 'color' | 'image'
    bgColor?: string
    bgImage?: string
    bgOpacity?: number
    thumbnail?: string  // Base64 data URI for card/info thumbnail image
    // Todo list & due date
    isTodoList?: boolean  // If true, document acts as a todo/checklist
    dueDate?: string      // ISO date string for deadline alerts
}

/**
 * Resolve effective background for a node by walking up the binder tree.
 * Returns the first ancestor (or self) that has bgType set, otherwise falls back to global settings.
 */
export function resolveNodeBackground(
    binder: BinderNode,
    nodeId: string,
    globalBg: { bgType: string; bgColor: string; bgImage: string; opacity: number }
): { bgType: string; bgColor: string; bgImage: string; opacity: number } {
    // Build path from root to node
    const path: BinderNode[] = []
    const findPath = (node: BinderNode, target: string, ancestors: BinderNode[]): boolean => {
        const current = [...ancestors, node]
        // Match by id or documentId
        if (node.id === target || node.documentId === target) {
            path.push(...current)
            return true
        }
        if (node.children) {
            for (const child of node.children) {
                if (findPath(child, target, current)) return true
            }
        }
        return false
    }
    findPath(binder, nodeId, [])

    // Walk from the node up to the root, return first with bgType set
    for (let i = path.length - 1; i >= 0; i--) {
        const n = path[i]
        if (n.bgType && n.bgType !== 'default') {
            return {
                bgType: n.bgType,
                bgColor: n.bgColor || globalBg.bgColor,
                bgImage: n.bgImage || globalBg.bgImage,
                opacity: n.bgOpacity !== undefined ? n.bgOpacity : globalBg.opacity,
            }
        }
    }

    // No override found — return global
    return globalBg
}

// Project metadata for exports (PDF, Word, EPUB)
export interface ProjectMetadata {
    title: string
    author: string
    description: string
    isbn: string
    publisher: string
    publicationDate: string  // ISO date string
    genre: string
    coverImage: string  // Base64 data URI for cover image
    hideBranding: boolean  // Hide "Rayuela Editor" branding from exports
    // Publication extras (optional — used by the EPUB front matter and package metadata)
    language?: string    // BCP 47 language of the book, e.g. "es" or "en-US"
    subtitle?: string
    copyright?: string   // Copyright notice for the credits page
    dedication?: string
    corkboardOrder?: string[] // Custom order for Unified Corkboard items
    // Sprint 3 — Organization
    customFields?: CustomField[]
    labels?: Label[]
    collections?: Collection[]
}

// Custom metadata field definitions (project-level)
export interface CustomField {
    id: string
    name: string
    type: 'text' | 'checkbox' | 'dropdown' | 'date' | 'number'
    options?: string[]  // For dropdown type
    defaultValue?: string
}

// Label definitions (project-level)
export interface Label {
    id: string
    name: string
    color: string
}

// Collection (smart folder)
export interface Collection {
    id: string
    name: string
    type: 'static' | 'dynamic'
    documentIds?: string[]  // For static collections
    filters?: {
        status?: string
        labels?: string[]
        keywords?: string[]
        customField?: { fieldId: string; value: string }
        textContains?: string
    }
}

// Corkboard canvas position for cards
export interface CardPosition {
    id: string        // document or entity ID
    x: number
    y: number
    width?: number
    height?: number
}

// Connection between cards on corkboard
export interface CorkboardConnection {
    id: string
    fromId: string
    toId: string
    label?: string
    color?: string
}

// Corkboard canvas state
export interface CorkboardState {
    cardPositions: CardPosition[]
    connections: CorkboardConnection[]
    viewOffset: { x: number; y: number }
    zoom: number
    cardsOrder: string[]  // Order of cards in Cards view
    cardsColumns: number  // Number of columns in Cards view
}

// Default empty metadata
export const createEmptyMetadata = (): ProjectMetadata => ({
    title: '',
    author: '',
    description: '',
    isbn: '',
    publisher: '',
    publicationDate: '',
    genre: '',
    coverImage: '',
    hideBranding: false
})

export interface Project {
    id: string
    name: string
    binder: BinderNode
    projectNotes: string // Global project notes
    metadata: ProjectMetadata // Book/project metadata for exports
    corkboard: CorkboardState // Infinite canvas state
    assets?: ProjectAsset[] // Imported assets (from Scrivener Research folder)
    bibliography?: BibliographyEntry[] // Bibliography entries (from CSL-JSON)
    /** Set when the project came from a Scrivener package that is kept for lossless export */
    scrivener?: { sourceId: string; projectName: string; /** Desktop: the .scriv folder this project is kept in sync with */ folderPath?: string }
    createdAt: string
    updatedAt: string
}

// Asset from Research folder
export interface ProjectAsset {
    id: string
    name: string
    type: 'image' | 'pdf' | 'other'
    data: string  // base64 data URL
    metadata?: {
        scaleFactor?: number
        rotation?: number
    }
}

// Bibliography entry (CSL-JSON format)
export interface BibliographyEntry {
    id: string
    type: 'article' | 'book' | 'chapter' | 'conference' | 'thesis' | 'web' | 'other'
    title: string
    authors: { family: string; given: string }[]
    year?: number
    journal?: string
    publisher?: string
    doi?: string
    url?: string
}

// Default empty corkboard state
export const createEmptyCorkboard = (): CorkboardState => ({
    cardPositions: [],
    connections: [],
    viewOffset: { x: 0, y: 0 },
    zoom: 1,
    cardsOrder: [],
    cardsColumns: 2
})

// Editor Store
interface EditorState {
    // Current state
    currentProjectId: string | null
    currentDocumentId: string | null

    // Data (in-memory, synced with WASM storage when available)
    projects: Project[]
    documents: Map<string, Document>

    // UI state
    sidebarOpen: boolean
    focusMode: boolean
    theme: 'dark' | 'light'
    scriveningsFolderId: string | null
    scriveningsFolderName: string | null

    // Actions
    setCurrentProject: (id: string | null) => void
    setCurrentDocument: (id: string | null) => void
    toggleSidebar: () => void
    toggleFocusMode: () => void
    toggleTheme: () => void
    setScrivenings: (folderId: string | null, folderName?: string) => void

    // Project actions
    createProject: (name: string, templateBinder?: BinderNode) => string
    updateProject: (id: string, updates: Partial<Project>) => void
    updateProjectMetadata: (id: string, metadata: Partial<ProjectMetadata>) => void
    deleteProject: (id: string) => void

    // Document actions
    createDocument: (projectId: string, folderId: string, title: string) => string
    updateDocument: (id: string, content: string) => void
    updateDocumentSynopsis: (id: string, synopsis: string) => void
    updateDocumentStatus: (id: string, status: string) => void
    updateDocumentCardColor: (id: string, color: string | undefined) => void
    updateDocumentIncludeInCompile: (id: string, include: boolean) => void
    addDocumentAudio: (docId: string, audio: AudioFile) => void
    removeDocumentAudio: (docId: string, audioId: string) => void
    updateDocumentAudio: (docId: string, audioId: string, updates: Partial<AudioFile>) => void
    deleteDocument: (projectId: string, docId: string) => void
    renameDocument: (projectId: string, docId: string, newTitle: string) => void

    // Binder actions
    createFolder: (projectId: string, parentId: string | null, name: string) => string
    deleteFolder: (projectId: string, folderId: string) => void
    renameFolder: (projectId: string, folderId: string, newName: string) => void
    updateFolderIcon: (projectId: string, folderId: string, icon: string | undefined) => void
    setNodeTodoList: (projectId: string, nodeId: string, enabled: boolean) => void
    setNodeDueDate: (projectId: string, nodeId: string, dueDate: string | undefined) => void
    updateNodeBackground: (projectId: string, nodeId: string, bg: { bgType?: 'default' | 'color' | 'image'; bgColor?: string; bgImage?: string; bgOpacity?: number }) => void
    updateNodeThumbnail: (projectId: string, nodeId: string, thumbnail: string | undefined) => void
    // Thumbnail hotspots
    addThumbnailHotspot: (projectId: string, nodeId: string, hotspot: Hotspot) => void
    updateThumbnailHotspot: (projectId: string, nodeId: string, hotspotId: string, updates: Partial<Hotspot>) => void
    removeThumbnailHotspot: (projectId: string, nodeId: string, hotspotId: string) => void
    // Folder Images (Interactive Maps)
    addFolderImage: (projectId: string, folderId: string, image: FolderImage) => void
    removeFolderImage: (projectId: string, folderId: string, imageId: string) => void
    addHotspot: (projectId: string, folderId: string, imageId: string, hotspot: Hotspot) => void
    updateHotspot: (projectId: string, folderId: string, imageId: string, hotspotId: string, updates: Partial<Hotspot>) => void
    removeHotspot: (projectId: string, folderId: string, imageId: string, hotspotId: string) => void
    // Document Images (stored as binder children)
    addDocumentImage: (projectId: string, docNodeId: string, base64: string, existingId?: string) => string
    getDocumentImage: (imageNodeId: string) => string | null
    updateImageData: (projectId: string, imageNodeId: string, newBase64: string) => void
    moveDocument: (projectId: string, docId: string, targetFolderId: string) => void
    moveFolder: (projectId: string, folderId: string, targetFolderId: string | null) => void
    reorderNode: (projectId: string, nodeId: string, targetParentId: string, insertIndex: number) => void
    swapNodes: (projectId: string, nodeAId: string, nodeBId: string) => void
    convertNodeType: (projectId: string, nodeId: string) => void

    // Import/Export
    importProjectData: (project: Project, docs: Document[]) => void
    closeProject: () => void

    // Corkboard canvas actions
    updateCardPosition: (projectId: string, cardId: string, x: number, y: number) => void
    removeCardPosition: (projectId: string, cardId: string) => void
    addConnection: (projectId: string, fromId: string, toId: string, label?: string, color?: string) => string
    updateConnection: (projectId: string, connectionId: string, updates: Partial<CorkboardConnection>) => void
    removeConnection: (projectId: string, connectionId: string) => void
    updateCorkboardView: (projectId: string, viewOffset: { x: number; y: number }, zoom: number) => void
    updateCardsOrder: (projectId: string, cardsOrder: string[]) => void
    updateCardsColumns: (projectId: string, columns: number) => void

    // Sprint 3 — Organization actions
    addCustomField: (projectId: string, field: CustomField) => void
    removeCustomField: (projectId: string, fieldId: string) => void
    updateDocCustomMetadata: (docId: string, fieldId: string, value: string | boolean | number) => void
    addLabel: (projectId: string, label: Label) => void
    removeLabel: (projectId: string, labelId: string) => void
    toggleDocLabel: (docId: string, labelId: string) => void
    addDocKeyword: (docId: string, keyword: string) => void
    removeDocKeyword: (docId: string, keyword: string) => void
    addCollection: (projectId: string, collection: Collection) => void
    updateCollection: (projectId: string, collectionId: string, updates: Partial<Collection>) => void
    removeCollection: (projectId: string, collectionId: string) => void
}

// Utility to generate UUIDs - exported for templates
export const generateId = () => crypto.randomUUID()

// Utility to count words
const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length

export const useEditorStore = create<EditorState>()(
    persist(
        (set, _get) => ({
            // Initial state
            currentProjectId: null,
            currentDocumentId: null,
            projects: [],
            documents: new Map(),
            sidebarOpen: true,
            focusMode: false,
            theme: 'dark',
            scriveningsFolderId: null,
            scriveningsFolderName: null,

            // Basic setters
            setCurrentProject: (id) => {
                set({ currentProjectId: id })
            },
            setCurrentDocument: (id) => {
                // Auto-snapshot the outgoing document before switching
                const state = _get()
                const outgoingDocId = state.currentDocumentId
                if (outgoingDocId && outgoingDocId !== id) {
                    const outgoingDoc = state.documents.get(outgoingDocId)
                    if (outgoingDoc?.content) {
                        try {
                            const snapState = useSnapshotStore.getState()
                            const docSnapshots = snapState.getSnapshots(outgoingDocId)
                            const lastSnapshot = docSnapshots.length > 0
                                ? docSnapshots[docSnapshots.length - 1]
                                : null
                            // Only snapshot if content differs from the last snapshot
                            if (!lastSnapshot || lastSnapshot.content !== outgoingDoc.content) {
                                snapState.createSnapshot(
                                    outgoingDocId,
                                    outgoingDoc.title || 'Untitled',
                                    outgoingDoc.content,
                                    'auto',
                                    'Auto — Close'
                                )
                                debugLog('📸 Auto-snapshot on close:', outgoingDoc.title)
                            }
                        } catch (e) {
                            debugLog('⚠️ Auto-snapshot failed:', e)
                        }
                    }
                }
                set({ currentDocumentId: id, scriveningsFolderId: null, scriveningsFolderName: null })
            },
            toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
            toggleFocusMode: () => set((state) => ({ focusMode: !state.focusMode })),
            setScrivenings: (folderId, folderName) => set({ scriveningsFolderId: folderId, scriveningsFolderName: folderName || null, currentDocumentId: null }),
            toggleTheme: () => set((state) => {
                const newTheme = state.theme === 'dark' ? 'light' : 'dark'
                document.documentElement.setAttribute('data-theme', newTheme)
                return { theme: newTheme }
            }),

            // Project actions
            createProject: (name, templateBinder) => {
                const now = new Date().toISOString()
                const projectId = generateId()

                // Use provided binder or default structure
                const binder: BinderNode = templateBinder || {
                    type: 'folder',
                    id: generateId(),
                    name: 'Binder',
                    expanded: true,
                    children: [
                        { type: 'folder', id: generateId(), name: 'Manuscript', documentId: generateId(), children: [], expanded: true },
                        { type: 'folder', id: generateId(), name: 'Research', documentId: generateId(), children: [], expanded: false },
                        { type: 'folder', id: generateId(), name: 'Trash', documentId: generateId(), children: [], expanded: false },
                    ],
                }

                // Collect all document nodes from the binder to create real Document objects
                // FileGroup-unified: any node with documentId has content; leaf nodes use their id
                const documentsToCreate: { id: string; title: string }[] = []
                const collectDocumentNodes = (node: BinderNode) => {
                    if (node.documentId) {
                        documentsToCreate.push({
                            id: node.documentId,
                            title: node.name || node.title || 'Untitled'
                        })
                    } else if (!node.children || node.children.length === 0) {
                        // Leaf node without documentId — use node.id
                        if (!node.imageData) {
                            documentsToCreate.push({
                                id: node.id,
                                title: node.title || node.name || 'Untitled'
                            })
                        }
                    }
                    if (node.children) {
                        node.children.forEach(collectDocumentNodes)
                    }
                }
                collectDocumentNodes(binder)

                // Create Document objects for each document node in the template
                const newDocuments = new Map<string, Document>()
                documentsToCreate.forEach(({ id, title }) => {
                    newDocuments.set(id, {
                        id,
                        title,
                        content: '',
                        wordCount: 0,
                        charCount: 0,
                        createdAt: now,
                        updatedAt: now,
                    })
                })

                const project: Project = {
                    id: projectId,
                    name,
                    binder,
                    projectNotes: '',
                    metadata: createEmptyMetadata(),
                    corkboard: createEmptyCorkboard(),
                    createdAt: now,
                    updatedAt: now,
                }

                set((state) => ({
                    projects: [...state.projects, project],
                    currentProjectId: projectId,
                    // Merge new template documents into existing documents
                    documents: new Map([...state.documents, ...newDocuments]),
                }))

                return projectId
            },

            updateProject: (id, updates) => {
                set((state) => ({
                    projects: state.projects.map((p) =>
                        p.id === id ? { ...p, ...updates, updatedAt: new Date().toISOString() } : p
                    ),
                }))

                // Sync project notes to server
                if (updates.projectNotes !== undefined) {

                }
            },

            updateProjectMetadata: (id, metadata) => {
                set((state) => ({
                    projects: state.projects.map((p) =>
                        p.id === id
                            ? {
                                ...p,
                                metadata: { ...p.metadata, ...metadata },
                                updatedAt: new Date().toISOString()
                            }
                            : p
                    ),
                }))
            },

            deleteProject: (id) => {
                set((state) => ({
                    projects: state.projects.filter((p) => p.id !== id),
                    currentProjectId: state.currentProjectId === id ? null : state.currentProjectId,
                    currentDocumentId: null,
                }))
            },

            // Document actions
            createDocument: (projectId, folderId, title) => {
                const now = new Date().toISOString()
                const docId = generateId()

                const doc: Document = {
                    id: docId,
                    title,
                    content: '',
                    wordCount: 0,
                    charCount: 0,
                    createdAt: now,
                    updatedAt: now,
                }

                set((state) => {
                    const newDocs = new Map(state.documents)
                    newDocs.set(docId, doc)

                    // Add to binder
                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p

                        const addToFolder = (node: BinderNode): BinderNode => {
                            if (node.id === folderId) {
                                // FileGroup-unified: any node can accept children
                                // The new child binder node will have its own ID, and reference the actual document via documentId
                                const newChild: BinderNode = { type: 'document', id: generateId(), title, documentId: docId, children: [] }
                                const existingChildren = node.children || []
                                const updates: Partial<BinderNode> = {
                                    children: [...existingChildren, newChild]
                                }
                                // If parent was a leaf without documentId, preserve its content by assigning its ID as its documentId
                                // This handles cases where a document (not a folder) becomes a parent
                                if (!node.children && !node.documentId && node.type !== 'folder') {
                                    updates.documentId = node.id
                                }
                                return { ...node, ...updates }
                            }
                            if (node.children) {
                                return { ...node, children: node.children.map(addToFolder) }
                            }
                            return node
                        }

                        return { ...p, binder: addToFolder(p.binder), updatedAt: now }
                    })

                    return {
                        documents: newDocs,
                        projects,
                        currentDocumentId: docId,
                    }
                })

                return docId
            },

            updateDocument: (id, content) => {
                const hasImages = content.includes('rayuela-img://') || content.includes('data:image')
                const contentLen = content.length
                if (hasImages || contentLen === 0) {
                    debugLog(`[updateDocument] docId=${id.slice(0, 8)} len=${contentLen} hasImg=${hasImages} empty=${contentLen === 0}`)
                    if (contentLen === 0) {
                        console.warn('[updateDocument] ⚠️ BLANK CONTENT being saved!', new Error().stack)
                    }
                }
                set((state) => {
                    const doc = state.documents.get(id)
                    if (!doc) return state

                    const newDocs = new Map(state.documents)
                    newDocs.set(id, {
                        ...doc,
                        content,
                        wordCount: countWords(content),
                        charCount: content.length,
                        updatedAt: new Date().toISOString(),
                    })

                    return { documents: newDocs }
                })

                // Sync: encolar operación de actualización

                // Telemetry: track doc edit events (debounced to max 1/30s)
                trackDocEdit()
            },

            updateDocumentSynopsis: (id, synopsis) => {
                set((state) => {
                    const doc = state.documents.get(id)
                    if (!doc) return state

                    const newDocs = new Map(state.documents)
                    newDocs.set(id, {
                        ...doc,
                        synopsis,
                        updatedAt: new Date().toISOString(),
                    })

                    return { documents: newDocs }
                })

                // Sync: encolar operación de actualización

            },

            updateDocumentStatus: (id, status) => {
                set((state) => {
                    const doc = state.documents.get(id)
                    if (!doc) return state

                    const newDocs = new Map(state.documents)
                    newDocs.set(id, {
                        ...doc,
                        status: status === 'None' ? undefined : status,
                        updatedAt: new Date().toISOString(),
                    })

                    return { documents: newDocs }
                })

                // Sync: encolar operación de actualización

            },

            updateDocumentCardColor: (id, color) => {
                set((state) => {
                    const doc = state.documents.get(id)
                    if (!doc) return state

                    const newDocs = new Map(state.documents)
                    newDocs.set(id, {
                        ...doc,
                        cardColor: color,
                        updatedAt: new Date().toISOString(),
                    })

                    return { documents: newDocs }
                })


            },

            updateDocumentIncludeInCompile: (id, include) => {
                set((state) => {
                    const doc = state.documents.get(id)
                    if (!doc) return state

                    const newDocs = new Map(state.documents)
                    newDocs.set(id, {
                        ...doc,
                        includeInCompile: include,
                        updatedAt: new Date().toISOString(),
                    })

                    return { documents: newDocs }
                })


            },

            addDocumentAudio: (docId, audio) => {
                set((state) => {
                    const doc = state.documents.get(docId)
                    if (!doc) return state

                    const newDocs = new Map(state.documents)
                    newDocs.set(docId, {
                        ...doc,
                        audioFiles: [...(doc.audioFiles || []), audio],
                        updatedAt: new Date().toISOString(),
                    })

                    return { documents: newDocs }
                })
            },

            removeDocumentAudio: (docId, audioId) => {
                set((state) => {
                    const doc = state.documents.get(docId)
                    if (!doc) return state

                    const newDocs = new Map(state.documents)
                    newDocs.set(docId, {
                        ...doc,
                        audioFiles: (doc.audioFiles || []).filter(a => a.id !== audioId),
                        updatedAt: new Date().toISOString(),
                    })

                    return { documents: newDocs }
                })
            },

            updateDocumentAudio: (docId, audioId, updates) => {
                set((state) => {
                    const doc = state.documents.get(docId)
                    if (!doc) return state

                    const newDocs = new Map(state.documents)
                    newDocs.set(docId, {
                        ...doc,
                        audioFiles: (doc.audioFiles || []).map(a =>
                            a.id === audioId ? { ...a, ...updates } : a
                        ),
                        updatedAt: new Date().toISOString(),
                    })

                    return { documents: newDocs }
                })
            },

            deleteDocument: (projectId, docId) => {
                // docId puede ser el id del nodo del binder (BinderPanel) o el documentId:
                // resolver el nodo para borrar también su documento real y los de su subárbol
                const findTarget = (node: BinderNode): BinderNode | null => {
                    if (node.id === docId || node.documentId === docId) return node
                    if (node.children) {
                        for (const child of node.children) {
                            const found = findTarget(child)
                            if (found) return found
                        }
                    }
                    return null
                }
                const collectDocIds = (node: BinderNode): string[] => {
                    const ids: string[] = [node.id]
                    if (node.documentId) ids.push(node.documentId)
                    if (node.children) ids.push(...node.children.flatMap(collectDocIds))
                    return ids
                }
                const project = _get().projects.find((p) => p.id === projectId)
                const target = project ? findTarget(project.binder) : null
                // Never delete the binder root through this action
                if (target && project && target.id === project.binder.id) return
                const targetNodeId = target ? target.id : docId
                const docIdsToDelete = new Set<string>([docId, ...(target ? collectDocIds(target) : [])])

                // Clean up audio blobs if the documents have audioFiles
                for (const id of docIdsToDelete) {
                    const doc = _get().documents.get(id)
                    if (doc?.audioFiles?.length) {
                        for (const af of doc.audioFiles) {
                            deleteAudioBlob(af.id).catch(() => { })
                        }
                    }
                }

                set((state) => {
                    const newDocs = new Map(state.documents)
                    for (const id of docIdsToDelete) newDocs.delete(id)

                    // Remove from binder
                    const removeFromBinder = (node: BinderNode): BinderNode => {
                        if (node.children) {
                            return {
                                ...node,
                                children: node.children
                                    .filter((child) => child.id !== targetNodeId)
                                    .map(removeFromBinder),
                            }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: removeFromBinder(p.binder) }
                    })

                    return {
                        documents: newDocs,
                        projects,
                        currentDocumentId: docIdsToDelete.has(state.currentDocumentId || '') ? null : state.currentDocumentId,
                    }
                })

                // Sync: encolar operación de eliminación

            },

            renameDocument: (projectId, docId, newTitle) => {
                set((state) => {
                    // Update document in map
                    const newDocs = new Map(state.documents)
                    const now = new Date().toISOString()
                    const retitle = (id: string) => {
                        const doc = newDocs.get(id)
                        if (doc) newDocs.set(id, { ...doc, title: newTitle, updatedAt: now })
                    }
                    retitle(docId)

                    // Update title in binder
                    // FileGroup-unified: match by id, also update nodes with matching documentId
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        if (node.id === docId || node.documentId === docId) {
                            // Called with the binder node id: the real document lives under documentId
                            if (node.documentId && node.documentId !== docId) retitle(node.documentId)
                            // Folders/filegroups display `name` first — keep it in sync
                            return { ...node, title: newTitle, ...(node.name !== undefined ? { name: newTitle } : {}) }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(updateInBinder) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })

                    return { documents: newDocs, projects }
                })

                // Sync: encolar operación de renombrado

            },

            // Binder actions
            createFolder: (projectId, parentId, name) => {
                const folderId = generateId()
                const docId = generateId()
                const now = new Date().toISOString()

                // Create a companion document for the folder (filegroup)
                const folderDoc: Document = {
                    id: docId,
                    title: name || 'Untitled Folder',
                    content: '',
                    wordCount: 0,
                    charCount: 0,
                    createdAt: now,
                    updatedAt: now,
                }

                const newFolderNode: BinderNode = {
                    type: 'folder' as const,
                    id: folderId,
                    name,
                    children: [],
                    expanded: false,
                    documentId: docId,
                }

                set((state) => {
                    const newDocs = new Map(state.documents)
                    newDocs.set(docId, folderDoc)

                    const addFolder = (node: BinderNode): BinderNode => {
                        // FileGroup-unified: any node can accept children
                        if (parentId === null || node.id === parentId) {
                            const existingChildren = node.children || []
                            return {
                                ...node,
                                children: [...existingChildren, newFolderNode],
                            }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(addFolder) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        // If parentId is null, add directly to binder root
                        if (parentId === null) {
                            return {
                                ...p,
                                binder: {
                                    ...p.binder,
                                    children: [
                                        ...(p.binder.children || []),
                                        newFolderNode,
                                    ]
                                }
                            }
                        }
                        return { ...p, binder: addFolder(p.binder) }
                    })

                    return { documents: newDocs, projects }
                })

                // Sync: create folder operation


                return folderId
            },

            convertNodeType: (projectId, nodeId) => {
                const now = new Date().toISOString()

                set((state) => {
                    const project = state.projects.find(p => p.id === projectId)
                    if (!project) return state

                    // Find the target node and its parent
                    const findNodeAndParent = (node: BinderNode, parent: BinderNode | null): { target: BinderNode; parent: BinderNode | null } | null => {
                        if (node.id === nodeId) return { target: node, parent }
                        if (node.children) {
                            for (const child of node.children) {
                                const found = findNodeAndParent(child, node)
                                if (found) return found
                            }
                        }
                        return null
                    }

                    const result = findNodeAndParent(project.binder, null)
                    if (!result) return state

                    const { target } = result
                    const isFolder = !!target.children
                    const newDocs = new Map(state.documents)

                    const transformNode = (node: BinderNode): BinderNode => {
                        if (node.id === nodeId) {
                            if (isFolder) {
                                // Folder → Document: remove children, keep documentId as leaf
                                // Children will be promoted to the parent by the parent transform
                                // Keep the rest of the node props (background, thumbnail, dueDate, todo...)
                                const { children: _children, expanded: _expanded, name: _name, ...rest } = node
                                return {
                                    ...rest,
                                    type: 'document',
                                    title: node.name || node.title || 'Untitled',
                                    // Remove children and folder-specific props
                                }
                            } else {
                                // Document → Folder: add children, set documentId
                                // Create a companion document if one doesn't exist
                                if (!node.documentId && !newDocs.has(node.id)) {
                                    // Node uses its own id as doc — create a new documentId
                                    const newDocId = generateId()
                                    const existingDoc = newDocs.get(node.id)
                                    if (existingDoc) {
                                        // Move existing doc content to new documentId
                                        newDocs.set(newDocId, { ...existingDoc, id: newDocId })
                                        newDocs.delete(node.id)
                                    } else {
                                        newDocs.set(newDocId, {
                                            id: newDocId,
                                            title: node.title || node.name || 'Untitled',
                                            content: '',
                                            wordCount: 0,
                                            charCount: 0,
                                            createdAt: now,
                                            updatedAt: now,
                                        })
                                    }
                                    return {
                                        ...node,
                                        type: 'folder',
                                        name: node.title || node.name || 'Untitled',
                                        children: [],
                                        expanded: false,
                                        documentId: newDocId,
                                    }
                                } else {
                                    // Already has documentId or doc exists at node.id
                                    return {
                                        ...node,
                                        type: 'folder',
                                        name: node.title || node.name || 'Untitled',
                                        children: [],
                                        expanded: false,
                                        documentId: node.documentId || node.id,
                                    }
                                }
                            }
                        }

                        if (node.children) {
                            let newChildren = node.children.map(c => transformNode(c))

                            // If a child was converted from folder → document, promote its former children
                            const convertedChild = node.children.find(c => c.id === nodeId && !!c.children)
                            if (convertedChild && convertedChild.children && convertedChild.children.length > 0) {
                                // Find where the converted child is in newChildren
                                const idx = newChildren.findIndex(c => c.id === nodeId)
                                if (idx !== -1) {
                                    // Insert the promoted children right after the converted node
                                    newChildren = [
                                        ...newChildren.slice(0, idx + 1),
                                        ...convertedChild.children,
                                        ...newChildren.slice(idx + 1)
                                    ]
                                }
                            }

                            return { ...node, children: newChildren }
                        }
                        return node
                    }

                    const newBinder = transformNode(project.binder)

                    const projects = state.projects.map(p =>
                        p.id === projectId ? { ...p, binder: newBinder, updatedAt: now } : p
                    )

                    return { projects, documents: newDocs }
                })
            },

            deleteFolder: (projectId, folderId) => {
                set((state) => {
                    // FileGroup-unified: collect all document IDs recursively
                    const collectDocIds = (node: BinderNode): string[] => {
                        const ids: string[] = []
                        if (node.documentId) {
                            ids.push(node.documentId)
                        } else if (!node.children || node.children.length === 0) {
                            if (!node.imageData) ids.push(node.id)
                        }
                        if (node.children) {
                            ids.push(...node.children.flatMap(collectDocIds))
                        }
                        return ids
                    }

                    // Remove folder from binder
                    const removeFolder = (node: BinderNode): BinderNode | null => {
                        if (node.id === folderId) return null
                        if (node.children) {
                            return {
                                ...node,
                                children: node.children.map(removeFolder).filter(Boolean) as BinderNode[]
                            }
                        }
                        return node
                    }

                    // Find the folder to get doc IDs
                    const findFolder = (node: BinderNode): BinderNode | null => {
                        if (node.id === folderId) return node
                        if (node.children) {
                            for (const child of node.children) {
                                const found = findFolder(child)
                                if (found) return found
                            }
                        }
                        return null
                    }

                    const project = state.projects.find(p => p.id === projectId)
                    if (!project) return state
                    // The binder root cannot be removed (removeFolder would keep it but its docs would be wiped)
                    if (project.binder.id === folderId) return state

                    const folderToDelete = findFolder(project.binder)
                    const docIdsToDelete = folderToDelete ? collectDocIds(folderToDelete) : []

                    // Remove documents
                    const newDocs = new Map(state.documents)
                    for (const docId of docIdsToDelete) {
                        // Clean up audio blobs attached to the deleted documents
                        for (const af of newDocs.get(docId)?.audioFiles || []) {
                            deleteAudioBlob(af.id).catch(() => { })
                        }
                        newDocs.delete(docId)
                    }

                    // Update binder
                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        const newBinder = removeFolder(p.binder)
                        return { ...p, binder: newBinder || p.binder }
                    })

                    return {
                        projects,
                        documents: newDocs,
                        currentDocumentId: docIdsToDelete.includes(state.currentDocumentId || '') ? null : state.currentDocumentId,
                    }
                })

                // Sync: delete folder operation

            },

            renameFolder: (projectId, folderId, newName) => {
                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        if (node.id === folderId) {
                            return { ...node, name: newName }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(updateInBinder) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })

                    return { projects }
                })
            },

            updateFolderIcon: (projectId, folderId, icon) => {
                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        if (node.id === folderId) {
                            return { ...node, icon }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(updateInBinder) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })

                    return { projects }
                })
            },

            setNodeTodoList: (projectId, nodeId, enabled) => {
                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        if (node.id === nodeId) return { ...node, isTodoList: enabled || undefined }
                        if (node.children) return { ...node, children: node.children.map(updateInBinder) }
                        return node
                    }
                    return { projects: state.projects.map(p => p.id !== projectId ? p : { ...p, binder: updateInBinder(p.binder) }) }
                })
            },

            setNodeDueDate: (projectId, nodeId, dueDate) => {
                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        if (node.id === nodeId) return { ...node, dueDate }
                        if (node.children) return { ...node, children: node.children.map(updateInBinder) }
                        return node
                    }
                    return { projects: state.projects.map(p => p.id !== projectId ? p : { ...p, binder: updateInBinder(p.binder) }) }
                })
            },

            updateNodeBackground: (projectId, nodeId, bg) => {
                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        if (node.id === nodeId || node.documentId === nodeId) {
                            return {
                                ...node,
                                bgType: bg.bgType,
                                bgColor: bg.bgColor,
                                bgImage: bg.bgImage,
                                bgOpacity: bg.bgOpacity,
                            }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(updateInBinder) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })

                    return { projects }
                })
            },

            updateNodeThumbnail: (projectId, nodeId, thumbnail) => {
                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        if (node.id === nodeId || node.documentId === nodeId) {
                            return { ...node, thumbnail }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(updateInBinder) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })

                    return { projects }
                })
            },

            addThumbnailHotspot: (projectId, nodeId, hotspot) => {
                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        if (node.id === nodeId || node.documentId === nodeId) {
                            return { ...node, hotspots: [...(node.hotspots || []), hotspot] }
                        }
                        if (node.children) return { ...node, children: node.children.map(updateInBinder) }
                        return node
                    }
                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })
                    return { projects }
                })
            },

            updateThumbnailHotspot: (projectId, nodeId, hotspotId, updates) => {
                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        if (node.id === nodeId || node.documentId === nodeId) {
                            return {
                                ...node,
                                hotspots: (node.hotspots || []).map(h =>
                                    h.id === hotspotId ? { ...h, ...updates } : h
                                )
                            }
                        }
                        if (node.children) return { ...node, children: node.children.map(updateInBinder) }
                        return node
                    }
                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })
                    return { projects }
                })
            },

            removeThumbnailHotspot: (projectId, nodeId, hotspotId) => {
                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        if (node.id === nodeId || node.documentId === nodeId) {
                            return {
                                ...node,
                                hotspots: (node.hotspots || []).filter(h => h.id !== hotspotId)
                            }
                        }
                        if (node.children) return { ...node, children: node.children.map(updateInBinder) }
                        return node
                    }
                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })
                    return { projects }
                })
            },

            // Folder Images (Interactive Maps) - Now creates image nodes as children
            addFolderImage: (projectId, folderId, image) => {
                set((state) => {
                    // Create an image node from the FolderImage data
                    const imageNode: BinderNode = {
                        type: 'image',
                        id: image.id,
                        name: image.name,
                        title: image.name,
                        imageData: image.data,
                        hotspots: image.hotspots
                    }

                    const updateInBinder = (node: BinderNode): BinderNode => {
                        if (node.id === folderId) {
                            const children = node.children || []
                            return { ...node, children: [...children, imageNode], expanded: true }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(updateInBinder) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })

                    return { projects }
                })
            },

            removeFolderImage: (projectId, folderId, imageId) => {
                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        if (node.id === folderId) {
                            const images = (node.images || []).filter(img => img.id !== imageId)
                            return { ...node, images }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(updateInBinder) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })

                    return { projects }
                })
            },

            addHotspot: (projectId, _folderId, imageId, hotspot) => {
                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        // For image nodes (new system) - search by imageId anywhere in binder
                        if (node.id === imageId && node.imageData) {
                            const hotspots = node.hotspots || []
                            return { ...node, hotspots: [...hotspots, hotspot] }
                        }
                        // Legacy: folder with images[] array - search inside ANY folder's images
                        if (node.images && node.images.length > 0) {
                            const imageInFolder = node.images.find(img => img.id === imageId)
                            if (imageInFolder) {
                                const images = node.images.map(img => {
                                    if (img.id === imageId) {
                                        const existingHotspots = img.hotspots || []
                                        return { ...img, hotspots: [...existingHotspots, hotspot] }
                                    }
                                    return img
                                })
                                return { ...node, images }
                            }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(updateInBinder) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })

                    return { projects }
                })
            },

            updateHotspot: (projectId, folderId, imageId, hotspotId, updates) => {
                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        // For image nodes (new system)
                        if (node.id === imageId && node.imageData) {
                            const hotspots = (node.hotspots || []).map(h =>
                                h.id === hotspotId ? { ...h, ...updates } : h
                            )
                            return { ...node, hotspots }
                        }
                        // Legacy: folder with images[] array
                        if (node.id === folderId && node.images) {
                            const images = node.images.map(img => {
                                if (img.id === imageId) {
                                    const hotspots = img.hotspots.map(h =>
                                        h.id === hotspotId ? { ...h, ...updates } : h
                                    )
                                    return { ...img, hotspots }
                                }
                                return img
                            })
                            return { ...node, images }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(updateInBinder) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })

                    return { projects }
                })
            },

            removeHotspot: (projectId, folderId, imageId, hotspotId) => {
                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        // For image nodes (new system)
                        if (node.id === imageId && node.imageData) {
                            const hotspots = (node.hotspots || []).filter(h => h.id !== hotspotId)
                            return { ...node, hotspots }
                        }
                        // Legacy: folder with images[] array
                        if (node.id === folderId && node.images) {
                            const images = node.images.map(img => {
                                if (img.id === imageId) {
                                    const hotspots = img.hotspots.filter(h => h.id !== hotspotId)
                                    return { ...img, hotspots }
                                }
                                return img
                            })
                            return { ...node, images }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(updateInBinder) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })

                    return { projects }
                })
            },

            // Document Images — store image as child node of the document's binder node
            addDocumentImage: (projectId, docNodeId, base64, existingId?) => {
                const imageId = existingId || generateId()
                const imgSizeMB = (base64.length / (1024 * 1024)).toFixed(2)
                debugLog(`[addDocumentImage] nodeId=${imageId.slice(0, 8)} docNode=${docNodeId.slice(0, 8)} imgSize=${imgSizeMB}MB`)
                const imageNode: BinderNode = {
                    type: 'image',
                    id: imageId,
                    name: `img-${imageId.slice(0, 8)}`,
                    imageData: base64,
                }

                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        // Match by node.id OR by node.documentId
                        if (node.id === docNodeId || node.documentId === docNodeId) {
                            const children = node.children || []
                            // When a leaf document gets children, preserve its document identity
                            const documentId = node.documentId || (children.length === 0 ? node.id : undefined)
                            return {
                                ...node,
                                children: [...children, imageNode],
                                ...(documentId ? { documentId } : {})
                            }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(updateInBinder) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })
                    return { projects }
                })

                return imageId
            },

            getDocumentImage: (imageNodeId) => {
                const state = _get()
                const project = state.projects.find((p: Project) => p.id === state.currentProjectId)
                if (!project) return null

                const findInBinder = (node: BinderNode): string | null => {
                    if (node.id === imageNodeId && node.imageData) {
                        return node.imageData
                    }
                    if (node.children) {
                        for (const child of node.children) {
                            const result = findInBinder(child)
                            if (result) return result
                        }
                    }
                    return null
                }

                return findInBinder(project.binder)
            },

            updateImageData: (projectId, imageNodeId, newBase64) => {
                set((state) => {
                    const updateInBinder = (node: BinderNode): BinderNode => {
                        if (node.id === imageNodeId) {
                            return { ...node, imageData: newBase64 }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(updateInBinder) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        return { ...p, binder: updateInBinder(p.binder) }
                    })
                    return { projects }
                })
            },

            moveDocument: (projectId, docId, targetFolderId) => {
                set((state) => {
                    let docNode: BinderNode | null = null

                    // Remove document/image from current location and capture it
                    const removeDoc = (node: BinderNode): BinderNode => {
                        if (node.children) {
                            const foundIdx = node.children.findIndex(c => c.id === docId && (c.type === 'document' || c.type === 'image'))
                            if (foundIdx !== -1) {
                                docNode = node.children[foundIdx]
                                return {
                                    ...node,
                                    children: node.children.filter((_, i) => i !== foundIdx)
                                }
                            }
                            return {
                                ...node,
                                children: node.children.map(removeDoc)
                            }
                        }
                        return node
                    }

                    // Add document to target folder
                    let added = false
                    const addDoc = (node: BinderNode): BinderNode => {
                        if (node.id === targetFolderId && docNode) {
                            added = true
                            return {
                                ...node,
                                children: [...(node.children || []), docNode]
                            }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(addDoc) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        let binder = removeDoc(p.binder)
                        binder = addDoc(binder)
                        // Destino inexistente (o dentro del propio nodo movido): no perder el nodo
                        if (!added) return p
                        return { ...p, binder }
                    })

                    return { projects }
                })
            },

            moveFolder: (projectId, folderId, targetFolderId) => {
                set((state) => {
                    let folderNode: BinderNode | null = null

                    // Remove folder from current location and capture it
                    const removeFolder = (node: BinderNode): BinderNode => {
                        if (node.children) {
                            const foundIdx = node.children.findIndex(c => c.id === folderId)
                            if (foundIdx !== -1) {
                                folderNode = node.children[foundIdx]
                                return {
                                    ...node,
                                    children: node.children.filter((_, i) => i !== foundIdx)
                                }
                            }
                            return {
                                ...node,
                                children: node.children.map(removeFolder)
                            }
                        }
                        return node
                    }

                    // Add folder to target folder
                    let added = false
                    const addFolder = (node: BinderNode): BinderNode => {
                        if (node.id === targetFolderId && folderNode) {
                            added = true
                            return {
                                ...node,
                                children: [...(node.children || []), folderNode]
                            }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(addFolder) }
                        }
                        return node
                    }

                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        let binder = removeFolder(p.binder)

                        // If targetFolderId is null, add to root
                        if (targetFolderId === null && folderNode) {
                            binder = {
                                ...binder,
                                children: [...(binder.children || []), folderNode]
                            }
                        } else {
                            binder = addFolder(binder)
                            // Destino inexistente o descendiente de la carpeta movida:
                            // abortar para no perder la carpeta y todo su contenido
                            if (!added) return p
                        }

                        return { ...p, binder }
                    })

                    return { projects }
                })
            },

            // Reorder node (for drag-and-drop with specific position)
            reorderNode: (projectId, nodeId, targetParentId, insertIndex) => {
                set((state) => {
                    let nodeToMove: BinderNode | null = null
                    let sourceParentId: string | null = null
                    let sourceIndex = -1
                    let added = false

                    // Remove node from current location and capture it
                    const removeNode = (node: BinderNode): BinderNode => {
                        if (node.children) {
                            const foundIdx = node.children.findIndex(c => c.id === nodeId)
                            if (foundIdx !== -1) {
                                nodeToMove = node.children[foundIdx]
                                sourceParentId = node.id
                                sourceIndex = foundIdx
                                return {
                                    ...node,
                                    children: node.children.filter((_, i) => i !== foundIdx)
                                }
                            }
                            return {
                                ...node,
                                children: node.children.map(removeNode)
                            }
                        }
                        return node
                    }

                    // Add node to target parent at specific index
                    const addNode = (node: BinderNode): BinderNode => {
                        if (node.id === targetParentId && nodeToMove) {
                            // FileGroup-unified: any node can accept children
                            // If this node has no children yet, it becomes a FileGroup
                            added = true
                            const existingChildren = node.children || []
                            const newChildren = [...existingChildren]
                            // insertIndex viene calculado sobre la lista ANTES de quitar el nodo:
                            // si se mueve hacia adelante dentro del mismo padre, compensar el hueco
                            const adjustedIndex = sourceParentId === targetParentId && sourceIndex < insertIndex
                                ? insertIndex - 1
                                : insertIndex
                            const safeIndex = Math.max(0, Math.min(adjustedIndex, newChildren.length))
                            newChildren.splice(safeIndex, 0, nodeToMove)

                            // If this was a leaf node becoming a container, preserve its content as documentId
                            const updates: Partial<BinderNode> = { children: newChildren }
                            if (!node.children && !node.documentId && node.type !== 'folder') {
                                updates.documentId = node.id
                            }

                            return { ...node, ...updates }
                        }
                        if (node.children) {
                            return { ...node, children: node.children.map(addNode) }
                        }
                        return node
                    }
                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        let binder = removeNode(p.binder)
                        binder = addNode(binder)
                        // Destino inexistente o dentro del propio nodo movido: no perder el nodo
                        if (!added) return p
                        return { ...p, binder, updatedAt: new Date().toISOString() }
                    })

                    return { projects }
                })
            },

            // Swap two nodes' positions in the binder tree (for cross-parent card swaps)
            swapNodes: (projectId, nodeAId, nodeBId) => {
                set((state) => {
                    const projects = state.projects.map((p) => {
                        if (p.id !== projectId) return p

                        // Find both node objects
                        const findNode = (node: BinderNode, targetId: string): BinderNode | null => {
                            if (node.id === targetId) return node
                            if (node.children) {
                                for (const child of node.children) {
                                    const found = findNode(child, targetId)
                                    if (found) return found
                                }
                            }
                            return null
                        }

                        const nodeA = findNode(p.binder, nodeAId)
                        const nodeB = findNode(p.binder, nodeBId)
                        if (!nodeA || !nodeB) return p
                        // Ancestor ↔ descendant (or same node): swapping would drop a whole branch
                        if (findNode(nodeA, nodeBId) || findNode(nodeB, nodeAId)) return p

                        // Swap: replace A with B and B with A at their current positions
                        // Deep clone to prevent shared subtree references
                        const cloneA = structuredClone(nodeA)
                        const cloneB = structuredClone(nodeB)
                        const swapInBinder = (node: BinderNode): BinderNode => {
                            if (!node.children) return node
                            const newChildren = node.children.map(child => {
                                if (child.id === nodeAId) return cloneB
                                if (child.id === nodeBId) return cloneA
                                return swapInBinder(child)
                            })
                            return { ...node, children: newChildren }
                        }

                        return { ...p, binder: swapInBinder(p.binder), updatedAt: new Date().toISOString() }
                    })

                    return { projects }
                })
            },

            // Import project data from .ray file - REPLACES current project (single-project mode)
            importProjectData: (project, docs) => {
                set(() => {
                    // Clear all existing projects and documents (single-project mode)
                    const newDocs = new Map<string, Document>()

                    for (const doc of docs) {
                        // Extract selectedText from scrivcmt:// links and strip them from content
                        if (doc.comments && doc.comments.length > 0 && doc.content) {
                            const selectedTextMap = new Map<string, string>()

                            // Parse scrivcmt:// links from HTML content
                            const parser = new DOMParser()
                            const parsed = parser.parseFromString(`<div>${doc.content}</div>`, 'text/html')
                            const container = parsed.body.querySelector('div')
                            if (container) {
                                const scrivLinks = container.querySelectorAll('a[href^="scrivcmt://"]')
                                for (const link of Array.from(scrivLinks)) {
                                    const href = link.getAttribute('href') || ''
                                    const commentId = href.replace('scrivcmt://', '')
                                    const selectedText = link.textContent || ''
                                    if (commentId && selectedText) {
                                        selectedTextMap.set(commentId, selectedText)
                                    }
                                    // Replace link with its text content (strip scrivcmt:// link)
                                    link.replaceWith(parsed.createTextNode(selectedText))
                                }
                                // Update content without scrivcmt:// links
                                doc.content = container.innerHTML
                            }

                            // Bridge DocumentComment[] → useCommentsStore
                            // useCommentsStore imported at top of file
                            const now = new Date().toISOString()
                            const commentsToAdd: Array<{
                                id: string
                                documentId: string
                                selectedText: string
                                highlightId: string
                                content: string
                                author: string
                                createdAt: string
                                updatedAt: string
                                resolved: boolean
                                replies: Array<{ id: string; content: string; author: string; createdAt: string }>
                            }> = []

                            for (const comment of doc.comments) {
                                if (comment.isFootnote) continue // Skip footnotes for now
                                // Prefer selectedText from RTF parsing, fall back to scrivcmt:// link
                                const selectedText = comment.selectedText || selectedTextMap.get(comment.id) || ''
                                commentsToAdd.push({
                                    id: comment.id,
                                    documentId: doc.id,
                                    selectedText,
                                    highlightId: `comment-${comment.id}`,
                                    content: comment.content,
                                    author: comment.author || 'Unknown',
                                    createdAt: now,
                                    updatedAt: now,
                                    resolved: false,
                                    replies: [],
                                })
                            }

                            if (commentsToAdd.length > 0) {
                                const store = useCommentsStore.getState()
                                const newComments = new Map(store.comments)
                                newComments.set(doc.id, commentsToAdd)
                                useCommentsStore.setState({ comments: newComments })
                                debugLog(`[ImportComments] Imported ${commentsToAdd.length} comments for doc "${doc.title}"`)
                            }
                        }

                        newDocs.set(doc.id, doc)
                    }

                    return {
                        projects: [project], // Only keep the imported project
                        documents: newDocs,
                        currentProjectId: project.id,
                        currentDocumentId: null,
                    }
                })

                // Clear entities from previous project (avoid contamination)
                useEntitiesStore.getState().setEntities(
                    useEntitiesStore.getState().entities.filter(e => e.projectId === project.id)
                )
            },

            // Close current project (single-project mode)
            closeProject: () => {
                set({
                    currentProjectId: null,
                    currentDocumentId: null,
                    projects: [],
                    documents: new Map(),
                })
                // Clear related stores to prevent contamination
                useEntitiesStore.getState().setEntities([])
                useCommentsStore.setState({ comments: new Map() })
            },

            // Corkboard canvas actions
            updateCardPosition: (projectId, cardId, x, y) => {
                set((state) => ({
                    projects: state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        const corkboard = p.corkboard || createEmptyCorkboard()
                        const existingIdx = corkboard.cardPositions.findIndex(cp => cp.id === cardId)
                        const newPositions = existingIdx >= 0
                            ? corkboard.cardPositions.map((cp, i) => i === existingIdx ? { ...cp, x, y } : cp)
                            : [...corkboard.cardPositions, { id: cardId, x, y }]
                        return {
                            ...p,
                            corkboard: { ...corkboard, cardPositions: newPositions },
                            updatedAt: new Date().toISOString()
                        }
                    })
                }))
            },

            removeCardPosition: (projectId, cardId) => {
                set((state) => ({
                    projects: state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        const corkboard = p.corkboard || createEmptyCorkboard()
                        return {
                            ...p,
                            corkboard: {
                                ...corkboard,
                                cardPositions: corkboard.cardPositions.filter(cp => cp.id !== cardId),
                                // Also remove connections involving this card
                                connections: corkboard.connections.filter(c => c.fromId !== cardId && c.toId !== cardId)
                            },
                            updatedAt: new Date().toISOString()
                        }
                    })
                }))
            },

            addConnection: (projectId, fromId, toId, label, color) => {
                const connectionId = generateId()
                set((state) => ({
                    projects: state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        const corkboard = p.corkboard || createEmptyCorkboard()
                        // Check if connection already exists
                        const exists = corkboard.connections.some(
                            c => (c.fromId === fromId && c.toId === toId) || (c.fromId === toId && c.toId === fromId)
                        )
                        if (exists) return p
                        return {
                            ...p,
                            corkboard: {
                                ...corkboard,
                                connections: [...corkboard.connections, { id: connectionId, fromId, toId, label, color }]
                            },
                            updatedAt: new Date().toISOString()
                        }
                    })
                }))
                return connectionId
            },

            updateConnection: (projectId, connectionId, updates) => {
                set((state) => ({
                    projects: state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        const corkboard = p.corkboard || createEmptyCorkboard()
                        return {
                            ...p,
                            corkboard: {
                                ...corkboard,
                                connections: corkboard.connections.map(c =>
                                    c.id === connectionId ? { ...c, ...updates } : c
                                )
                            },
                            updatedAt: new Date().toISOString()
                        }
                    })
                }))
            },

            removeConnection: (projectId, connectionId) => {
                set((state) => ({
                    projects: state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        const corkboard = p.corkboard || createEmptyCorkboard()
                        return {
                            ...p,
                            corkboard: {
                                ...corkboard,
                                connections: corkboard.connections.filter(c => c.id !== connectionId)
                            },
                            updatedAt: new Date().toISOString()
                        }
                    })
                }))
            },

            updateCorkboardView: (projectId, viewOffset, zoom) => {
                set((state) => ({
                    projects: state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        const corkboard = p.corkboard || createEmptyCorkboard()
                        return {
                            ...p,
                            corkboard: { ...corkboard, viewOffset, zoom }
                        }
                    })
                }))
            },

            updateCardsOrder: (projectId, cardsOrder) => {
                set((state) => ({
                    projects: state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        const corkboard = p.corkboard || createEmptyCorkboard()
                        return {
                            ...p,
                            corkboard: { ...corkboard, cardsOrder },
                            updatedAt: new Date().toISOString()
                        }
                    })
                }))
            },

            updateCardsColumns: (projectId, columns) => {
                set((state) => ({
                    projects: state.projects.map((p) => {
                        if (p.id !== projectId) return p
                        const corkboard = p.corkboard || createEmptyCorkboard()
                        return {
                            ...p,
                            corkboard: { ...corkboard, cardsColumns: columns },
                            updatedAt: new Date().toISOString()
                        }
                    })
                }))
            },

            // ── Sprint 3: Organization actions ──

            addCustomField: (projectId, field) => {
                set((state) => ({
                    projects: state.projects.map(p => {
                        if (p.id !== projectId) return p
                        const fields = [...(p.metadata.customFields || []), field]
                        return { ...p, metadata: { ...p.metadata, customFields: fields }, updatedAt: new Date().toISOString() }
                    })
                }))
            },

            removeCustomField: (projectId, fieldId) => {
                set((state) => ({
                    projects: state.projects.map(p => {
                        if (p.id !== projectId) return p
                        const fields = (p.metadata.customFields || []).filter(f => f.id !== fieldId)
                        return { ...p, metadata: { ...p.metadata, customFields: fields }, updatedAt: new Date().toISOString() }
                    })
                }))
            },

            updateDocCustomMetadata: (docId, fieldId, value) => {
                set((state) => {
                    const newDocs = new Map(state.documents)
                    const doc = newDocs.get(docId)
                    if (doc) {
                        const meta = { ...(doc.customMetadata || {}), [fieldId]: value }
                        newDocs.set(docId, { ...doc, customMetadata: meta, updatedAt: new Date().toISOString() })
                    }
                    return { documents: newDocs }
                })
            },

            addLabel: (projectId, label) => {
                set((state) => ({
                    projects: state.projects.map(p => {
                        if (p.id !== projectId) return p
                        const labels = [...(p.metadata.labels || []), label]
                        return { ...p, metadata: { ...p.metadata, labels }, updatedAt: new Date().toISOString() }
                    })
                }))
            },

            removeLabel: (projectId, labelId) => {
                set((state) => ({
                    projects: state.projects.map(p => {
                        if (p.id !== projectId) return p
                        const labels = (p.metadata.labels || []).filter(l => l.id !== labelId)
                        return { ...p, metadata: { ...p.metadata, labels }, updatedAt: new Date().toISOString() }
                    })
                }))
            },

            toggleDocLabel: (docId, labelId) => {
                set((state) => {
                    const newDocs = new Map(state.documents)
                    const doc = newDocs.get(docId)
                    if (doc) {
                        const current = doc.labels || []
                        const labels = current.includes(labelId)
                            ? current.filter(id => id !== labelId)
                            : [...current, labelId]
                        newDocs.set(docId, { ...doc, labels, updatedAt: new Date().toISOString() })
                    }
                    return { documents: newDocs }
                })
            },

            addDocKeyword: (docId, keyword) => {
                set((state) => {
                    const newDocs = new Map(state.documents)
                    const doc = newDocs.get(docId)
                    if (doc) {
                        const kws = doc.keywords || []
                        if (!kws.includes(keyword)) {
                            newDocs.set(docId, { ...doc, keywords: [...kws, keyword], updatedAt: new Date().toISOString() })
                        }
                    }
                    return { documents: newDocs }
                })
            },

            removeDocKeyword: (docId, keyword) => {
                set((state) => {
                    const newDocs = new Map(state.documents)
                    const doc = newDocs.get(docId)
                    if (doc) {
                        const kws = (doc.keywords || []).filter(k => k !== keyword)
                        newDocs.set(docId, { ...doc, keywords: kws, updatedAt: new Date().toISOString() })
                    }
                    return { documents: newDocs }
                })
            },

            addCollection: (projectId, collection) => {
                set((state) => ({
                    projects: state.projects.map(p => {
                        if (p.id !== projectId) return p
                        const cols = [...(p.metadata.collections || []), collection]
                        return { ...p, metadata: { ...p.metadata, collections: cols }, updatedAt: new Date().toISOString() }
                    })
                }))
            },

            updateCollection: (projectId, collectionId, updates) => {
                set((state) => ({
                    projects: state.projects.map(p => {
                        if (p.id !== projectId) return p
                        const cols = (p.metadata.collections || []).map(c =>
                            c.id === collectionId ? { ...c, ...updates } : c
                        )
                        return { ...p, metadata: { ...p.metadata, collections: cols }, updatedAt: new Date().toISOString() }
                    })
                }))
            },

            removeCollection: (projectId, collectionId) => {
                set((state) => ({
                    projects: state.projects.map(p => {
                        if (p.id !== projectId) return p
                        const cols = (p.metadata.collections || []).filter(c => c.id !== collectionId)
                        return { ...p, metadata: { ...p.metadata, collections: cols }, updatedAt: new Date().toISOString() }
                    })
                }))
            },
        }),
        {
            name: 'rayuela-editor-storage',
            storage: createJSONStorage(() => indexedDBStorage),
            partialize: (state) => ({
                projects: state.projects,
                documents: Array.from(state.documents.entries()),
                currentProjectId: state.currentProjectId,
                theme: state.theme,
            }),
            merge: (persistedState: unknown, currentState) => {
                // persistedState is undefined on a fresh install (nothing stored yet)
                const persisted = (persistedState ?? {}) as {
                    projects?: Project[]
                    documents?: [string, Document][]
                    currentProjectId?: string | null
                    theme?: 'dark' | 'light'
                }

                const projects = persisted.projects || []
                const documents = new Map(persisted.documents || [])
                const now = new Date().toISOString()

                // === DIAGNOSTIC: log hydration state ===
                const emptyDocs = Array.from(documents.entries()).filter(([, d]) => !d.content || d.content === '<p></p>')
                console.log(`[HYDRATE] 📥 merge() — ${projects.length} projects, ${documents.size} docs, ${emptyDocs.length} empty-content docs`)
                if (emptyDocs.length > 0) {
                    console.warn('[HYDRATE] ⚠️ Empty docs on load:', emptyDocs.map(([id, d]) => `${id.slice(0, 8)}:"${d.title}"`).join(', '))
                }
                // === END DIAGNOSTIC ===

                // Repair: undo damage from previous migration bug where document-type nodes
                // got a spurious documentId assigned (because addDocumentImage gave them children).
                // For document nodes, the real document key is node.id, not node.documentId.
                let repairedCount = 0
                const repairDocumentNodes = (node: BinderNode) => {
                    if (
                        node.type === 'document' &&
                        node.documentId &&
                        node.documentId !== node.id &&
                        documents.has(node.id)   // the real document exists under node.id
                    ) {
                        // The migration created a blank doc under node.documentId — remove the bad link
                        const badDocId = node.documentId
                        const badDoc = documents.get(badDocId)
                        // Only delete the orphan if it's truly blank (created by migration)
                        if (badDoc && (!badDoc.content || badDoc.content === '' || badDoc.content === '<p></p>')) {
                            documents.delete(badDocId)
                        }
                        delete node.documentId
                        repairedCount++
                    }
                    if (node.children) {
                        node.children.forEach(repairDocumentNodes)
                    }
                }
                projects.forEach(p => repairDocumentNodes(p.binder))
                if (repairedCount > 0) {
                    console.warn(`[HYDRATE] 🔧 Repaired ${repairedCount} document nodes with bad documentId`)
                }

                // Migration: upgrade folders without documentId to filegroups
                // IMPORTANT: Only process 'folder' type nodes. Document nodes use node.id
                // as their key in the documents Map and should NOT get a separate documentId.
                // Image children on document nodes must NOT trigger this migration.
                let migratedCount = 0
                const migrateFolders = (node: BinderNode) => {
                    if (
                        node.children &&
                        !node.documentId &&
                        node.type !== 'document' &&
                        node.type !== 'image' &&
                        !documents.has(node.id)  // node.id is already a valid document key
                    ) {
                        const docId = generateId()
                        node.documentId = docId
                        migratedCount++
                        if (!documents.has(docId)) {
                            documents.set(docId, {
                                id: docId,
                                title: node.name || node.title || 'Untitled',
                                content: '',
                                wordCount: 0,
                                charCount: 0,
                                createdAt: now,
                                updatedAt: now,
                            })
                        }
                    }
                    if (node.children) {
                        node.children.forEach(migrateFolders)
                    }
                }
                projects.forEach(p => migrateFolders(p.binder))
                if (migratedCount > 0) {
                    console.warn(`[HYDRATE] ⚠️ migrateFolders created ${migratedCount} new docIds`)
                }

                return {
                    ...currentState,
                    projects,
                    documents,
                    currentProjectId: persisted.currentProjectId || null,
                    theme: persisted.theme || 'dark',
                }
            },
        }
    )
)

// Selector hooks for performance
export const useCurrentProject = () => {
    const { currentProjectId, projects } = useEditorStore()
    return projects.find((p) => p.id === currentProjectId) || null
}

export const useCurrentDocument = () => {
    const { currentDocumentId, documents } = useEditorStore()
    return currentDocumentId ? documents.get(currentDocumentId) || null : null
}

/**
 * Clear all local editor data.
 * Clears the IndexedDB persistence and resets the store state.
 */
export const clearAllEditorData = async (): Promise<void> => {
    debugLog('🧹 Clearing all editor data...')

    // Clear IndexedDB
    try {
        const request = indexedDB.deleteDatabase('rayuela-editor-storage')
        await new Promise<void>((resolve, reject) => {
            request.onsuccess = () => resolve()
            request.onerror = () => reject(request.error)
            request.onblocked = () => {
                console.warn('IndexedDB delete was blocked')
                resolve()
            }
        })
        debugLog('✅ IndexedDB cleared')
    } catch (error) {
        console.error('Failed to clear IndexedDB:', error)
    }

    // Clear localStorage fallback keys
    localStorage.removeItem('rayuela-editor')
    localStorage.removeItem('rayuela-editor-storage')
    localStorage.removeItem('rayuela-profile')

    // Reset store state (this won't persist since we cleared the DB)
    useEditorStore.setState({
        projects: [],
        documents: new Map(),
        currentProjectId: null,
        currentDocumentId: null,
    })

    debugLog('✅ Editor data cleared')
}

// Auto-snapshot active document on browser close/refresh
if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', () => {
        try {
            const state = useEditorStore.getState()
            const docId = state.currentDocumentId
            if (!docId) return

            const doc = state.documents.get(docId)
            if (!doc?.content) return

            const snapState = useSnapshotStore.getState()
            const docSnapshots = snapState.getSnapshots(docId)
            const lastSnapshot = docSnapshots.length > 0
                ? docSnapshots[docSnapshots.length - 1]
                : null

            if (!lastSnapshot || lastSnapshot.content !== doc.content) {
                snapState.createSnapshot(
                    docId,
                    doc.title || 'Untitled',
                    doc.content,
                    'auto',
                    'Auto — Close'
                )
                debugLog('📸 Auto-snapshot on beforeunload:', doc.title)
            }
        } catch (e) {
            // Best-effort, don't block page unload
        }
    })
}
