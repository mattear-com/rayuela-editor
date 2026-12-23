/**
 * Shared helpers for reading and writing Scrivener 3 packages (.scriv).
 *
 * Rayuela keeps the original package of an imported project so that exporting can
 * patch it instead of regenerating it: everything Rayuela does not model (fonts,
 * styles, compile settings, snapshots, research files…) survives a round trip.
 */

import JSZip from 'jszip'
import { loadAudioBlob, saveAudioBlob, deleteAudioBlob } from '../stores/audioStore'

// ── Source package storage ──────────────────────────────────────────

const SOURCE_PREFIX = 'scrivener-source:'
const memorySources = new Map<string, Uint8Array>()
const hasIndexedDB = (): boolean => typeof indexedDB !== 'undefined'

/** Keep the bytes of the original .scriv ZIP for a project */
export async function saveScrivenerSource(sourceId: string, bytes: Uint8Array): Promise<void> {
    memorySources.set(sourceId, bytes)
    if (!hasIndexedDB()) return
    try {
        await saveAudioBlob(SOURCE_PREFIX + sourceId, new Blob([bytes as BlobPart], { type: 'application/zip' }))
    } catch (err) {
        console.warn('[Scrivener] Could not persist source package:', err)
    }
}

export async function loadScrivenerSource(sourceId: string): Promise<Uint8Array | null> {
    const cached = memorySources.get(sourceId)
    if (cached) return cached
    if (!hasIndexedDB()) return null
    try {
        const blob = await loadAudioBlob(SOURCE_PREFIX + sourceId)
        if (!blob) return null
        const bytes = new Uint8Array(await blob.arrayBuffer())
        memorySources.set(sourceId, bytes)
        return bytes
    } catch {
        return null
    }
}

export async function deleteScrivenerSource(sourceId: string): Promise<void> {
    memorySources.delete(sourceId)
    if (!hasIndexedDB()) return
    try {
        await deleteAudioBlob(SOURCE_PREFIX + sourceId)
    } catch { /* ignore */ }
}

// ── Package layout ──────────────────────────────────────────────────

export interface ScrivenerPackage {
    zip: JSZip
    /** Path of the main .scrivx inside the ZIP */
    scrivxPath: string
    /** Folder prefix of the package inside the ZIP ('' or 'Name.scriv/') */
    basePath: string
    /** Case-insensitive lookup of a path relative to basePath → real ZIP path */
    resolve: (relativePath: string) => string | null
    /** Real ZIP paths of every file in the package */
    files: string[]
}

function isJunkPath(path: string): boolean {
    return path.startsWith('__MACOSX/') || path.includes('/__MACOSX/') ||
        /(^|\/)\._[^/]*$/.test(path) || /(^|\/)\.DS_Store$/.test(path)
}

/**
 * Locate the project inside a ZIP. The main .scrivx is the shallowest one
 * (packages can contain other .scrivx files, e.g. Files/Workflow.scrivx).
 */
export function openScrivenerPackage(zip: JSZip): ScrivenerPackage {
    const all = Object.keys(zip.files).filter(p => !zip.files[p].dir && !isJunkPath(p))
    const candidates = all
        .filter(p => /\.scrivx$/i.test(p))
        .sort((a, b) => a.split(/[\\/]/).length - b.split(/[\\/]/).length || a.length - b.length)
    if (candidates.length === 0) {
        throw new Error('No project.scrivx file found in ZIP. Is this a valid Scrivener project?')
    }
    const scrivxPath = candidates[0]
    const cut = Math.max(scrivxPath.lastIndexOf('/'), scrivxPath.lastIndexOf('\\'))
    const basePath = cut >= 0 ? scrivxPath.substring(0, cut + 1) : ''

    const normalize = (p: string) => p.replace(/\\/g, '/').toLowerCase()
    const index = new Map<string, string>()
    const files: string[] = []
    for (const path of all) {
        if (!path.startsWith(basePath)) continue
        files.push(path)
        index.set(normalize(path.substring(basePath.length)), path)
    }

    return {
        zip,
        scrivxPath,
        basePath,
        files,
        resolve: (relativePath: string) => index.get(normalize(relativePath)) ?? null,
    }
}

// ── Fingerprints ────────────────────────────────────────────────────

/** Cheap stable fingerprint (FNV-1a) used to detect whether a field changed since import */
export function fingerprint(value: string | undefined | null): string {
    const text = value ?? ''
    let hash = 0x811c9dc5
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i)
        hash = Math.imul(hash, 0x01000193)
    }
    return `${text.length}:${(hash >>> 0).toString(16)}`
}

// ── Dates ───────────────────────────────────────────────────────────

/** "2023-07-13 22:05:59 +0800" → ISO string (undefined if unparseable) */
export function parseScrivenerDate(value: string | null | undefined): string | undefined {
    if (!value) return undefined
    const m = value.trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})\s*([+-]\d{2}):?(\d{2})?$/)
    const iso = m ? `${m[1]}T${m[2]}${m[3]}:${m[4] || '00'}` : value
    const date = new Date(iso)
    return isNaN(date.getTime()) ? undefined : date.toISOString()
}

/** ISO string → "2023-07-13 14:05:59 +0000" */
export function formatScrivenerDate(iso: string | undefined): string {
    let date = iso ? new Date(iso) : new Date()
    if (isNaN(date.getTime())) date = new Date()
    return date.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' +0000')
}

// ── Status & color mapping ──────────────────────────────────────────

/** Rayuela's status values */
export const RAYUELA_STATUS_VALUES = ['None', 'To Do', 'In Progress', 'First Draft', 'Revised Draft', 'Final Draft', 'Done']

/** Map a Scrivener status name to the closest Rayuela status */
export function mapScrivenerStatusToRayuela(statusName: string): string {
    const lower = statusName.toLowerCase().trim()

    // Direct matches
    if (lower === 'no status' || lower === '-' || lower === 'none' || lower === '') return 'None'
    if (lower === 'to do') return 'To Do'
    if (lower === 'in progress') return 'In Progress'
    if (lower === 'first draft') return 'First Draft'
    if (lower === 'revised draft' || lower === 'revised') return 'Revised Draft'
    if (lower === 'final draft' || lower === 'final') return 'Final Draft'
    if (lower === 'done') return 'Done'

    // Fuzzy matches
    if (/\bto\s?do\b/.test(lower)) return 'To Do'
    if (lower.includes('progress') || lower.includes('writing')) return 'In Progress'
    if (lower.includes('first') && lower.includes('draft')) return 'First Draft'
    if (lower.includes('revis')) return 'Revised Draft'
    if (lower.includes('final')) return 'Final Draft'
    if (lower.includes('done') || lower.includes('complete') || lower.includes('finish')) return 'Done'
    if (lower.includes('draft')) return 'First Draft'

    // Default: 'In Progress' (safest middle-ground)
    return 'In Progress'
}

/** Rayuela's available card colors */
export const RAYUELA_CARD_COLORS = [
    { value: '#ef4444', name: 'Red' },
    { value: '#f97316', name: 'Orange' },
    { value: '#eab308', name: 'Yellow' },
    { value: '#22c55e', name: 'Green' },
    { value: '#06b6d4', name: 'Cyan' },
    { value: '#3b82f6', name: 'Blue' },
    { value: '#8b5cf6', name: 'Purple' },
    { value: '#ec4899', name: 'Pink' },
    { value: '#78716c', name: 'Gray' },
]

export function hexToRgb(hex: string): [number, number, number] | null {
    const m = hex.trim().match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null
}

/** Scrivener "r g b" floats (0–1) → #rrggbb */
export function scrivenerColorToHex(color: string | null | undefined): string | undefined {
    if (!color) return undefined
    const parts = color.trim().split(/\s+/).map(Number)
    if (parts.length < 3 || parts.slice(0, 3).some(isNaN)) return undefined
    return '#' + parts.slice(0, 3)
        .map(v => Math.round(Math.min(Math.max(v, 0), 1) * 255).toString(16).padStart(2, '0'))
        .join('')
}

/** #rrggbb → Scrivener "r g b" floats */
export function hexToScrivenerColor(hex: string): string {
    const rgb = hexToRgb(hex) || [128, 128, 128]
    return rgb.map(v => (v / 255).toFixed(6)).join(' ')
}

/**
 * Closest Rayuela card color for an arbitrary color. Scrivener's default labels are
 * pastel, so the comparison is done on hue for saturated-enough colors.
 */
export function nearestCardColor(hex: string | undefined): string | undefined {
    const rgb = hex ? hexToRgb(hex) : null
    if (!rgb) return undefined
    const [r, g, b] = rgb
    if (r > 235 && g > 235 && b > 235) return undefined // white = "No Label"

    const hue = (rr: number, gg: number, bb: number): { h: number; s: number } => {
        const max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb)
        const d = max - min
        if (d === 0) return { h: 0, s: 0 }
        let h = max === rr ? ((gg - bb) / d) % 6 : max === gg ? (bb - rr) / d + 2 : (rr - gg) / d + 4
        h = (h * 60 + 360) % 360
        return { h, s: d / max }
    }
    const src = hue(r, g, b)
    if (src.s < 0.12) return '#78716c' // grayish

    let best = RAYUELA_CARD_COLORS[0].value
    let bestDist = Infinity
    for (const c of RAYUELA_CARD_COLORS) {
        if (c.value === '#78716c') continue
        const [cr, cg, cb] = hexToRgb(c.value)!
        const target = hue(cr, cg, cb)
        const diff = Math.abs(target.h - src.h)
        const dist = Math.min(diff, 360 - diff)
        if (dist < bestDist) {
            bestDist = dist
            best = c.value
        }
    }
    return best
}

export function escapeXML(str: string): string {
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;')
        // Characters that are not allowed in XML 1.0
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
}

export function newScrivenerUUID(): string {
    return crypto.randomUUID().toUpperCase()
}

// ── Change detection ────────────────────────────────────────────────

interface SyncableDoc {
    content: string
    synopsis?: string
    notes?: string
    status?: string
    cardColor?: string
    labels?: string[]
    keywords?: string[]
    includeInCompile?: boolean
    customMetadata?: Record<string, string | boolean | number>
    relatedDocuments?: string[]
}

export interface SyncableComment {
    id: string
    content: string
    selectedText?: string
    isFootnote?: boolean
}

export function commentsFingerprint(comments: SyncableComment[]): string {
    return fingerprint(
        comments
            .map(c => `${c.id}\u0001${c.isFootnote ? 'f' : 'c'}\u0001${c.selectedText || ''}\u0001${c.content || ''}`)
            .sort()
            .join('\u0002')
    )
}

/**
 * Snapshot of every field the Scrivener exporter can write. Taken right after import and
 * again at export time: only fields whose value differs are rewritten in the package.
 */
export function docSyncSnapshot(doc: SyncableDoc, title: string, comments: SyncableComment[]): Record<string, string> {
    const custom = Object.entries(doc.customMetadata || {})
        .filter(([, v]) => v !== '' && v !== undefined && v !== null)
        .sort(([a], [b]) => a.localeCompare(b))
    return {
        title,
        content: fingerprint(doc.content),
        synopsis: fingerprint((doc.synopsis || '').trim()),
        notes: fingerprint(doc.notes),
        status: doc.status && doc.status !== 'None' ? doc.status : '',
        cardColor: doc.cardColor || '',
        labels: (doc.labels || []).join('|'),
        keywords: (doc.keywords || []).join('|'),
        include: doc.includeInCompile === false ? 'no' : 'yes',
        custom: JSON.stringify(custom),
        related: (doc.relatedDocuments || []).join('|'),
        comments: commentsFingerprint(comments),
    }
}
