/**
 * Rayuela WASM PDF Compiler Service
 * 
 * High-performance PDF generation using Rust/WebAssembly.
 * Provides full Unicode support and professional typesetting.
 */

import type { BinderNode, Document } from '../stores/editor'
import type { CompileOptions } from './compile'
import { debugLog } from '../utils/debug'

// WASM module types
interface WasmModule {
    init: () => void
    compilePdf: (documents: any, options: any) => Uint8Array
    getDefaultPdfOptions: () => any
    getVersion: () => string
    Pdf_HtmlToDocumentSync?: (input: string) => string
}

let wasmModule: WasmModule | null = null
let wasmInitPromise: Promise<WasmModule> | null = null

/**
 * Initialize the WASM module (lazy loaded)
 */
export async function initWasmPdf(): Promise<WasmModule> {
    if (wasmModule) {
        return wasmModule
    }

    if (wasmInitPromise) {
        return wasmInitPromise
    }

    wasmInitPromise = (async () => {
        try {
            // Dynamic import of WASM module
            const wasm = await import('../wasm/rayuela_wasm.js')
            await wasm.default()
            wasm.init()

            wasmModule = {
                init: wasm.init,
                compilePdf: wasm.compilePdf,
                getDefaultPdfOptions: wasm.getDefaultPdfOptions,
                getVersion: wasm.getVersion,
                Pdf_HtmlToDocumentSync: wasm.Pdf_HtmlToDocumentSync
            }

            debugLog('🦀 WASM PDF module loaded, version:', wasmModule.getVersion())
            return wasmModule
        } catch (error) {
            console.error('Failed to load WASM PDF module:', error)
            wasmInitPromise = null
            throw error
        }
    })()

    return wasmInitPromise
}

/**
 * Check if WASM PDF is available
 */
export function isWasmPdfAvailable(): boolean {
    return wasmModule !== null
}

/**
 * Convert CompileOptions to WASM-compatible format
 */
function convertOptionsToWasm(options: CompileOptions): any {
    return {
        title: options.title || 'Untitled',
        page_size: options.pageSize || 'a4',
        font_size: options.fontSize || 12,
        line_height: options.lineHeight || 1.5,
        include_title: options.includeTitle ?? true,
        page_numbers: options.pageNumbers ?? true,
        generate_toc: options.generateToc ?? false,
        toc_depth: options.tocDepth || 2,
        chapter_break: options.chapterBreak ?? true,
        section_ornament: options.sectionOrnament || 'none',
        margins: {
            top: options.margins?.top ?? 25,
            bottom: options.margins?.bottom ?? 25,
            left: options.margins?.left ?? 25,
            right: options.margins?.right ?? 25,
            gutter: options.margins?.gutter ?? 0
        },
        metadata: {
            title: options.metadata?.title || options.title,
            author: options.metadata?.author || undefined,
            publisher: options.metadata?.publisher || 'Rayuela Editor',
            publication_date: options.metadata?.publicationDate || undefined,
            cover_image: options.metadata?.coverImage || undefined
        },
        header_template: options.headerTemplate || undefined,
        footer_template: options.footerTemplate || '{pageNumber}',
        header_start_page: options.headerStartPage || 2,
        heading_alignment: {
            h1: options.headingAlignment?.h1 || 'center',
            h2: options.headingAlignment?.h2 || 'left',
            h3: options.headingAlignment?.h3 || 'left'
        },
        heading_size: {
            h1: options.headingSize?.h1 || 'large',
            h2: options.headingSize?.h2 || 'medium',
            h3: options.headingSize?.h3 || 'small'
        }
    }
}

/**
 * Recursively collect all document IDs from a binder node (FileGroup-unified).
 */
function collectDocumentIds(node: BinderNode): string[] {
    const ids: string[] = []
    if (node.type === 'image') return ids
    // FileGroup-unified: documentId first, fallback to node.id for leaf nodes
    if (node.documentId) {
        ids.push(node.documentId)
    } else if (!node.children || node.children.length === 0) {
        ids.push(node.id)
    }
    if (node.children) {
        // Never descend into the Trash folder
        ids.push(...node.children
            .filter(child => !(child.type === 'folder' && (child.name === 'Trash' || child.title === 'Trash')))
            .flatMap(collectDocumentIds))
    }
    return ids
}

/**
 * Determine heading level based on binder hierarchy
 */
function getDocumentLevel(node: BinderNode, targetId: string, currentLevel: number = 1): number | null {
    // targetId is a document id: file-group nodes carry it in documentId, leaf nodes in id
    if (node.documentId === targetId || node.id === targetId) {
        return currentLevel
    }
    if (node.children) {
        for (const child of node.children) {
            const found = getDocumentLevel(child, targetId, currentLevel + 1)
            if (found !== null) return found
        }
    }
    return null
}

/**
 * Compile documents to PDF using WASM
 * 
 * This is the main entry point for high-quality PDF generation.
 */
export async function compileWithWasm(
    folderNode: BinderNode,
    documents: Map<string, Document>,
    options: CompileOptions
): Promise<Blob> {
    const wasm = await initWasmPdf()

    const docIds = collectDocumentIds(folderNode)
    if (docIds.length === 0) {
        throw new Error('No documents found in this folder')
    }

    // Convert documents to WASM format
    const wasmDocuments = docIds
        .map(id => {
            const doc = documents.get(id)
            if (!doc || doc.includeInCompile === false) return null

            // Determine level based on hierarchy
            const level = getDocumentLevel(folderNode, id) || 1

            return {
                id: doc.id,
                title: doc.title || 'Untitled',
                content: doc.content || '',
                level: Math.min(level, 3) // Cap at H3
            }
        })
        .filter(Boolean)

    const wasmOptions = convertOptionsToWasm(options)

    debugLog('🦀 Compiling PDF with WASM...', {
        documents: wasmDocuments.length,
        options: wasmOptions
    })

    try {
        const pdfBytes = wasm.compilePdf(wasmDocuments, wasmOptions)
        debugLog('✅ PDF compiled successfully:', pdfBytes.length, 'bytes')

        return new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' })
    } catch (error) {
        console.error('WASM PDF compilation failed:', error)
        throw new Error(`PDF compilation failed: ${error}`)
    }
}

/**
 * Get WASM PDF module version
 */
export async function getWasmVersion(): Promise<string> {
    const wasm = await initWasmPdf()
    return wasm.getVersion()
}

/**
 * Check if WASM PDF module is available
 */
export async function shouldUseWasm(): Promise<boolean> {
    try {
        await initWasmPdf()
        return true
    } catch {
        console.warn('WASM PDF not available')
        return false
    }
}
