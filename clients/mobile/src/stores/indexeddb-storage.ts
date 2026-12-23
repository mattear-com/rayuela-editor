import { openDB, type IDBPDatabase } from 'idb'
import type { StateStorage } from 'zustand/middleware'
import { debugLog } from '../utils/debug'

const DB_NAME = 'rayuela-editor-db'
const STORE_NAME = 'state'
const DB_VERSION = 1

let dbPromise: Promise<IDBPDatabase> | null = null

function getDB(): Promise<IDBPDatabase> {
    if (!dbPromise) {
        dbPromise = openDB(DB_NAME, DB_VERSION, {
            upgrade(db) {
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME)
                }
            },
        })
    }
    return dbPromise
}

export const indexedDBStorage: StateStorage = {
    getItem: async (name: string): Promise<string | null> => {
        try {
            const db = await getDB()
            const value = await db.get(STORE_NAME, name)
            return value ?? null
        } catch (error) {
            console.warn('IndexedDB getItem error:', error)
            // Fallback to localStorage
            try {
                return localStorage.getItem(name)
            } catch {
                return null
            }
        }
    },
    setItem: async (name: string, value: string): Promise<void> => {
        const sizeMB = (value.length / (1024 * 1024)).toFixed(2)
        console.log(`[IDB] 💾 setItem START — key="${name}" size=${sizeMB}MB (${value.length} chars)`)
        const t0 = performance.now()
        try {
            const db = await getDB()
            await db.put(STORE_NAME, value, name)
            const elapsed = (performance.now() - t0).toFixed(1)
            console.log(`[IDB] ✅ setItem OK — ${sizeMB}MB written in ${elapsed}ms`)
        } catch (error) {
            const elapsed = (performance.now() - t0).toFixed(1)
            console.error(`[IDB] ❌ setItem FAILED after ${elapsed}ms:`, error)
            // Try to save to localStorage as fallback, but catch quota errors
            try {
                localStorage.setItem(name, value)
            } catch (e) {
                console.error('⚠️ CRITICAL: Both IndexedDB and localStorage failed to save:', e)
                // Emit a global event so the UI can notify the user
                window.dispatchEvent(new CustomEvent('rayuela-save-error', {
                    detail: { error: 'Storage full. Your changes may not be saved.' }
                }))
            }
        }
    },
    removeItem: async (name: string): Promise<void> => {
        try {
            const db = await getDB()
            await db.delete(STORE_NAME, name)
        } catch (error) {
            console.warn('IndexedDB removeItem error:', error)
            try {
                localStorage.removeItem(name)
            } catch {
                // Silently fail
            }
        }
    },
}

// Migration helper: move data from localStorage to IndexedDB and ALWAYS clear localStorage
export async function migrateFromLocalStorage(key: string): Promise<void> {
    try {
        const localData = localStorage.getItem(key)
        if (localData) {
            try {
                const db = await getDB()
                // Check if already migrated
                const existingData = await db.get(STORE_NAME, key)
                if (!existingData) {
                    await db.put(STORE_NAME, localData, key)
                    debugLog('✅ Migrated data from localStorage to IndexedDB')
                }
            } catch (dbError) {
                console.warn('Could not migrate to IndexedDB:', dbError)
            }
            // ALWAYS clear localStorage to free space (prevents quota errors)
            localStorage.removeItem(key)
            debugLog('✅ Cleared localStorage to free space')
        }
    } catch (error) {
        // localStorage might be completely full, try to clear anyway
        console.warn('Migration error:', error)
        try {
            localStorage.removeItem(key)
        } catch {
            // Last resort: clear everything
            try {
                localStorage.clear()
                debugLog('⚠️ Had to clear all localStorage due to quota issues')
            } catch {
                // Nothing more we can do
            }
        }
    }
}

// Clear any rayuela-related localStorage on load to prevent quota issues
// EXCEPT for user settings stores that need to persist
const PRESERVED_KEYS = [
    'rayuela-profile',
    'rayuela-daily-goals',
    'rayuela-entities-storage',
    'rayuela-comments-storage',
    'rayuela-snapshots-storage',
    'rayuela-editor-storage',
    'rayuela-personal-dictionary',
    'rayuela-ignored-words',
    'rayuela-theme',
    'rayuela-language',
    'rayuela-seen-tour',
    // Desktop: native-menu data — must survive boots
    'rayuela.recentFiles',
    // Small UI/user prefs written straight to localStorage — were being wiped on every boot
    'rayuela-seen-first-save',
    'rayuela-session-today',
    'rayuela-left-panel-width',
    'rayuela-right-panel-width',
    'rayuela-epub-presets',
    'rayuela-epub-reading-positions',
    'rayuela-epub-pending-folder',
    'rayuela-epub-reader',
    'rayuela-epub-design',
    'rayuela-floating-toolbar-pos',
    'rayuela-floating-toolbar-collapsed',
    'rayuela-clipboard-history',
]

// Legacy keys from older versions — always removed
const LEGACY_KEYS = ['google_access_token']

export function clearOldStorage(): void {
    try {
        const keysToRemove: string[] = [...LEGACY_KEYS]
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i)
            if (key && key.startsWith('rayuela') && !PRESERVED_KEYS.includes(key)) {
                keysToRemove.push(key)
            }
        }
        keysToRemove.forEach(key => {
            try {
                localStorage.removeItem(key)
            } catch {
                // ignore
            }
        })
        if (keysToRemove.length > 0) {
            debugLog(`✅ Cleared ${keysToRemove.length} rayuela keys from localStorage (preserved: ${PRESERVED_KEYS.join(', ')})`)
        }
    } catch {
        // ignore
    }
}

// Run cleanup immediately
clearOldStorage()
