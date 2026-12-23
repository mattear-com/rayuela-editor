// Mobile/Web platform utils

// Platform detection
export const isMac = () => navigator.platform.toUpperCase().indexOf('MAC') >= 0
export const isWindows = () => navigator.platform.toUpperCase().indexOf('WIN') >= 0
export const isLinux = () => navigator.platform.toUpperCase().indexOf('LINUX') >= 0

// Tauri desktop detection. `withGlobalTauri` exposes `__TAURI__`; the internals
// global is present regardless, so check both.
export const isTauri = typeof window !== 'undefined' &&
    ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
