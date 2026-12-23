/**
 * Blog Clipboard Service — Prepare HTML for pasting into Medium, WordPress, Ghost, etc.
 * Resolves rayuela-img:// URLs, removes TipTap-specific attributes, and copies clean HTML.
 */

import { imageToBase64, renderMathToImage } from './compileUtils'
import { exportToMarkdown } from './export'

/**
 * Sanitize TipTap HTML for blog platforms.
 * - Resolves rayuela-img:// → base64 data URIs
 * - Converts KaTeX math blocks → inline images
 * - Strips TipTap-specific classes, data-* attributes
 * - Preserves semantic HTML (h1-h4, p, blockquote, pre>code, strong, em, a, ul/ol/li, figure/img)
 */
export async function prepareBlogHtml(html: string, title?: string): Promise<string> {
    // 1. Resolve rayuela-img:// URLs to base64
    const imgRegex = /(<img[^>]*src=")rayuela-img:\/\/([^"]+)("[^>]*>)/gi
    let resolved = html
    const imgMatches = [...html.matchAll(imgRegex)]
    for (const match of imgMatches) {
        const [fullMatch, prefix, nodeId, suffix] = match
        const base64 = await imageToBase64(`rayuela-img://${nodeId}`)
        if (base64) {
            // Function replacer: "$&", "$1"… in alt text must not be read as replacement patterns
            resolved = resolved.replace(fullMatch, () => `${prefix}${base64}${suffix}`)
        }
    }

    // 2. Convert KaTeX math blocks to images
    const mathRegex = /<span[^>]*class="[^"]*math[^"]*"[^>]*data-formula="([^"]+)"[^>]*>.*?<\/span>/gi
    const mathMatches = [...resolved.matchAll(mathRegex)]
    for (const match of mathMatches) {
        const [fullMatch, formula] = match
        const decodedFormula = formula.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        const imgBase64 = await renderMathToImage(decodedFormula)
        if (imgBase64) {
            // LaTeX is full of "$", "&", "\" — escape the alt text and use a function replacer
            resolved = resolved.replace(fullMatch, () => `<img src="${imgBase64}" alt="${escapeHtml(decodedFormula)}">`)
        }
    }

    // 2b. Block formulas are empty atoms: <div data-type="math-block" formula="…"></div>
    // (the regex above only covers inline spans) — without this they vanish from the output.
    if (resolved.includes('data-type="math-block"')) {
        const mathDoc = new DOMParser().parseFromString(`<div>${resolved}</div>`, 'text/html')
        const mathRoot = mathDoc.body.querySelector('div')
        if (mathRoot) {
            for (const el of Array.from(mathRoot.querySelectorAll('[data-type="math-block"]'))) {
                const formula = el.getAttribute('formula') || el.getAttribute('data-formula') || ''
                if (!formula) continue
                const imgBase64 = await renderMathToImage(formula)
                if (imgBase64) {
                    const img = mathDoc.createElement('img')
                    img.setAttribute('src', imgBase64)
                    img.setAttribute('alt', formula)
                    el.replaceWith(img)
                } else {
                    const fallback = mathDoc.createElement('pre')
                    fallback.textContent = `$$${formula}$$`
                    el.replaceWith(fallback)
                }
            }
            resolved = mathRoot.innerHTML
        }
    }

    // 3. Parse and clean the HTML using DOMParser
    const parser = new DOMParser()
    const doc = parser.parseFromString(`<div>${resolved}</div>`, 'text/html')
    const container = doc.body.querySelector('div')
    if (!container) return resolved

    // Remove audio elements
    container.querySelectorAll('audio, .audio-recorder, .audio-player, [data-type="audio"]').forEach(el => el.remove())

    // Remove empty paragraphs that are just TipTap placeholders
    container.querySelectorAll('p').forEach(p => {
        if (p.textContent?.trim() === '' && !p.querySelector('img, br')) {
            // Keep single <br> for spacing but remove truly empty paragraphs
        }
    })

    // Clean all elements: strip TipTap-specific attributes
    container.querySelectorAll('*').forEach(el => {
        // Remove all data-* attributes
        const attrsToRemove: string[] = []
        for (const attr of el.attributes) {
            if (attr.name.startsWith('data-') ||
                attr.name === 'draggable' ||
                attr.name === 'contenteditable') {
                attrsToRemove.push(attr.name)
            }
        }
        attrsToRemove.forEach(attr => el.removeAttribute(attr))

        // Remove class attribute (TipTap classes serve no purpose outside the editor)
        el.removeAttribute('class')

        // Preserve text-align style, remove everything else
        const style = (el as HTMLElement).style
        const textAlign = style?.textAlign
        el.removeAttribute('style')
        if (textAlign && textAlign !== 'left' && textAlign !== 'start') {
            (el as HTMLElement).style.textAlign = textAlign
        }
    })

    // Wrap standalone images in <figure> for better blog rendering
    container.querySelectorAll('img').forEach(img => {
        if (img.parentElement?.tagName !== 'FIGURE') {
            const figure = doc.createElement('figure')
            img.parentElement?.insertBefore(figure, img)
            figure.appendChild(img)
        }
    })

    let cleanHtml = container.innerHTML

    // 4. Prepend title if provided
    if (title) {
        cleanHtml = `<h1>${escapeHtml(title)}</h1>\n${cleanHtml}`
    }

    return cleanHtml
}

/**
 * Prepare content from multiple documents (folder compilation)
 */
export async function prepareBlogHtmlFromDocs(
    docs: Array<{ title: string; content: string }>,
    mainTitle?: string
): Promise<string> {
    let combinedHtml = ''

    if (mainTitle) {
        combinedHtml += `<h1>${escapeHtml(mainTitle)}</h1>\n`
    }

    for (const doc of docs) {
        if (docs.length > 1) {
            combinedHtml += `<h2>${escapeHtml(doc.title)}</h2>\n`
        }
        const cleanDoc = await prepareBlogHtml(doc.content)
        combinedHtml += cleanDoc + '\n'
    }

    return combinedHtml
}

/**
 * Copy cleaned HTML to clipboard as rich text.
 * When pasted into Medium/WordPress/Ghost, the formatting is preserved.
 */
export async function copyBlogHtml(html: string): Promise<void> {
    try {
        const blob = new Blob([html], { type: 'text/html' })
        const textBlob = new Blob([html], { type: 'text/plain' })
        await navigator.clipboard.write([
            new ClipboardItem({
                'text/html': blob,
                'text/plain': textBlob,
            })
        ])
    } catch (err) {
        // Fallback: copy as plain text
        console.warn('[blogClipboard] ClipboardItem API failed, fallback to execCommand:', err)
        const textarea = document.createElement('textarea')
        textarea.value = html
        textarea.style.position = 'fixed'
        textarea.style.left = '-9999px'
        document.body.appendChild(textarea)
        textarea.select()
        document.execCommand('copy')
        document.body.removeChild(textarea)
    }
}

/**
 * Copy content as Markdown to clipboard
 */
export async function copyBlogMarkdown(html: string): Promise<void> {
    const markdown = await exportToMarkdown(html)
    try {
        await navigator.clipboard.writeText(markdown)
    } catch {
        const textarea = document.createElement('textarea')
        textarea.value = markdown
        textarea.style.position = 'fixed'
        textarea.style.left = '-9999px'
        document.body.appendChild(textarea)
        textarea.select()
        document.execCommand('copy')
        document.body.removeChild(textarea)
    }
}

/**
 * Calculate estimated reading time
 */
export function estimateReadingTime(html: string): number {
    const text = html.replace(/<[^>]+>/g, ' ').trim()
    const wordCount = text.split(/\s+/).filter(w => w.length > 0).length
    return Math.max(1, Math.ceil(wordCount / 200))
}

/**
 * Get word count from HTML
 */
export function getWordCount(html: string): number {
    const text = html.replace(/<[^>]+>/g, ' ').trim()
    return text.split(/\s+/).filter(w => w.length > 0).length
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}
