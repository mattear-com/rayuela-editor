/**
 * Global Search Web Worker
 * Runs text search off the main thread for better performance with large projects.
 * Receives document data and search params, returns matched results.
 */

interface WorkerSearchRequest {
    type: 'search'
    documents: Array<{ docId: string; docTitle: string; content: string }>
    searchTerm: string
    caseSensitive: boolean
    wholeWord: boolean
    useRegex: boolean
}

interface WorkerSearchMatch {
    index: number
    matchText: string
    contextBefore: string
    contextAfter: string
}

interface WorkerDocResult {
    docId: string
    docTitle: string
    matches: WorkerSearchMatch[]
}

interface WorkerSearchResponse {
    type: 'results'
    results: WorkerDocResult[]
    totalMatches: number
    error?: string
}

// Strip HTML tags to get plain text (no DOM available in worker)
function stripHtml(html: string): string {
    return html
        // Block boundaries become line breaks: otherwise "…casa</p><p>Luego…" is searched as
        // "casaLuego" (whole-word "casa" is missed and contexts show glued words)
        .replace(/<\/(?:p|div|h[1-6]|li|blockquote|tr|td|th|pre)>|<br\s*\/?>/gi, '\n')
        .replace(/<[^>]*>/g, '')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ')
        // &amp; last, so a literal "&lt;" typed by the user (stored as "&amp;lt;") isn't decoded twice
        .replace(/&amp;/g, '&')
}

self.onmessage = (e: MessageEvent<WorkerSearchRequest>) => {
    const { documents, searchTerm, caseSensitive, wholeWord, useRegex } = e.data

    if (!searchTerm || searchTerm.length < 2) {
        const response: WorkerSearchResponse = { type: 'results', results: [], totalMatches: 0 }
        self.postMessage(response)
        return
    }

    try {
        const flags = caseSensitive ? 'g' : 'gi'
        let pattern: string

        if (useRegex) {
            // Use search term directly as regex
            pattern = wholeWord ? `(?<![0-9A-Za-z_\\u00C0-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF])(?:${searchTerm})(?![0-9A-Za-z_\\u00C0-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF])` : searchTerm
        } else {
            // Escape special regex chars for literal search
            const escaped = searchTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            pattern = wholeWord ? `(?<![0-9A-Za-z_\\u00C0-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF])${escaped}(?![0-9A-Za-z_\\u00C0-\\u024F\\u0370-\\u03FF\\u0400-\\u04FF])` : escaped
        }

        const regex = new RegExp(pattern, flags)
        const allResults: WorkerDocResult[] = []
        let totalMatches = 0

        for (const doc of documents) {
            const plainText = stripHtml(doc.content)
            const matches: WorkerSearchMatch[] = []

            regex.lastIndex = 0
            let match: RegExpExecArray | null
            while ((match = regex.exec(plainText)) !== null) {
                const idx = match.index
                const contextStart = Math.max(0, idx - 40)
                const contextEnd = Math.min(plainText.length, idx + match[0].length + 40)

                matches.push({
                    index: idx,
                    matchText: match[0],
                    contextBefore: (contextStart > 0 ? '...' : '') + plainText.slice(contextStart, idx),
                    contextAfter: plainText.slice(idx + match[0].length, contextEnd) + (contextEnd < plainText.length ? '...' : ''),
                })

                // Safety: prevent infinite loops on zero-length matches
                if (match[0].length === 0) {
                    regex.lastIndex++
                }
            }

            if (matches.length > 0) {
                totalMatches += matches.length
                allResults.push({
                    docId: doc.docId,
                    docTitle: doc.docTitle,
                    matches,
                })
            }
        }

        // Sort by doc title
        allResults.sort((a, b) => a.docTitle.localeCompare(b.docTitle))

        const response: WorkerSearchResponse = { type: 'results', results: allResults, totalMatches }
        self.postMessage(response)
    } catch (err) {
        const response: WorkerSearchResponse = {
            type: 'results',
            results: [],
            totalMatches: 0,
            error: err instanceof Error ? err.message : 'Invalid search pattern'
        }
        self.postMessage(response)
    }
}
