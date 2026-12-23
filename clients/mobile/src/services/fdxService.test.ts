import { describe, it, expect } from 'vitest'
import FIXTURE from './__fixtures__/la-ultima-funcion.fdx?raw'
import {
    parseFdx,
    generateFdx,
    screenplayToHtml,
    parseHtmlToScreenplay,
    fdxToHtml,
    convertToFdx,
    characterName,
    isSceneHeading,
    isTransitionText,
    FdxError,
    SCREENPLAY_ELEMENTS,
    type ScreenplayParagraph,
} from './fdxService'

const byText = (paragraphs: ScreenplayParagraph[], needle: string) => {
    const found = paragraphs.find(p => p.text.includes(needle))
    if (!found) throw new Error(`paragraph not found: ${needle}`)
    return found
}

describe('parseFdx', () => {
    const doc = parseFdx(FIXTURE)

    it('reads every paragraph with its element type', () => {
        expect(doc.version).toBe('5')
        expect(doc.paragraphs.map(p => p.type)).toEqual([
            'Transition', 'Scene Heading', 'Action', 'Character', 'Parenthetical', 'Dialogue',
            'Character', 'Dialogue', 'Action',
            'Character', 'Dialogue', 'Character', 'Parenthetical', 'Dialogue',
            'Shot', 'Action', 'Transition', 'Scene Heading', 'Action', 'General', 'Lyrics', 'Outline 1', 'Transition',
        ])
    })

    it('keeps accents, ñ, ¿¡ and decodes XML entities', () => {
        expect(doc.paragraphs[1].text).toBe('INT. TEATRO COLÓN - CAMARÍN - NOCHE')
        expect(byText(doc.paragraphs, 'Otra vez').text).toBe('¿Otra vez vos, Begoña? ¡Ya te dije que no pienso firmar!')
        expect(byText(doc.paragraphs, 'espejo rajado').text).toContain('«La vida es sueño» & una foto de 1987 <sin marco>.')
    })

    it('capitalises the elements Final Draft shows in capitals', () => {
        expect(doc.paragraphs[3].text).toBe('ÍÑIGO')
        expect(byText(doc.paragraphs, 'PRIMER PLANO').type).toBe('Shot')
        expect(byText(doc.paragraphs, 'ADIÓS').text).toBe('ADIÓS, MUCHACHOS')
        // AllCaps run style
        expect(byText(doc.paragraphs, 'CLAUSURADO').alignment).toBe('Center')
    })

    it('reads styled runs', () => {
        const action = byText(doc.paragraphs, 'espejo rajado')
        expect(action.runs).toEqual([
            { text: 'ÍÑIGO (60), actor de reparto, se quita el maquillaje frente a un espejo rajado.  Detrás, ' },
            { text: 'un afiche', bold: true },
            { text: ' de ' },
            { text: '«La vida es sueño»', bold: true, italic: true, underline: true },
            { text: ' & una foto de 1987 <sin marco>.' },
        ])
        const letter = byText(doc.paragraphs, 'lacre rojo')
        expect(letter.runs).toContainEqual({ text: 'abierta', strike: true })
        expect(letter.runs).toContainEqual({ text: 'rojo', color: '#cc0000' })
        // Unstyled paragraphs carry no runs
        expect(doc.paragraphs[1].runs).toBeUndefined()
    })

    it('reads scene numbers, scene properties, page breaks and notes', () => {
        const scene1 = doc.paragraphs[1]
        expect(scene1.number).toBe('1')
        expect(scene1.scene).toEqual({
            title: 'El teatro vacío',
            synopsis: 'Íñigo descubre que el teatro cerrará mañana.\nBegoña le oculta la carta del dueño.',
            length: '1 2/8',
            page: '1',
            color: '#ff0000',
        })
        const scene2 = byText(doc.paragraphs, 'AVENIDA CORRIENTES')
        expect(scene2.number).toBe('2A')
        expect(scene2.startsNewPage).toBe(true)
        expect(scene2.scene).toEqual({ length: '3/8', page: '2' })
        expect(byText(doc.paragraphs, 'espejo rajado').notes).toEqual(['¿Conviene mostrar antes el cartel de "Última función"?'])
    })

    it('reads dual dialogue, character extensions and line breaks', () => {
        const dual = doc.paragraphs.filter(p => p.dual)
        expect(dual.map(p => [p.type, p.dual, p.text])).toEqual([
            ['Character', 'left', 'ÍÑIGO'],
            ['Dialogue', 'left', '¡No la abras!'],
            ['Character', 'right', "BEGOÑA (CONT'D)"],
            ['Parenthetical', 'right', '(a la vez)'],
            ['Dialogue', 'right', '¡Ya la abrí!'],
        ])
        expect(doc.paragraphs[6].text).toBe('BEGOÑA (V.O.)')
        expect(characterName(doc.paragraphs[6].text)).toBe('BEGOÑA')
        expect(characterName("begoña (V.O.) (CONT'D)")).toBe('BEGOÑA')
        expect(doc.paragraphs[7].text).toBe('Nadie te pidió que firmaras, viejo cabrón.\nSolo que escuches.')
    })

    it('keeps an explicit alignment only when it differs from the element default', () => {
        expect(doc.paragraphs[0].alignment).toBe('Left') // a left-aligned transition
        expect(byText(doc.paragraphs, 'CORTE A:').alignment).toBeUndefined()
        expect(doc.paragraphs[2].alignment).toBeUndefined()
    })

    it('reads the title page', () => {
        expect(doc.titlePage).toEqual({
            title: 'La Última Función',
            credit: 'Escrito por',
            author: 'Julián Peñalba Güiraldes',
            source: 'Basado en la novela de Ángela Ibáñez',
            draftDate: 'Tercera versión - 14 de marzo de 2026',
            contact: 'Julián Peñalba\njulian@example.com',
        })
    })

    it('tolerates CRLF line endings and a BOM', () => {
        const crlf = '\uFEFF' + FIXTURE.replace(/\n/g, '\r\n')
        const parsed = parseFdx(crlf)
        expect(parsed.paragraphs).toEqual(doc.paragraphs)
        expect(parsed.titlePage).toEqual(doc.titlePage)
    })
})

describe('parseFdx errors', () => {
    const code = (xml: string) => {
        try {
            parseFdx(xml)
        } catch (err) {
            expect(err).toBeInstanceOf(FdxError)
            return (err as FdxError).code
        }
        return 'no error'
    }

    it('reports an empty file', () => {
        expect(code('')).toBe('empty')
        expect(code('  \r\n ')).toBe('empty')
    })
    it('reports malformed XML', () => {
        expect(code(FIXTURE.slice(0, 900))).toBe('malformed')
        expect(code('<FinalDraft><Content><Paragraph Type="Action"><Text>Tom & Jerry</Text></Paragraph></Content></FinalDraft>')).toBe('malformed')
        expect(code('esto no es XML')).toBe('malformed')
    })
    it('reports XML that is not a Final Draft script', () => {
        expect(code('<?xml version="1.0"?><html><body/></html>')).toBe('notFinalDraft')
        expect(code('<FinalDraft DocumentType="Script"><TitlePage/></FinalDraft>')).toBe('noContent')
    })
})

describe('FDX round trip', () => {
    const original = parseFdx(FIXTURE)

    it('model → FDX → model is lossless', () => {
        const xml = generateFdx(original.paragraphs, original.titlePage)
        const again = parseFdx(xml)
        expect(again.paragraphs).toEqual(original.paragraphs)
        expect(again.titlePage).toEqual(original.titlePage)
    })

    it('import → editor HTML → export → import is stable', () => {
        // What the app does: .fdx → HTML document → (edit) → .fdx
        const { html, titlePage } = fdxToHtml(FIXTURE)
        const fromHtml = parseHtmlToScreenplay(html)
        expect(fromHtml).toEqual(original.paragraphs)

        const exported = convertToFdx(html, titlePage)
        const reimported = parseFdx(exported)
        expect(reimported.paragraphs).toEqual(original.paragraphs)
        expect(reimported.titlePage).toEqual(original.titlePage)

        // Second generation is byte-identical to the first
        const html2 = screenplayToHtml(reimported.paragraphs)
        expect(html2).toBe(html)
        expect(convertToFdx(html2, reimported.titlePage)).toBe(exported)
    })

    it('writes a well-formed Final Draft document with its layout blocks', () => {
        const xml = generateFdx(original.paragraphs, original.titlePage)
        const dom = new DOMParser().parseFromString(xml, 'application/xml')
        expect(dom.getElementsByTagName('parsererror').length).toBe(0)
        const root = dom.documentElement
        expect(root.nodeName).toBe('FinalDraft')
        expect(root.getAttribute('DocumentType')).toBe('Script')
        expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"')).toBe(true)

        const settings = Array.from(root.children).filter(c => c.nodeName === 'ElementSettings')
        expect(settings.map(s => s.getAttribute('Type'))).toEqual(SCREENPLAY_ELEMENTS.map(e => e.name))
        const character = settings.find(s => s.getAttribute('Type') === 'Character')!
        expect(character.querySelector('FontSpec')!.getAttribute('Size')).toBe('12')
        expect(character.querySelector('FontSpec')!.getAttribute('Style')).toBe('AllCaps')
        expect(character.querySelector('ParagraphSpec')!.getAttribute('LeftIndent')).toBe('3.50')
        expect(character.querySelector('Behavior')!.getAttribute('ReturnKey')).toBe('Dialogue')
        for (const tag of ['PageLayout', 'HeaderAndFooter', 'TitlePage', 'MoresAndContinueds', 'SmartType']) {
            expect(Array.from(root.children).filter(c => c.nodeName === tag).length).toBe(1)
        }
        // TitlePage is a sibling of the script content, never inside it
        expect(root.querySelector('Content > TitlePage')).toBeNull()

        // One DualDialogue block holding both speakers
        const duals = root.querySelectorAll('Content > Paragraph > DualDialogue')
        expect(duals.length).toBe(1)
        expect(Array.from(duals[0].children).map(c => c.getAttribute('Type'))).toEqual(
            ['Character', 'Dialogue', 'Character', 'Parenthetical', 'Dialogue'])

        // SmartType character list without extensions or duplicates
        expect(Array.from(root.querySelectorAll('SmartType > Characters > Character')).map(c => c.textContent))
            .toEqual(['ÍÑIGO', 'BEGOÑA'])

        // Escaping
        expect(xml).toContain('&amp; una foto de 1987 &lt;sin marco&gt;.')
        expect(xml).toContain('Number="2A" StartsNewPage="Yes" Type="Scene Heading"')
        expect(xml).toContain('<Text Style="Bold+Italic+Underline">«La vida es sueño»</Text>')
        expect(xml).toContain('<Text Color="#CCCC00000000">rojo</Text>')
    })

    it('escapes quotes and line breaks in attributes and strips invalid control characters', () => {
        const xml = generateFdx([
            { type: 'Scene Heading', text: 'INT. BAR "EL GATO" - DÍA', scene: { title: 'Dijo "no" <y> se fue', synopsis: 'Uno & dos' } },
            { type: 'Action', text: 'Texto con \u0001control\u000B y tab\tinterno.' },
        ])
        const parsed = parseFdx(xml)
        expect(parsed.paragraphs[0].scene).toEqual({ title: 'Dijo "no" <y> se fue', synopsis: 'Uno & dos' })
        expect(parsed.paragraphs[1].text).toBe('Texto con control y tab\tinterno.')
    })
})

describe('editor HTML → screenplay', () => {
    it('trusts tagged paragraphs and capitalises on export', () => {
        const html = [
            '<p data-sp="scene-heading" data-sp-number="7">int. cocina de doña inés - día</p>',
            '<p data-sp="action">Suena el teléfono.&nbsp; Nadie atiende.</p>',
            '<p data-sp="character">doña inés (o.s.)</p>',
            '<p data-sp="parenthetical">gritando</p>',
            '<p data-sp="dialogue">¡Ya <em>voy</em>!<br>¡Ya voy!</p>',
            '<div data-page-break="" class="page-break-node"><div class="page-break-end"></div><div class="page-break-gap"></div><div class="page-break-start"></div></div>',
            '<p data-sp="transition">corte a:</p>',
            '<p data-sp="action"></p>',
        ].join('')
        const paragraphs = parseHtmlToScreenplay(html)
        expect(paragraphs).toEqual([
            { type: 'Scene Heading', text: 'INT. COCINA DE DOÑA INÉS - DÍA', number: '7' },
            { type: 'Action', text: 'Suena el teléfono.  Nadie atiende.' },
            { type: 'Character', text: 'DOÑA INÉS (O.S.)' },
            { type: 'Parenthetical', text: '(gritando)' },
            { type: 'Dialogue', text: '¡Ya voy!\n¡Ya voy!', runs: [{ text: '¡Ya ' }, { text: 'voy', italic: true }, { text: '!\n¡Ya voy!' }] },
            { type: 'Transition', text: 'CORTE A:', startsNewPage: true },
        ])
    })

    it('detects elements in untagged prose', () => {
        const html = [
            '<p>INT. CASA DE BRENDA - NOCHE</p>',
            '<p>Brenda entra con <strong>prisa</strong>.</p>',
            '<p>BRENDA</p><p>(susurrando)</p><p>¿Hay alguien?</p>',
            '<p>SERAFÍN (V.O.) Estoy acá.</p>',
            '<p>CORTE A:</p>',
        ].join('')
        const paragraphs = parseHtmlToScreenplay(html)
        expect(paragraphs.map(p => [p.type, p.text])).toEqual([
            ['Scene Heading', 'INT. CASA DE BRENDA - NOCHE'],
            ['Action', 'Brenda entra con prisa.'],
            ['Character', 'BRENDA'],
            ['Parenthetical', '(susurrando)'],
            ['Dialogue', '¿Hay alguien?'],
            ['Character', 'SERAFÍN (V.O.)'],
            ['Dialogue', 'Estoy acá.'],
            ['Transition', 'CORTE A:'],
        ])
        expect(paragraphs[1].runs).toEqual([{ text: 'Brenda entra con ' }, { text: 'prisa', bold: true }, { text: '.' }])
    })

    it('recognises scene headings and transitions as they are typed', () => {
        for (const line of ['INT. CASA - DÍA', 'ext. plaza - noche', 'INT./EXT. AUTO - DÍA', 'int/ext. auto', 'I/E. COCHE', 'EST. CIUDAD', 'INT-EXT. PATIO', 'EXTERIOR PLAZA - DÍA', 'INT CASA']) {
            expect(isSceneHeading(line), line).toBe(true)
        }
        for (const line of ['Interior de la casa, a oscuras.', 'Internet no funciona.', 'Extraña a su madre.', 'Este es el final.', 'Int casa']) {
            expect(isSceneHeading(line), line).toBe(false)
        }
        expect(isTransitionText('CORTE A:')).toBe(true)
        expect(isTransitionText('FUNDIDO A NEGRO.')).toBe(true)
        expect(isTransitionText('DISSOLVE TO:')).toBe(true)
        expect(isTransitionText('Corte a la mañana siguiente.')).toBe(false)
        expect(isTransitionText('MARTA:')).toBe(false)
    })
})
