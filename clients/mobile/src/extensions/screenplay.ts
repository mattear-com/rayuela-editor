import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import i18n from 'i18next'
import {
    characterName,
    elementSpec,
    isSceneHeading,
    isTransitionText,
    parseHtmlToScreenplay,
    screenplayToHtml,
} from '../services/fdxService'

/**
 * Screenplay Extension
 *
 * A screenplay paragraph is a normal paragraph carrying data-sp="<element>" (scene-heading,
 * action, character, parenthetical, dialogue, transition, shot…). The layout is pure CSS
 * (components/editor/screenplay.css); this extension adds the writing behaviour:
 *
 *  - Enter moves to the element that naturally follows (Character → Dialogue → Action…)
 *  - Tab / Shift-Tab cycle the element of an empty line and jump Character → Parenthetical →
 *    Dialogue on a written one; Mod-1…7 set an element directly
 *  - "INT. " / "EXT. " at the start of an action line turns it into a scene heading,
 *    "CORTE A:" / "CUT TO:" into a transition
 *  - character names are completed from the script so far (ghost text, Tab/Enter/→ accepts)
 *  - a small element indicator at the bottom of the page, visible only in screenplay text
 *
 * Nothing changes for documents without screenplay paragraphs.
 */

export type ScreenplaySlug =
    | 'scene-heading' | 'action' | 'character' | 'parenthetical' | 'dialogue' | 'transition' | 'shot' | 'general'

export interface ScreenplayOptions {
    /** True when an empty document should start as a screenplay (e.g. a scene of a script project) */
    shouldAutoStart?: () => boolean
    /** Character names known outside the current document (other scenes of the project) */
    extraCharacters?: () => string[]
}

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        screenplay: {
            /** Set the screenplay element of the selected paragraphs (null = plain text) */
            setScreenplayElement: (slug: ScreenplaySlug | null) => ReturnType
            /** Plain paragraph ↔ screenplay action */
            toggleScreenplay: () => ReturnType
            /** Detect the element of every paragraph of the document (Fountain-style heuristic) */
            convertDocumentToScreenplay: () => ReturnType
            /** Back to plain paragraphs (capitals are written into the text) */
            clearScreenplayFormat: () => ReturnType
            /** Put the current speech side by side with the previous one (or undo it) */
            toggleDualDialogue: () => ReturnType
            /** Number the scene headings 1…n (or remove the numbers when there are any) */
            toggleSceneNumbers: () => ReturnType
        }
    }
}

/** Paragraph attribute → HTML attribute */
const SP_ATTRS: Record<string, { html: string; keepOnSplit: boolean }> = {
    spType: { html: 'data-sp', keepOnSplit: true },
    spName: { html: 'data-sp-name', keepOnSplit: true },
    spDual: { html: 'data-sp-dual', keepOnSplit: true },
    spNumber: { html: 'data-sp-number', keepOnSplit: false },
    spSceneTitle: { html: 'data-sp-scene-title', keepOnSplit: false },
    spSynopsis: { html: 'data-sp-synopsis', keepOnSplit: false },
    spLength: { html: 'data-sp-length', keepOnSplit: false },
    spPage: { html: 'data-sp-page', keepOnSplit: false },
    spColor: { html: 'data-sp-color', keepOnSplit: false },
    spNote: { html: 'data-sp-note', keepOnSplit: false },
}
const SCENE_ONLY_ATTRS = ['spNumber', 'spSceneTitle', 'spSynopsis', 'spLength', 'spPage', 'spColor']
const CLEARED_ATTRS = Object.fromEntries(Object.keys(SP_ATTRS).map(k => [k, null]))

/** Elements offered in the indicator, in Final Draft's shortcut order (Mod-1…7) */
export const SCREENPLAY_MENU: ScreenplaySlug[] = [
    'scene-heading', 'action', 'character', 'parenthetical', 'dialogue', 'transition', 'shot',
]

/** Element created by Enter at the end of a line */
const NEXT_ON_ENTER: Record<string, ScreenplaySlug> = {
    'scene-heading': 'action',
    action: 'action',
    character: 'dialogue',
    parenthetical: 'dialogue',
    dialogue: 'action',
    transition: 'scene-heading',
    shot: 'action',
    general: 'general',
}

/** Tab on an empty line */
const TAB_CYCLE: Record<string, ScreenplaySlug> = {
    action: 'character',
    character: 'transition',
    transition: 'scene-heading',
    'scene-heading': 'action',
    dialogue: 'parenthetical',
    parenthetical: 'dialogue',
    shot: 'action',
    general: 'action',
}
const SHIFT_TAB_CYCLE: Record<string, ScreenplaySlug> = {
    action: 'scene-heading',
    'scene-heading': 'transition',
    transition: 'character',
    character: 'action',
    dialogue: 'character',
    parenthetical: 'dialogue',
    shot: 'action',
    general: 'action',
}

const SPEECH = new Set(['character', 'parenthetical', 'dialogue'])

export const screenplayPluginKey = new PluginKey<{ hasScreenplay: boolean }>('screenplay')

function tr(key: string, fallback: string): string {
    if (!i18n.isInitialized) return fallback
    const value = i18n.t(key, { defaultValue: fallback })
    return typeof value === 'string' && value ? value : fallback
}

const ELEMENT_FALLBACK: Record<string, string> = {
    'scene-heading': 'Scene Heading',
    action: 'Action',
    character: 'Character',
    parenthetical: 'Parenthetical',
    dialogue: 'Dialogue',
    transition: 'Transition',
    shot: 'Shot',
    general: 'General',
}

function elementLabel(slug: string | null): string {
    if (!slug) return tr('screenplay.elements.text', 'Text')
    const fallback = ELEMENT_FALLBACK[slug] || elementSpec(slug)?.name || slug
    return tr(`screenplay.elements.${slug}`, fallback)
}

// ------------------------------------------------------------
// State helpers
// ------------------------------------------------------------

interface ParaCtx {
    node: PMNode
    /** Position right before the paragraph */
    pos: number
    /** Cursor offset inside the paragraph */
    offset: number
    empty: boolean
    type: string | null
}

/** The paragraph holding the whole selection, if any */
function paraCtx(state: EditorState): ParaCtx | null {
    const { $from, $to, empty } = state.selection
    if (!$from.sameParent($to)) return null
    const node = $from.parent
    if (node.type.name !== 'paragraph') return null
    return { node, pos: $from.before(), offset: $from.parentOffset, empty, type: node.attrs.spType || null }
}

/** True when the cursor is inside a screenplay paragraph (Tab/Enter belong to this extension) */
export function isScreenplaySelection(state: EditorState): boolean {
    return !!paraCtx(state)?.type
}

function docHasScreenplay(doc: PMNode): boolean {
    for (let i = 0; i < doc.childCount; i++) {
        if (doc.child(i).attrs.spType) return true
    }
    return false
}

function isBlankText(type: string | null, text: string): boolean {
    const trimmed = text.trim()
    return trimmed === '' || (type === 'parenthetical' && trimmed === '()')
}

/** Attributes for a paragraph changing to `slug`: scene data only lives on scene headings */
function attrsFor(node: PMNode, slug: string | null): Record<string, unknown> {
    if (!slug) return { ...node.attrs, ...CLEARED_ATTRS }
    const attrs: Record<string, unknown> = { ...node.attrs, spType: slug, spName: null }
    if (slug !== 'scene-heading') for (const key of SCENE_ONLY_ATTRS) attrs[key] = null
    if (!SPEECH.has(slug)) attrs.spDual = null
    return attrs
}

/** Change the element of the cursor's paragraph, keeping the brackets of a parenthetical in step */
function changeElement(state: EditorState, ctx: ParaCtx, slug: ScreenplaySlug): Transaction {
    const transaction = state.tr.setNodeMarkup(ctx.pos, undefined, attrsFor(ctx.node, slug))
    const text = ctx.node.textContent
    const start = ctx.pos + 1
    if (slug === 'parenthetical' && text.trim() === '') {
        transaction.insertText('()', start, start + ctx.node.content.size)
        transaction.setSelection(TextSelection.create(transaction.doc, start + 1))
    } else if (ctx.type === 'parenthetical' && slug !== 'parenthetical' && text.trim() === '()') {
        transaction.delete(start, start + ctx.node.content.size)
    }
    return transaction
}

/** New paragraph of element `slug` right after the current one, cursor inside */
function insertAfter(state: EditorState, ctx: ParaCtx, slug: ScreenplaySlug): Transaction {
    const after = ctx.pos + ctx.node.nodeSize
    const text = slug === 'parenthetical' ? '()' : ''
    const para = state.schema.nodes.paragraph.create(
        { spType: slug, spDual: SPEECH.has(slug) ? ctx.node.attrs.spDual || null : null },
        text ? state.schema.text(text) : null,
    )
    const transaction = state.tr.insert(after, para)
    transaction.setSelection(TextSelection.create(transaction.doc, after + 1 + (text ? 1 : 0)))
    return transaction.scrollIntoView()
}

/**
 * The editor's HTML parser collapses runs of spaces when a document is reopened, so the
 * second space of "end.  Start" is stored as a no-break space (exported as a plain space).
 */
function keepDoubleSpaces(text: string): string {
    return text.includes('  ') ? text.replace(/ {2}/g, ' \u00a0') : text
}

/**
 * Rewrite the text of a paragraph in place (marks kept). Returns true if anything changed.
 * `upper` writes the capitals of a scene heading / character / transition into the text
 * itself, so every export (PDF, Word, RTF, search…) sees what the page shows.
 */
function normalizeParagraph(transaction: Transaction, pos: number, node: PMNode, upper: boolean): boolean {
    let changed = false
    let offset = pos + 1 + node.content.size
    // Back to front so earlier positions stay valid
    for (let i = node.childCount - 1; i >= 0; i--) {
        const child = node.child(i)
        offset -= child.nodeSize
        if (!child.isText || !child.text) continue
        const text = keepDoubleSpaces(upper ? child.text.toUpperCase() : child.text)
        if (text !== child.text) {
            transaction.replaceWith(offset, offset + child.nodeSize, node.type.schema.text(text, child.marks))
            changed = true
        }
    }
    return changed
}

/** Capitals and double spaces of the cursor's screenplay paragraph (the cursor stays put) */
function normalizeAtCursor(state: EditorState, transaction: Transaction, type: string | null): boolean {
    if (!type) return false
    const { anchor, head } = state.selection
    const $anchor = state.doc.resolve(anchor)
    const node = $anchor.parent
    if (node.type.name !== 'paragraph') return false
    const sizeBefore = transaction.doc.content.size
    if (!normalizeParagraph(transaction, $anchor.before(), node, !!elementSpec(type)?.upper)) return false
    // Same length (ß → SS is the rare exception): keep the selection exactly where it was
    if (transaction.doc.content.size === sizeBefore) {
        transaction.setSelection(TextSelection.create(transaction.doc, anchor, head))
    }
    return true
}

// ------------------------------------------------------------
// Character autocomplete
// ------------------------------------------------------------

const cueCache = new WeakMap<PMNode, Array<{ pos: number; name: string }>>()

/** Character cues of the document in reading order */
function characterCues(doc: PMNode): Array<{ pos: number; name: string }> {
    const cached = cueCache.get(doc)
    if (cached) return cached
    const cues: Array<{ pos: number; name: string }> = []
    doc.descendants((node, pos) => {
        if (node.type.name === 'paragraph') {
            if (node.attrs.spType === 'character') {
                const name = characterName(node.textContent)
                if (name) cues.push({ pos, name })
            }
            return false
        }
        return true
    })
    cueCache.set(doc, cues)
    return cues
}

/**
 * Completion for the character cue being typed.
 * Empty cue → the other speaker of the conversation (A, B, A… alternation).
 * Otherwise the name starting with what was typed: most recent first, then most used.
 */
export function characterSuggestion(state: EditorState, extra: string[] = []): { pos: number; rest: string } | null {
    const ctx = paraCtx(state)
    if (!ctx || ctx.type !== 'character' || !ctx.empty) return null
    if (ctx.offset !== ctx.node.content.size) return null
    const typed = ctx.node.textContent
    if (typed.includes('(')) return null // writing an extension: (V.O.)

    const cues = characterCues(state.doc).filter(c => c.pos !== ctx.pos)
    const before = cues.filter(c => c.pos < ctx.pos).map(c => c.name)
    const cursor = ctx.pos + 1 + ctx.offset
    const prefix = typed.toUpperCase().replace(/^\s+/, '')

    if (!prefix) {
        const last = before[before.length - 1]
        for (let i = before.length - 2; i >= 0; i--) {
            if (before[i] !== last) return { pos: cursor, rest: before[i] }
        }
        return null
    }

    const counts = new Map<string, number>()
    for (const cue of cues) counts.set(cue.name, (counts.get(cue.name) || 0) + 1)
    for (const name of extra) if (!counts.has(name)) counts.set(name, 0)

    let best: string | null = null
    let bestRecency = -1
    let bestCount = -1
    for (const [name, count] of counts) {
        if (!name.startsWith(prefix) || name.length <= prefix.length) continue
        const recency = before.lastIndexOf(name)
        if (recency > bestRecency || (recency === bestRecency && count > bestCount)
            || (recency === bestRecency && count === bestCount && best !== null && name < best)) {
            best = name
            bestRecency = recency
            bestCount = count
        }
    }
    if (!best) return null
    return { pos: cursor, rest: best.slice(prefix.length) }
}

// ------------------------------------------------------------
// Keys
// ------------------------------------------------------------

function handleEnter(editor: Editor, options: ScreenplayOptions): boolean {
    const { state, view } = editor
    const ctx = paraCtx(state)
    if (!ctx || !ctx.type || !ctx.empty) return false

    const text = ctx.node.textContent
    const size = ctx.node.content.size

    // Accept the suggested character and go on to the dialogue
    const ghost = characterSuggestion(state, options.extraCharacters?.())
    if (ghost) {
        const accepted = state.tr.insertText(ghost.rest, ghost.pos)
        const node = accepted.doc.nodeAt(ctx.pos)!
        const after = ctx.pos + node.nodeSize
        accepted.insert(after, state.schema.nodes.paragraph.create({ spType: 'dialogue', spDual: node.attrs.spDual || null }))
        accepted.setSelection(TextSelection.create(accepted.doc, after + 1))
        view.dispatch(accepted.scrollIntoView())
        return true
    }

    // Enter on an empty line leaves the element: back to action
    if (isBlankText(ctx.type, text)) {
        if (ctx.type === 'action' || ctx.type === 'general') return false
        view.dispatch(changeElement(state, ctx, 'action'))
        return true
    }

    // A parenthetical is "at its end" just before the closing bracket
    const atEnd = ctx.offset === size
        || (ctx.type === 'parenthetical' && ctx.offset === size - 1 && text.endsWith(')'))
    if (!atEnd) return false // split in place; both halves keep the element

    let current = ctx.type
    const transaction = state.tr
    if (current === 'action' && isTransitionText(text)) {
        // "CORTE A:" typed as action is a transition
        transaction.setNodeMarkup(ctx.pos, undefined, attrsFor(ctx.node, 'transition'))
        current = 'transition'
    }
    const next = NEXT_ON_ENTER[current] || 'action'
    const after = ctx.pos + ctx.node.nodeSize
    transaction.insert(after, state.schema.nodes.paragraph.create({
        spType: next,
        spDual: SPEECH.has(next) ? ctx.node.attrs.spDual || null : null,
    }))
    transaction.setSelection(TextSelection.create(transaction.doc, after + 1))
    view.dispatch(transaction.scrollIntoView())
    return true
}

function handleTab(editor: Editor, options: ScreenplayOptions, shift: boolean): boolean {
    const { state, view } = editor
    const ctx = paraCtx(state)
    if (!ctx || !ctx.type) return false
    if (!ctx.empty) return true // never tab out of / into a selection

    const text = ctx.node.textContent
    const size = ctx.node.content.size

    if (isBlankText(ctx.type, text)) {
        const next = (shift ? SHIFT_TAB_CYCLE : TAB_CYCLE)[ctx.type] || 'action'
        view.dispatch(changeElement(state, ctx, next))
        return true
    }
    if (shift) return true

    if (ctx.type === 'character') {
        const ghost = characterSuggestion(state, options.extraCharacters?.())
        if (ghost) {
            view.dispatch(state.tr.insertText(ghost.rest, ghost.pos))
            return true
        }
    }

    const after = ctx.pos + ctx.node.nodeSize
    const nextNode = after < state.doc.content.size ? state.doc.nodeAt(after) : null
    const moveInto = (inside: number) => {
        view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, after + 1 + inside)).scrollIntoView())
    }

    switch (ctx.type) {
        case 'character':
        case 'dialogue':
            // Tab adds (or enters) the parenthetical
            if (ctx.type === 'character' && nextNode?.attrs.spType === 'parenthetical') {
                moveInto(Math.max(0, nextNode.content.size - 1))
            } else if (ctx.type === 'character' || ctx.offset === size) {
                view.dispatch(insertAfter(state, ctx, 'parenthetical'))
            }
            return true
        case 'parenthetical':
            if (nextNode?.attrs.spType === 'dialogue') moveInto(nextNode.content.size)
            else view.dispatch(insertAfter(state, ctx, 'dialogue'))
            return true
        case 'action':
            if (ctx.offset === size) view.dispatch(insertAfter(state, ctx, 'character'))
            return true
        case 'scene-heading':
            // INT. PLACE␣-␣TIME
            if (ctx.offset === size && !/\s[-–—]\s*$/.test(text)) {
                view.dispatch(state.tr.insertText(text.endsWith(' ') ? '- ' : ' - '))
            }
            return true
        default:
            return true
    }
}

function setElementAtCursor(editor: Editor, slug: ScreenplaySlug): boolean {
    const state = editor.state
    if (!isScreenplaySelection(state) && !screenplayPluginKey.getState(state)?.hasScreenplay) return false
    return editor.commands.setScreenplayElement(slug)
}

// ------------------------------------------------------------
// Indicator (plain DOM: lives next to the page, outside the document)
// ------------------------------------------------------------

class ElementIndicator {
    private root: HTMLDivElement
    private label: HTMLSpanElement
    private menu: HTMLDivElement
    private open = false
    private lastKey = ''
    private readonly onDocMouseDown = (event: MouseEvent) => {
        if (this.open && !this.root.contains(event.target as Node)) this.setOpen(false)
    }
    private readonly onDocKeyDown = (event: KeyboardEvent) => {
        if (this.open && event.key === 'Escape') this.setOpen(false)
    }

    constructor(private editor: Editor, private view: EditorView) {
        this.root = document.createElement('div')
        this.root.className = 'sp-indicator'
        this.root.contentEditable = 'false'
        this.root.hidden = true

        const pill = document.createElement('button')
        pill.type = 'button'
        pill.className = 'sp-indicator-pill'
        this.label = document.createElement('span')
        pill.append(this.label)
        const chevron = document.createElement('span')
        chevron.className = 'sp-indicator-chevron'
        chevron.setAttribute('aria-hidden', 'true')
        pill.append(chevron)
        // Keep the text cursor where it is
        pill.addEventListener('mousedown', event => event.preventDefault())
        pill.addEventListener('click', () => this.setOpen(!this.open))

        this.menu = document.createElement('div')
        this.menu.className = 'sp-indicator-menu'
        this.menu.hidden = true
        this.menu.addEventListener('mousedown', event => event.preventDefault())

        this.root.append(this.menu, pill)
        this.attach()
        document.addEventListener('mousedown', this.onDocMouseDown)
        document.addEventListener('keydown', this.onDocKeyDown)
        this.update(view)
    }

    private attach() {
        const parent = this.view.dom.parentElement
        if (parent && this.root.parentElement !== parent) parent.appendChild(this.root)
    }

    private setOpen(open: boolean) {
        this.open = open
        if (open) this.renderMenu()
        this.menu.hidden = !open
        this.root.classList.toggle('is-open', open)
    }

    private item(text: string, hint: string, active: boolean, run: () => void): HTMLButtonElement {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'sp-indicator-item' + (active ? ' is-active' : '')
        const name = document.createElement('span')
        name.textContent = text
        button.append(name)
        if (hint) {
            const kbd = document.createElement('span')
            kbd.className = 'sp-indicator-hint'
            kbd.textContent = hint
            button.append(kbd)
        }
        button.addEventListener('click', () => {
            this.setOpen(false)
            run()
            this.view.focus()
        })
        return button
    }

    private renderMenu() {
        const state = this.view.state
        const ctx = paraCtx(state)
        const mod = /Mac|iPhone|iPad/i.test(navigator.platform || '') ? '⌘' : 'Ctrl+'
        this.menu.replaceChildren()

        SCREENPLAY_MENU.forEach((slug, i) => {
            this.menu.append(this.item(elementLabel(slug), `${mod}${i + 1}`, ctx?.type === slug,
                () => this.editor.commands.setScreenplayElement(slug)))
        })

        const divider = () => {
            const hr = document.createElement('div')
            hr.className = 'sp-indicator-divider'
            this.menu.append(hr)
        }
        divider()
        if (ctx?.type && SPEECH.has(ctx.type)) {
            this.menu.append(this.item(tr('screenplay.menu.dual', 'Dual dialogue'), '', !!ctx.node.attrs.spDual,
                () => this.editor.commands.toggleDualDialogue()))
        }
        let numbered = false
        state.doc.forEach(node => { if (node.attrs.spNumber) numbered = true })
        this.menu.append(this.item(
            numbered ? tr('screenplay.menu.removeNumbers', 'Remove scene numbers') : tr('screenplay.menu.numberScenes', 'Number scenes'),
            '', false, () => this.editor.commands.toggleSceneNumbers()))
        divider()
        this.menu.append(this.item(tr('screenplay.menu.detect', 'Format whole document'), '', false,
            () => this.editor.commands.convertDocumentToScreenplay()))
        this.menu.append(this.item(tr('screenplay.menu.clear', 'Remove screenplay format'), '', false,
            () => this.editor.commands.clearScreenplayFormat()))
    }

    update(view: EditorView) {
        this.view = view
        this.attach()
        const state = view.state
        const ctx = paraCtx(state)
        const visible = view.editable && (!!ctx?.type || !!screenplayPluginKey.getState(state)?.hasScreenplay)
        const type = ctx?.type || null
        const key = `${visible}|${type}|${i18n.language || ''}`
        if (key === this.lastKey) return
        this.lastKey = key
        this.root.hidden = !visible
        if (!visible) {
            if (this.open) this.setOpen(false)
            return
        }
        this.label.textContent = elementLabel(type)
        this.root.title = tr('screenplay.indicatorTitle', 'Screenplay element (Tab / Enter to change)')
        if (this.open) this.renderMenu()
    }

    destroy() {
        document.removeEventListener('mousedown', this.onDocMouseDown)
        document.removeEventListener('keydown', this.onDocKeyDown)
        this.root.remove()
    }
}

// ------------------------------------------------------------
// Extension
// ------------------------------------------------------------

const HINT_FALLBACK: Record<string, string> = {
    'scene-heading': 'INT. LOCATION - DAY',
    character: 'CHARACTER',
    dialogue: 'Dialogue',
    transition: 'CUT TO:',
    action: 'Action',
}

export const Screenplay = Extension.create<ScreenplayOptions>({
    name: 'screenplay',

    // Before the default Enter/Tab handling of paragraphs and lists
    priority: 1000,

    addOptions() {
        return {
            shouldAutoStart: undefined,
            extraCharacters: undefined,
        }
    },

    addGlobalAttributes() {
        const attributes: Record<string, object> = {}
        for (const [name, spec] of Object.entries(SP_ATTRS)) {
            attributes[name] = {
                default: null,
                keepOnSplit: spec.keepOnSplit,
                parseHTML: (element: HTMLElement) => element.getAttribute(spec.html) || null,
                renderHTML: (attrs: Record<string, unknown>) => {
                    const value = attrs[name]
                    if (!value) return {}
                    // A note shows as the native tooltip of its paragraph
                    if (name === 'spNote') return { [spec.html]: value, title: value }
                    return { [spec.html]: value }
                },
            }
        }
        return [{ types: ['paragraph'], attributes }]
    },

    addCommands() {
        return {
            setScreenplayElement: slug => ({ state, tr: transaction, dispatch }) => {
                const { from, to } = state.selection
                const targets: Array<{ node: PMNode; pos: number }> = []
                state.doc.nodesBetween(from, to, (node, pos) => {
                    if (node.type.name === 'paragraph') {
                        targets.push({ node, pos })
                        return false
                    }
                    return true
                })
                if (targets.length === 0) return false
                if (!dispatch) return true

                const ctx = paraCtx(state)
                if (ctx && slug && targets.length === 1) {
                    // Same steps as Tab: keeps the "()" of a parenthetical in step
                    const single = changeElement(state, ctx, slug)
                    single.steps.forEach(step => transaction.step(step))
                    if (single.selectionSet) {
                        transaction.setSelection(TextSelection.create(transaction.doc, single.selection.from))
                    }
                    return true
                }
                for (const { node, pos } of targets) {
                    transaction.setNodeMarkup(pos, undefined, attrsFor(node, slug))
                }
                return true
            },

            toggleScreenplay: () => ({ state, commands }) => {
                return commands.setScreenplayElement(isScreenplaySelection(state) ? null : 'action')
            },

            convertDocumentToScreenplay: () => ({ editor, commands }) => {
                const paragraphs = parseHtmlToScreenplay(editor.getHTML())
                if (paragraphs.length === 0) return commands.setScreenplayElement('scene-heading')
                return commands.setContent(screenplayToHtml(paragraphs), { emitUpdate: true })
            },

            clearScreenplayFormat: () => ({ state, tr: transaction, dispatch }) => {
                if (!dispatch) return true
                const targets: Array<{ node: PMNode; pos: number }> = []
                state.doc.descendants((node, pos) => {
                    if (node.type.name === 'paragraph') {
                        if (node.attrs.spType) targets.push({ node, pos })
                        return false
                    }
                    return true
                })
                // Back to front so earlier positions stay valid while text is rewritten
                for (const { node, pos } of targets.reverse()) {
                    if (elementSpec(node.attrs.spType)?.upper) {
                        // Capitals that were only on screen (older text) are written into the text
                        normalizeParagraph(transaction, pos, node, true)
                    }
                    transaction.setNodeMarkup(pos, undefined, attrsFor(node, null))
                }
                transaction.setMeta(screenplayPluginKey, { declined: true })
                return true
            },

            toggleDualDialogue: () => ({ state, tr: transaction, dispatch }) => {
                const ctx = paraCtx(state)
                if (!ctx?.type || !SPEECH.has(ctx.type)) return false
                const $pos = state.doc.resolve(ctx.pos)
                const parent = $pos.parent
                const index = $pos.index()
                const typeAt = (i: number) => (i >= 0 && i < parent.childCount ? parent.child(i).attrs.spType : null)

                // Current speech: its character cue … last dialogue/parenthetical
                let start = index
                while (start > 0 && typeAt(start) !== 'character' && SPEECH.has(typeAt(start - 1))) start--
                if (typeAt(start) !== 'character') return false
                let end = start
                while (typeAt(end + 1) === 'dialogue' || typeAt(end + 1) === 'parenthetical') end++

                const currentSide = parent.child(start).attrs.spDual as string | null
                let leftStart: number
                let rightStart: number
                let rightEnd: number
                if (currentSide === 'left') {
                    leftStart = start
                    rightStart = end + 1
                    rightEnd = rightStart
                    while (typeAt(rightEnd + 1) === 'dialogue' || typeAt(rightEnd + 1) === 'parenthetical') rightEnd++
                    if (typeAt(rightStart) !== 'character') rightEnd = end
                } else {
                    // Pair with the speech right before this one
                    rightStart = start
                    rightEnd = end
                    leftStart = start - 1
                    while (leftStart > 0 && typeAt(leftStart) !== 'character' && SPEECH.has(typeAt(leftStart - 1))) leftStart--
                    if (leftStart < 0 || typeAt(leftStart) !== 'character') return false
                }
                if (!dispatch) return true

                const turnOff = !!currentSide
                let pos = $pos.start()
                for (let i = 0; i < parent.childCount; i++) {
                    const node = parent.child(i)
                    if (i >= leftStart && i <= rightEnd) {
                        const side = turnOff ? null : i < rightStart ? 'left' : 'right'
                        transaction.setNodeMarkup(pos, undefined, { ...node.attrs, spDual: side })
                    }
                    pos += node.nodeSize
                }
                return true
            },

            toggleSceneNumbers: () => ({ state, tr: transaction, dispatch }) => {
                const scenes: Array<{ node: PMNode; pos: number }> = []
                state.doc.descendants((node, pos) => {
                    if (node.type.name === 'paragraph') {
                        if (node.attrs.spType === 'scene-heading') scenes.push({ node, pos })
                        return false
                    }
                    return true
                })
                if (scenes.length === 0) return false
                if (!dispatch) return true
                const remove = scenes.some(s => s.node.attrs.spNumber)
                scenes.forEach(({ node, pos }, i) => {
                    transaction.setNodeMarkup(pos, undefined, { ...node.attrs, spNumber: remove ? null : String(i + 1) })
                })
                return true
            },
        }
    },

    addKeyboardShortcuts() {
        const shortcuts: Record<string, () => boolean> = {
            Enter: () => handleEnter(this.editor, this.options),
            Tab: () => handleTab(this.editor, this.options, false),
            'Shift-Tab': () => handleTab(this.editor, this.options, true),
            ArrowRight: () => {
                const ghost = characterSuggestion(this.editor.state, this.options.extraCharacters?.())
                if (!ghost) return false
                this.editor.view.dispatch(this.editor.state.tr.insertText(ghost.rest, ghost.pos))
                return true
            },
        }
        SCREENPLAY_MENU.forEach((slug, i) => {
            shortcuts[`Mod-${i + 1}`] = () => setElementAtCursor(this.editor, slug)
        })
        return shortcuts
    },

    addProseMirrorPlugins() {
        const editor = this.editor
        const options = this.options
        /** Documents where the writer removed the format: do not auto-start them again */
        let declined = false
        let lastDoc: PMNode | null = null
        let lastFocus = false
        let currentView: EditorView | null = null

        const autoStart = (view: EditorView) => {
            if (editor.isDestroyed || declined || !view.editable || !view.hasFocus()) return
            const doc = view.state.doc
            if (doc.childCount !== 1) return
            const first = doc.firstChild!
            if (first.type.name !== 'paragraph' || first.content.size > 0 || first.attrs.spType) return
            let start = false
            try {
                start = !!options.shouldAutoStart?.()
            } catch {
                start = false
            }
            if (!start) return
            view.dispatch(view.state.tr
                .setNodeMarkup(0, undefined, { ...first.attrs, spType: 'scene-heading' })
                .setMeta('addToHistory', false))
        }
        /** An empty, focused document of a script starts as a scene heading (checked once per doc state) */
        const maybeAutoStart = (view: EditorView) => {
            if (!options.shouldAutoStart || declined) return
            const doc = view.state.doc
            if (doc === lastDoc && lastFocus === view.hasFocus()) return
            lastDoc = doc
            lastFocus = view.hasFocus()
            if (doc.childCount !== 1 || doc.firstChild!.content.size > 0 || doc.firstChild!.attrs.spType) return
            // Never dispatch from inside a view update
            setTimeout(() => autoStart(view), 0)
        }

        return [
            new Plugin({
                key: screenplayPluginKey,

                state: {
                    init: (_config, state) => {
                        // A fresh state is a newly opened document
                        declined = false
                        return { hasScreenplay: docHasScreenplay(state.doc) }
                    },
                    apply: (transaction, value) => {
                        if (transaction.getMeta(screenplayPluginKey)?.declined) declined = true
                        if (!transaction.docChanged) return value
                        const hasScreenplay = docHasScreenplay(transaction.doc)
                        return hasScreenplay === value.hasScreenplay ? value : { hasScreenplay }
                    },
                },

                appendTransaction: (transactions, oldState, newState) => {
                    if (!transactions.some(t => t.docChanged)) return null
                    // Undo must be able to take a detection back
                    if (transactions.some(t => t.getMeta('history$') || t.getMeta('preventUpdate'))) return null

                    const hadScreenplay = !!screenplayPluginKey.getState(oldState)?.hasScreenplay
                    const doc = newState.doc

                    // Select all + delete in a screenplay leaves a screenplay line, not plain text
                    if (hadScreenplay && doc.childCount === 1 && doc.firstChild!.type.name === 'paragraph'
                        && doc.firstChild!.content.size === 0 && !doc.firstChild!.attrs.spType) {
                        return newState.tr.setNodeMarkup(0, undefined, { ...doc.firstChild!.attrs, spType: 'action' })
                    }

                    const ctx = paraCtx(newState)
                    if (!ctx) return null
                    const transaction = newState.tr
                    let type = ctx.type
                    let changed = false

                    // "INT. " at the start of an action line → scene heading. Waits for the space
                    // so "Int." at the start of a sentence can still be typed.
                    const typingAtEnd = ctx.empty && ctx.offset === ctx.node.content.size
                    const inContext = type === 'action' || (!type && hadScreenplay && newState.selection.$from.depth === 1)
                    if (typingAtEnd && inContext) {
                        const text = ctx.node.textContent
                        if (/^\S+\s/.test(text) && isSceneHeading(text)) {
                            transaction.setNodeMarkup(ctx.pos, undefined, attrsFor(ctx.node, 'scene-heading'))
                            type = 'scene-heading'
                            changed = true
                        }
                    }

                    // Capitals are typed for the writer (not while an accent is being composed)
                    if (type && !currentView?.composing && normalizeAtCursor(newState, transaction, type)) changed = true

                    return changed ? transaction : null
                },

                props: {
                    decorations: state => {
                        const ctx = paraCtx(state)
                        if (!ctx?.type) return null
                        const decorations: Decoration[] = []
                        const ghost = characterSuggestion(state, options.extraCharacters?.())
                        if (ghost) {
                            decorations.push(Decoration.widget(ghost.pos, () => {
                                const span = document.createElement('span')
                                span.className = 'sp-ghost'
                                span.textContent = ghost.rest
                                return span
                            }, { side: 1, key: `sp-ghost-${ghost.rest}`, ignoreSelection: true }))
                        } else if (ctx.node.content.size === 0 && HINT_FALLBACK[ctx.type]
                            && (ctx.type !== 'action' || state.doc.childCount === 1)) {
                            decorations.push(Decoration.node(ctx.pos, ctx.pos + ctx.node.nodeSize, {
                                'data-sp-hint': tr(`screenplay.hints.${ctx.type}`, HINT_FALLBACK[ctx.type]),
                            }))
                        }
                        return decorations.length ? DecorationSet.create(state.doc, decorations) : null
                    },
                    handleDOMEvents: {
                        compositionend: view => {
                            // The accent is in: capitalise what was skipped during composition
                            setTimeout(() => {
                                if (editor.isDestroyed || view.composing) return
                                const ctx = paraCtx(view.state)
                                if (!ctx?.type) return
                                const transaction = view.state.tr
                                if (normalizeAtCursor(view.state, transaction, ctx.type)) view.dispatch(transaction)
                            }, 0)
                            return false
                        },
                        focus: view => {
                            // After the focus state settles
                            setTimeout(() => maybeAutoStart(view), 0)
                            return false
                        },
                    },
                },

                view: view => {
                    currentView = view
                    const indicator = new ElementIndicator(editor, view)
                    return {
                        update: updatedView => {
                            currentView = updatedView
                            indicator.update(updatedView)
                            maybeAutoStart(updatedView)
                        },
                        destroy: () => indicator.destroy(),
                    }
                },
            }),
        ]
    },
})
