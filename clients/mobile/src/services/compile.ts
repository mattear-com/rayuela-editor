/**
 * Compile — Barrel file re-exporting all compilation modules
 * 
 * This file was split into focused modules for better maintainability:
 *   - compileTypes.ts    → Shared types & interfaces (CompileOptions, ContentElement, InlineRun)
 *   - compileUtils.ts    → Shared utilities (file saving, image conversion, math, EJS patch)
 *   - htmlParser.ts      → HTML parsing (parseHtmlContent, extractAlignment, extractInlineRuns)
 *   - wordCompiler.ts    → Word/DOCX + PDF compilation (compileToWord, compileToPDF)
 *   - epubCompiler.ts    → EPUB compilation (compileToEPUB, generateEpubBlob)
 */

// Types & interfaces
export type { CompileOptions, ContentElement, InlineRun } from './compileTypes'

// Utilities
export {
    saveBinaryWithDialog,
    collectDocumentIds,
    sanitizeFilename,
    imageToBase64,
    renderMathToImage,
    getImageDimensions,
    getFolderWordCount,
    getFolderDocumentCount
} from './compileUtils'

// HTML parser
export { parseHtmlContent, extractAlignment, extractInlineRuns } from './htmlParser'

// Word/PDF compiler
export { compileToWord, compileToPDF } from './wordCompiler'

// EPUB compiler
export { generateEpubBlob } from './epubCompiler'

// RTF converter
export { htmlToRTF, htmlToRTFAsync } from './htmlToRtf'

// RTF compiler — compile folder to single RTF file
import { htmlToRTFAsync as _htmlToRTFAsync } from './htmlToRtf'
import { collectDocumentIds, sanitizeFilename, saveBinaryWithDialog } from './compileUtils'
import type { BinderNode, Document as EditorDocument } from '../stores/editor'
import type { CompileOptions } from './compileTypes'

export async function compileToRTF(
    folder: BinderNode,
    documents: Map<string, EditorDocument>,
    options: CompileOptions
): Promise<void> {
    const docIds = collectDocumentIds(folder)
    const htmlParts: string[] = []

    for (const docId of docIds) {
        const doc = documents.get(docId)
        if (!doc?.content) continue
        if (doc.includeInCompile === false) continue

        if (options.includeDocTitles) {
            const safeTitle = (doc.title || 'Untitled')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
            htmlParts.push(`<h2>${safeTitle}</h2>`)
        }
        htmlParts.push(doc.content)
    }

    const combinedHtml = htmlParts.join('\n')
    const rtfContent = await _htmlToRTFAsync(combinedHtml)
    const blob = new Blob([rtfContent], { type: 'application/rtf' })
    const filename = sanitizeFilename(options.title || folder.name || 'compiled') + '.rtf'

    await saveBinaryWithDialog(blob, filename, 'rtf')
}
