import { useEffect, useRef } from 'react'
import { useProfileStore } from '../stores/profile'
import { useEditorStore } from '../stores/editor'
import { exportProject } from '../stores/rayfile'
import { showToast } from '../components/ui/Toast'
import { debugLog } from '../utils/debug'
import { isTauri } from '../utils/platform'
import JSZip from 'jszip'

/**
 * Hook that periodically auto-downloads the current project as a .ray.zip file.
 * Filename format: ${projectName}_AUTO_${YYYY_MM_DD_HH_mm}.ray.zip
 * Silently downloads to the browser's Downloads folder (no dialog).
 */
export function useAutoDownload() {
    const autoDownloadEnabled = useProfileStore(s => s.autoDownloadEnabled)
    const autoDownloadIntervalMinutes = useProfileStore(s => s.autoDownloadIntervalMinutes)
    const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

    useEffect(() => {
        // Clear any existing interval
        if (intervalRef.current) {
            clearInterval(intervalRef.current)
            intervalRef.current = null
        }

        // Desktop autosaves to the bound .ray file + rotating backups; browser
        // blob-downloads don't apply in the Tauri webview.
        if (isTauri) return

        if (!autoDownloadEnabled || autoDownloadIntervalMinutes <= 0) {
            return
        }

        const doAutoDownload = async () => {
            const { projects, currentProjectId, documents } = useEditorStore.getState()
            const project = projects.find(p => p.id === currentProjectId)
            if (!project) {
                debugLog('[AutoDownload] No active project, skipping')
                return
            }

            try {
                debugLog('[AutoDownload] Starting auto-download...')
                const rayBlob = await exportProject(project, documents)
                const safeName = project.name.replace(/[^a-z0-9]/gi, '_').toLowerCase()

                // Build timestamp: YYYY_MM_DD_HH_mm
                const now = new Date()
                const pad = (n: number) => String(n).padStart(2, '0')
                const ts = `${now.getFullYear()}_${pad(now.getMonth() + 1)}_${pad(now.getDate())}_${pad(now.getHours())}_${pad(now.getMinutes())}`

                const fileName = `${safeName}_AUTO_${ts}.ray.zip`

                // Always ZIP for auto-downloads
                const zip = new JSZip()
                zip.file(`${safeName}.ray`, rayBlob)
                const zipBlob = await zip.generateAsync({
                    type: 'blob',
                    compression: 'DEFLATE',
                    compressionOptions: { level: 6 },
                })

                // Silent download (no dialog)
                const url = URL.createObjectURL(zipBlob)
                const a = document.createElement('a')
                a.href = url
                a.download = fileName
                document.body.appendChild(a)
                a.click()
                document.body.removeChild(a)
                URL.revokeObjectURL(url)

                debugLog(`[AutoDownload] Downloaded: ${fileName}`)
                showToast(`📥 Auto-backup: ${fileName}`, 'success')
            } catch (error) {
                console.error('[AutoDownload] Failed:', error)
                showToast('Auto-download failed: ' + error, 'error')
            }
        }

        const intervalMs = autoDownloadIntervalMinutes * 60 * 1000
        debugLog(`[AutoDownload] Enabled, interval: ${autoDownloadIntervalMinutes} min`)
        intervalRef.current = setInterval(doAutoDownload, intervalMs)

        return () => {
            if (intervalRef.current) {
                clearInterval(intervalRef.current)
                intervalRef.current = null
            }
        }
    }, [autoDownloadEnabled, autoDownloadIntervalMinutes])
}
