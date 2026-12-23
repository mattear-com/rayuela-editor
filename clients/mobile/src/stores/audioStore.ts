/**
 * Dedicated IndexedDB store for audio blobs.
 *
 * Audio binary data is stored efficiently as Blobs in a separate IDB object store,
 * keeping the document JSON lightweight. Documents only hold metadata references
 * (AudioFile without `data`).
 */

const DB_NAME = 'rayuela-audio'
const DB_VERSION = 1
const STORE_NAME = 'audio-blobs'

function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION)
        req.onupgradeneeded = () => {
            const db = req.result
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME)
            }
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
    })
}

/** Save an audio blob by its unique ID */
export async function saveAudioBlob(id: string, blob: Blob): Promise<void> {
    const db = await openDb()
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        tx.objectStore(STORE_NAME).put(blob, id)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
    })
}

/** Load an audio blob by its unique ID, returns null if not found */
export async function loadAudioBlob(id: string): Promise<Blob | null> {
    const db = await openDb()
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly')
        const req = tx.objectStore(STORE_NAME).get(id)
        req.onsuccess = () => resolve(req.result ?? null)
        req.onerror = () => reject(req.error)
    })
}

/** Delete an audio blob by its unique ID */
export async function deleteAudioBlob(id: string): Promise<void> {
    const db = await openDb()
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        tx.objectStore(STORE_NAME).delete(id)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
    })
}

/** Create an Object URL for playback (caller must revoke when done) */
export async function getAudioUrl(id: string): Promise<string | null> {
    const blob = await loadAudioBlob(id)
    if (!blob) return null
    return URL.createObjectURL(blob)
}
