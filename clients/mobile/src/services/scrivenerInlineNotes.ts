/**
 * Scrivener inline footnotes and inline annotations.
 *
 * Scrivener stores them inside the text of content.rtf as literal markers:
 *
 *   {\Scrv_fn= the footnote\end_Scrv_fn}
 *   {\Scrv_annot \color={\R=0.61\G=0.04\B=0.01} \text=the annotation\end_Scrv_annot}
 *
 * In Rayuela a footnote uses the `[^n]` reference with a `[^n]: text` paragraph at the end of
 * the document (the convention the EPUB and Word compilers understand), and an annotation is
 * coloured text between ⟦ ⟧. Both directions are exact inverses, so a document edited in
 * Rayuela goes back to Scrivener with its notes still being notes.
 */

const FOOTNOTE = /\{\\Scrv_fn=([\s\S]*?)\\end_Scrv_fn\}/g
const ANNOTATION = /\{\\Scrv_annot\s*(?:\\color=\{\\R=([\d.]+)\\G=([\d.]+)\\B=([\d.]+)\}\s*)?\\text=([\s\S]*?)\\end_Scrv_annot\}/g
const DEFAULT_ANNOTATION_COLOR = '#9e0b03'

/** A note is converted only when it sits inside one paragraph and its markup is balanced */
function isInlineFragment(html: string): boolean {
    if (/<\/?(p|div|h[1-6]|li|ul|ol|table|tr|td|th|blockquote|pre)\b/i.test(html)) return false
    const probe = document.createElement('div')
    probe.innerHTML = html
    return probe.innerHTML.length === html.length || probe.innerHTML === html
}

const toHex = (r: string, g: string, b: string): string =>
    '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(parseFloat(v) * 255))).toString(16).padStart(2, '0')).join('')

const fromHex = (hex: string): [string, string, string] => {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim())
    const part = (h: string) => String(Math.round((parseInt(h, 16) / 255) * 1e6) / 1e6)
    return m ? [part(m[1]), part(m[2]), part(m[3])] : fromHex(DEFAULT_ANNOTATION_COLOR)
}

/** Scrivener → Rayuela: applied to the HTML produced from content.rtf */
export function scrivenerNotesToRayuela(html: string): string {
    if (!html.includes('Scrv_')) return html

    let next = 1
    for (const m of html.matchAll(/\[\^(\d+)\]/g)) next = Math.max(next, parseInt(m[1], 10) + 1)

    const definitions: string[] = []
    let out = html.replace(FOOTNOTE, (match, inner: string) => {
        if (!isInlineFragment(inner)) return match
        const n = next++
        definitions.push(`<p>[^${n}]: ${inner.trim()}</p>`)
        return `[^${n}]`
    })
    out = out.replace(ANNOTATION, (match, r: string | undefined, g: string, b: string, inner: string) => {
        if (!isInlineFragment(inner)) return match
        const color = r !== undefined ? toHex(r, g, b) : DEFAULT_ANNOTATION_COLOR
        return `<span style="color: ${color}">⟦${inner}⟧</span>`
    })
    return out + definitions.join('')
}

/** Rayuela → Scrivener: applied to the HTML before it is written as RTF */
export function rayuelaNotesToScrivener(html: string): string {
    let out = html

    if (out.includes('[^')) {
        const definitions = new Map<string, string>()
        const withoutDefinitions = out.replace(/<p[^>]*>\s*\[\^([\w-]+)\]:\s*([\s\S]*?)<\/p>/g, (match, id: string, text: string) => {
            if (definitions.has(id) || !isInlineFragment(text)) return match
            definitions.set(id, text.trim())
            return `\u0000def:${id}\u0000`
        })
        const used = new Set<string>()
        let replaced = withoutDefinitions.replace(/\[\^([\w-]+)\](?!:)/g, (match, id: string) => {
            const text = definitions.get(id)
            if (text === undefined) return match
            used.add(id)
            return `{\\Scrv_fn= ${text}\\end_Scrv_fn}`
        })
        // A definition nobody refers to stays in the text as it was written
        replaced = replaced.replace(/\u0000def:([\w-]+)\u0000/g, (_m, id: string) =>
            used.has(id) ? '' : `<p>[^${id}]: ${definitions.get(id)}</p>`)
        out = replaced
    }

    if (out.includes('⟦')) {
        out = out.replace(/<span style="color:\s*(#[0-9a-fA-F]{6});?\s*">⟦([\s\S]*?)⟧<\/span>|⟦([^⟦⟧]*?)⟧/g,
            (match, color: string | undefined, inSpan: string | undefined, bare: string | undefined) => {
                const inner = inSpan ?? bare ?? ''
                if (!isInlineFragment(inner)) return match
                const [r, g, b] = fromHex(color || DEFAULT_ANNOTATION_COLOR)
                return `{\\Scrv_annot \\color={\\R=${r}\\G=${g}\\B=${b}} \\text=${inner}\\end_Scrv_annot}`
            })
    }
    return out
}
