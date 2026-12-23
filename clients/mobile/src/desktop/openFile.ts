// Desktop-only: handle `.ray` files opened from the OS (double-click / "Open
// with"). Two paths, both funneled into the app's normal import handler:
//   - warm: the app is running and Rust emits `open-project-file` (macOS
//     RunEvent::Opened);
//   - cold start: the app was launched by the file; Rust queues the path and we
//     pull it via the `check_startup_file` command.
// A small dedupe guards against handling the same path twice when both fire.

import { isTauri } from '../utils/platform'
import { openRayFileWithRecovery } from './projectFile'

let lastHandledPath = ''
let lastHandledAt = 0

function alreadyHandled(path: string): boolean {
    const now = Date.now()
    if (path === lastHandledPath && now - lastHandledAt < 3000) return true
    lastHandledPath = path
    lastHandledAt = now
    return false
}

async function handlePath(
    path: string | null,
    onFile: (file: File) => Promise<string | null>,
): Promise<void> {
    if (!path || !path.toLowerCase().endsWith('.ray')) return
    if (alreadyHandled(path)) return
    try {
        // Reads the file, imports it (recovering from `.bak` if truncated), and
        // binds the project to its path so Cmd+S saves back to it.
        await openRayFileWithRecovery(path, onFile)
    } catch (e) {
        console.error('Failed to open file:', path, e)
    }
}

/**
 * Wire up OS file-open handling. Returns an unlisten function (or void on web).
 */
export async function setupDesktopFileOpen(
    onFile: (file: File) => Promise<string | null>,
): Promise<(() => void) | void> {
    if (!isTauri) return
    try {
        const { listen } = await import('@tauri-apps/api/event')
        const { invoke } = await import('@tauri-apps/api/core')

        // Warm: OS hands us a file while running.
        const unlisten = await listen<string>('open-project-file', (event) => {
            void handlePath(event.payload, onFile)
        })

        // Cold start: file path queued at launch.
        try {
            const startupPath = await invoke<string | null>('check_startup_file')
            await handlePath(startupPath, onFile)
        } catch (e) {
            console.error('check_startup_file failed:', e)
        }

        return unlisten
    } catch (e) {
        console.error('Failed to set up desktop file open:', e)
    }
}
