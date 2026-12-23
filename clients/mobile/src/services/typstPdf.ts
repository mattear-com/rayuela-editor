/**
 * Typst-based PDF Compiler
 * 
 * Uses typst.ts WASM for professional PDF generation with:
 * - Full Unicode support (Spanish, accents, special chars)
 * - Image embedding via MemoryAccessModel (paths must start with /@memory/)
 * - Professional typography
 */

import type { BinderNode, Document as EditorDocument } from '../stores/editor'
import type { ContentElement } from './compileTypes'
import { parseHtmlContent } from './htmlParser'
import { renderMathToImage, isTrashFolder } from './compileUtils'
import { debugLog } from '../utils/debug'

// Types for typst.ts modules
interface TypstCompilerInstance {
    init(options: unknown): Promise<void>
    addSource(path: string, source: string): void
    compile(options: unknown): Promise<{ result?: Uint8Array; diagnostics?: unknown[] }>
    reset(): Promise<void>
}

interface MemoryAccessModelInstance {
    insertFile(path: string, data: Uint8Array, mtime: Date): void
    removeFile(path: string): void
    reset(): void
}

interface PdfOptions {
    title: string
    author?: string
    pageSize?: 'a4' | 'letter' | 'a5'
    fontSize?: number
    lineHeight?: number
    chapterBreak?: boolean  // Page break before each chapter
    includeDocTitles?: boolean  // Include document names as headings
    margins?: {
        top: number
        bottom: number
        left: number
        right: number
    }
}

// Module-level storage for compiler and access model
let typstCompiler: TypstCompilerInstance | null = null
let memoryAccessModel: MemoryAccessModelInstance | null = null

/**
 * Initialize the Typst compiler with MemoryAccessModel for images
 * IMPORTANT: MemoryAccessModel requires paths to start with /@memory/
 */
async function initCompiler(): Promise<TypstCompilerInstance> {
    const { createTypstCompiler, MemoryAccessModel, initOptions } = await import('@myriaddreamin/typst.ts')

    // Create memory access model for in-memory file access (images)
    const accessModel = new MemoryAccessModel()
    memoryAccessModel = accessModel as unknown as MemoryAccessModelInstance

    const compiler = createTypstCompiler()

    // Load WASM and configure with access model
    await compiler.init({
        beforeBuild: [
            initOptions.withAccessModel(accessModel),
        ],
        getModule: async () => {
            // Use Vite's base URL to resolve the WASM path correctly
            // (in production base is '/app/', in dev it's '/')
            const base = import.meta.env.BASE_URL || '/'
            const localPath = `${base}wasm/typst_ts_web_compiler_bg.wasm`
            try {
                const response = await fetch(localPath)
                if (response.ok) {
                    debugLog('📦 Loading Typst WASM from local path')
                    return await response.arrayBuffer()
                }
            } catch {
                debugLog('⬇️ Falling back to CDN for Typst WASM')
            }

            // Fallback to npm module (uses CDN internally)
            const mod = await import('@myriaddreamin/typst-ts-web-compiler')
            return mod.default
        },
    })

    debugLog('📝 Typst compiler initialized with MemoryAccessModel')

    return compiler as unknown as TypstCompilerInstance
}

/**
 * Get or create the Typst compiler instance
 */
async function getCompiler(): Promise<{ compiler: TypstCompilerInstance; accessModel: MemoryAccessModelInstance }> {
    if (!typstCompiler || !memoryAccessModel) {
        typstCompiler = await initCompiler()
    }
    return { compiler: typstCompiler, accessModel: memoryAccessModel! }
}

/**
 * Extract images from HTML and return processed HTML with placeholder references
 */
function processImagesInHtml(html: string): {
    processedHtml: string;
    images: Array<{ id: string; format: string; data: Uint8Array; width: string }>
} {
    const images: Array<{ id: string; format: string; data: Uint8Array; width: string }> = []
    let imageCounter = 0

    // Replace base64 images with placeholders and extract data
    // Match img tags with their attributes to capture width
    const processedHtml = html.replace(
        /<img[^>]*src="data:image\/(png|jpeg|jpg|gif|webp);base64,([^"]+)"[^>]*>/gi,
        (match, format, base64) => {
            const imageId = `img_${imageCounter++}`
            const normalizedFormat = format === 'jpeg' ? 'jpg' : format

            // Extract width from the img tag or wrapper
            let width = '70%' // Default to L size
            const widthMatch = match.match(/width[=:]\s*["']?([^"'>\s;]+)/i)
            if (widthMatch) {
                const widthValue = widthMatch[1]
                if (widthValue === '100%') {
                    // Full width -> convert to L (70%)
                    width = '70%'
                } else if (widthValue.endsWith('px')) {
                    // Pixel value - convert to relative percentage (max 70%)
                    const px = parseInt(widthValue)
                    // Assume page width is ~500px for A4, cap at 70%
                    const pct = Math.min(70, Math.round(px / 500 * 100))
                    width = `${pct}%`
                } else if (widthValue.endsWith('%')) {
                    // Already a percentage - cap at 70%
                    const pct = Math.min(70, parseInt(widthValue))
                    width = `${pct}%`
                }
            }

            // Decode base64 to Uint8Array
            try {
                const binaryString = atob(base64)
                const bytes = new Uint8Array(binaryString.length)
                for (let i = 0; i < binaryString.length; i++) {
                    bytes[i] = binaryString.charCodeAt(i)
                }

                images.push({ id: imageId, format: normalizedFormat, data: bytes, width })

                // Return a placeholder with width info
                return `<!--IMG:${imageId}.${normalizedFormat}:${width}-->`
            } catch (e) {
                console.warn('Failed to decode image:', e)
                return '' // Remove broken images
            }
        }
    )

    return { processedHtml, images }
}

/**
 * Convert an array of ContentElements to Typst markup (structured AST approach)
 * Replaces the old regex-based htmlToTypst
 */
function contentElementsToTypst(elements: ContentElement[]): string {
    let typst = ''

    for (const el of elements) {
        switch (el.type) {
            case 'heading': {
                const prefix = '='.repeat(Math.min(el.level || 1, 6))
                const headingText = escapeTypst(el.content)
                if (el.alignment && el.alignment !== 'left') {
                    typst += `\n#align(${el.alignment})[${prefix} ${headingText}]\n\n`
                } else {
                    typst += `\n${prefix} ${headingText}\n\n`
                }
                break
            }

            case 'text': {
                if (el.content === '\n') {
                    typst += '\n'
                    break
                }

                let paraContent = ''
                if (el.runs && el.runs.length > 0) {
                    paraContent = el.runs.map(run => {
                        if (run.text === '\n') return ' \\\n'
                        // Function syntax + ";" terminator: `*`/`_` markup only toggles at word
                        // boundaries (so "<b>B</b>uenos" would leave an unclosed delimiter and abort
                        // the whole compile), and a bare `#f[..]` would swallow a following "(" or ".x".
                        let text = escapeTypst(run.text)
                        if (run.bold) text = `#strong[${text}];`
                        if (run.italic) text = `#emph[${text}];`
                        if (run.underline) text = `#underline[${text}];`
                        if (run.strikethrough) text = `#strike[${text}];`
                        if (run.color && /^#?[0-9a-f]{6}$/i.test(run.color)) {
                            const c = run.color.replace('#', '')
                            text = `#text(fill: rgb("${c}"))[${text}];`
                        }
                        return text
                    }).join('')
                } else {
                    paraContent = escapeTypst(el.content)
                }

                if (el.alignment && el.alignment !== 'left' && el.alignment !== 'justify') {
                    typst += `\n#align(${el.alignment})[${paraContent}]\n\n`
                } else {
                    typst += `\n${paraContent}\n\n`
                }
                break
            }

            case 'image': {
                // Check if this is a MemoryAccessModel image reference
                const src = el.content
                if (src.startsWith('/@memory/') || src.startsWith('memory_img_')) {
                    // Already a memory reference — use it directly
                    const memPath = src.startsWith('/@memory/') ? src : `/@memory/${src}`
                    const width = el.width ? `${Math.min(el.width, 500)}px` : '70%'
                    typst += `\n#align(center)[#image("${memPath}", width: ${width})]\n`
                } else {
                    // Not loaded into the MemoryAccessModel (unresolved URL, unsupported format):
                    // referencing it would make Typst fail the whole document, so skip it.
                    break
                }
                // Add caption if available
                if (el.caption) {
                    typst += `#align(center)[#text(size: 10pt, fill: luma(100))[_${escapeTypst(el.caption)}_]]\n`
                }
                typst += '\n'
                break
            }

            case 'table': {
                if (!el.rows || el.rows.length === 0) break

                // Determine column count from first row
                const colCount = el.rows[0].cells.reduce((sum, c) => sum + (c.colspan || 1), 0)
                const columns = Array(colCount).fill('1fr').join(', ')

                typst += `\n#table(\n  columns: (${columns}),\n  stroke: 0.5pt + luma(180),\n`

                for (const row of el.rows) {
                    for (const cell of row.cells) {
                        let cellContent = escapeTypst(cell.content || '')
                        if (cell.isHeader) {
                            cellContent = `*${cellContent}*`
                        }
                        // Handle colspan
                        const spans: string[] = []
                        if (cell.colspan && cell.colspan > 1) spans.push(`colspan: ${cell.colspan}`)
                        if (cell.rowspan && cell.rowspan > 1) spans.push(`rowspan: ${cell.rowspan}`)
                        if (spans.length > 0) {
                            typst += `  table.cell(${spans.join(', ')})[${cellContent}],\n`
                        } else {
                            typst += `  [${cellContent}],\n`
                        }
                    }
                }

                typst += `)\n\n`
                break
            }

            case 'code': {
                const lang = el.language && el.language !== 'text' ? el.language : ''
                // Typst raw block — the fence must be longer than any backtick run in the code
                const longestTicks = (el.content.match(/`+/g) || []).reduce((max, t) => Math.max(max, t.length), 0)
                const fence = '`'.repeat(Math.max(3, longestTicks + 1))
                typst += '\n' + fence + lang + '\n' + el.content + '\n' + fence + '\n\n'
                break
            }

            case 'blockquote': {
                typst += `\n#block(
  width: 100%,
  inset: (left: 1em, rest: 0.5em),
  stroke: (left: 2pt + luma(180)),
  fill: luma(245),
)[#emph[${escapeTypst(el.content).replace(/\n/g, ' \\\n')}]]\n\n`
                break
            }

            case 'math': {
                // Math should be pre-rendered as images by processMathInHtml.
                // This fallback handles any that weren't (e.g. formula too complex).
                const formula = el.formula || el.content
                typst += `\n#align(center)[#text(size: 10pt, font: \"Courier New\")[${escapeTypst(formula)}]]\n\n`
                break
            }

            case 'list-item': {
                const indent = '  '.repeat(el.level || 0)
                if (el.listType === 'number') {
                    typst += `${indent}+ ${escapeTypst(el.content)}\n`
                } else {
                    typst += `${indent}- ${escapeTypst(el.content)}\n`
                }
                break
            }

            case 'audio': {
                typst += `\n#text(fill: luma(120))[_🎤 Audio recording_]\n\n`
                break
            }
        }
    }

    return typst
}

/**
 * Convert processed HTML (with image placeholders) to Typst markup.
 * 
 * Strategy: <!--IMG:filename:width--> comment placeholders cannot be converted
 * to <img> tags because DOMParser resolves src attributes to full HTTP URLs
 * (e.g. http://localhost:8080/@memory/...), which breaks Typst's file access.
 * Instead, we replace them with unique text markers, run the AST parser,
 * then post-process the Typst output to restore #image() calls.
 */
function htmlToTypst(html: string): string {
    // Step 1: Extract image placeholders → store as map, replace with text markers
    // Use markers with NO special Typst characters (_#$*[]\) so escapeTypst passes them through
    const imageMap = new Map<string, { filename: string; width: string }>()
    let imgIdx = 0

    let processedHtml = html.replace(
        /<!--IMG:([^:]+):([^>]+)-->/g,
        (_match, filename, width) => {
            const marker = `RAYIMG${imgIdx}RAYIMG`
            imageMap.set(marker, { filename, width })
            imgIdx++
            return `<p>${marker}</p>`
        }
    )
    // Also handle old format without width
    processedHtml = processedHtml.replace(
        /<!--IMG:([^>]+)-->/g,
        (_match, filename) => {
            const marker = `RAYIMG${imgIdx}RAYIMG`
            imageMap.set(marker, { filename, width: '70%' })
            imgIdx++
            return `<p>${marker}</p>`
        }
    )

    // Step 2: Parse HTML into structured elements
    const elements = parseHtmlContent(processedHtml)

    // Step 3: Convert AST to Typst
    let typst = contentElementsToTypst(elements)

    // Step 4: Replace text markers with actual Typst #image() calls
    // Markers contain only alphanumeric chars so escapeTypst leaves them intact
    for (const [marker, { filename, width }] of imageMap) {
        typst = typst.replace(
            marker,
            `#align(center)[#image("/@memory/${filename}", width: ${width})]`
        )
    }

    return typst
}

/**
 * Generate Typst document from documents and options
 */
function generateTypstDocument(
    documents: { title: string; content: string; level?: number }[],
    options: PdfOptions
): string {
    const pageSize = options.pageSize || 'a4'
    const fontSize = options.fontSize || 12
    // lineHeight should be a multiplier like 1.5, but validate it's reasonable (1.0 to 3.0)
    let lineHeight = options.lineHeight || 1.5
    if (lineHeight > 3) {
        // If lineHeight is > 3, it's probably passed as a percentage or pt value by mistake
        // Normalize it
        lineHeight = 1.5
    } else if (lineHeight < 1) {
        lineHeight = 1.2
    }
    const margins = options.margins || { top: 25, bottom: 25, left: 25, right: 25 }

    // Calculate leading (inter-line spacing) - Typst leading is the space between lines
    // For a lineHeight of 1.5 with 12pt font, leading = (1.5 - 1) * 12 = 6pt
    const leading = Math.round((lineHeight - 1) * fontSize * 10) / 10

    let typst = `// Rayuela Editor - PDF Export
#set page(
    paper: "${pageSize}",
    margin: (top: ${margins.top}mm, bottom: ${margins.bottom}mm, left: ${margins.left}mm, right: ${margins.right}mm),
)

#set text(
    size: ${fontSize}pt,
    lang: "es",
)

#set par(
    leading: ${leading}pt,
    justify: true,
    first-line-indent: 1.5em,
)

// Title page
#align(center)[
    #v(30%)
    #text(size: 24pt, weight: "bold")[${escapeTypst(options.title)}]
    ${options.author ? `#v(2em)\n    #text(size: 14pt)[${escapeTypst(options.author)}]` : ''}
    #v(1fr)
]

#pagebreak()

// Table of Contents
#outline(title: "Tabla de Contenidos", depth: 3)

#pagebreak()

// Document content
`

    let isFirst = true
    for (const doc of documents) {
        const level = doc.level || 1
        const headingLevel = '='.repeat(level)

        // Add page break before chapters (level 1) if chapterBreak is enabled
        if (options.chapterBreak && level === 1 && !isFirst) {
            typst += '\n#pagebreak()\n'
        }
        isFirst = false

        if (options.includeDocTitles) {
            typst += `\n${headingLevel} ${escapeTypst(doc.title)}\n\n`
        }
        typst += htmlToTypst(doc.content)
        typst += '\n\n'
    }

    return typst
}

/**
 * Escape special Typst characters
 */
function escapeTypst(text: string): string {
    return text
        .replace(/\\/g, '\\\\')
        .replace(/#/g, '\\#')
        .replace(/\$/g, '\\$')
        .replace(/\*/g, '\\*')
        .replace(/_/g, '\\_')
        .replace(/\[/g, '\\[')
        .replace(/\]/g, '\\]')
        .replace(/@/g, '\\@')
        .replace(/</g, '\\<')
        .replace(/>/g, '\\>')
        .replace(/`/g, '\\`')
        .replace(/~/g, '\\~')
        // "//" starts a line comment (drops the rest of the line) — except inside http(s):// autolinks
        .replace(/(https?:\/\/)|\/\//g, (m, link) => link ? m : '\\/\\/')
        // Line-start markers: "- " / "+ " (lists, e.g. dialogue written with a hyphen),
        // "= " (heading), "/ " (term list) and "1. " (enum) must stay literal text
        .replace(/^([ \t]*)(=+|[-+\/])(?=[ \t]|$)/gm, '$1\\$2')
        .replace(/^([ \t]*\d+)\.(?=[ \t]|$)/gm, '$1\\.')
}

/**
 * Pre-process math blocks in HTML: render LaTeX formulas to PNG images
 * and replace the math-block elements with <img> tags.
 * This runs BEFORE processImagesInHtml so the images get picked up normally.
 */
async function processMathInHtml(html: string): Promise<string> {
    // TipTap math-block atoms can be rendered as:
    // 1. <div data-type="math-block" formula="..."></div>  (empty body)
    // 2. <div data-type="math-block" formula="...">...KaTeX rendered HTML...</div>  (with nested divs)
    // We need to handle both cases

    // Strategy: find all data-type="math-block" opening tags and extract the formula attribute
    // Then replace the entire block (from opening tag to its matching closing tag)
    // Quote-aware: a formula attribute may itself contain ">" (e.g. formula="x > 0")
    const mathOpenTagRegex = /<div(?=[\s>])(?:[^>"']|"[^"]*"|'[^']*')*?data-type="math-block"(?:[^>"']|"[^"]*"|'[^']*')*>/g
    const openTags = [...html.matchAll(mathOpenTagRegex)]

    if (openTags.length === 0) return html

    debugLog(`[Typst] Found ${openTags.length} math blocks to process`)

    let result = html
    // Process in reverse order to preserve indices
    for (let i = openTags.length - 1; i >= 0; i--) {
        const match = openTags[i]
        const openTag = match[0]
        const startIdx = match.index!

        // Extract formula from the opening tag attributes
        const formulaMatch = openTag.match(/formula="([^"]*)"/) || openTag.match(/data-formula="([^"]*)"/)
        let formula = formulaMatch ? formulaMatch[1] : ''

        // Decode HTML entities in formula
        formula = formula.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"')

        if (!formula) {
            debugLog('[Typst] Math block found but no formula attribute, skipping')
            continue
        }

        // Find the matching closing </div> by counting nesting
        let depth = 1
        let searchIdx = startIdx + openTag.length
        let endIdx = -1

        while (depth > 0 && searchIdx < result.length) {
            const nextOpen = result.indexOf('<div', searchIdx)
            const nextClose = result.indexOf('</div>', searchIdx)

            if (nextClose === -1) break // malformed HTML

            if (nextOpen !== -1 && nextOpen < nextClose) {
                depth++
                searchIdx = nextOpen + 4
            } else {
                depth--
                if (depth === 0) {
                    endIdx = nextClose + '</div>'.length
                }
                searchIdx = nextClose + '</div>'.length
            }
        }

        if (endIdx === -1) {
            debugLog('[Typst] Could not find matching </div> for math block, skipping')
            continue
        }

        const fullBlock = result.substring(startIdx, endIdx)

        // If formula not in attribute, try KaTeX annotation inside the block
        if (!formula) {
            const annotationMatch = fullBlock.match(/<annotation[^>]*encoding="application\/x-tex"[^>]*>([^<]+)<\/annotation>/)
            if (annotationMatch) {
                formula = annotationMatch[1]
            }
        }

        if (!formula) continue

        debugLog(`[Typst] Rendering math formula: ${formula.substring(0, 50)}...`)

        try {
            const dataUrl = await renderMathToImage(formula)
            if (dataUrl) {
                // alt must not contain a raw ">" — processImagesInHtml matches the tag with [^>]*
                const safeAlt = formula.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                const imgTag = `<img src="${dataUrl}" alt="${safeAlt}" width="50%" />`
                result = result.substring(0, startIdx) + imgTag + result.substring(endIdx)
                debugLog('[Typst] Math formula rendered to image successfully')
            } else {
                debugLog('[Typst] renderMathToImage returned null for:', formula)
            }
        } catch (e) {
            debugLog('[Typst] Failed to render math formula:', formula, e)
        }
    }

    return result
}

/**
 * Compile documents to PDF using Typst
 */
export async function compileWithTypst(
    folderNode: BinderNode,
    documents: Map<string, EditorDocument>,
    options: PdfOptions
): Promise<Blob> {
    debugLog('📝 Compiling with Typst...')

    const { compiler, accessModel } = await getCompiler()

    // Phase 1: Collect raw document content in order (sync)
    const rawDocs: { title: string; content: string; level: number }[] = []

    function collectDocs(nodes: BinderNode[], level: number = 1) {
        for (const node of nodes) {
            // Images hold no text; deleted documents (Trash) are never compiled
            if (node.type === 'image' || isTrashFolder(node)) continue
            // FileGroup-unified: every node can have content AND children
            const docId = node.documentId || ((!node.children || node.children.length === 0) ? node.id : null)
            if (docId) {
                const doc = documents.get(docId)
                if (doc && doc.includeInCompile !== false) {
                    rawDocs.push({
                        title: doc.title || node.name || node.title || 'Untitled',
                        content: doc.content || '',
                        level,
                    })
                }
            } else if (node.children && node.children.length > 0 && !node.documentId) {
                // Pure container (no own content) — add as chapter heading
                rawDocs.push({
                    title: node.name || node.title || 'Folder',
                    content: '',
                    level,
                })
            }
            // Always recurse into children
            if (node.children) {
                collectDocs(node.children, level + 1)
            }
        }
    }

    // The compiled node's own text comes first (Word/EPUB/RTF include it too)
    const ownDocId = folderNode.documentId || ((!folderNode.children || folderNode.children.length === 0) ? folderNode.id : null)
    const ownDoc = ownDocId ? documents.get(ownDocId) : undefined
    if (ownDoc && ownDoc.includeInCompile !== false && ownDoc.content && ownDoc.content.replace(/<[^>]*>/g, '').trim()) {
        rawDocs.push({
            title: ownDoc.title || folderNode.name || folderNode.title || 'Untitled',
            content: ownDoc.content,
            level: 1,
        })
    }

    if (folderNode.children) {
        collectDocs(folderNode.children)
    }

    // Phase 2: Pre-process math formulas → render as images (async)
    debugLog(`🔢 Pre-processing math in ${rawDocs.length} documents...`)
    for (const doc of rawDocs) {
        if (doc.content) {
            doc.content = await processMathInHtml(doc.content)
        }
    }

    // Phase 2.5: Resolve rayuela-img:// URLs to base64 data URLs
    // processImagesInHtml only handles data:image/...;base64,... — we need to
    // convert rayuela-img:// references first so they get picked up.
    const { imageToBase64 } = await import('./compileUtils')
    for (const doc of rawDocs) {
        if (!doc.content) continue
        // Also covers opfs: and remote URLs — anything that is not already a data: URI
        const nonDataImgRegex = /(<img[^>]*src=")(?!data:)([^"]+)("[^>]*>)/gi
        const matches = [...doc.content.matchAll(nonDataImgRegex)]
        for (const match of matches) {
            const src = match[2].replace(/&amp;/g, '&')
            const base64 = await imageToBase64(src)
            if (base64 && base64.startsWith('data:image/')) {
                doc.content = doc.content.replace(match[0], () => `${match[1]}${base64}${match[3]}`)
                debugLog(`  🖼️ Resolved ${src.substring(0, 60)} to base64`)
            } else {
                // Remove unresolvable images to prevent Typst crash
                doc.content = doc.content.replace(match[0], () => '')
                debugLog(`  ⚠️ Could not resolve ${src.substring(0, 60)}, skipping`)
            }
        }
    }

    // Phase 3: Process images (extract base64 → MemoryAccessModel)
    const docList: { title: string; content: string; level?: number }[] = []
    const allImages: Array<{ id: string; format: string; data: Uint8Array }> = []
    let globalImageCounter = 0

    for (const doc of rawDocs) {
        if (!doc.content) {
            docList.push({ title: doc.title, content: '', level: doc.level })
            continue
        }

        const { processedHtml, images } = processImagesInHtml(doc.content)
        let updatedContent = processedHtml

        for (const img of images) {
            const globalId = `gimg_${globalImageCounter++}`
            const newFilename = `${globalId}.${img.format}`
            updatedContent = updatedContent.replace(
                `<!--IMG:${img.id}.${img.format}:${img.width}-->`,
                `<!--IMG:${newFilename}:${img.width}-->`
            )
            allImages.push({ id: globalId, format: img.format, data: img.data })
        }

        docList.push({
            title: doc.title,
            content: updatedContent,
            level: doc.level,
        })
    }

    // Add images to memory access model with /@memory/ prefix
    debugLog(`📷 Adding ${allImages.length} images to MemoryAccessModel (/@memory/ prefix)`)
    for (const img of allImages) {
        const memoryPath = `/@memory/${img.id}.${img.format}`
        accessModel.insertFile(memoryPath, img.data, new Date())
        debugLog(`  📎 Inserted: ${memoryPath} (${img.data.length} bytes)`)
    }

    // Generate Typst document
    const typstContent = generateTypstDocument(docList, options)

    debugLog('📄 Generated Typst document:', typstContent.substring(0, 500) + '...')

    // Add main source file
    compiler.addSource('/main.typ', typstContent)

    // Compile to PDF - Format enum: vector=0, pdf=1
    // CRITICAL: Must use numeric 1, not string 'pdf' which doesn't convert to enum
    const result = await compiler.compile({
        mainFilePath: '/main.typ',
        format: 1, // CompileFormatEnum.pdf = 1
    })

    // Clean up images from memory
    for (const img of allImages) {
        try {
            accessModel.removeFile(`/@memory/${img.id}.${img.format}`)
        } catch {
            // Ignore cleanup errors
        }
    }

    if (!result.result) {
        console.error('Typst compilation errors:', result.diagnostics)
        throw new Error('Typst compilation failed: ' + JSON.stringify(result.diagnostics))
    }

    debugLog('✅ PDF generated successfully, size:', result.result.length, 'bytes')

    return new Blob([new Uint8Array(result.result)], { type: 'application/pdf' })
}

/**
 * Check if Typst is available
 */
export async function isTypstAvailable(): Promise<boolean> {
    try {
        await getCompiler()
        return true
    } catch (error) {
        console.warn('Typst not available:', error)
        return false
    }
}
