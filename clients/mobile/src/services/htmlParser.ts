/**
 * HTML Parser — Parse TipTap HTML into intermediate ContentElement structures
 * Used by both Word and EPUB compilers
 */
import type { ContentElement, InlineRun, TableRowData, TableCellData } from './compileTypes'

/**
 * Extract text alignment from an HTML element's style
 */
export function extractAlignment(element: HTMLElement): 'left' | 'center' | 'right' | 'justify' | undefined {
    const style = element.getAttribute('style') || ''
    const match = style.match(/text-align\s*:\s*(left|center|right|justify)/i)
    if (match) return match[1].toLowerCase() as 'left' | 'center' | 'right' | 'justify'
    // Also check computed style class (TipTap may use data attributes)
    const dataAlign = element.getAttribute('data-text-align')
    if (dataAlign) return dataAlign as 'left' | 'center' | 'right' | 'justify'
    return undefined
}

const NAMED_COLORS: Record<string, string> = {
    black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
    yellow: '#ffff00', orange: '#ffa500', purple: '#800080', gray: '#808080', grey: '#808080',
    silver: '#c0c0c0', maroon: '#800000', navy: '#000080', teal: '#008080', olive: '#808000',
    lime: '#00ff00', aqua: '#00ffff', cyan: '#00ffff', fuchsia: '#ff00ff', magenta: '#ff00ff',
    pink: '#ffc0cb', brown: '#a52a2a'
}

/**
 * Normalize a CSS color to `#rrggbb` (the only form the Word and Typst exporters accept).
 * Returns undefined for values that cannot be expressed that way (inherit, var(...), etc.).
 */
export function normalizeColor(value: string): string | undefined {
    const v = value.trim().toLowerCase().replace(/\s*!important$/, '')
    const short = v.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/)
    if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`
    const long = v.match(/^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/)
    if (long) return `#${long[1]}`
    const rgb = v.match(/^rgba?\(\s*(\d+(?:\.\d+)?)(%?)\s*[,\s]\s*(\d+(?:\.\d+)?)(%?)\s*[,\s]\s*(\d+(?:\.\d+)?)(%?)/)
    if (rgb) {
        const toHex = (n: string, pct: string) => {
            const num = pct ? (parseFloat(n) * 255) / 100 : parseFloat(n)
            return Math.max(0, Math.min(255, Math.round(num))).toString(16).padStart(2, '0')
        }
        return `#${toHex(rgb[1], rgb[2])}${toHex(rgb[3], rgb[4])}${toHex(rgb[5], rgb[6])}`
    }
    return NAMED_COLORS[v]
}

/**
 * Text of an element with <br> and block boundaries kept as newlines
 * (plain textContent glues "…end.</p><p>Start…" into "end.Start").
 */
function textWithBreaks(root: Element): string {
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
            node.childNodes.forEach(walk)
            if (['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'].includes(tag)) out += '\n'
        }
    }
    root.childNodes.forEach(walk)
    return out.replace(/[ \t]*\n\s*/g, '\n').trim()
}

/**
 * Extract inline formatting runs from an HTML element's children
 * Walks through child nodes and creates InlineRun objects preserving bold, italic, color
 */
export function extractInlineRuns(element: HTMLElement): InlineRun[] {
    const runs: InlineRun[] = []

    function walkNode(node: Node, inheritBold: boolean, inheritItalic: boolean, inheritUnderline: boolean, inheritStrike: boolean, inheritColor: string | undefined) {
        if (node.nodeType === Node.TEXT_NODE) {
            const text = node.textContent || ''
            if (text) {
                runs.push({
                    text,
                    bold: inheritBold || undefined,
                    italic: inheritItalic || undefined,
                    underline: inheritUnderline || undefined,
                    strikethrough: inheritStrike || undefined,
                    color: inheritColor
                })
            }
            return
        }

        if (node.nodeType === Node.ELEMENT_NODE) {
            const el = node as HTMLElement
            const tag = el.tagName.toUpperCase()

            let isBold = inheritBold
            let isItalic = inheritItalic
            let isUnderline = inheritUnderline
            let isStrike = inheritStrike
            let color = inheritColor

            // Check tag-based formatting
            if (tag === 'STRONG' || tag === 'B') isBold = true
            if (tag === 'EM' || tag === 'I') isItalic = true
            if (tag === 'U') isUnderline = true
            if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') isStrike = true

            // Handle BR as a newline in the inline runs
            if (tag === 'BR') {
                runs.push({ text: '\n' })
                return
            }

            // Check style-based formatting
            const style = el.getAttribute('style') || ''
            if (style.includes('font-weight') && (style.includes('bold') || style.includes('700'))) isBold = true
            if (style.includes('font-style') && style.includes('italic')) isItalic = true
            if (style.includes('text-decoration') && style.includes('underline')) isUnderline = true
            if (style.includes('text-decoration') && style.includes('line-through')) isStrike = true

            // Extract color
            const colorMatch = style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i)
            if (colorMatch) color = normalizeColor(colorMatch[1]) ?? color

            // Recurse into children
            el.childNodes.forEach(child => walkNode(child, isBold, isItalic, isUnderline, isStrike, color))
        }
    }

    element.childNodes.forEach(child => walkNode(child, false, false, false, false, undefined))
    return runs
}

/**
 * Parse HTML and extract content elements (text, images, code, math, etc.) in order
 */
export function parseHtmlContent(html: string): ContentElement[] {
    const div = document.createElement('div')
    div.innerHTML = html || ''
    const elements: ContentElement[] = []
    let listCounter = 0
    let listType: 'bullet' | 'number' = 'bullet'

    function processNode(node: Node, depth: number = 0) {
        if (node.nodeType === Node.TEXT_NODE) {
            const text = node.textContent?.trim()
            if (text) {
                elements.push({ type: 'text', content: text })
            }
        } else if (node.nodeType === Node.ELEMENT_NODE) {
            const element = node as Element
            const tagName = element.tagName.toUpperCase()

            // FIRST: Check for special data-type attributes (before generic DIV handling)
            const dataType = element.getAttribute('data-type')

            // Math blocks - check data-type first
            if (dataType === 'math-block') {
                // Get formula from 'formula' attribute (TipTap stores it there)
                const formula = element.getAttribute('formula') ||
                    element.getAttribute('data-formula') ||
                    ''
                // Fallback: try to get from KaTeX annotation element
                const annotation = element.querySelector('annotation[encoding="application/x-tex"]')
                const latexFormula = annotation?.textContent || formula || element.textContent?.trim() || ''

                if (latexFormula) {
                    elements.push({
                        type: 'math',
                        content: latexFormula,
                        formula: latexFormula
                    })
                }
                return
            }

            // Image blocks - TipTap uses various wrappers
            // Check for: imageBlock, resizableImage, figure, or any element with data-type containing 'image'
            const isImageWrapper =
                dataType === 'imageBlock' ||
                dataType === 'resizableImage' ||
                element.classList.contains('node-imageBlock') ||
                element.classList.contains('image-wrapper') ||
                tagName === 'FIGURE' ||
                (dataType && dataType.toLowerCase().includes('image'))

            if (isImageWrapper) {
                const img = element.querySelector('img') as HTMLImageElement
                if (img?.src) {
                    // Handle width - could be percentage (e.g., "70%") or pixels
                    const widthAttr = img.getAttribute('width') || img.style.width || ''
                    const parentStyle = (element as HTMLElement).style.width || ''
                    const effectiveWidth = widthAttr || parentStyle

                    // Max page width for Word is ~600px, convert percentages
                    const maxPageWidth = 600
                    let imgWidth = 400 // default

                    if (effectiveWidth.endsWith('%')) {
                        const percent = parseInt(effectiveWidth) / 100
                        imgWidth = Math.round(maxPageWidth * percent)
                    } else if (effectiveWidth.endsWith('px')) {
                        imgWidth = parseInt(effectiveWidth)
                    } else if (img.naturalWidth) {
                        imgWidth = img.naturalWidth
                    } else if (img.width) {
                        imgWidth = img.width
                    }

                    // Calculate height maintaining aspect ratio
                    let imgHeight = 300 // default
                    if (img.naturalWidth && img.naturalHeight && img.naturalWidth > 0) {
                        const aspectRatio = img.naturalHeight / img.naturalWidth
                        imgHeight = Math.round(imgWidth * aspectRatio)
                    } else if (img.height) {
                        imgHeight = img.height
                    }

                    elements.push({
                        type: 'image',
                        content: img.src,
                        width: imgWidth,
                        height: imgHeight,
                        caption: img.getAttribute('alt') || img.getAttribute('title') || undefined
                    })
                }
                return
            }

            // Audio elements - check for data-type="audio" or nested audio with opfs:
            if (dataType === 'audio' || tagName === 'AUDIO' || element.classList.contains('audio-player')) {
                // Extract src from various possible locations
                let audioSrc = element.getAttribute('src') ||
                    element.getAttribute('data-src') ||
                    element.querySelector('audio')?.getAttribute('src') ||
                    element.querySelector('source')?.getAttribute('src')

                // Check for opfs: URL in data attributes
                if (!audioSrc) {
                    const audioEl = element.querySelector('[src^="opfs:"]') as HTMLElement
                    audioSrc = audioEl?.getAttribute('src') || ''
                }

                // Check if any child has opfs URL
                if (!audioSrc) {
                    const innerHtml = element.innerHTML
                    const opfsMatch = innerHtml.match(/opfs:[a-f0-9-]+/i)
                    audioSrc = opfsMatch ? opfsMatch[0] : ''
                }

                if (audioSrc || dataType === 'audio') {
                    elements.push({
                        type: 'audio',
                        content: audioSrc || 'audio recording'
                    })
                }
                return
            }

            // Direct IMG elements (not wrapped)
            if (tagName === 'IMG') {
                const img = element as HTMLImageElement
                if (img.src) {
                    // Handle width - could be percentage (e.g., "70%") or pixels
                    const widthAttr = img.getAttribute('width') || img.style.width || ''

                    // Max page width for Word is ~600px, convert percentages
                    const maxPageWidth = 600
                    let imgWidth = 400 // default

                    if (widthAttr.endsWith('%')) {
                        const percent = parseInt(widthAttr) / 100
                        imgWidth = Math.round(maxPageWidth * percent)
                    } else if (widthAttr.endsWith('px')) {
                        imgWidth = parseInt(widthAttr)
                    } else if (img.naturalWidth) {
                        imgWidth = img.naturalWidth
                    } else if (img.width) {
                        imgWidth = img.width
                    }

                    // Calculate height maintaining aspect ratio
                    let imgHeight = 300 // default
                    if (img.naturalWidth && img.naturalHeight && img.naturalWidth > 0) {
                        const aspectRatio = img.naturalHeight / img.naturalWidth
                        imgHeight = Math.round(imgWidth * aspectRatio)
                    } else if (img.height) {
                        imgHeight = img.height
                    }

                    elements.push({
                        type: 'image',
                        content: img.src,
                        width: imgWidth,
                        height: imgHeight,
                        caption: img.getAttribute('alt') || img.getAttribute('title') || undefined
                    })
                }
                return
            }

            // Tables
            if (tagName === 'TABLE') {
                const rows: TableRowData[] = []

                // Process thead, tbody, or direct tr children
                const processRows = (container: Element, isHeaderSection: boolean) => {
                    const trElements = container.querySelectorAll(':scope > tr')
                    for (const tr of Array.from(trElements)) {
                        const cells: TableCellData[] = []
                        const cellElements = tr.querySelectorAll(':scope > td, :scope > th')
                        for (const cell of Array.from(cellElements)) {
                            const isHeader = isHeaderSection || cell.tagName.toUpperCase() === 'TH'
                            const colspan = parseInt(cell.getAttribute('colspan') || '1', 10)
                            const rowspan = parseInt(cell.getAttribute('rowspan') || '1', 10)
                            const cellAlign = extractAlignment(cell as HTMLElement)
                            const cellRuns = extractInlineRuns(cell as HTMLElement)
                            const cellText = cellRuns.map(r => r.text).join('').trim()

                            cells.push({
                                content: cellText,
                                runs: cellRuns.length > 0 ? cellRuns : undefined,
                                colspan: colspan > 1 ? colspan : undefined,
                                rowspan: rowspan > 1 ? rowspan : undefined,
                                isHeader,
                                alignment: cellAlign
                            })
                        }
                        if (cells.length > 0) {
                            rows.push({ cells, isHeader: isHeaderSection })
                        }
                    }
                }

                const thead = element.querySelector(':scope > thead')
                const tbody = element.querySelector(':scope > tbody')

                if (thead) processRows(thead, true)
                if (tbody) {
                    processRows(tbody, false)
                } else if (!thead) {
                    // No thead/tbody — process direct tr children
                    processRows(element, false)
                }

                // If we only have tbody but no thead, check if first row is all TH
                if (!thead && rows.length > 0) {
                    const firstRow = rows[0]
                    if (firstRow.cells.every(c => c.isHeader)) {
                        firstRow.isHeader = true
                    }
                }

                if (rows.length > 0) {
                    elements.push({
                        type: 'table',
                        content: '',  // tables use rows
                        rows
                    })
                }
                return
            }

            // Code blocks
            if (tagName === 'PRE') {
                const codeEl = element.querySelector('code')
                const codeText = codeEl?.textContent || element.textContent || ''
                // Extract language from class like "language-javascript"
                const langClass = codeEl?.className.match(/language-(\w+)/)
                const language = langClass ? langClass[1] : 'text'
                elements.push({
                    type: 'code',
                    // Drop surrounding blank lines only — keep the first line's indentation
                    content: codeText.replace(/^(?:[ \t]*\r?\n)+/, '').replace(/\s+$/, ''),
                    language
                })
                return
            }

            // Blockquotes
            if (tagName === 'BLOCKQUOTE') {
                const quoteText = textWithBreaks(element)
                elements.push({
                    type: 'blockquote',
                    content: quoteText
                })
                return
            }

            // Lists
            if (tagName === 'UL' || tagName === 'OL') {
                // Save/restore so a nested list doesn't clobber the parent's type and numbering
                const parentType = listType
                const parentCounter = listCounter
                if (tagName === 'OL') {
                    listType = 'number'
                    listCounter = (parseInt(element.getAttribute('start') || '1', 10) || 1) - 1
                } else {
                    listType = 'bullet'
                    listCounter = 0
                }
                element.childNodes.forEach(child => processNode(child, depth + 1))
                listType = parentType
                listCounter = parentCounter
                return
            }
            if (tagName === 'LI') {
                listCounter++
                // Own text only — nested lists are emitted as their own (deeper) items below
                const own = element.cloneNode(true) as Element
                own.querySelectorAll('ul, ol').forEach(nested => nested.remove())
                const itemText = textWithBreaks(own).replace(/\n/g, ' ')
                const nestedLists = Array.from(element.querySelectorAll('ul, ol'))
                    .filter(nested => nested.parentElement?.closest('li') === element)
                if (itemText || nestedLists.length === 0) {
                    const item: ContentElement = {
                        type: 'list-item',
                        content: itemText,
                        listType,
                        level: depth
                    }
                    if (listType === 'number') item.listIndex = listCounter
                    elements.push(item)
                }
                nestedLists.forEach(nested => processNode(nested, depth))
                return
            }

            // Headings
            if (['H1', 'H2', 'H3', 'H4', 'H5', 'H6'].includes(tagName)) {
                const level = parseInt(tagName[1])
                const headingText = element.textContent?.trim() || ''
                // Extract alignment from style
                const headingAlign = extractAlignment(element as HTMLElement)
                const headingEl: ContentElement = {
                    type: 'heading',
                    content: headingText,
                    level
                }
                if (headingAlign && headingAlign !== 'left') {
                    headingEl.alignment = headingAlign
                }
                elements.push(headingEl)
                return
            }

            // For DIV/P - first check if it contains an image or special content
            if (tagName === 'P' || tagName === 'DIV') {
                // Check for nested image
                const nestedImg = element.querySelector('img')
                if (nestedImg) {
                    elements.push({
                        type: 'image',
                        content: nestedImg.src,
                        width: nestedImg.naturalWidth || nestedImg.width || parseInt(nestedImg.getAttribute('width') || '400'),
                        height: nestedImg.naturalHeight || nestedImg.height || parseInt(nestedImg.getAttribute('height') || '300')
                    })
                    return
                }

                // Check for nested math-block
                const nestedMath = element.querySelector('[data-type="math-block"]')
                if (nestedMath) {
                    processNode(nestedMath, depth)
                    return
                }

                // Extract alignment from style attribute
                const paraAlign = extractAlignment(element as HTMLElement)

                // Extract inline runs (bold, italic, color, etc.) from children — also handles BR
                const runs = extractInlineRuns(element as HTMLElement)

                // Build text content from runs (preserves BR as \n)
                const textFromRuns = runs.map(r => r.text).join('')
                const plainText = textFromRuns.trim()

                if (plainText) {
                    const textEl: ContentElement = {
                        type: 'text',
                        content: plainText
                    }
                    if (paraAlign && paraAlign !== 'left') {
                        textEl.alignment = paraAlign
                    }
                    // Always include runs to preserve line breaks and formatting
                    textEl.runs = runs
                    elements.push(textEl)
                } else {
                    // Empty paragraph - still emit for spacing
                    elements.push({ type: 'text', content: '\n' })
                }
                return
            }

            // Line breaks
            if (tagName === 'BR') {
                elements.push({ type: 'text', content: '\n' })
                return
            }

            // Process children for other elements
            element.childNodes.forEach(child => processNode(child, depth))
        }
    }

    div.childNodes.forEach(child => processNode(child, 0))

    // Consolidate consecutive text elements — but only merge those without alignment or runs
    const consolidated: ContentElement[] = []
    let currentText = ''

    for (const el of elements) {
        if (el.type === 'text' && !el.alignment && !el.runs) {
            currentText += el.content
        } else {
            if (currentText.trim()) {
                consolidated.push({ type: 'text', content: currentText })
            }
            currentText = ''
            consolidated.push(el)
        }
    }
    if (currentText.trim()) {
        consolidated.push({ type: 'text', content: currentText })
    }

    return consolidated
}
