/**
 * Screenplay rendering for the preview dialog and for printing (system print dialog → PDF).
 * One renderer for both, so what is previewed is what gets printed.
 */
import {
    elementSlug,
    elementSpec,
    type FdxTitlePage,
    type ScreenplayParagraph,
    type ScreenplayRun,
} from './fdxService'

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function runHtml(run: ScreenplayRun): string {
    let html = escapeHtml(run.text)
    // Only a validated #rrggbb ever reaches the style attribute
    if (run.color && /^#[0-9a-f]{6}$/i.test(run.color)) html = `<span style="color:${run.color}">${html}</span>`
    if (run.strike) html = `<s>${html}</s>`
    if (run.underline) html = `<u>${html}</u>`
    if (run.italic) html = `<em>${html}</em>`
    if (run.bold) html = `<strong>${html}</strong>`
    return html
}

function paragraphHtml(para: ScreenplayParagraph): string {
    const runs: ScreenplayRun[] = para.runs?.length
        ? para.runs
        : [{ text: para.text, bold: para.style?.bold, italic: para.style?.italic, underline: para.style?.underline }]
    const attrs = [`class="sp-el sp-${escapeHtml(elementSlug(para.type))}"`]
    if (para.number) attrs.push(`data-number="${escapeHtml(para.number)}"`)
    if (para.alignment) {
        const css = para.alignment === 'Full' ? 'justify' : para.alignment.toLowerCase()
        attrs.push(`style="text-align:${css}"`)
    }
    return `<div ${attrs.join(' ')}>${runs.map(runHtml).join('')}</div>`
}

/** Title page block (empty string when there is nothing to show) */
export function renderTitlePageHtml(tp: FdxTitlePage | undefined): string {
    if (!tp || !tp.title) return ''
    const line = (cls: string, text?: string) => text ? `<div class="${cls}">${escapeHtml(text)}</div>` : ''
    return `<div class="sp-title-page">`
        + `<div class="sp-title-main">`
        + line('sp-title-name', tp.title)
        + (tp.author ? line('sp-title-credit', tp.credit || 'Written by') + line('sp-title-author', tp.author) : '')
        + line('sp-title-source', tp.source)
        + `</div>`
        + `<div class="sp-title-foot">${line('sp-title-contact', tp.contact)}${line('sp-title-date', tp.draftDate)}</div>`
        + `</div>`
}

/** Script body: elements, page breaks and dual dialogue as two columns */
export function renderScreenplayHtml(paragraphs: ScreenplayParagraph[]): string {
    const out: string[] = []
    let i = 0
    while (i < paragraphs.length) {
        const para = paragraphs[i]
        if (para.startsNewPage && i > 0) out.push('<hr class="sp-page-break">')
        if (!para.dual) {
            out.push(paragraphHtml(para))
            i++
            continue
        }
        let end = i
        let seenRight = false
        while (end < paragraphs.length && paragraphs[end].dual) {
            if (paragraphs[end].dual === 'right') seenRight = true
            else if (seenRight) break
            end++
        }
        const group = paragraphs.slice(i, end)
        i = end
        if (!seenRight) {
            out.push(...group.map(paragraphHtml))
            continue
        }
        const column = (side: 'left' | 'right') =>
            `<div class="sp-dual-col">${group.filter(g => g.dual === side).map(paragraphHtml).join('')}</div>`
        out.push(`<div class="sp-dual">${column('left')}${column('right')}</div>`)
    }
    return out.join('\n')
}

export interface ScreenplayStats {
    scenes: number
    characters: number
    pages: number
}

/**
 * Scene/character counts and a page estimate from the industry layout: 12pt Courier,
 * about 55 lines a page, each element wrapping at its own column width.
 */
export function screenplayStats(paragraphs: ScreenplayParagraph[]): ScreenplayStats {
    const names = new Set<string>()
    let scenes = 0
    let lines = 0
    paragraphs.forEach((para, index) => {
        const spec = elementSpec(para.type)
        if (para.type === 'Scene Heading') scenes++
        if (para.type === 'Character') {
            const name = para.text.replace(/\([^)]*\)?/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase()
            if (name) names.add(name)
        }
        const columns = Math.max(10, Math.round(((spec?.right ?? 7.5) - (spec?.left ?? 1.5)) * 10))
        const width = para.dual ? Math.min(columns, 28) : columns
        let own = 0
        for (const line of para.text.split('\n')) own += Math.max(1, Math.ceil(line.length / width))
        // Dual dialogue shares its lines between two columns
        lines += para.dual ? own / 2 : own
        if (index > 0) lines += (spec?.spaceBefore ?? 12) / 12 / (para.dual ? 2 : 1)
        if (para.startsNewPage && index > 0) lines = Math.ceil(lines / 55) * 55
    })
    return { scenes, characters: names.size, pages: paragraphs.length ? Math.max(1, Math.ceil(lines / 55)) : 0 }
}

/** Stand-alone stylesheet for the print document (inches: 12pt Courier is 10 characters per inch) */
const PRINT_CSS = `
@page { margin: 1in 1in 1in 1.5in; @top-right { content: counter(page) "."; font: 12pt 'Courier Prime', 'Courier New', Courier, monospace; } }
@page :first { @top-right { content: ""; } }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { font: 12pt/1 'Courier Prime', 'Courier Final Draft', 'Courier New', Courier, monospace; }
.sp-el { margin: 12pt 0 0 0; max-width: 6in; white-space: pre-wrap; overflow-wrap: break-word; position: relative; orphans: 2; widows: 2; }
.sp-el:first-child { margin-top: 0; }
.sp-scene-heading, .sp-shot { text-transform: uppercase; margin-top: 24pt; break-after: avoid; page-break-after: avoid; }
.sp-character { text-transform: uppercase; margin-left: 2in; max-width: 3.75in; break-after: avoid; page-break-after: avoid; }
.sp-dialogue, .sp-lyrics { margin-top: 0; margin-left: 1in; max-width: 3.5in; }
.sp-lyrics, .sp-cast-list { text-transform: uppercase; }
.sp-parenthetical { margin-top: 0; margin-left: 1.5in; max-width: 2.5in; break-after: avoid; page-break-after: avoid; }
.sp-transition { text-transform: uppercase; text-align: right; max-width: 5.6in; }
.sp-general, .sp-cast-list { margin-top: 0; }
.sp-new-act, .sp-end-of-act, .sp-show-ep-title { text-transform: uppercase; text-align: center; text-decoration: underline; margin-top: 24pt; }
.sp-el[data-number]::before { content: attr(data-number); position: absolute; left: -0.6in; width: 0.45in; text-align: right; }
.sp-page-break { border: 0; margin: 0; height: 0; break-after: page; page-break-after: always; }
.sp-dual { display: grid; grid-template-columns: 1fr 1fr; column-gap: 0.4in; margin-top: 12pt; max-width: 6in; break-inside: avoid; }
.sp-dual .sp-el { margin-left: 0; max-width: 100%; }
.sp-dual .sp-character { margin-top: 0; padding-left: 0.8in; }
.sp-dual .sp-parenthetical { padding-left: 0.4in; }
.sp-title-page { display: flex; flex-direction: column; height: 8.6in; break-after: page; page-break-after: always; white-space: pre-wrap; }
.sp-title-main { margin-top: 2.6in; text-align: center; }
.sp-title-name { text-transform: uppercase; text-decoration: underline; }
.sp-title-credit { margin-top: 36pt; }
.sp-title-author { margin-top: 12pt; }
.sp-title-source { margin-top: 36pt; }
.sp-title-foot { margin-top: auto; display: flex; justify-content: space-between; align-items: flex-end; gap: 0.4in; }
.sp-title-date { text-align: right; margin-left: auto; }
`

/** Complete HTML document of the script, ready for the print dialog */
export function screenplayToPrintHtml(paragraphs: ScreenplayParagraph[], titlePage?: FdxTitlePage): string {
    const title = escapeHtml(titlePage?.title || 'Screenplay')
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title><style>${PRINT_CSS}</style></head>`
        + `<body>${renderTitlePageHtml(titlePage)}${renderScreenplayHtml(paragraphs)}</body></html>`
}

/** Open the system print dialog (Save as PDF) with the formatted script */
export function printScreenplay(paragraphs: ScreenplayParagraph[], titlePage?: FdxTitlePage): Promise<void> {
    return new Promise((resolve, reject) => {
        const iframe = document.createElement('iframe')
        iframe.setAttribute('aria-hidden', 'true')
        iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
        const cleanup = () => setTimeout(() => iframe.remove(), 1000)
        iframe.onload = () => {
            const win = iframe.contentWindow
            if (!win) {
                iframe.remove()
                reject(new Error('Print frame not available'))
                return
            }
            win.onafterprint = cleanup
            try {
                win.focus()
                win.print()
                // WebKit returns from print() without firing afterprint when the dialog is async
                setTimeout(cleanup, 60000)
                resolve()
            } catch (err) {
                iframe.remove()
                reject(err)
            }
        }
        iframe.srcdoc = screenplayToPrintHtml(paragraphs, titlePage)
        document.body.appendChild(iframe)
    })
}
