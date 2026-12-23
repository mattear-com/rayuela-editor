import { describe, it, expect } from 'vitest'
import FIXTURE from './__fixtures__/la-ultima-funcion.fdx?raw'
import { parseFdx } from './fdxService'
import { renderScreenplayHtml, renderTitlePageHtml, screenplayStats, screenplayToPrintHtml } from './screenplayRender'

describe('screenplay rendering', () => {
    const doc = parseFdx(FIXTURE)

    it('renders elements, dual dialogue columns, scene numbers and page breaks', () => {
        const html = renderScreenplayHtml(doc.paragraphs)
        const dom = new DOMParser().parseFromString(html, 'text/html')
        expect(dom.querySelectorAll('.sp-el').length).toBe(doc.paragraphs.length)
        expect(dom.querySelector('.sp-scene-heading')!.getAttribute('data-number')).toBe('1')
        const cols = dom.querySelectorAll('.sp-dual > .sp-dual-col')
        expect(cols.length).toBe(2)
        expect(cols[0].textContent).toBe('ÍÑIGO¡No la abras!')
        expect(cols[1].textContent).toBe("BEGOÑA (CONT'D)(a la vez)¡Ya la abrí!")
        expect(dom.querySelectorAll('hr.sp-page-break').length).toBe(1)
        expect(dom.querySelector('.sp-action strong em u')!.textContent).toBe('«La vida es sueño»')
        expect(html).toContain('&amp; una foto de 1987 &lt;sin marco&gt;.')
    })

    it('escapes everything it prints', () => {
        const html = renderScreenplayHtml([{ type: 'Action', text: '<img src=x onerror=alert(1)>', runs: [{ text: '<b>', color: 'red;background:url(x)' }] }])
        expect(html).not.toContain('<img')
        expect(html).not.toContain('background')
        expect(renderTitlePageHtml({ title: '<script>' })).not.toContain('<script>')
    })

    it('builds a complete print document with the title page', () => {
        const html = screenplayToPrintHtml(doc.paragraphs, doc.titlePage)
        expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
        expect(html).toContain('<title>La Última Función</title>')
        expect(html).toContain('Julián Peñalba Güiraldes')
        expect(html).toContain('@page')
    })

    it('counts scenes, characters and estimates pages', () => {
        const stats = screenplayStats(doc.paragraphs)
        expect(stats.scenes).toBe(2)
        expect(stats.characters).toBe(2)
        expect(stats.pages).toBe(2) // the second scene starts a new page
        expect(screenplayStats([]).pages).toBe(0)
    })
})
