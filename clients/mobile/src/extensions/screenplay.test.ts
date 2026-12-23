import { describe, it, expect, afterEach } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Screenplay, characterSuggestion } from './screenplay'

let editor: Editor | null = null

function make(content: string, options = {}) {
    const element = document.createElement('div')
    document.body.appendChild(element)
    editor = new Editor({ element, extensions: [StarterKit, Screenplay.configure(options)], content })
    return editor
}

/** Element + text of every paragraph */
function outline(ed: Editor): Array<[string | null, string]> {
    const out: Array<[string | null, string]> = []
    ed.state.doc.forEach(node => out.push([node.attrs.spType, node.textContent]))
    return out
}

function key(ed: Editor, name: string, init: KeyboardEventInit = {}) {
    ed.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }))
}

/** Type like the keyboard does (input rules and appended transactions run) */
function type(ed: Editor, text: string) {
    for (const ch of text) {
        const { from, to } = ed.state.selection
        const handled = ed.view.someProp('handleTextInput', f => f(ed.view, from, to, ch, () => ed.state.tr.insertText(ch, from, to)))
        if (!handled) ed.view.dispatch(ed.state.tr.insertText(ch, from, to))
    }
}

afterEach(() => {
    editor?.destroy()
    editor = null
    document.body.innerHTML = ''
})

describe('Screenplay extension', () => {
    it('keeps the screenplay attributes through the editor', () => {
        const html = '<p data-sp="scene-heading" data-sp-number="3" data-sp-scene-title="Título" data-sp-synopsis="Línea 1&#10;Línea 2">INT. CASA - DÍA</p>'
            + '<p data-sp="character" data-sp-dual="left">ÍÑIGO</p><p data-sp="dialogue" data-sp-dual="left" data-sp-note="¿Revisar?">Hola.</p><p>Texto normal</p>'
        const ed = make(html)
        const out = ed.getHTML()
        expect(out).toContain('<p data-sp="scene-heading" data-sp-number="3" data-sp-scene-title="Título" data-sp-synopsis="Línea 1\nLínea 2">INT. CASA - DÍA</p>')
        expect(out).toContain('<p data-sp="character" data-sp-dual="left">ÍÑIGO</p>')
        expect(out).toContain('data-sp-note="¿Revisar?"')
        expect(out).toContain('<p>Texto normal</p>')
    })

    it('Enter follows the natural order of a scene', () => {
        const ed = make('<p data-sp="scene-heading"></p>')
        ed.commands.focus('end')
        type(ed, 'INT. BAR - NOCHE')
        key(ed, 'Enter')
        type(ed, 'Marta entra.')
        key(ed, 'Enter')
        key(ed, 'Tab') // empty action → character
        type(ed, 'marta')
        key(ed, 'Enter')
        type(ed, '¿Hay alguien?')
        key(ed, 'Enter')
        type(ed, 'Silencio.')
        expect(outline(ed)).toEqual([
            ['scene-heading', 'INT. BAR - NOCHE'],
            ['action', 'Marta entra.'],
            ['character', 'MARTA'],
            ['dialogue', '¿Hay alguien?'],
            ['action', 'Silencio.'],
        ])
    })

    it('Tab cycles an empty line and adds parentheticals', () => {
        const ed = make('<p data-sp="action"></p>')
        ed.commands.focus('end')
        const cycle: Array<string | null> = []
        for (let i = 0; i < 4; i++) {
            key(ed, 'Tab')
            cycle.push(ed.state.doc.firstChild!.attrs.spType)
        }
        expect(cycle).toEqual(['character', 'transition', 'scene-heading', 'action'])
        key(ed, 'Tab', { shiftKey: true })
        expect(ed.state.doc.firstChild!.attrs.spType).toBe('scene-heading')
        key(ed, 'Tab')
        key(ed, 'Tab') // character

        type(ed, 'ANA')
        key(ed, 'Tab') // → parenthetical with the cursor between the brackets
        type(ed, 'en voz baja')
        key(ed, 'Enter') // → dialogue
        type(ed, 'No hagas ruido.')
        key(ed, 'Tab') // dialogue → parenthetical
        type(ed, 'pausa')
        key(ed, 'Tab') // → dialogue
        type(ed, 'Nos van a oír.')
        expect(outline(ed)).toEqual([
            ['character', 'ANA'],
            ['parenthetical', '(en voz baja)'],
            ['dialogue', 'No hagas ruido.'],
            ['parenthetical', '(pausa)'],
            ['dialogue', 'Nos van a oír.'],
        ])
    })

    it('Enter on an empty element goes back to action', () => {
        const ed = make('<p data-sp="character">ANA</p><p data-sp="dialogue"></p>')
        ed.commands.focus('end')
        key(ed, 'Enter')
        expect(outline(ed)).toEqual([['character', 'ANA'], ['action', '']])
    })

    it('detects scene headings and transitions while typing', () => {
        const ed = make('<p data-sp="action"></p>')
        ed.commands.focus('end')
        type(ed, 'ext. plaza de mayo - día')
        // Capitals are written into the text, not only shown
        expect(outline(ed)).toEqual([['scene-heading', 'EXT. PLAZA DE MAYO - DÍA']])
        key(ed, 'Enter')
        type(ed, 'Internet no anda.')
        key(ed, 'Enter')
        type(ed, 'CORTE A:')
        key(ed, 'Enter')
        expect(outline(ed)).toEqual([
            ['scene-heading', 'EXT. PLAZA DE MAYO - DÍA'],
            ['action', 'Internet no anda.'],
            ['transition', 'CORTE A:'],
            ['scene-heading', ''],
        ])
    })

    it('leaves documents without screenplay text alone', () => {
        const ed = make('<p></p>')
        ed.commands.focus('end')
        type(ed, 'INT. no es un guion')
        key(ed, 'Enter')
        expect(ed.getHTML()).not.toContain('data-sp')
    })

    it('completes character names from the script', () => {
        const ed = make('<p data-sp="character">BEGOÑA (V.O.)</p><p data-sp="dialogue">Uno.</p>'
            + '<p data-sp="character">Íñigo</p><p data-sp="dialogue">Dos.</p>'
            + '<p data-sp="character">BERNARDO</p><p data-sp="dialogue">Tres.</p><p data-sp="character"></p>')
        ed.commands.focus('end')
        // Empty cue: the other speaker of the conversation
        expect(characterSuggestion(ed.state)?.rest).toBe('ÍÑIGO')
        type(ed, 'be')
        // Most recent match first
        expect(characterSuggestion(ed.state)?.rest).toBe('RNARDO')
        type(ed, 'g')
        expect(characterSuggestion(ed.state)?.rest).toBe('OÑA')
        expect(ed.view.dom.querySelector('.sp-ghost')?.textContent).toBe('OÑA')
        key(ed, 'Enter')
        const last = outline(ed).slice(-2)
        expect(last).toEqual([['character', 'BEGOÑA'], ['dialogue', '']])
        // Names from other documents of the project
        ed.commands.setScreenplayElement('character')
        type(ed, 'z')
        expect(characterSuggestion(ed.state, ['ZOE'])?.rest).toBe('OE')
    })

    it('sets elements by command, pairs dual dialogue and numbers scenes', () => {
        const ed = make('<p data-sp="scene-heading">INT. A</p><p data-sp="character">ANA</p><p data-sp="dialogue">Sí.</p>'
            + '<p data-sp="character">LUIS</p><p data-sp="dialogue">No.</p><p data-sp="scene-heading">EXT. B</p>')
        ed.commands.setTextSelection(ed.state.doc.content.size - 12)
        expect(ed.commands.toggleDualDialogue()).toBe(true)
        const duals: Array<string | null> = []
        ed.state.doc.forEach(n => duals.push(n.attrs.spDual))
        expect(duals).toEqual([null, 'left', 'left', 'right', 'right', null])
        ed.commands.toggleDualDialogue()
        expect(ed.getHTML()).not.toContain('data-sp-dual')

        ed.commands.toggleSceneNumbers()
        expect(ed.getHTML()).toContain('<p data-sp="scene-heading" data-sp-number="2">EXT. B</p>')
        ed.commands.toggleSceneNumbers()
        expect(ed.getHTML()).not.toContain('data-sp-number')

        key(ed, '5', { metaKey: true, ctrlKey: true })
        ed.commands.setScreenplayElement('parenthetical')
        ed.commands.clearScreenplayFormat()
        expect(ed.getHTML()).not.toContain('data-sp')
        expect(ed.getHTML()).toContain('<p>INT. A</p>')
    })

    it('formats a prose document and writes capitals back when the format is removed', () => {
        const ed = make('<p>int. cocina - día</p><p>Suena el teléfono.</p><p>MARTA</p><p>¿Hola?</p>')
        ed.commands.convertDocumentToScreenplay()
        expect(outline(ed)).toEqual([
            ['scene-heading', 'INT. COCINA - DÍA'],
            ['action', 'Suena el teléfono.'],
            ['character', 'MARTA'],
            ['dialogue', '¿Hola?'],
        ])
        ed.commands.focus('end')
        ed.commands.clearScreenplayFormat()
        expect(ed.getHTML()).toBe('<p>INT. COCINA - DÍA</p><p>Suena el teléfono.</p><p>MARTA</p><p>¿Hola?</p>')
    })

    it('capitalises when the element changes and keeps double spaces', () => {
        const ed = make('<p data-sp="action">ana <em>maría</em></p>')
        ed.commands.focus('end')
        ed.commands.setScreenplayElement('character')
        expect(ed.getHTML()).toBe('<p data-sp="character">ANA <em>MARÍA</em></p>')
        expect(ed.state.selection.from).toBe(ed.state.doc.content.size - 1)
        ed.commands.setScreenplayElement('action')
        type(ed, '.  Fin')
        expect(ed.state.doc.textContent).toBe('ANA MARÍA. \u00a0Fin')
    })

    it('shows the element indicator only in screenplay text', () => {
        const ed = make('<p>Prosa</p>')
        const indicator = () => ed.view.dom.parentElement!.querySelector('.sp-indicator') as HTMLElement
        expect(indicator().hidden).toBe(true)
        ed.commands.toggleScreenplay()
        expect(indicator().hidden).toBe(false)
        expect(indicator().textContent).toContain('Action')
        ed.commands.toggleScreenplay()
        expect(indicator().hidden).toBe(true)
    })

    it('starts an empty document of a script as a scene heading', async () => {
        const ed = make('<p></p>', { shouldAutoStart: () => true })
        ed.view.hasFocus = () => true
        ed.view.dom.dispatchEvent(new FocusEvent('focus'))
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(outline(ed)).toEqual([['scene-heading', '']])
    })
})
