/**
 * Backup Service
 * 
 * Manages automatic project backups:
 * - Periodic timer-based backups (configurable interval)
 * - On-demand manual backups
 * - Backup retention with configurable limit
 * - IndexedDB storage for web, filesystem for Tauri
 */
import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { indexedDBStorage, migrateFromLocalStorage } from './indexeddb-storage'

migrateFromLocalStorage('rayuela-backup-storage')

export interface BackupEntry {
    id: string
    projectId: string
    projectName: string
    createdAt: string
    sizeBytes: number
    type: 'auto' | 'manual'
    // The actual backup data (serialized project) is stored separately
    // to avoid loading all backups into memory at once
}

interface BackupSettings {
    enabled: boolean
    intervalMinutes: number  // 5, 15, 30, 60
    maxBackups: number       // default 10
}

interface BackupState {
    backups: BackupEntry[]
    settings: BackupSettings
    lastBackupAt: string | null

    // Actions
    addBackup: (entry: BackupEntry) => void
    removeBackup: (id: string) => void
    clearBackups: (projectId?: string) => void
    updateSettings: (settings: Partial<BackupSettings>) => void
    setLastBackupAt: (date: string) => void
}

export const useBackupStore = create<BackupState>()(
    persist(
        (set) => ({
            backups: [],
            settings: {
                enabled: true,
                intervalMinutes: 15,
                maxBackups: 10,
            },
            lastBackupAt: null,

            addBackup: (entry) => {
                set((state) => {
                    const projectBackups = state.backups.filter(b => b.projectId === entry.projectId)
                    let newBackups = [...state.backups, entry]

                    // Enforce max backups per project (remove oldest auto backups first)
                    if (projectBackups.length >= state.settings.maxBackups) {
                        const oldestAuto = projectBackups
                            .filter(b => b.type === 'auto')
                            .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())

                        if (oldestAuto.length > 0) {
                            const removeId = oldestAuto[0].id
                            newBackups = newBackups.filter(b => b.id !== removeId)
                            // Also remove from IndexedDB
                            removeBackupData(removeId)
                        }
                    }

                    return { backups: newBackups, lastBackupAt: entry.createdAt }
                })
            },

            removeBackup: (id) => {
                set((state) => ({
                    backups: state.backups.filter(b => b.id !== id)
                }))
                removeBackupData(id)
            },

            clearBackups: (projectId) => {
                set((state) => ({
                    backups: projectId
                        ? state.backups.filter(b => b.projectId !== projectId)
                        : []
                }))
            },

            updateSettings: (newSettings) => {
                set((state) => ({
                    settings: { ...state.settings, ...newSettings }
                }))
            },

            setLastBackupAt: (date) => set({ lastBackupAt: date }),
        }),
        {
            name: 'rayuela-backup-storage',
            storage: createJSONStorage(() => indexedDBStorage),
        }
    )
)

// Store actual backup data in a separate IndexedDB store
const BACKUP_DB_NAME = 'rayuela-backups-data'
const BACKUP_STORE_NAME = 'backups'

function openBackupDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(BACKUP_DB_NAME, 1)
        request.onupgradeneeded = () => {
            request.result.createObjectStore(BACKUP_STORE_NAME)
        }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })
}

export async function saveBackupData(id: string, data: Uint8Array): Promise<void> {
    const db = await openBackupDB()
    return new Promise((resolve, reject) => {
        const tx = db.transaction(BACKUP_STORE_NAME, 'readwrite')
        tx.objectStore(BACKUP_STORE_NAME).put(data, id)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
    })
}

export async function loadBackupData(id: string): Promise<Uint8Array | null> {
    const db = await openBackupDB()
    return new Promise((resolve, reject) => {
        const tx = db.transaction(BACKUP_STORE_NAME, 'readonly')
        const request = tx.objectStore(BACKUP_STORE_NAME).get(id)
        request.onsuccess = () => resolve(request.result || null)
        request.onerror = () => reject(request.error)
    })
}

async function removeBackupData(id: string): Promise<void> {
    try {
        const db = await openBackupDB()
        const tx = db.transaction(BACKUP_STORE_NAME, 'readwrite')
        tx.objectStore(BACKUP_STORE_NAME).delete(id)
    } catch {
        // Silently fail if DB not available
    }
}
