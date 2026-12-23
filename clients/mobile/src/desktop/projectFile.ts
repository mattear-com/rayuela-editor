// Desktop-only: bind a project to a `.ray` file on disk and save to it.
// This is the foundation of the file-based model (Fase 3): a project IS a file.
// Distinct from Export/Download .ray (a one-off, possibly-zipped export that
// does not bind). Web is unaffected — everything here no-ops unless isTauri.

import { create } from 'zustand'
import { isTauri } from '../utils/platform'
import { useEditorStore } from '../stores/editor'
import { useSaveStatusStore } from '../stores/saveStatus'
import { useEntitiesStore } from '../stores/entities'
import { useCommentsStore } from '../stores/comments'
import { exportProject, importProject } from '../stores/rayfile'

interface ProjectFileState {
    /** projectId -> absolute .ray path on disk. */
    boundPaths: Record<string, string>
    bind: (projectId: string, path: string) => void
    unbind: (projectId: string) => void
}

export const useProjectFileStore = create<ProjectFileState>((set) => ({
    boundPaths: {},
    bind: (projectId, path) =>
        set((s) => ({ boundPaths: { ...s.boundPaths, [projectId]: path } })),
    unbind: (projectId) =>
        set((s) => {
            const next = { ...s.boundPaths }
            delete next[projectId]
            return { boundPaths: next }
        }),
}))

export function getBoundPath(projectId: string): string | null {
    return useProjectFileStore.getState().boundPaths[projectId] ?? null
}

export function bindProjectFile(projectId: string, path: string): void {
    useProjectFileStore.getState().bind(projectId, path)
}

// --- Recent files (native "Open Recent" menu) ------------------------------
// The list lives in localStorage (most-recent-first) and is mirrored into the
// native Tauri submenu via the `set_recent_files` command.

const RECENT_KEY = 'rayuela.recentFiles'
const RECENT_MAX = 10

export function getRecentFiles(): string[] {
    try {
        const arr = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')
        return Array.isArray(arr) ? arr.filter((p) => typeof p === 'string') : []
    } catch {
        return []
    }
}

async function pushRecentMenu(paths: string[]): Promise<void> {
    if (!isTauri) return
    try {
        const { invoke } = await import('@tauri-apps/api/core')
        await invoke('set_recent_files', { paths })
    } catch (e) {
        console.error('Failed to sync Open Recent menu:', e)
    }
}

function addRecentFile(path: string): void {
    if (!isTauri) return
    const next = [path, ...getRecentFiles().filter((p) => p !== path)].slice(0, RECENT_MAX)
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
    void pushRecentMenu(next)
}

export function clearRecentFiles(): void {
    localStorage.removeItem(RECENT_KEY)
    void pushRecentMenu([])
}

/** Mirror the persisted recent list into the native menu (call once on boot). */
export function syncRecentFilesMenu(): void {
    if (!isTauri) return
    void pushRecentMenu(getRecentFiles())
}

/** Build the canonical (uncompressed) .ray blob for a project from the store. */
async function buildProjectBlob(projectId: string): Promise<Blob | null> {
    const { projects, documents } = useEditorStore.getState()
    const project = projects.find((p) => p.id === projectId)
    if (!project) return null
    return exportProject(project, documents)
}

// --- Timestamped backups ----------------------------------------------------
// Beyond the single rotating `.bak`, keep a folder of timestamped snapshots next
// to the file (`.rayuela-backups/<name>.<timestamp>.bak`). Throttled so the 1.5s
// autosave doesn't flood it, and pruned to the most recent N.

const BACKUP_DIR = '.rayuela-backups'
const BACKUP_MIN_INTERVAL_MS = 5 * 60 * 1000
const BACKUP_KEEP = 10
const lastBackupAt: Record<string, number> = {}

function splitPath(path: string): { dir: string; base: string; sep: string } {
    const sep = path.includes('\\') ? '\\' : '/'
    const idx = path.lastIndexOf(sep)
    return { dir: path.slice(0, idx), base: path.slice(idx + 1), sep }
}

function timestamp(d: Date): string {
    const p = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/**
 * Snapshot the just-saved file into the timestamped backup folder, throttled and
 * pruned. Best-effort: never throws into the save path.
 */
async function writeTimestampedBackup(path: string): Promise<void> {
    const now = Date.now()
    if (now - (lastBackupAt[path] || 0) < BACKUP_MIN_INTERVAL_MS) return
    lastBackupAt[path] = now

    try {
        const fs = await import('@tauri-apps/plugin-fs')
        const { dir, base, sep } = splitPath(path)
        const backupsDir = `${dir}${sep}${BACKUP_DIR}`
        if (!(await fs.exists(backupsDir))) {
            await fs.mkdir(backupsDir, { recursive: true })
        }
        await fs.copyFile(path, `${backupsDir}${sep}${base}.${timestamp(new Date(now))}.bak`)

        // Prune oldest beyond BACKUP_KEEP (timestamp in name sorts chronologically).
        const prefix = `${base}.`
        const mine = (await fs.readDir(backupsDir))
            .filter((e) => e.isFile && e.name.startsWith(prefix) && e.name.endsWith('.bak'))
            .map((e) => e.name)
            .sort()
        for (let i = 0; i < mine.length - BACKUP_KEEP; i++) {
            await fs.remove(`${backupsDir}${sep}${mine[i]}`)
        }
    } catch (e) {
        console.error('Timestamped backup failed (non-fatal):', e)
    }
}

/**
 * Save a project blob to disk, keeping one rotating `.bak` of the previous good
 * file for crash recovery.
 *
 * NOTE on atomicity: the ideal is write-tmp + rename-replace, but the Tauri fs
 * plugin's `rename` does NOT replace an existing destination (it only succeeds
 * when the target doesn't exist), which orphaned `.tmp` files on every overwrite.
 * So we back up first, then write the target directly. The window where the
 * target could be partial is small (.ray files are tens of KB to a couple MB),
 * and the `.bak` is always a complete previous version. True atomic replace can
 * be revisited in 3.5 (e.g. a Rust-side command) if needed.
 */
async function writeFileAtPath(path: string, blob: Blob): Promise<void> {
    const fs = await import('@tauri-apps/plugin-fs')
    const bytes = new Uint8Array(await blob.arrayBuffer())

    try {
        if (await fs.exists(path)) {
            await fs.copyFile(path, `${path}.bak`)
        }
    } catch (e) {
        // Backup is best-effort; never block the save on it.
        console.error('Backup before save failed (non-fatal):', e)
    }

    await fs.writeFile(path, bytes)

    // Best-effort timestamped snapshot (throttled + pruned); never blocks the save.
    void writeTimestampedBackup(path)
}

/**
 * Open a `.ray` from a known on-disk path with crash recovery. If importing the
 * main file fails (e.g. a write truncated by a crash), we offer to fall back to
 * the rotating `.bak` written before the last save. `importFile` does the actual
 * import and returns the new projectId; on success we bind it to the ORIGINAL
 * path (even when recovered from `.bak`) so the next save repairs the file.
 * Returns the projectId, or null if nothing could be opened / the user declined.
 */
export async function openRayFileWithRecovery(
    path: string,
    importFile: (file: File) => Promise<string | null>,
): Promise<string | null> {
    if (!isTauri) return null
    const fs = await import('@tauri-apps/plugin-fs')
    const name = path.split(/[\\/]/).pop() || 'project.ray'

    const readAsFile = async (p: string): Promise<File> => {
        const bytes = await fs.readFile(p)
        return new File([bytes as BlobPart], name)
    }

    const bind = (id: string | null): string | null => {
        if (id) {
            bindProjectFile(id, path)
            addRecentFile(path)
        }
        return id
    }

    // `importFile` (App.handleImportFile) atrapa sus propios errores y devuelve null,
    // así que un archivo dañado nunca llegaba al catch de recuperación. Si devuelve
    // null, comprobamos nosotros si el .ray plano está realmente corrupto.
    const isDamaged = async (file: File): Promise<boolean> => {
        const magic = new TextDecoder().decode(new Uint8Array(await file.slice(0, 8).arrayBuffer()))
        if (magic === 'RAYUELA1' || magic.startsWith('PK')) return false // encrypted (password prompt) / zip
        if (magic !== 'RAYUELA2') return true
        try {
            await importProject(file)
            return false
        } catch {
            return true
        }
    }

    try {
        const file = await readAsFile(path)
        const id = await importFile(file)
        if (!id && (await isDamaged(file))) throw new Error(`Damaged project file: ${path}`)
        return bind(id)
    } catch (mainErr) {
        const bakPath = `${path}.bak`
        if (!(await fs.exists(bakPath))) throw mainErr

        const { ask } = await import('@tauri-apps/plugin-dialog')
        const recover = await ask(
            `"${name}" looks damaged and could not be opened.\n\nRecover from the last backup?`,
            { title: 'Open failed', kind: 'warning' },
        )
        if (!recover) throw mainErr

        // Bind to the original path so the next save overwrites the damaged file.
        return bind(await importFile(await readAsFile(bakPath)))
    }
}

let saveQueue: Promise<unknown> = Promise.resolve()

/**
 * Save the project to its bound file (no dialog). Returns false if the project
 * has no bound path (caller should fall back to Save As).
 */
export async function saveProjectToBoundFile(projectId: string): Promise<boolean> {
    if (!isTauri) return false
    const path = getBoundPath(projectId)
    if (!path) return false
    // Serialize saves: two overlapping exports (autosave + Cmd+S, or a slow export
    // overtaken by the next autosave) could finish out of order and leave the OLDER
    // state on disk, or interleave their writes to the same file.
    const run = saveQueue.then(async () => {
        const blob = await buildProjectBlob(projectId)
        if (!blob) return false
        await writeFileAtPath(path, blob)
        return true
    })
    saveQueue = run.catch(() => false)
    return run
}

/**
 * Save As: prompt for a location, write the .ray, and bind it.
 * Returns the chosen path, or null if cancelled.
 */
export async function saveProjectAs(projectId: string): Promise<string | null> {
    if (!isTauri) return null
    const { save } = await import('@tauri-apps/plugin-dialog')
    const { projects } = useEditorStore.getState()
    const project = projects.find((p) => p.id === projectId)
    const safeName = (project?.name || 'project').replace(/[^a-z0-9]/gi, '_').toLowerCase()

    const path = await save({
        defaultPath: `${safeName}.ray`,
        filters: [{ name: 'Rayuela Project', extensions: ['ray'] }],
    })
    if (!path) return null

    const blob = await buildProjectBlob(projectId)
    if (!blob) return null
    await writeFileAtPath(path, blob)
    bindProjectFile(projectId, path)
    addRecentFile(path)
    return path
}

/**
 * Save: write to the bound file if there is one, otherwise fall back to Save As.
 * Returns the path saved to, or null if cancelled/failed.
 */
export async function saveProject(projectId: string): Promise<string | null> {
    if (!isTauri) return null
    if (await saveProjectToBoundFile(projectId)) {
        return getBoundPath(projectId)
    }
    return saveProjectAs(projectId)
}

/**
 * Autosave: debounced background save of the active project to its bound file.
 * Only bound projects autosave (a brand-new project saves on first Cmd+S, which
 * binds it). Subscribes to editor content changes. Returns a cleanup function.
 */
const AUTOSAVE_DEBOUNCE_MS = 1500

export function setupDesktopAutosave(): () => void {
    if (!isTauri) return () => {}

    let timer: ReturnType<typeof setTimeout> | null = null

    const schedule = () => {
        const pid = useEditorStore.getState().currentProjectId
        if (!pid || !getBoundPath(pid)) return // only autosave bound projects
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
            // Reflect the canonical .ray write in the save indicator (on desktop
            // "Saved" should mean the file is on disk, not just IndexedDB).
            const { setStatus } = useSaveStatusStore.getState()
            setStatus('saving')
            void saveProjectToBoundFile(pid)
                .then((ok) => setStatus(ok ? 'saved' : 'idle'))
                .catch((e) => {
                    console.error('Autosave failed:', e)
                    setStatus('idle')
                })
        }, AUTOSAVE_DEBOUNCE_MS)
    }

    // Fire on content changes only (documents/projects), not UI state.
    const unsub = useEditorStore.subscribe((state, prev) => {
        if (state.documents !== prev.documents || state.projects !== prev.projects) {
            schedule()
        }
    })
    // Entities and comments are also written into the .ray: without this, adding a
    // character or resolving a comment never reached the file until the next text edit.
    const unsubEntities = useEntitiesStore.subscribe((state, prev) => {
        if (state.entities !== prev.entities) schedule()
    })
    const unsubComments = useCommentsStore.subscribe((state, prev) => {
        if (state.comments !== prev.comments) schedule()
    })

    return () => {
        if (timer) clearTimeout(timer)
        unsub()
        unsubEntities()
        unsubComments()
    }
}
