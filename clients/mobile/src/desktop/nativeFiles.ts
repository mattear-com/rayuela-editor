// Desktop-only native file save/open for .ray projects, via the Tauri dialog +
// fs plugins. WebKit (the Tauri webview) has no `window.showSaveFilePicker`, so
// the web save path degrades to a download; on desktop we use a real Save dialog
// and write the bytes to the chosen path.

/**
 * Save a Blob to a user-chosen path via the native Save dialog.
 * Returns the chosen base filename (without extension), or null if cancelled.
 */
export async function saveRayBlobNative(
    blob: Blob,
    safeName: string,
    compress: boolean,
): Promise<string | null> {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const { writeFile } = await import('@tauri-apps/plugin-fs')

    // Tauri dialog filters match a single trailing extension token, so use the
    // real final token ('zip' for .ray.zip) while keeping the full suggested name.
    const filterExt = compress ? 'zip' : 'ray'
    const suggested = compress ? `${safeName}.ray.zip` : `${safeName}.ray`

    const path = await save({
        defaultPath: suggested,
        filters: [{
            name: compress ? 'Rayuela Project (compressed)' : 'Rayuela Project',
            extensions: [filterExt],
        }],
    })
    if (!path) return null // cancelled

    const bytes = new Uint8Array(await blob.arrayBuffer())
    await writeFile(path, bytes)

    const base = path.split(/[\\/]/).pop() || suggested
    return base.replace(/\.(ray\.zip|ray|zip)$/i, '')
}

/**
 * Pick a .ray / .ray.zip file via the native Open dialog. Returns the chosen
 * on-disk path, or null if cancelled. Reading + crash-recovery live in
 * `projectFile.openRayFileWithRecovery`, which the caller drives with this path.
 */
export async function pickRayFilePath(): Promise<string | null> {
    const { open } = await import('@tauri-apps/plugin-dialog')

    const selected = await open({
        multiple: false,
        directory: false,
        filters: [{ name: 'Rayuela Project', extensions: ['ray', 'zip'] }],
    })
    if (!selected || Array.isArray(selected)) return null

    return selected as string
}
