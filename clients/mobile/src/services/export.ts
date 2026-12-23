/**
 * Export Service - Unified export functions for MD and TXT
 * Handles images, audio, tables, and other content properly
 */

import TurndownService from 'turndown'
import { storageService } from './storage'

/**
 * Convert image URL to base64 data
 */
async function imageToBase64(src: string): Promise<string | null> {
    try {
        // If already base64
        if (src.startsWith('data:')) {
            return src
        }

        // Handle rayuela-img:// protocol (images stored as binder children)
        if (src.startsWith('rayuela-img://')) {
            const nodeId = src.replace('rayuela-img://', '')
            const { getImageData } = await import('../utils/imageRegistry')
            const cached = getImageData(nodeId)
            if (cached) return cached
            const { useEditorStore } = await import('../stores/editor')
            return useEditorStore.getState().getDocumentImage(nodeId)
        }

        // Handle OPFS URLs (Origin Private File System)
        if (src.startsWith('opfs:')) {
            const id = src.replace('opfs:', '')
            const file = await storageService.getFile(id)
            if (!file) {
                console.warn('OPFS file not found:', id)
                return null
            }
            return new Promise((resolve) => {
                const reader = new FileReader()
                reader.onloadend = () => resolve(reader.result as string)
                reader.onerror = () => resolve(null)
                reader.readAsDataURL(file)
            })
        }

        // Regular URL - fetch and convert
        const response = await fetch(src)
        if (!response.ok) return null
        const blob = await response.blob()
        return new Promise((resolve) => {
            const reader = new FileReader()
            reader.onloadend = () => resolve(reader.result as string)
            reader.onerror = () => resolve(null)
            reader.readAsDataURL(blob)
        })
    } catch (error) {
        console.warn('Failed to convert image to base64:', src, error)
        return null
    }
}

/**
 * Parse table element to structured data
 */
function parseTable(tableEl: Element): { headers: string[], rows: string[][] } {
    const headers: string[] = []
    const rows: string[][] = []

    // Get headers from thead or first row
    const thead = tableEl.querySelector('thead')
    const headerCells = thead
        ? thead.querySelectorAll('th, td')
        : tableEl.querySelectorAll('tr:first-child th, tr:first-child td')

    headerCells.forEach(cell => {
        headers.push((cell.textContent || '').trim())
    })

    // Get body rows
    const tbody = tableEl.querySelector('tbody')
    const bodyRows = tbody
        ? tbody.querySelectorAll('tr')
        : tableEl.querySelectorAll('tr:not(:first-child)')

    // If no thead, first row might be data
    if (!thead && bodyRows.length > 0) {
        // Check if first row has th elements -> it's a header
        const firstRowHasTh = tableEl.querySelector('tr:first-child th')
        if (!firstRowHasTh) {
            // First row is data, use it
            const firstRow: string[] = []
            tableEl.querySelectorAll('tr:first-child td').forEach(cell => {
                firstRow.push((cell.textContent || '').trim())
            })
            if (firstRow.length > 0 && headers.length === 0) {
                // No headers, first row is data
                rows.push(firstRow)
            }
        }
    }

    bodyRows.forEach(row => {
        const cells: string[] = []
        row.querySelectorAll('td, th').forEach(cell => {
            cells.push((cell.textContent || '').trim())
        })
        if (cells.length > 0) {
            rows.push(cells)
        }
    })

    return { headers, rows }
}

/**
 * Convert table to GitHub Flavored Markdown
 */
function tableToMarkdown(tableData: { headers: string[], rows: string[][] }): string {
    // A raw "|" or line break inside a cell would split the row into extra columns/rows
    const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')
    const headers = tableData.headers.map(cell)
    const rows = tableData.rows.map(row => row.map(cell))

    if (headers.length === 0 && rows.length === 0) {
        return ''
    }

    const lines: string[] = []

    // If we have headers
    if (headers.length > 0) {
        lines.push('| ' + headers.join(' | ') + ' |')
        lines.push('| ' + headers.map(() => '---').join(' | ') + ' |')
    } else if (rows.length > 0) {
        // Use first row as header
        const firstRow = rows[0]
        lines.push('| ' + firstRow.join(' | ') + ' |')
        lines.push('| ' + firstRow.map(() => '---').join(' | ') + ' |')
        rows.shift()
    }

    // Add data rows
    for (const row of rows) {
        lines.push('| ' + row.join(' | ') + ' |')
    }

    return lines.join('\n')
}

/**
 * Convert table to ASCII art for TXT export
 */
function tableToAscii(tableData: { headers: string[], rows: string[][] }): string {
    const { headers, rows } = tableData
    const allRows = headers.length > 0 ? [headers, ...rows] : rows

    if (allRows.length === 0) {
        return ''
    }

    // Calculate column widths
    const colCount = Math.max(...allRows.map(r => r.length))
    const colWidths: number[] = []

    for (let i = 0; i < colCount; i++) {
        let maxWidth = 3 // minimum width
        for (const row of allRows) {
            const cellWidth = (row[i] || '').length
            if (cellWidth > maxWidth) {
                maxWidth = cellWidth
            }
        }
        colWidths.push(maxWidth)
    }

    // Build separator line
    const separator = '+' + colWidths.map(w => '-'.repeat(w + 2)).join('+') + '+'

    // Build rows
    const lines: string[] = [separator]

    for (let rowIdx = 0; rowIdx < allRows.length; rowIdx++) {
        const row = allRows[rowIdx]
        const cells = colWidths.map((w, i) => {
            const content = (row[i] || '').padEnd(w)
            return ` ${content} `
        })
        lines.push('|' + cells.join('|') + '|')

        // Add separator after headers
        if (headers.length > 0 && rowIdx === 0) {
            lines.push(separator)
        }
    }

    lines.push(separator)
    return lines.join('\n')
}

/**
 * Export HTML content to Markdown with proper handling of images, audio, and tables
 */
export async function exportToMarkdown(html: string): Promise<string> {
    const div = document.createElement('div')
    div.innerHTML = html

    // Pre-process: Convert images to base64
    const images = div.querySelectorAll('img')
    for (const img of Array.from(images)) {
        const src = img.getAttribute('src')
        if (src) {
            const base64 = await imageToBase64(src)
            if (base64) {
                img.setAttribute('src', base64)
            }
        }
    }

    // Pre-process: Mark audio elements for conversion
    const audioElements = div.querySelectorAll('[data-type="audio"], audio, .audio-player')
    for (const audio of Array.from(audioElements)) {
        const marker = document.createElement('p')
        marker.textContent = '#[audio]'
        audio.replaceWith(marker)
    }

    // Pre-process: math blocks are empty atoms (<div data-type="math-block" formula="…"></div>).
    // Turndown drops blank nodes before any rule runs, so give them text content first.
    const mathBlocks = div.querySelectorAll('[data-type="math-block"]')
    for (const el of Array.from(mathBlocks)) {
        const formula = el.getAttribute('formula') || el.getAttribute('data-formula') || el.textContent || ''
        const placeholder = document.createElement('pre')
        placeholder.setAttribute('data-math-md', 'true')
        placeholder.textContent = formula
        el.replaceWith(placeholder)
    }

    // Pre-process: Convert tables to MD format
    const tables = div.querySelectorAll('table')
    for (const table of Array.from(tables)) {
        const tableData = parseTable(table)
        const mdTable = tableToMarkdown(tableData)
        const placeholder = document.createElement('pre')
        placeholder.setAttribute('data-table-md', 'true')
        placeholder.textContent = mdTable
        table.replaceWith(placeholder)
    }

    // Create TurndownService with custom rules
    const turndown = new TurndownService({
        headingStyle: 'atx',
        codeBlockStyle: 'fenced',
        bulletListMarker: '-'
    })

    // Custom rule for pre-converted tables
    turndown.addRule('mdTable', {
        filter: (node) => {
            return node.nodeName === 'PRE' && node.hasAttribute('data-table-md')
        },
        replacement: (_content, node) => {
            return '\n\n' + (node as Element).textContent + '\n\n'
        }
    })

    // Custom rule for image blocks (TipTap wrappers)
    turndown.addRule('imageBlock', {
        filter: (node) => {
            if (node.nodeType !== Node.ELEMENT_NODE) return false
            const el = node as Element
            const dataType = el.getAttribute('data-type')
            return dataType === 'imageBlock' || dataType === 'resizableImage' || el.classList.contains('node-imageBlock')
        },
        replacement: (_content, node) => {
            const img = (node as Element).querySelector('img')
            if (img) {
                const src = img.getAttribute('src') || ''
                const alt = img.getAttribute('alt') || ''
                return `\n\n![${alt}](${src})\n\n`
            }
            return ''
        }
    })

    // Custom rule for math blocks (pre-converted above)
    turndown.addRule('mathBlock', {
        filter: (node) => {
            return node.nodeName === 'PRE' && node.hasAttribute('data-math-md')
        },
        replacement: (_content, node) => {
            const formula = (node as Element).textContent || ''
            return `\n\n$$${formula}$$\n\n`
        }
    })

    const markdown = turndown.turndown(div.innerHTML)
    return markdown
}

/**
 * Export HTML content to plain text with proper formatting
 * - Headings with underlines
 * - Code blocks with --[language] markers
 * - Math formulas as raw LaTeX
 * - Proper bullets and numbered lists
 * - Blockquotes with > prefix
 * - Text alignment where possible
 */
export async function exportToText(html: string): Promise<string> {
    const div = document.createElement('div')
    div.innerHTML = html

    const lines: string[] = []
    const LINE_WIDTH = 80 // For text wrapping/alignment

    /**
     * Text of an element with <br> and nested block boundaries kept as newlines.
     * `skipLists` leaves nested <ul>/<ol> out (they are rendered separately).
     */
    function textWithBreaks(root: Element, skipLists = false): string {
        let out = ''
        const walk = (node: Node) => {
            if (node.nodeType === Node.TEXT_NODE) {
                out += node.textContent || ''
            } else if (node.nodeType === Node.ELEMENT_NODE) {
                const tag = (node as Element).tagName.toUpperCase()
                if (tag === 'BR') {
                    out += '\n'
                    return
                }
                if (skipLists && (tag === 'UL' || tag === 'OL')) return
                node.childNodes.forEach(walk)
                if (['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'].includes(tag)) out += '\n'
            }
        }
        root.childNodes.forEach(walk)
        return out.replace(/[ \t]*\n\s*/g, '\n').trim()
    }

    /**
     * Get text alignment from element styles
     */
    function getAlignment(element: Element): 'left' | 'center' | 'right' | 'justify' {
        const style = element.getAttribute('style') || ''
        if (style.includes('text-align: center') || style.includes('text-align:center')) return 'center'
        if (style.includes('text-align: right') || style.includes('text-align:right')) return 'right'
        if (style.includes('text-align: justify') || style.includes('text-align:justify')) return 'justify'
        return 'left'
    }

    /**
     * Apply text alignment
     */
    function alignText(text: string, alignment: 'left' | 'center' | 'right' | 'justify'): string {
        if (alignment === 'center') {
            const padding = Math.max(0, Math.floor((LINE_WIDTH - text.length) / 2))
            return ' '.repeat(padding) + text
        }
        if (alignment === 'right') {
            const padding = Math.max(0, LINE_WIDTH - text.length)
            return ' '.repeat(padding) + text
        }
        return text
    }

    /**
     * Create heading underline
     */
    function headingUnderline(text: string, level: number): string {
        const char = level === 1 ? '=' : '-'
        return char.repeat(Math.min(text.length, LINE_WIDTH))
    }

    /**
     * Process a single node
     */
    function processNode(node: Node, listContext: { type: 'ul' | 'ol', num: number } | null = null, indent: string = '') {
        if (node.nodeType === Node.TEXT_NODE) {
            const text = node.textContent?.trim()
            if (text) {
                lines.push(indent + text)
            }
        } else if (node.nodeType === Node.ELEMENT_NODE) {
            const element = node as Element
            const tagName = element.tagName.toUpperCase()
            const dataType = element.getAttribute('data-type')
            const alignment = getAlignment(element)

            // Handle audio elements
            if (dataType === 'audio' || tagName === 'AUDIO' || element.classList.contains('audio-player')) {
                lines.push(indent + '#[audio]')
                return
            }

            // Handle images
            if (tagName === 'IMG' || dataType === 'imageBlock' || dataType === 'resizableImage') {
                lines.push(indent + '#[img]')
                return
            }

            // Handle tables
            if (tagName === 'TABLE') {
                const tableData = parseTable(element)
                const asciiTable = tableToAscii(tableData)
                lines.push('')
                lines.push(asciiTable)
                lines.push('')
                return
            }

            // Handle math blocks - preserve raw LaTeX formula
            if (dataType === 'math-block') {
                const formula = element.getAttribute('formula') ||
                    element.getAttribute('data-formula') ||
                    element.querySelector('annotation[encoding="application/x-tex"]')?.textContent ||
                    element.textContent || ''
                lines.push('')
                lines.push(indent + `$$${formula.trim()}$$`)
                lines.push('')
                return
            }

            // Handle code blocks with --[language] markers
            if (tagName === 'PRE') {
                const codeEl = element.querySelector('code')
                const codeText = codeEl?.textContent || element.textContent || ''
                // Extract language from class
                const langClass = codeEl?.className.match(/language-(\w+)/)
                const language = langClass ? langClass[1] : 'code'

                lines.push('')
                lines.push(`--[${language}]`)
                lines.push(codeText.trim())
                lines.push(`--[${language}]`)
                lines.push('')
                return
            }

            // Handle headings with underlines
            if (['H1', 'H2', 'H3', 'H4', 'H5', 'H6'].includes(tagName)) {
                const level = parseInt(tagName[1])
                const text = element.textContent?.trim() || ''
                const alignedText = alignText(text, alignment)

                lines.push('')
                if (level <= 2) {
                    // H1 and H2 get underlines
                    const underline = headingUnderline(text, level)
                    const alignedUnderline = alignText(underline, alignment)
                    lines.push(alignedText)
                    lines.push(alignedUnderline)
                } else {
                    // H3-H6 get prefix markers
                    const prefix = '#'.repeat(level) + ' '
                    lines.push(alignText(prefix + text, alignment))
                }
                lines.push('')
                return
            }

            // Handle blockquotes with > prefix
            if (tagName === 'BLOCKQUOTE') {
                const text = textWithBreaks(element)
                lines.push('')
                // Split into lines and prefix each with >
                text.split('\n').forEach(line => {
                    lines.push('> ' + line.trim())
                })
                lines.push('')
                return
            }

            // Handle unordered lists
            if (tagName === 'UL') {
                lines.push('')
                let itemNum = 0
                element.querySelectorAll(':scope > li').forEach(li => {
                    itemNum++
                    // Own text only — nested lists are rendered below with deeper indent
                    const text = textWithBreaks(li, true).replace(/\n/g, ' ')
                    lines.push(indent + '• ' + text)

                    // Handle nested lists
                    // (task-list items wrap their content in a <div>, so don't require direct children)
                    li.querySelectorAll('ul, ol').forEach(nested => {
                        if (nested.parentElement?.closest('li') !== li) return
                        const type = nested.tagName.toUpperCase() === 'OL' ? 'ol' : 'ul'
                        processNode(nested, { type, num: 0 }, indent + '  ')
                    })
                })
                lines.push('')
                return
            }

            // Handle ordered lists
            if (tagName === 'OL') {
                lines.push('')
                let itemNum = 0
                element.querySelectorAll(':scope > li').forEach(li => {
                    itemNum++
                    // Own text only — nested lists are rendered below with deeper indent
                    const text = textWithBreaks(li, true).replace(/\n/g, ' ')
                    lines.push(indent + `${itemNum}. ` + text)

                    // Handle nested lists
                    li.querySelectorAll('ul, ol').forEach(nested => {
                        if (nested.parentElement?.closest('li') !== li) return
                        const type = nested.tagName.toUpperCase() === 'OL' ? 'ol' : 'ul'
                        processNode(nested, { type, num: 0 }, indent + '   ')
                    })
                })
                lines.push('')
                return
            }

            // Handle paragraphs with alignment
            if (tagName === 'P') {
                // Check for special content inside
                const innerImg = element.querySelector('img, [data-type="imageBlock"]')
                if (innerImg) {
                    lines.push(indent + '#[img]')
                    return
                }
                const innerAudio = element.querySelector('[data-type="audio"], audio')
                if (innerAudio) {
                    lines.push(indent + '#[audio]')
                    return
                }
                const innerMath = element.querySelector('[data-type="math-block"]')
                if (innerMath) {
                    processNode(innerMath, listContext, indent)
                    return
                }

                // Regular paragraph (hard breaks stay as line breaks)
                const text = textWithBreaks(element)
                if (text) {
                    text.split('\n').forEach(line => lines.push(alignText(line, alignment)))
                    lines.push('')
                }
                return
            }

            // Handle horizontal rules
            if (tagName === 'HR') {
                lines.push('')
                lines.push('-'.repeat(LINE_WIDTH))
                lines.push('')
                return
            }

            // Handle line breaks
            if (tagName === 'BR') {
                lines.push('')
                return
            }

            // Handle bold/italic/etc - just extract text for now
            if (['STRONG', 'B', 'EM', 'I', 'U', 'SPAN', 'MARK'].includes(tagName)) {
                const text = element.textContent?.trim() || ''
                if (text) {
                    // Don't push directly, let parent handle it
                }
                element.childNodes.forEach(child => processNode(child, listContext, indent))
                return
            }

            // Process children for container elements (DIV, etc)
            element.childNodes.forEach(child => processNode(child, listContext, indent))
        }
    }

    div.childNodes.forEach(child => processNode(child))

    // Clean up: remove multiple consecutive empty lines
    const result: string[] = []
    let lastWasEmpty = false

    for (const line of lines) {
        const isEmpty = line.trim() === ''
        if (isEmpty && lastWasEmpty) {
            continue
        }
        result.push(line)
        lastWasEmpty = isEmpty
    }

    return result.join('\n').trim()
}
