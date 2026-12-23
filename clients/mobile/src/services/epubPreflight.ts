/**
 * EPUB pre-publication checks.
 *
 * Pure function: given the binder, the metadata and (optionally) the result of a
 * build, it lists what a store or a careful reader would object to. The UI turns
 * each code into a translated, actionable message.
 */
import type { BinderNode, Document, ProjectMetadata } from '../stores/editor'
import {
    planEpubChapters, normalizeIsbn, normalizeLanguage, normalizeDate,
    type EpubBuildResult, type EpubChapterPlan
} from './epubCompiler'

export type PreflightSeverity = 'error' | 'warning' | 'info'

export type PreflightCode =
    | 'no-content'
    | 'title-missing'
    | 'author-missing'
    | 'language-missing'
    | 'cover-missing'
    | 'cover-invalid'
    | 'cover-small'
    | 'description-missing'
    | 'isbn-invalid'
    | 'date-invalid'
    | 'chapters-empty'
    | 'chapters-untitled'
    | 'chapters-duplicate'
    | 'chapters-excluded'
    | 'images-missing'
    | 'images-heavy'
    | 'images-format'
    | 'footnotes-undefined'
    | 'footnotes-unused'
    | 'math-fallback'
    | 'file-large'

/** Where the user can fix the problem */
export type PreflightFix = 'details' | 'cover' | 'document'

export interface PreflightIssue {
    code: PreflightCode
    severity: PreflightSeverity
    count?: number
    detail?: string
    /** Documents involved — the UI offers to open the first one */
    docIds?: string[]
    fix?: PreflightFix
}

export interface PreflightInput {
    folderNode: BinderNode
    documents: Map<string, Document>
    metadata?: Partial<ProjectMetadata>
    chapterMode?: 'document' | 'folder'
    /** Result of the last build: adds the checks that need the generated files */
    build?: EpubBuildResult | null
    /** Pixel size of the cover, when the caller could measure it */
    coverSize?: { width: number; height: number } | null
}

/** Stores ask for at least 1600 px on the long side of the cover */
export const COVER_MIN_LONG_SIDE = 1600
/** A single picture above this weighs the book down for no visible gain on an e-reader */
export const IMAGE_HEAVY_BYTES = 2 * 1024 * 1024
/** Above this, send-to-device services start rejecting the file */
export const FILE_LARGE_BYTES = 50 * 1024 * 1024

const ORDER: Record<PreflightSeverity, number> = { error: 0, warning: 1, info: 2 }

const unique = <T,>(list: (T | undefined)[]): T[] => Array.from(new Set(list.filter((x): x is T => x !== undefined)))

const megabytes = (bytes: number): string => (bytes / (1024 * 1024)).toFixed(1)

export function runEpubPreflight(input: PreflightInput): PreflightIssue[] {
    const { folderNode, documents, build, coverSize } = input
    const meta = input.metadata || {}
    const issues: PreflightIssue[] = []

    const plan = planEpubChapters(folderNode, documents, input.chapterMode || 'document')

    if (plan.chapters.length === 0) {
        issues.push({ code: 'no-content', severity: 'error' })
    }

    // ── Metadata ──
    if (!(meta.title || '').trim()) issues.push({ code: 'title-missing', severity: 'warning', fix: 'details' })
    if (!(meta.author || '').trim()) issues.push({ code: 'author-missing', severity: 'warning', fix: 'details' })
    if (!normalizeLanguage(meta.language)) issues.push({ code: 'language-missing', severity: 'warning', fix: 'details' })
    if (!(meta.description || '').trim()) issues.push({ code: 'description-missing', severity: 'info', fix: 'details' })
    if ((meta.isbn || '').trim() && !normalizeIsbn(meta.isbn)) {
        issues.push({ code: 'isbn-invalid', severity: 'warning', detail: meta.isbn!.trim(), fix: 'details' })
    }
    if ((meta.publicationDate || '').trim() && !normalizeDate(meta.publicationDate)) {
        issues.push({ code: 'date-invalid', severity: 'warning', detail: meta.publicationDate!.trim(), fix: 'details' })
    }

    // ── Cover ──
    if (!meta.coverImage) {
        issues.push({ code: 'cover-missing', severity: 'warning', fix: 'cover' })
    } else if (!/^data:image\//i.test(meta.coverImage) || build?.warnings.some(w => w.code === 'cover-invalid')) {
        issues.push({ code: 'cover-invalid', severity: 'warning', fix: 'cover' })
    } else if (coverSize && Math.max(coverSize.width, coverSize.height) < COVER_MIN_LONG_SIDE) {
        issues.push({ code: 'cover-small', severity: 'warning', detail: `${coverSize.width} × ${coverSize.height}`, fix: 'cover' })
    }

    // ── Structure ──
    if (plan.emptyDocIds.length > 0) {
        issues.push({ code: 'chapters-empty', severity: 'warning', count: plan.emptyDocIds.length, docIds: plan.emptyDocIds, fix: 'document' })
    }
    if (plan.untitledDocIds.length > 0) {
        issues.push({ code: 'chapters-untitled', severity: 'warning', count: plan.untitledDocIds.length, docIds: plan.untitledDocIds, fix: 'document' })
    }
    if (plan.excludedDocIds.length > 0) {
        issues.push({ code: 'chapters-excluded', severity: 'info', count: plan.excludedDocIds.length, docIds: plan.excludedDocIds })
    }
    // Sibling chapters with the same title make the table of contents ambiguous
    const duplicates: string[] = []
    const scan = (siblings: EpubChapterPlan[]) => {
        const seen = new Map<string, EpubChapterPlan>()
        for (const chapter of siblings) {
            const key = chapter.title.trim().toLowerCase()
            if (key && seen.has(key)) {
                duplicates.push(...unique([seen.get(key)!.docId, chapter.docId]))
            } else if (key) {
                seen.set(key, chapter)
            }
            scan(chapter.children)
        }
    }
    scan(plan.chapters)
    if (duplicates.length > 0) {
        const ids = unique(duplicates)
        issues.push({ code: 'chapters-duplicate', severity: 'info', count: ids.length, docIds: ids, fix: 'document' })
    }

    // ── Checks that need the generated package ──
    if (build) {
        const byCode = (code: string) => build.warnings.filter(w => w.code === code)

        const missing = byCode('image-missing')
        if (missing.length > 0) {
            issues.push({ code: 'images-missing', severity: 'warning', count: missing.length, docIds: unique(missing.map(w => w.docId)), fix: 'document' })
        }

        const heavy = build.resources.filter(r => r.data.length > IMAGE_HEAVY_BYTES)
        if (heavy.length > 0) {
            const largest = Math.max(...heavy.map(r => r.data.length))
            issues.push({ code: 'images-heavy', severity: 'warning', count: heavy.length, detail: megabytes(largest) })
        }

        const formats = byCode('image-format')
        if (formats.length > 0) {
            issues.push({ code: 'images-format', severity: 'info', count: formats.length, docIds: unique(formats.map(w => w.docId)), fix: 'document' })
        }

        const undefinedNotes = byCode('footnote-undefined')
        if (undefinedNotes.length > 0) {
            issues.push({
                code: 'footnotes-undefined', severity: 'warning', count: undefinedNotes.length,
                detail: undefinedNotes.slice(0, 3).map(w => `[^${w.detail}]`).join(', '),
                docIds: unique(undefinedNotes.map(w => w.docId)), fix: 'document'
            })
        }
        const unusedNotes = byCode('footnote-unused')
        if (unusedNotes.length > 0) {
            issues.push({
                code: 'footnotes-unused', severity: 'warning', count: unusedNotes.length,
                detail: unusedNotes.slice(0, 3).map(w => `[^${w.detail}]`).join(', '),
                docIds: unique(unusedNotes.map(w => w.docId)), fix: 'document'
            })
        }

        const math = byCode('math-fallback')
        if (math.length > 0) {
            issues.push({ code: 'math-fallback', severity: 'info', count: math.length, docIds: unique(math.map(w => w.docId)), fix: 'document' })
        }

        if (build.bytes.length > FILE_LARGE_BYTES) {
            issues.push({ code: 'file-large', severity: 'warning', detail: megabytes(build.bytes.length) })
        }
    }

    return issues.sort((a, b) => ORDER[a.severity] - ORDER[b.severity])
}

/** True when the book can be exported at all */
export function canExportEpub(issues: PreflightIssue[]): boolean {
    return !issues.some(i => i.severity === 'error')
}
