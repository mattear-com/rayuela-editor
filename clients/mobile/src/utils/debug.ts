/**
 * Debug Logger
 * 
 * Controlled by window.__debug flag.
 * Enable in browser console: window.__debug = true
 * Disable: window.__debug = false
 */

declare global {
    interface Window {
        __debug: boolean
    }
}

// Initialize from localStorage for persistence across reloads
if (typeof window !== 'undefined') {
    window.__debug = localStorage.getItem('__debug') === 'true'
}

/**
 * Log debug messages — only outputs when window.__debug is true.
 * Use for development/diagnostic info that shouldn't appear in production.
 */
export function debugLog(...args: unknown[]): void {
    if (typeof window !== 'undefined' && window.__debug) {
        console.log(...args)
    }
}

/**
 * Enable/disable debug mode (persists in localStorage)
 */
export function setDebug(enabled: boolean): void {
    if (typeof window !== 'undefined') {
        window.__debug = enabled
        localStorage.setItem('__debug', String(enabled))
        console.log(`🔧 Debug mode ${enabled ? 'enabled' : 'disabled'}`)
    }
}

// Expose setDebug globally for easy access from browser console
if (typeof window !== 'undefined') {
    (window as any).setDebug = setDebug
}
