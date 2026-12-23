/**
 * Compile Utilities — Shared helper functions for the compilation pipeline
 */
import { debugLog } from '../utils/debug'
import { saveAs } from 'file-saver'
import type { BinderNode, Document } from '../stores/editor'
import katex from 'katex'
// @ts-ignore
import ejs from 'ejs'

// [Antigravity Fix] Workaround for EJS minification issue with Vite
// When EJS function compilation is used (client: true), the default escapeXML function relies on closure variables
// that are lost during minification, causing "ReferenceError: a is not defined".
// We patch render to inject a self-contained escape function.
const originalRender = ejs.render
// @ts-ignore - Patching library internals
ejs.render = function (template: string, data?: any, options?: any) {
    // If options are missing but data has options (EJS signature is flexible)
    if (arguments.length === 2 && data && data.client) {
        options = data;
    }

    if (options && options.client) {
        options.escape = function (markup: any) {
            if (markup == undefined) return '';
            const str = String(markup);
            const matchHtml = /[&<>'"]/g;
            const map: Record<string, string> = {
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;'
            };
            // @ts-ignore
            return str.replace(matchHtml, (m) => map[m]);
        }
    }
    // @ts-ignore
    return originalRender.apply(this, arguments)
}

// Re-export patched ejs for use by epubCompiler
export { ejs }

/**
 * Save binary file with native Save As dialog (File System API) or fallback
 */
export async function saveBinaryWithDialog(blob: Blob, filename: string, extension: string): Promise<void> {

    // Try File System Access API (Chrome/Edge)
    if ('showSaveFilePicker' in window) {
        try {
            const mimeTypes: Record<string, string> = {
                pdf: 'application/pdf',
                docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                epub: 'application/epub+zip',
                rtf: 'application/rtf'
            }

            const handle = await (window as any).showSaveFilePicker({
                suggestedName: filename,
                types: [{
                    description: `${extension.toUpperCase()} File`,
                    accept: { [mimeTypes[extension] || 'application/octet-stream']: [`.${extension}`] }
                }]
            })

            const writable = await handle.createWritable()
            await writable.write(blob)
            await writable.close()

            // Extract filename from handle
            const savedFilename = handle.name || filename
            debugLog(`File saved via File System API: ${savedFilename}`)

            const notificationEvent = new CustomEvent('file-saved', {
                detail: { filename: savedFilename }
            })
            window.dispatchEvent(notificationEvent)
            return
        } catch (err: any) {
            if (err.name === 'AbortError') {
                throw new Error('Save cancelled')
            }
            // Fallback to saveAs
        }
    }

    // Fallback to file-saver
    saveAs(blob, filename)
}

/**
 * Recursively collect all document IDs from a binder node (FileGroup-unified).
 * Every node is treated as a potential filegroup: if it has a documentId, use that;
 * otherwise use its own id (legacy "document" nodes). Always recurse into children.
 */
export function collectDocumentIds(node: BinderNode): string[] {
    const ids: string[] = []
    // Image nodes hold no text document
    if (node.type === 'image') return ids
    // Collect this node's content identifier
    if (node.documentId) {
        ids.push(node.documentId)
    } else if (!node.children || node.children.length === 0) {
        // Leaf node (legacy "document") — use its own id
        ids.push(node.id)
    }
    // Always recurse into children — but never descend into the Trash folder
    // (deleted documents must not end up in a compiled manuscript)
    if (node.children) {
        ids.push(...node.children.filter(child => !isTrashFolder(child)).flatMap(collectDocumentIds))
    }
    return ids
}

/**
 * The binder's Trash folder (same convention as BinderPanel/CardsView: a folder named "Trash").
 */
export function isTrashFolder(node: BinderNode): boolean {
    return node.type === 'folder' && (node.name === 'Trash' || node.title === 'Trash')
}

/**
 * Sanitize a string to be used as a filename
 */
export function sanitizeFilename(name: string): string {
    return (name || 'document')
        .replace(/[<>:"/\\|?*]/g, '_')  // Replace invalid chars
        .replace(/\s+/g, '_')           // Replace spaces
        .substring(0, 100)               // Limit length
}

/**
 * Convert image URL to base64 data
 */
export async function imageToBase64(src: string): Promise<string | null> {
    try {
        // If already base64
        if (src.startsWith('data:')) {
            return src
        }

        // Handle rayuela-img:// protocol (images stored as binder children)
        if (src.startsWith('rayuela-img://')) {
            const nodeId = src.replace('rayuela-img://', '')
            // Try registry cache first (has base64 data)
            const { getImageData } = await import('../utils/imageRegistry')
            const cached = getImageData(nodeId)
            if (cached) return cached
            // Fallback: look up in store
            const { useEditorStore } = await import('../stores/editor')
            const base64 = useEditorStore.getState().getDocumentImage(nodeId)
            return base64
        }

        // Handle OPFS URLs (Origin Private File System)
        if (src.startsWith('opfs:')) {
            const id = src.replace('opfs:', '')
            // Dynamically import storage to avoid circular dependencies
            const { storageService } = await import('./storage')
            const file = await storageService.getFile(id)
            if (!file) {
                console.warn('OPFS file not found:', id)
                return null
            }
            return new Promise((resolve) => {
                const reader = new FileReader()
                reader.onloadend = () => resolve(reader.result as string)
                reader.onerror = () => resolve(null)
                reader.readAsDataURL(file)
            })
        }

        // Regular URL - fetch and convert
        const response = await fetch(src)
        if (!response.ok) return null
        const blob = await response.blob()
        return new Promise((resolve) => {
            const reader = new FileReader()
            reader.onloadend = () => resolve(reader.result as string)
            reader.onerror = () => resolve(null)
            reader.readAsDataURL(blob)
        })
    } catch (error) {
        console.warn('Failed to convert image to base64:', src, error)
        return null
    }
}


/**
 * Render KaTeX formula to PNG base64
 */
export async function renderMathToImage(formula: string): Promise<string | null> {
    try {
        // Create a temporary container for rendering
        const container = document.createElement('div')
        container.style.cssText = `
            position: absolute; 
            left: -9999px; 
            background: white; 
            padding: 20px;
            color: black !important;
            font-size: 24px;
        `
        document.body.appendChild(container)

        // Render KaTeX
        katex.render(formula, container, {
            displayMode: true,
            throwOnError: false
        })

        // Force all KaTeX elements to be black
        const katexElements = container.querySelectorAll('*')
        katexElements.forEach(el => {
            (el as HTMLElement).style.color = 'black'
        })

        // Use html2canvas to capture
        try {
            const html2canvas = (await import('html2canvas')).default
            const canvas = await html2canvas(container, {
                backgroundColor: '#ffffff',
                scale: 3, // Higher resolution
                useCORS: true,
                logging: false
            })
            const dataUrl = canvas.toDataURL('image/png')
            document.body.removeChild(container)
            return dataUrl
        } catch {
            document.body.removeChild(container)
            return null
        }
    } catch {
        return null
    }
}

/**
 * Get actual image dimensions by loading it
 */
export async function getImageDimensions(src: string): Promise<{ width: number; height: number } | null> {
    return new Promise((resolve) => {
        const img = new Image()
        img.onload = () => {
            resolve({ width: img.naturalWidth, height: img.naturalHeight })
        }
        img.onerror = () => {
            resolve(null)
        }
        // Set crossOrigin for CORS images
        img.crossOrigin = 'anonymous'
        img.src = src
        // Timeout after 5 seconds
        setTimeout(() => resolve(null), 5000)
    })
}

/**
 * Get the total word count for a folder
 */
export function getFolderWordCount(
    folderNode: BinderNode,
    documents: Map<string, Document>
): number {
    const docIds = collectDocumentIds(folderNode)
    return docIds.reduce((total, docId) => {
        const doc = documents.get(docId)
        return total + (doc?.wordCount || 0)
    }, 0)
}

export function getFolderDocumentCount(folderNode: BinderNode): number {
    return collectDocumentIds(folderNode).length
}
