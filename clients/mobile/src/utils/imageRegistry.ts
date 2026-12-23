/**
 * Image Registry — singleton cache for rayuela-img:// protocol.
 * 
 * Images stored in the binder as BinderNode children hold base64 data.
 * This registry converts them to blob URLs for efficient rendering and
 * pre-loads all project images in the background on startup.
 */

import type { BinderNode } from '../stores/editor'

// nodeId → blob URL
const blobCache = new Map<string, string>()
// nodeId → base64 (for compilation)
const dataCache = new Map<string, string>()

/** Register an image: store base64 and create a blob URL for rendering */
export function registerImage(nodeId: string, base64: string): string {
    // If already cached with same data, return existing
    const existing = blobCache.get(nodeId)
    const existingData = dataCache.get(nodeId)
    if (existing && existingData === base64) return existing

    // If replacing with new data, revoke old blob URL
    if (existing && existing.startsWith('blob:')) {
        URL.revokeObjectURL(existing)
    }

    dataCache.set(nodeId, base64)

    // Convert base64 data URI → Blob → Object URL
    try {
        const parts = base64.split(',')
        const mimeMatch = parts[0].match(/:(.*?);/)
        const mime = mimeMatch ? mimeMatch[1] : 'image/png'
        const byteString = atob(parts[1])
        const ab = new ArrayBuffer(byteString.length)
        const ia = new Uint8Array(ab)
        for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i)
        const blob = new Blob([ab], { type: mime })
        const url = URL.createObjectURL(blob)
        blobCache.set(nodeId, url)
        return url
    } catch {
        // Fallback: use the base64 directly
        blobCache.set(nodeId, base64)
        return base64
    }
}

/** Resolve a nodeId to its blob URL. Returns null if not yet cached. */
export function resolveImage(nodeId: string): string | null {
    return blobCache.get(nodeId) || null
}

/** Get the original base64 data for a nodeId (used by compilation) */
export function getImageData(nodeId: string): string | null {
    return dataCache.get(nodeId) || null
}

/** Revoke a single image's blob URL and remove from cache */
export function revokeImage(nodeId: string): void {
    const url = blobCache.get(nodeId)
    if (url && url.startsWith('blob:')) {
        URL.revokeObjectURL(url)
    }
    blobCache.delete(nodeId)
    dataCache.delete(nodeId)
}

/** Revoke all cached blob URLs (call on project switch) */
export function revokeAll(): void {
    for (const url of blobCache.values()) {
        if (url.startsWith('blob:')) {
            URL.revokeObjectURL(url)
        }
    }
    blobCache.clear()
    dataCache.clear()
}

/**
 * Background preload: walk the binder tree, find all type:'image' nodes,
 * and register them in the cache. Uses batching to avoid blocking the UI.
 */
export function preloadProjectImages(binder: BinderNode): void {
    const imageNodes: { id: string; data: string }[] = []

    const collect = (node: BinderNode) => {
        if (node.type === 'image' && node.imageData) {
            imageNodes.push({ id: node.id, data: node.imageData })
        }
        // Also check thumbnails
        if (node.thumbnail) {
            imageNodes.push({ id: `thumb-${node.id}`, data: node.thumbnail })
        }
        if (node.children) {
            for (const child of node.children) collect(child)
        }
    }

    collect(binder)

    if (imageNodes.length === 0) return

    // Process in batches of 5 using requestIdleCallback / setTimeout
    let index = 0
    const BATCH_SIZE = 5

    const processBatch = () => {
        const end = Math.min(index + BATCH_SIZE, imageNodes.length)
        for (; index < end; index++) {
            const { id, data } = imageNodes[index]
            if (!blobCache.has(id)) {
                registerImage(id, data)
            }
        }
        if (index < imageNodes.length) {
            if (typeof requestIdleCallback !== 'undefined') {
                requestIdleCallback(processBatch)
            } else {
                setTimeout(processBatch, 16)
            }
        }
    }

    // Start preloading on next idle frame
    if (typeof requestIdleCallback !== 'undefined') {
        requestIdleCallback(processBatch)
    } else {
        setTimeout(processBatch, 0)
    }
}
