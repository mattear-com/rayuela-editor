import { Project, Document } from '../stores/editor'
import { exportProject } from '../stores/rayfile'
import { useProfileStore } from '../stores/profile'
import { showToast } from '../components/ui/Toast'
import { debugLog } from '../utils/debug'
import { isTauri } from '../utils/platform'
import { saveRayBlobNative } from '../desktop/nativeFiles'
import JSZip from 'jszip'

/**
 * Export project to .ray or .ray.zip file with system Save As dialog.
 * By default compresses to .ray.zip unless the user disabled it in Settings.
 * Returns the chosen filename (without extension) or null if cancelled.
 */
export const exportRayFile = async (project: Project, documents: Map<string, Document>): Promise<string | null> => {
    try {
        // Use the core export function which yields the correct SQLite/Binary format
        const rayBlob = await exportProject(project, documents)
        const safeName = project.name.replace(/[^a-z0-9]/gi, '_').toLowerCase()

        const compress = useProfileStore.getState().compressDownloads ?? true

        let finalBlob: Blob
        let extension: string
        let mimeAccept: Record<string, string[]>

        if (compress) {
            // Compress .ray inside a zip
            debugLog('[exportRayFile] Compressing to .ray.zip')
            const zip = new JSZip()
            zip.file(`${safeName}.ray`, rayBlob)
            const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } })
            finalBlob = zipBlob
            extension = '.ray.zip'
            mimeAccept = { 'application/zip': ['.zip'] }
        } else {
            debugLog('[exportRayFile] Saving uncompressed .ray')
            finalBlob = rayBlob
            extension = '.ray'
            mimeAccept = { 'application/x-rayuela': ['.ray'] }
        }

        debugLog('[exportRayFile] Starting export')

        // Desktop: use the native Save dialog + filesystem write. WebKit has no
        // showSaveFilePicker, so without this the desktop app falls back to a
        // browser-style download.
        if (isTauri) {
            const chosenName = await saveRayBlobNative(finalBlob, safeName, compress)
            if (chosenName) {
                showToast(`Project saved${compress ? ' (compressed)' : ''}!`, 'success')
            }
            return chosenName
        }

        // Try Native File System API (for web browsers)
        // @ts-ignore - showSaveFilePicker might not be in all TS definitions yet
        if (typeof window.showSaveFilePicker === 'function') {
            try {
                debugLog('[exportRayFile] Trying browser File System API...')
                const handle = await window.showSaveFilePicker({
                    suggestedName: `${safeName}${extension}`,
                    types: [{
                        description: compress ? 'Rayuela Project (compressed)' : 'Rayuela Project File',
                        accept: mimeAccept,
                    }],
                })
                const writable = await handle.createWritable()
                await writable.write(finalBlob)
                await writable.close()
                showToast(`Project saved${compress ? ' (compressed)' : ''}!`, 'success')
                // Get the chosen filename without extension
                const fileName = handle.name.replace(/\.(ray\.zip|ray)$/i, '')
                return fileName
            } catch (err: any) {
                if (err.name !== 'AbortError') {
                    console.error('[exportRayFile] File Picker Error:', err)
                } else {
                    return null // Cancelled
                }
            }
        }

        // Fallback: download link (can't get the chosen name)
        debugLog('[exportRayFile] Using download fallback...')
        const url = URL.createObjectURL(finalBlob)
        const a = document.createElement('a')
        a.href = url
        a.download = `${safeName}${extension}`
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        URL.revokeObjectURL(url)
        showToast(`Project downloaded${compress ? ' (compressed)' : ''}!`, 'success')
        // With fallback download, we use the default name
        return safeName
    } catch (error) {
        console.error('[exportRayFile] Export failed:', error)
        showToast('Failed to export project: ' + error, 'error')
        return null
    }
}
