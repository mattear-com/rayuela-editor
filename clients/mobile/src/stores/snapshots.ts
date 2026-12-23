/**
 * Snapshots (Breakpoints) Store
 * 
 * Manages document version history with:
 * - Manual snapshots: User-triggered saves
 * - Automatic snapshots: Time-based or keystroke-based
 * - History navigation and restoration
 */

import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { indexedDBStorage, migrateFromLocalStorage } from './indexeddb-storage'


// Migrate from localStorage to IndexedDB on load
migrateFromLocalStorage('rayuela-snapshots-storage')

export interface Snapshot {
    id: string
    documentId: string
    title: string
    content: string
    wordCount: number
    charCount: number
    createdAt: string
    type: 'manual' | 'auto'
    label?: string // Optional user label for manual snapshots
}

interface SnapshotSettings {
    autoSnapshotEnabled: boolean
    autoSnapshotIntervalMinutes: number
    maxSnapshotsPerDocument: number
}

interface SnapshotState {
    snapshots: Map<string, Snapshot[]> // documentId -> snapshots[]
    settings: SnapshotSettings

    // Recent documents (last accessed)
    recentDocuments: { id: string; title: string; projectId: string; accessedAt: string }[]

    // Bookmarked documents
    bookmarks: { id: string; title: string; projectId: string; addedAt: string }[]

    // Actions
    createSnapshot: (documentId: string, title: string, content: string, type: 'manual' | 'auto', label?: string) => string
    deleteSnapshot: (documentId: string, snapshotId: string) => void
    deleteAutoSnapshots: (documentId: string) => void
    deleteAllSnapshots: (documentId: string) => void
    renameSnapshot: (documentId: string, snapshotId: string, newLabel: string) => void
    getSnapshots: (documentId: string) => Snapshot[]
    updateSettings: (settings: Partial<SnapshotSettings>) => void

    // Recent & Bookmarks
    addRecentDocument: (id: string, title: string, projectId: string) => void
    toggleBookmark: (id: string, title: string, projectId: string) => void
    isBookmarked: (id: string) => boolean
    clearRecents: () => void
    clearBookmarks: () => void
}

const generateId = () => crypto.randomUUID()

const countWords = (html: string) => {
    const div = document.createElement('div')
    div.innerHTML = html
    const text = div.textContent || div.innerText
    return text.split(/\s+/).filter(Boolean).length
}

export const useSnapshotStore = create<SnapshotState>()(
    persist(
        (set, get) => ({
            snapshots: new Map(),
            settings: {
                autoSnapshotEnabled: true,
                autoSnapshotIntervalMinutes: 5,
                maxSnapshotsPerDocument: 30,
            },
            recentDocuments: [],
            bookmarks: [],

            createSnapshot: (documentId, title, content, type, label) => {
                const id = generateId()
                const wordCount = countWords(content)
                const charCount = content.length
                const snapshot: Snapshot = {
                    id,
                    documentId,
                    title,
                    content,
                    wordCount,
                    charCount,
                    createdAt: new Date().toISOString(),
                    type,
                    label,
                }

                set((state) => {
                    const newSnapshots = new Map(state.snapshots)
                    const docSnapshots = [...(newSnapshots.get(documentId) || []), snapshot]

                    // Limit snapshots per document (0 = unlimited)
                    const maxSnapshots = state.settings.maxSnapshotsPerDocument
                    if (maxSnapshots > 0 && docSnapshots.length > maxSnapshots) {
                        // Keep manual snapshots, remove oldest auto ones first
                        const manualSnapshots = docSnapshots.filter(s => s.type === 'manual')
                        const autoSnapshots = docSnapshots.filter(s => s.type === 'auto')

                        while (manualSnapshots.length + autoSnapshots.length > maxSnapshots && autoSnapshots.length > 0) {
                            autoSnapshots.shift() // Remove oldest auto
                        }

                        newSnapshots.set(documentId, [...autoSnapshots, ...manualSnapshots].sort(
                            (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
                        ))
                    } else {
                        newSnapshots.set(documentId, docSnapshots)
                    }

                    return { snapshots: newSnapshots }
                })



                return id
            },

            deleteSnapshot: (documentId, snapshotId) => {
                set((state) => {
                    const newSnapshots = new Map(state.snapshots)
                    const docSnapshots = newSnapshots.get(documentId) || []
                    newSnapshots.set(documentId, docSnapshots.filter(s => s.id !== snapshotId))
                    return { snapshots: newSnapshots }
                })


            },

            deleteAutoSnapshots: (documentId) => {
                set((state) => {
                    const newSnapshots = new Map(state.snapshots)
                    const docSnapshots = newSnapshots.get(documentId) || []
                    newSnapshots.set(documentId, docSnapshots.filter(s => s.type === 'manual'))
                    return { snapshots: newSnapshots }
                })
            },

            deleteAllSnapshots: (documentId) => {
                set((state) => {
                    const newSnapshots = new Map(state.snapshots)
                    newSnapshots.set(documentId, [])
                    return { snapshots: newSnapshots }
                })
            },

            getSnapshots: (documentId) => {
                return get().snapshots.get(documentId) || []
            },

            renameSnapshot: (documentId, snapshotId, newLabel) => {
                set((state) => {
                    const newSnapshots = new Map(state.snapshots)
                    const docSnapshots = (newSnapshots.get(documentId) || []).map(s =>
                        s.id === snapshotId ? { ...s, label: newLabel } : s
                    )
                    newSnapshots.set(documentId, docSnapshots)
                    return { snapshots: newSnapshots }
                })
            },

            updateSettings: (newSettings) => {
                set((state) => ({
                    settings: { ...state.settings, ...newSettings }
                }))
            },

            // Recent documents
            addRecentDocument: (id, title, projectId) => {
                set((state) => {
                    const filtered = state.recentDocuments.filter(r => r.id !== id)
                    const newRecent = [
                        { id, title, projectId, accessedAt: new Date().toISOString() },
                        ...filtered
                    ].slice(0, 20) // Keep max 20 recent
                    return { recentDocuments: newRecent }
                })
            },

            // Bookmarks
            toggleBookmark: (id, title, projectId) => {
                const exists = get().bookmarks.some(b => b.id === id)

                set((state) => {
                    if (exists) {
                        return { bookmarks: state.bookmarks.filter(b => b.id !== id) }
                    } else {
                        return {
                            bookmarks: [
                                { id, title, projectId, addedAt: new Date().toISOString() },
                                ...state.bookmarks
                            ]
                        }
                    }
                })


            },

            isBookmarked: (id) => {
                return get().bookmarks.some(b => b.id === id)
            },

            clearRecents: () => {
                set({ recentDocuments: [] })
            },

            clearBookmarks: () => {
                set({ bookmarks: [] })
            },
        }),
        {
            name: 'rayuela-snapshots-storage',
            storage: createJSONStorage(() => indexedDBStorage),
            partialize: (state) => ({
                snapshots: Array.from(state.snapshots.entries()),
                settings: state.settings,
                recentDocuments: state.recentDocuments,
                bookmarks: state.bookmarks,
            }),
            merge: (persistedState: unknown, currentState) => {
                const persisted = persistedState as {
                    snapshots?: [string, Snapshot[]][]
                    settings?: SnapshotSettings
                    recentDocuments?: SnapshotState['recentDocuments']
                    bookmarks?: SnapshotState['bookmarks']
                }

                return {
                    ...currentState,
                    snapshots: new Map(persisted?.snapshots || []),
                    settings: persisted?.settings || currentState.settings,
                    recentDocuments: persisted?.recentDocuments || [],
                    bookmarks: persisted?.bookmarks || [],
                }
            },
        }
    )
)

