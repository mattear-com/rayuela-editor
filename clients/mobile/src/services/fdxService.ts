import { debugLog } from '../utils/debug'
import { isTauri } from '../utils/platform'
/**
 * FDX (Final Draft) service
 *
 * - parseFdx:               .fdx XML  → screenplay model
 * - generateFdx:            screenplay model → .fdx XML (with the header blocks Final Draft expects)
 * - screenplayToHtml:       screenplay model → editor HTML (paragraphs tagged with data-sp)
 * - parseHtmlToScreenplay:  editor HTML → screenplay model. Paragraphs tagged with data-sp are
 *                           taken literally; untagged prose goes through the Fountain-style
 *                           heuristic (state machine on the previous element).
 *
 * FEATURE TOGGLE: Set FDX_ENABLED to false to disable
 */

// Feature toggle - set to false to disable FDX functionality
export const FDX_ENABLED = true

// ============================================================
// Model
// ============================================================

/** The element types of Final Draft's stock screenplay template (+ the usual TV ones) */
export type StandardScreenplayElement =
    | 'Scene Heading'
    | 'Action'
    | 'Character'
    | 'Dialogue'
    | 'Parenthetical'
    | 'Transition'
    | 'Shot'
    | 'General'
    | 'Cast List'
    | 'New Act'
    | 'End of Act'
    | 'Show/Ep. Title'
    | 'Lyrics'

/** Any other Type found in a file is kept verbatim so it survives a round trip */
export type ScreenplayElement = StandardScreenplayElement | (string & {})

export interface ScreenplayRun {
    text: string
    bold?: boolean
    italic?: boolean
    underline?: boolean
    strike?: boolean
    /** #rrggbb, lowercase. Black is the default and is never stored */
    color?: string
}

export interface SceneProperties {
    title?: string
    synopsis?: string
    length?: string
    page?: string
    color?: string
}

export type ScreenplayAlignment = 'Left' | 'Center' | 'Right' | 'Full'

export interface ScreenplayParagraph {
    type: ScreenplayElement
    /** Plain text of the paragraph ("\n" = line break inside the paragraph) */
    text: string
    /** Styled runs; when absent the whole paragraph uses `style` */
    runs?: ScreenplayRun[]
    /** Whole-paragraph style (legacy, used when there are no runs) */
    style?: {
        bold?: boolean
        italic?: boolean
        underline?: boolean
    }
    /** Only set when it differs from the element's default alignment */
    alignment?: ScreenplayAlignment
    /** Scene number (Paragraph Number="…"); may be "12A" */
    number?: string
    startsNewPage?: boolean
    scene?: SceneProperties
    /** Side of a dual-dialogue block */
    dual?: 'left' | 'right'
    /** Script notes attached to the paragraph */
    notes?: string[]
}

export interface FdxTitlePage {
    title?: string
    /** "Written by", "Escrito por"… */
    credit?: string
    author?: string
    /** "Based on…" line(s) */
    source?: string
    draftDate?: string
    contact?: string
}

export interface FdxDocument {
    paragraphs: ScreenplayParagraph[]
    titlePage: FdxTitlePage
    /** Version attribute of the source file */
    version?: string
}

export type FdxErrorCode = 'empty' | 'malformed' | 'notFinalDraft' | 'noContent'

/** Import failure with a stable code (the UI translates it) and a readable English message */
export class FdxError extends Error {
    code: FdxErrorCode
    detail?: string
    constructor(code: FdxErrorCode, message: string, detail?: string) {
        super(message)
        this.name = 'FdxError'
        this.code = code
        this.detail = detail
    }
}

// ============================================================
// Element table (shared with the editor extension and the preview)
// ============================================================

export interface ElementSpec {
    name: StandardScreenplayElement
    slug: string
    /** Rendered and exported in capitals */
    upper?: boolean
    /** Default alignment */
    align: ScreenplayAlignment
    /** Indents in inches from the page edge, Final Draft's defaults (US Letter) */
    left: number
    right: number
    /** Points of space before the paragraph */
    spaceBefore: number
    /** Element created by Return */
    next: StandardScreenplayElement
    paginateAs: string
    shortcut: string
}

export const SCREENPLAY_ELEMENTS: ElementSpec[] = [
    { name: 'General', slug: 'general', align: 'Left', left: 1.5, right: 7.5, spaceBefore: 0, next: 'General', paginateAs: 'General', shortcut: '0' },
    { name: 'Scene Heading', slug: 'scene-heading', upper: true, align: 'Left', left: 1.5, right: 7.5, spaceBefore: 24, next: 'Action', paginateAs: 'Scene Heading', shortcut: '1' },
    { name: 'Action', slug: 'action', align: 'Left', left: 1.5, right: 7.5, spaceBefore: 12, next: 'Action', paginateAs: 'Action', shortcut: '2' },
    { name: 'Character', slug: 'character', upper: true, align: 'Left', left: 3.5, right: 7.25, spaceBefore: 12, next: 'Dialogue', paginateAs: 'Character', shortcut: '3' },
    { name: 'Parenthetical', slug: 'parenthetical', align: 'Left', left: 3.0, right: 5.5, spaceBefore: 0, next: 'Dialogue', paginateAs: 'Parenthetical', shortcut: '4' },
    { name: 'Dialogue', slug: 'dialogue', align: 'Left', left: 2.5, right: 6.0, spaceBefore: 0, next: 'Action', paginateAs: 'Dialogue', shortcut: '5' },
    { name: 'Transition', slug: 'transition', upper: true, align: 'Right', left: 5.5, right: 7.1, spaceBefore: 12, next: 'Scene Heading', paginateAs: 'Transition', shortcut: '6' },
    { name: 'Shot', slug: 'shot', upper: true, align: 'Left', left: 1.5, right: 7.5, spaceBefore: 24, next: 'Action', paginateAs: 'Scene Heading', shortcut: '7' },
    { name: 'Cast List', slug: 'cast-list', upper: true, align: 'Left', left: 1.5, right: 7.5, spaceBefore: 0, next: 'Action', paginateAs: 'Action', shortcut: '8' },
    { name: 'New Act', slug: 'new-act', upper: true, align: 'Center', left: 1.5, right: 7.5, spaceBefore: 0, next: 'Scene Heading', paginateAs: 'General', shortcut: '' },
    { name: 'End of Act', slug: 'end-of-act', upper: true, align: 'Center', left: 1.5, right: 7.5, spaceBefore: 24, next: 'New Act', paginateAs: 'General', shortcut: '' },
    { name: 'Show/Ep. Title', slug: 'show-ep-title', upper: true, align: 'Center', left: 1.5, right: 7.5, spaceBefore: 0, next: 'New Act', paginateAs: 'General', shortcut: '' },
    { name: 'Lyrics', slug: 'lyrics', upper: true, align: 'Left', left: 2.5, right: 6.0, spaceBefore: 0, next: 'Action', paginateAs: 'Dialogue', shortcut: '' },
]

const SPEC_BY_NAME = new Map(SCREENPLAY_ELEMENTS.map(e => [e.name.toLowerCase(), e]))
const SPEC_BY_SLUG = new Map(SCREENPLAY_ELEMENTS.map(e => [e.slug, e]))

export function elementSpec(type: string | null | undefined): ElementSpec | undefined {
    if (!type) return undefined
    return SPEC_BY_NAME.get(type.toLowerCase()) || SPEC_BY_SLUG.get(type)
}

/** "Scene Heading" → "scene-heading" (CSS/attribute friendly) */
export function elementSlug(type: string): string {
    const spec = SPEC_BY_NAME.get(type.toLowerCase())
    if (spec) return spec.slug
    return type.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'general'
}

/** "scene-heading" → "Scene Heading". Unknown slugs are title-cased unless the original name is given */
export function elementName(slug: string, originalName?: string | null): ScreenplayElement {
    const spec = SPEC_BY_SLUG.get(slug)
    if (spec) return spec.name
    if (originalName) return originalName
    return slug.split('-').filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') || 'General'
}

export function isUppercaseElement(type: string): boolean {
    return !!elementSpec(type)?.upper
}

// ============================================================
// Text heuristics (export of untagged prose + editor auto-detection)
// ============================================================

/**
 * BLOCKLIST: Keywords that should be Transition/Action, NEVER Character
 * Even if they appear to be uppercase
 */
const TRANSITION_KEYWORDS = [
    'CUT TO', 'FADE IN', 'FADE OUT', 'FADE TO', 'DISSOLVE TO',
    'SMASH CUT', 'MATCH CUT', 'JUMP CUT', 'CUT TO BLACK',
    'CORTE A', 'FUNDIDO', 'DISOLVENCIA', 'FUNDE A',
]

const ACTION_KEYWORDS = [
    'SERIE DE', 'MONTAJE', 'EN LA PANTALLA', 'SUPER',
    'FLASHBACK', 'FIN DEL FLASHBACK', 'END OF FLASHBACK',
    'FIN', 'END', 'THE END', 'CONTINUARÁ',
    'TITLE', 'TITLE CARD', 'CHYRON',
    'CLOSE ON', 'CLOSE UP', 'ANGLE ON', 'WIDE ON', 'POV',
    'INSERT', 'INTERCUT', 'TWO SHOT', 'ESTABLISHING',
    'LATER', 'MOMENTS LATER', 'CONTINUOUS', 'CONTINUED',
    'BACK TO SCENE', 'BACK TO',
]

/**
 * Keyword match on whole words only. A plain substring test made every name that merely
 * contains a keyword (BRENDA/WENDY → "END", DELFINA/SERAFÍN → "FIN", SUPERMAN → "SUPER")
 * an Action line, so those characters' dialogue was never detected.
 */
function buildKeywordRegex(keyword: string): RegExp {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u')
}
const TRANSITION_KEYWORD_REGEXES = TRANSITION_KEYWORDS.map(buildKeywordRegex)
const ACTION_KEYWORD_REGEXES = ACTION_KEYWORDS.map(buildKeywordRegex)

function hasLowercase(text: string): boolean {
    const letters = text.replace(/[^\p{L}]/gu, '')
    return letters !== letters.toUpperCase()
}

/**
 * Scene heading: INT. / EXT. / EST. / INT./EXT. / EXT./INT. / INT-EXT / I/E (any case, the
 * abbreviations are the same in Spanish), or — capitals only — INT / EXT without the dot and
 * the spelled-out INTERIOR / EXTERIOR.
 */
export function isSceneHeading(line: string): boolean {
    const trimmed = line.trim()
    if (/^(INT|EXT|EST)\.(\s|\/|-|$)/i.test(trimmed)) return true
    if (/^(INT\.?\s*\/\s*EXT|EXT\.?\s*\/\s*INT|I\s*\/\s*E)(\.|\s|$)/i.test(trimmed)) return true
    if (/^(INT|EXT)\.?\s*[-–—]\s*(EXT|INT)(\.|\s|$)/i.test(trimmed)) return true
    if (/^(INT|EXT|INTERIOR|EXTERIOR)[ .]/.test(trimmed) && !hasLowercase(trimmed)) return true
    return false
}

/** ALL CAPS line that is a transition (CUT TO:, CORTE A:, FUNDIDO A NEGRO…) or a blocklisted action */
function isTransitionOrBlocklisted(line: string): 'Transition' | 'Action' | false {
    const trimmed = line.trim()
    const upper = trimmed.toUpperCase()

    // Must be uppercase to be considered (Unicode letters: Á, Ñ, Ü… count too)
    const lettersOnly = trimmed.replace(/[^\p{L}]/gu, '')
    if (lettersOnly.length === 0) return false
    if (lettersOnly !== lettersOnly.toUpperCase()) return false

    for (const keywordRegex of TRANSITION_KEYWORD_REGEXES) {
        if (keywordRegex.test(upper)) return 'Transition'
    }
    for (const keywordRegex of ACTION_KEYWORD_REGEXES) {
        if (keywordRegex.test(upper)) return 'Action'
    }

    // "…TO:" / "…IN:" / "…OUT:" and the Spanish "…A:" → Transition
    if (/(^|\s)(TO|IN|OUT|A):$/.test(trimmed)) return 'Transition'

    return false
}

/** True when a line typed in capitals reads as a transition */
export function isTransitionText(line: string): boolean {
    return isTransitionOrBlocklisted(line) === 'Transition'
}

/**
 * Character cue: NO lowercase letters OUTSIDE of parentheses.
 * Allows "DJ (V.O.)", rejects "MARCOS (25) y SOFÍA".
 */
function isCharacter(line: string): boolean {
    const trimmed = line.trim()
    if (trimmed.length === 0 || trimmed.length > 60) return false
    if (isSceneHeading(trimmed)) return false
    if (isTransitionOrBlocklisted(trimmed)) return false

    const withoutParentheses = trimmed.replace(/\([^)]*\)/g, '')
    const lettersOutside = withoutParentheses.replace(/[^\p{L}]/gu, '')
    if (lettersOutside.length === 0) return false
    if (lettersOutside !== lettersOutside.toUpperCase()) return false

    // Must start with a letter (ÁNGEL, ÓSCAR, ÍÑIGO, ÉMILE are names too)
    if (!/^\p{Lu}/u.test(withoutParentheses.trim())) return false
    return true
}

function isParenthetical(line: string): boolean {
    const trimmed = line.trim()
    return trimmed.startsWith('(') && trimmed.endsWith(')')
}

function getLineType(line: string, previousType: ScreenplayElement | null): ScreenplayElement {
    const trimmed = line.trim()
    if (!trimmed) return 'General'

    if (isSceneHeading(trimmed)) return 'Scene Heading'

    const transitionCheck = isTransitionOrBlocklisted(trimmed)
    if (transitionCheck) return transitionCheck

    if (isCharacter(trimmed)) return 'Character'

    if (isParenthetical(trimmed)) {
        if (previousType === 'Character' || previousType === 'Dialogue') return 'Parenthetical'
        return 'Action'
    }

    if (previousType === 'Character' || previousType === 'Parenthetical') return 'Dialogue'

    return 'Action'
}

/** Extensions that belong to the character cue, not to a parenthetical line */
const CHARACTER_EXTENSION_RE = /^\s*\(\s*(V\.?\s?O\.?|O\.?\s?S\.?|O\.?\s?C\.?|CONT['’]?D\.?|CONT\.?|CONTINUED|CONTINUING|CONTINÚA|CONTINUA|EN OFF|OFF|FUERA DE CUADRO|F\.?\s?C\.?|PRELAP|PRE-LAP|SUBTITLED|SUBTITULADO|FILTERED|AL TELÉFONO|ON PHONE)\s*\)\s*$/i

/**
 * Character cue without its extensions: "MARÍA (V.O.) (CONT'D)" → "MARÍA".
 * Used for autocomplete and for Final Draft's SmartType list.
 */
export function characterName(cue: string): string {
    return cue.replace(/\([^)]*\)?/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase()
}

/**
 * Process inline patterns like "ARTURO (angry) This is dialogue"
 * Returns multiple elements if inline pattern detected
 */
function splitInlineScreenplayElements(text: string, style?: ScreenplayParagraph['style']): ScreenplayParagraph[] {
    const trimmed = text.trim()
    if (!trimmed) return []

    if (isSceneHeading(trimmed)) {
        return [{ type: 'Scene Heading', text: trimmed.toUpperCase(), style }]
    }
    const transitionCheck = isTransitionOrBlocklisted(trimmed)
    if (transitionCheck) {
        return [{ type: transitionCheck, text: trimmed, style }]
    }
    if (isParenthetical(trimmed)) {
        return [{ type: 'Parenthetical', text: trimmed, style }]
    }

    // Inline pattern: CHARACTER (parenthetical) dialogue text
    const inlineMatch = trimmed.match(/^(\p{Lu}[\p{Lu}\s\d.''-]+?)(\s*\([^)]+\))?\s+(.+)$/u)

    if (inlineMatch) {
        const [, charName, paren, dialogue] = inlineMatch
        let charTrimmed = charName.trim()

        // (V.O.), (O.S.), (CONT'D)… stay with the character name
        const isCharacterExtension = !!paren && CHARACTER_EXTENSION_RE.test(paren)
        if (isCharacterExtension) {
            charTrimmed = (charTrimmed + ' ' + paren.trim()).trim()
        }

        if (isCharacter(charTrimmed)) {
            const results: ScreenplayParagraph[] = []
            results.push({ type: 'Character', text: charTrimmed, style })
            if (paren && !isCharacterExtension) {
                results.push({ type: 'Parenthetical', text: paren.trim(), style })
            }
            if (dialogue && dialogue.trim()) {
                results.push({ type: 'Dialogue', text: dialogue.trim(), style })
            }
            return results
        }
    }

    if (isCharacter(trimmed)) {
        return [{ type: 'Character', text: trimmed, style }]
    }

    return [{ type: 'Action', text: trimmed, style }]
}

// ============================================================
// Runs
// ============================================================

function sameStyle(a: ScreenplayRun, b: ScreenplayRun): boolean {
    return !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.underline === !!b.underline
        && !!a.strike === !!b.strike && (a.color || '') === (b.color || '')
}

function isPlain(run: ScreenplayRun): boolean {
    return !run.bold && !run.italic && !run.underline && !run.strike && !run.color
}

/** Merge neighbours with the same style, drop empty runs, trim the paragraph ends */
function normalizeRuns(runs: ScreenplayRun[]): ScreenplayRun[] {
    const out: ScreenplayRun[] = []
    for (const run of runs) {
        if (!run.text) continue
        const clean: ScreenplayRun = { text: run.text }
        if (run.bold) clean.bold = true
        if (run.italic) clean.italic = true
        if (run.underline) clean.underline = true
        if (run.strike) clean.strike = true
        if (run.color) clean.color = run.color
        const last = out[out.length - 1]
        if (last && sameStyle(last, clean)) last.text += clean.text
        else out.push(clean)
    }
    while (out.length) {
        out[0].text = out[0].text.replace(/^\s+/, '')
        if (out[0].text) break
        out.shift()
    }
    while (out.length) {
        const last = out[out.length - 1]
        last.text = last.text.replace(/\s+$/, '')
        if (last.text) break
        out.pop()
    }
    return out
}

function runsText(runs: ScreenplayRun[]): string {
    return runs.map(r => r.text).join('')
}

/** Set text + runs on a paragraph (runs are only stored when they carry some style) */
function setRuns(para: ScreenplayParagraph, runs: ScreenplayRun[]): void {
    const normalized = normalizeRuns(runs)
    para.text = runsText(normalized)
    if (normalized.some(r => !isPlain(r))) para.runs = normalized
    else delete para.runs
}

function paragraphRuns(para: ScreenplayParagraph): ScreenplayRun[] {
    if (para.runs && para.runs.length) return para.runs
    if (!para.text) return []
    const run: ScreenplayRun = { text: para.text }
    if (para.style?.bold) run.bold = true
    if (para.style?.italic) run.italic = true
    if (para.style?.underline) run.underline = true
    return [run]
}

/** "#RRGGBB" or Final Draft's 16-bit "#RRRRGGGGBBBB" → "#rrggbb" (undefined for black/invalid) */
function parseFdxColor(value: string | null): string | undefined {
    if (!value) return undefined
    const hex = value.trim().replace(/^#/, '')
    let rgb: string
    if (/^[0-9a-f]{12}$/i.test(hex)) rgb = hex.slice(0, 2) + hex.slice(4, 6) + hex.slice(8, 10)
    else if (/^[0-9a-f]{6}$/i.test(hex)) rgb = hex
    else return undefined
    rgb = rgb.toLowerCase()
    return rgb === '000000' ? undefined : `#${rgb}`
}

function toFdxColor(color: string): string {
    const hex = color.replace(/^#/, '').toUpperCase()
    return `#${hex.slice(0, 2).repeat(2)}${hex.slice(2, 4).repeat(2)}${hex.slice(4, 6).repeat(2)}`
}

/** CSS colour → "#rrggbb" (hex and rgb() forms; anything else is ignored) */
function parseCssColor(value: string | null | undefined): string | undefined {
    if (!value) return undefined
    const v = value.trim().toLowerCase()
    let hex: string | undefined
    if (/^#[0-9a-f]{6}$/.test(v)) hex = v.slice(1)
    else if (/^#[0-9a-f]{3}$/.test(v)) hex = v.slice(1).split('').map(c => c + c).join('')
    else {
        const m = v.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/)
        if (m) hex = [m[1], m[2], m[3]].map(n => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('')
    }
    if (!hex || hex === '000000') return undefined
    return `#${hex}`
}

/** Same key order whatever the source (FDX or HTML), so two models compare and serialise alike */
function orderedParagraph(para: ScreenplayParagraph): ScreenplayParagraph {
    const out: ScreenplayParagraph = { type: para.type, text: para.text }
    if (para.runs) out.runs = para.runs
    if (para.style) out.style = para.style
    if (para.alignment) out.alignment = para.alignment
    if (para.number) out.number = para.number
    if (para.startsNewPage) out.startsNewPage = true
    if (para.scene) out.scene = para.scene
    if (para.dual) out.dual = para.dual
    if (para.notes) out.notes = para.notes
    return out
}

// ============================================================
// FDX → model
// ============================================================

function childElements(el: Element, name?: string): Element[] {
    const out: Element[] = []
    for (let n = el.firstElementChild; n; n = n.nextElementSibling) {
        if (!name || n.nodeName === name) out.push(n)
    }
    return out
}

function attr(el: Element, name: string): string | undefined {
    const v = el.getAttribute(name)
    return v == null || v === '' ? undefined : v
}

function normalizeNewlines(text: string): string {
    return text.replace(/\r\n?/g, '\n')
}

function parseAlignment(value: string | undefined): ScreenplayAlignment | undefined {
    if (!value) return undefined
    const v = value.toLowerCase()
    if (v === 'left') return 'Left'
    if (v === 'center' || v === 'centre') return 'Center'
    if (v === 'right') return 'Right'
    if (v === 'full' || v === 'justify' || v === 'justified') return 'Full'
    return undefined
}

/** Text of a block of <Paragraph><Text> (notes, summaries): paragraphs joined by "\n" */
function nestedParagraphsText(el: Element): string {
    const paragraphs = childElements(el, 'Paragraph')
    if (paragraphs.length === 0) return normalizeNewlines(el.textContent || '').trim()
    return paragraphs
        .map(p => childElements(p, 'Text').map(t => normalizeNewlines(t.textContent || '')).join('').trim())
        .join('\n')
        .trim()
}

function parseTextRuns(el: Element, forceUpper: boolean, keepCase = false): ScreenplayRun[] {
    const runs: ScreenplayRun[] = []
    for (const t of childElements(el, 'Text')) {
        let text = normalizeNewlines(t.textContent || '')
        if (!text) continue
        const style = (t.getAttribute('Style') || '').split('+').map(s => s.trim().toLowerCase())
        // AllCaps is a display style in Final Draft; here the text itself is capitalised
        if (!keepCase && (forceUpper || style.includes('allcaps'))) text = text.toUpperCase()
        const run: ScreenplayRun = { text }
        if (style.includes('bold')) run.bold = true
        if (style.includes('italic')) run.italic = true
        if (style.includes('underline')) run.underline = true
        if (style.includes('strikeout') || style.includes('strikethrough')) run.strike = true
        const color = parseFdxColor(t.getAttribute('Color'))
        if (color) run.color = color
        runs.push(run)
    }
    return runs
}

function parseFdxParagraph(el: Element): ScreenplayParagraph {
    const type: ScreenplayElement = elementSpec(attr(el, 'Type'))?.name || attr(el, 'Type') || 'General'
    const spec = elementSpec(type)
    const para: ScreenplayParagraph = { type, text: '' }
    setRuns(para, parseTextRuns(el, !!spec?.upper))

    const alignment = parseAlignment(attr(el, 'Alignment'))
    if (alignment && alignment !== (spec?.align || 'Left')) para.alignment = alignment

    const number = attr(el, 'Number')
    if (number) para.number = number.trim()

    if ((attr(el, 'StartsNewPage') || '').toLowerCase() === 'yes') para.startsNewPage = true

    const sceneEl = childElements(el, 'SceneProperties')[0]
    if (sceneEl) {
        const scene: SceneProperties = {}
        const title = attr(sceneEl, 'Title')
        if (title) scene.title = title.trim()
        const summaryEl = childElements(sceneEl, 'Summary')[0]
        const synopsis = (summaryEl ? nestedParagraphsText(summaryEl) : '') || attr(sceneEl, 'Synopsis') || ''
        if (synopsis.trim()) scene.synopsis = normalizeNewlines(synopsis).trim()
        const length = attr(sceneEl, 'Length')
        if (length) scene.length = length.trim()
        const page = attr(sceneEl, 'Page')
        if (page) scene.page = page.trim()
        const color = parseFdxColor(sceneEl.getAttribute('Color'))
        if (color) scene.color = color
        if (Object.keys(scene).length) para.scene = scene
    }

    const notes = childElements(el, 'ScriptNote').map(nestedParagraphsText).filter(Boolean)
    if (notes.length) para.notes = notes

    return para
}

/** Read the free-form title page: centred block (title / credit / author / source), contact, date */
function parseTitlePage(root: Element): FdxTitlePage {
    const titlePage: FdxTitlePage = {}
    const tp = childElements(root, 'TitlePage')[0]
    const content = tp && childElements(tp, 'Content')[0]
    if (!content) return titlePage

    const centered: string[] = []
    const left: string[] = []
    const right: string[] = []
    for (const p of childElements(content, 'Paragraph')) {
        // The title is usually AllCaps on the page; the text keeps the case it was typed in
        const text = parseTextRuns(p, false, true).map(r => r.text).join('').trim()
        if (!text) continue
        const alignment = parseAlignment(attr(p, 'Alignment')) || 'Left'
        if (alignment === 'Center') centered.push(text)
        else if (alignment === 'Right') right.push(text)
        else left.push(text)
    }

    const creditRe = /^(written by|screenplay by|teleplay by|story by|created by|by|escrito por|escrita por|guion de|guión de|guion|guión|una historia de|historia de|por|de|roteiro de|escrito por|scritto da|sceneggiatura di|di)\s*:?$/i
    if (centered.length) {
        titlePage.title = centered[0]
        const creditIdx = centered.findIndex((line, i) => i > 0 && creditRe.test(line))
        if (creditIdx > 0) {
            titlePage.credit = centered[creditIdx]
            if (centered[creditIdx + 1]) titlePage.author = centered[creditIdx + 1]
            const rest = centered.slice(creditIdx + 2)
            if (rest.length) titlePage.source = rest.join('\n')
        } else if (centered.length > 1) {
            titlePage.author = centered[1]
            const rest = centered.slice(2)
            if (rest.length) titlePage.source = rest.join('\n')
        }
    }
    if (right.length) titlePage.draftDate = right.join('\n')
    if (left.length) titlePage.contact = left.join('\n')
    return titlePage
}

/**
 * Parse a Final Draft .fdx document.
 * Tolerates a BOM, CRLF line endings and unknown elements; throws FdxError on anything
 * that is not a readable Final Draft script.
 */
export function parseFdx(xml: string): FdxDocument {
    const source = (xml || '').replace(/^\uFEFF/, '')
    if (!source.trim()) {
        throw new FdxError('empty', 'The .fdx file is empty')
    }

    let doc: Document
    try {
        doc = new DOMParser().parseFromString(source, 'application/xml')
    } catch (err) {
        throw new FdxError('malformed', 'The .fdx file is not valid XML', String((err as Error)?.message || err))
    }
    const parserError = doc.getElementsByTagName('parsererror')[0]
    if (parserError || !doc.documentElement) {
        // Browsers wrap the actual error in boilerplate ("This page contains the following errors…")
        const detail = (parserError?.textContent || '')
            .replace(/This page contains the following errors:/i, '')
            .replace(/Below is a rendering of the page up to the first error\.?/i, '')
            .replace(/\s+/g, ' ').trim().slice(0, 200)
        throw new FdxError('malformed', `The .fdx file is not valid XML${detail ? `: ${detail}` : ''}`, detail)
    }

    const root = doc.documentElement
    if (root.nodeName !== 'FinalDraft') {
        throw new FdxError('notFinalDraft', `Not a Final Draft document (root element is <${root.nodeName}>)`)
    }
    const content = childElements(root, 'Content')[0]
    if (!content) {
        throw new FdxError('noContent', 'The Final Draft document has no script content')
    }

    const paragraphs: ScreenplayParagraph[] = []
    for (const el of childElements(content, 'Paragraph')) {
        const dualEl = childElements(el, 'DualDialogue')[0]
        if (dualEl) {
            // First speaker (up to the second Character cue) goes left, the rest right
            let side: 'left' | 'right' = 'left'
            let seenCharacter = false
            for (const inner of childElements(dualEl, 'Paragraph')) {
                const para = parseFdxParagraph(inner)
                if (para.type === 'Character') {
                    if (seenCharacter) side = 'right'
                    seenCharacter = true
                }
                para.dual = side
                paragraphs.push(orderedParagraph(para))
            }
            continue
        }
        paragraphs.push(orderedParagraph(parseFdxParagraph(el)))
    }

    debugLog('[FDX] Parsed paragraphs:', paragraphs.length)
    return {
        paragraphs,
        titlePage: parseTitlePage(root),
        version: attr(root, 'Version'),
    }
}

// ============================================================
// model → editor HTML
// ============================================================

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttr(text: string): string {
    return escapeHtml(text).replace(/"/g, '&quot;').replace(/\n/g, '&#10;')
}

function runToHtml(run: ScreenplayRun): string {
    // The editor's HTML parser collapses runs of spaces; a no-break space keeps the
    // classic two spaces after a full stop
    let html = escapeHtml(run.text).replace(/ {2}/g, ' \u00a0').replace(/\n/g, '<br>')
    if (run.color) html = `<span style="color: ${run.color}">${html}</span>`
    if (run.strike) html = `<s>${html}</s>`
    if (run.underline) html = `<u>${html}</u>`
    if (run.italic) html = `<em>${html}</em>`
    if (run.bold) html = `<strong>${html}</strong>`
    return html
}

/** Notes travel in one attribute: paragraphs of a note joined by "\n", notes by a blank line */
const NOTE_SEPARATOR = '\n\n'

/**
 * Screenplay model → HTML for the editor. Every paragraph carries data-sp (element slug) plus
 * the data-sp-* attributes the Screenplay extension keeps (scene number, dual side, notes…).
 */
export function screenplayToHtml(paragraphs: ScreenplayParagraph[]): string {
    const out: string[] = []
    for (const para of paragraphs) {
        if (para.startsNewPage && out.length > 0) out.push('<div data-page-break=""></div>')
        const slug = elementSlug(para.type)
        const attrs: string[] = [`data-sp="${escapeAttr(slug)}"`]
        if (!SPEC_BY_SLUG.has(slug)) attrs.push(`data-sp-name="${escapeAttr(para.type)}"`)
        if (para.number) attrs.push(`data-sp-number="${escapeAttr(para.number)}"`)
        if (para.dual) attrs.push(`data-sp-dual="${para.dual}"`)
        if (para.scene?.title) attrs.push(`data-sp-scene-title="${escapeAttr(para.scene.title)}"`)
        if (para.scene?.synopsis) attrs.push(`data-sp-synopsis="${escapeAttr(para.scene.synopsis)}"`)
        if (para.scene?.length) attrs.push(`data-sp-length="${escapeAttr(para.scene.length)}"`)
        if (para.scene?.page) attrs.push(`data-sp-page="${escapeAttr(para.scene.page)}"`)
        if (para.scene?.color) attrs.push(`data-sp-color="${escapeAttr(para.scene.color)}"`)
        if (para.notes?.length) attrs.push(`data-sp-note="${escapeAttr(para.notes.join(NOTE_SEPARATOR))}"`)
        if (para.alignment) {
            const css = para.alignment === 'Full' ? 'justify' : para.alignment.toLowerCase()
            attrs.push(`style="text-align: ${css}"`)
        }
        out.push(`<p ${attrs.join(' ')}>${paragraphRuns(para).map(runToHtml).join('')}</p>`)
    }
    return out.join('\n')
}

/** .fdx text → editor HTML + title page (what the import flow needs) */
export function fdxToHtml(xml: string): { html: string; titlePage: FdxTitlePage; paragraphs: ScreenplayParagraph[] } {
    const doc = parseFdx(xml)
    return { html: screenplayToHtml(doc.paragraphs), titlePage: doc.titlePage, paragraphs: doc.paragraphs }
}

// ============================================================
// editor HTML → model
// ============================================================

const BLOCK_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, div, hr'

interface InlineStyle {
    bold?: boolean
    italic?: boolean
    underline?: boolean
    strike?: boolean
    color?: string
}

/** Styled runs of a block element (<br> → "\n", no-break spaces → spaces) */
function collectRuns(block: Element): ScreenplayRun[] {
    const runs: ScreenplayRun[] = []
    const walk = (node: Node, style: InlineStyle) => {
        if (node.nodeType === 3) {
            const text = (node.nodeValue || '').replace(/\u00a0/g, ' ')
            if (text) runs.push({ text, ...style })
            return
        }
        if (node.nodeType !== 1) return
        const el = node as HTMLElement
        const tag = el.tagName.toLowerCase()
        if (tag === 'br') {
            runs.push({ text: '\n', ...style })
            return
        }
        const next: InlineStyle = { ...style }
        if (tag === 'strong' || tag === 'b') next.bold = true
        if (tag === 'em' || tag === 'i') next.italic = true
        if (tag === 'u') next.underline = true
        if (tag === 's' || tag === 'del' || tag === 'strike') next.strike = true
        const css = el.style
        if (css) {
            if (css.fontWeight === 'bold' || Number(css.fontWeight) >= 600) next.bold = true
            if (css.fontStyle === 'italic') next.italic = true
            const decoration = `${css.textDecoration || ''} ${css.textDecorationLine || ''}`
            if (decoration.includes('underline')) next.underline = true
            if (decoration.includes('line-through')) next.strike = true
            const color = parseCssColor(css.color)
            if (color) next.color = color
        }
        el.childNodes.forEach(child => walk(child, next))
    }
    block.childNodes.forEach(child => walk(child, {}))
    return runs
}

function blockAlignment(block: Element): ScreenplayAlignment | undefined {
    const css = (block as HTMLElement).style?.textAlign || block.getAttribute('align') || ''
    return parseAlignment(css)
}

function taggedParagraph(block: Element): ScreenplayParagraph {
    const slug = block.getAttribute('data-sp') || 'action'
    const type = elementName(slug, block.getAttribute('data-sp-name'))
    const spec = elementSpec(type)
    const para: ScreenplayParagraph = { type, text: '' }

    let runs = collectRuns(block)
    if (spec?.upper) runs = runs.map(r => ({ ...r, text: r.text.toUpperCase() }))
    setRuns(para, runs)

    if (type === 'Parenthetical' && para.text && !/^\(.*\)$/s.test(para.text)) {
        // A parenthetical is always written inside its brackets
        const fixed = paragraphRuns(para).map(r => ({ ...r }))
        if (!fixed[0].text.startsWith('(')) fixed[0].text = '(' + fixed[0].text
        const last = fixed[fixed.length - 1]
        if (!last.text.endsWith(')')) last.text += ')'
        setRuns(para, fixed)
    }

    const alignment = blockAlignment(block)
    if (alignment && alignment !== (spec?.align || 'Left')) para.alignment = alignment

    const number = block.getAttribute('data-sp-number')
    if (number) para.number = number
    const dual = block.getAttribute('data-sp-dual')
    if (dual === 'left' || dual === 'right') para.dual = dual

    const scene: SceneProperties = {}
    const title = block.getAttribute('data-sp-scene-title')
    if (title) scene.title = title
    const synopsis = block.getAttribute('data-sp-synopsis')
    if (synopsis) scene.synopsis = normalizeNewlines(synopsis)
    const length = block.getAttribute('data-sp-length')
    if (length) scene.length = length
    const page = block.getAttribute('data-sp-page')
    if (page) scene.page = page
    const color = block.getAttribute('data-sp-color')
    if (color) scene.color = color
    if (Object.keys(scene).length) para.scene = scene

    const note = block.getAttribute('data-sp-note')
    if (note) {
        const notes = normalizeNewlines(note).split(/\n{2,}/).map(n => n.trim()).filter(Boolean)
        if (notes.length) para.notes = notes
    }
    return para
}

/**
 * Parse HTML content from editor into screenplay paragraphs.
 * Paragraphs written with the screenplay format (data-sp) keep their element; anything else
 * goes through the STATE MACHINE heuristic (previous element decides Dialogue/Parenthetical).
 */
export function parseHtmlToScreenplay(html: string): ScreenplayParagraph[] {
    const paragraphs: ScreenplayParagraph[] = []

    const parser = new DOMParser()
    const doc = parser.parseFromString(html, 'text/html')
    const blocks = doc.body.querySelectorAll(BLOCK_SELECTOR)

    let previousType: ScreenplayElement | null = null
    let pendingPageBreak = false

    const push = (para: ScreenplayParagraph) => {
        if (pendingPageBreak) {
            // A break before the first paragraph is not a page break at all
            if (paragraphs.length > 0) para.startsNewPage = true
            pendingPageBreak = false
        }
        paragraphs.push(orderedParagraph(para))
        previousType = para.type
    }

    blocks.forEach(block => {
        // Page break node of the editor (or an imported <hr class="page-break">)
        const breakHost = block.closest('[data-page-break], hr.page-break')
        if (breakHost) {
            if (breakHost === block) pendingPageBreak = true
            return
        }
        if (block.tagName.toLowerCase() === 'hr') return

        // A container (div wrapping paragraphs) is covered through its inner blocks;
        // processing both would emit every line twice
        if (block.querySelector('p, h1, h2, h3, h4, h5, h6, div')) return

        if (block.hasAttribute('data-sp')) {
            const para = taggedParagraph(block)
            // Empty lines are spacing in the editor, not content (a break still carries over)
            if (para.text) push(para)
            return
        }

        const blockRuns = normalizeRuns(collectRuns(block))
        const text = runsText(blockRuns).trim()
        if (!text) return

        const style = {
            bold: blockRuns.every(r => r.bold),
            italic: blockRuns.every(r => r.italic),
            underline: blockRuns.every(r => r.underline),
        }
        const alignment = blockAlignment(block)

        // Hard breaks are line separators ("MARÍA<br>Hola" is a cue and its dialogue)
        const lines = text.split(/\n+/).map(l => l.trim()).filter(Boolean)
        const produced: ScreenplayParagraph[] = []

        for (const line of lines) {
            // First, try to split inline patterns (e.g., "ARTURO (angry) Hello")
            const inlineElements = splitInlineScreenplayElements(line, style)

            if (inlineElements.length > 1) {
                produced.push(...inlineElements)
                previousType = inlineElements[inlineElements.length - 1].type
            } else if (inlineElements.length === 1) {
                const element = inlineElements[0]
                // If it was marked as Action, reconsider with context
                if (element.type === 'Action') {
                    element.type = getLineType(line, previousType)
                }
                produced.push(element)
                previousType = element.type
            }
        }

        // One block → one element: keep the real inline runs instead of the block-wide flags
        if (produced.length === 1 && lines.length === 1) {
            const only = produced[0]
            const upper = isUppercaseElement(only.type)
            const runs = upper ? blockRuns.map(r => ({ ...r, text: r.text.toUpperCase() })) : blockRuns
            delete only.style
            setRuns(only, runs)
            const spec = elementSpec(only.type)
            if (alignment && alignment !== (spec?.align || 'Left')) only.alignment = alignment
        }

        produced.forEach(push)
    })

    return paragraphs
}

// ============================================================
// model → FDX
// ============================================================

/** Characters XML 1.0 cannot carry at all */
// eslint-disable-next-line no-control-regex
const XML_INVALID_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g

function escapeXml(text: string): string {
    return text
        .replace(XML_INVALID_CHARS, '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
}

function escapeXmlAttr(text: string): string {
    return escapeXml(text)
        .replace(/"/g, '&quot;')
        .replace(/\t/g, '&#9;')
        .replace(/\r?\n/g, '&#10;')
}

function inches(value: number): string {
    return value.toFixed(2)
}

const FDX_FONT = 'Courier Final Draft'
const FDX_BLACK = '#000000000000'
const FDX_WHITE = '#FFFFFFFFFFFF'

function elementSettingsXml(): string {
    return SCREENPLAY_ELEMENTS.map(spec => {
        const shortcut = spec.shortcut ? ` Shortcut="${spec.shortcut}"` : ''
        return `    <ElementSettings Type="${escapeXmlAttr(spec.name)}">
        <FontSpec AdornmentStyle="0" Background="${FDX_WHITE}" Color="${FDX_BLACK}" Font="${FDX_FONT}" RevisionID="0" Size="12" Style="${spec.upper ? 'AllCaps' : ''}"/>
        <ParagraphSpec Alignment="${spec.align}" FirstIndent="0.00" Leading="Regular" LeftIndent="${inches(spec.left)}" RightIndent="${inches(spec.right)}" SpaceBefore="${spec.spaceBefore}" Spacing="1" StartsNewPage="No"/>
        <Behavior PaginateAs="${escapeXmlAttr(spec.paginateAs)}" ReturnKey="${escapeXmlAttr(spec.next)}"${shortcut}/>
    </ElementSettings>`
    }).join('\n')
}

function runXml(run: ScreenplayRun, indent: string): string {
    const styles: string[] = []
    if (run.bold) styles.push('Bold')
    if (run.italic) styles.push('Italic')
    if (run.underline) styles.push('Underline')
    if (run.strike) styles.push('Strikeout')
    // FDX style syntax is Style="Bold+Italic"
    const styleAttr = styles.length ? ` Style="${styles.join('+')}"` : ''
    const colorAttr = run.color ? ` Color="${toFdxColor(run.color)}"` : ''
    return `${indent}<Text${colorAttr}${styleAttr}>${escapeXml(run.text)}</Text>`
}

function paragraphXml(para: ScreenplayParagraph, indent: string): string {
    const spec = elementSpec(para.type)
    const attrs: string[] = []
    if (para.alignment) attrs.push(`Alignment="${para.alignment}"`)
    if (para.number) attrs.push(`Number="${escapeXmlAttr(para.number)}"`)
    if (para.startsNewPage) attrs.push('StartsNewPage="Yes"')
    attrs.push(`Type="${escapeXmlAttr(spec?.name || para.type || 'General')}"`)

    const inner = indent + '    '
    const lines: string[] = [`${indent}<Paragraph ${attrs.join(' ')}>`]

    if (para.scene && Object.keys(para.scene).length) {
        const sceneAttrs: string[] = []
        if (para.scene.color) sceneAttrs.push(`Color="${toFdxColor(para.scene.color)}"`)
        if (para.scene.length) sceneAttrs.push(`Length="${escapeXmlAttr(para.scene.length)}"`)
        if (para.scene.page) sceneAttrs.push(`Page="${escapeXmlAttr(para.scene.page)}"`)
        sceneAttrs.push(`Title="${escapeXmlAttr(para.scene.title || '')}"`)
        if (para.scene.synopsis) {
            lines.push(`${inner}<SceneProperties ${sceneAttrs.join(' ')}>`)
            lines.push(`${inner}    <Summary>`)
            for (const line of para.scene.synopsis.split('\n')) {
                lines.push(`${inner}        <Paragraph Alignment="Left" FirstIndent="0.00" Leading="Regular" LeftIndent="0.00" RightIndent="0.00" SpaceBefore="0" Spacing="1" StartsNewPage="No">`)
                lines.push(`${inner}            <Text>${escapeXml(line)}</Text>`)
                lines.push(`${inner}        </Paragraph>`)
            }
            lines.push(`${inner}    </Summary>`)
            lines.push(`${inner}</SceneProperties>`)
        } else {
            lines.push(`${inner}<SceneProperties ${sceneAttrs.join(' ')}/>`)
        }
    }

    (para.notes || []).forEach((note, i) => {
        lines.push(`${inner}<ScriptNote ID="${i + 1}">`)
        for (const line of note.split('\n')) {
            lines.push(`${inner}    <Paragraph>`)
            lines.push(`${inner}        <Text>${escapeXml(line)}</Text>`)
            lines.push(`${inner}    </Paragraph>`)
        }
        lines.push(`${inner}</ScriptNote>`)
    })

    let runs = paragraphRuns(para)
    if (spec?.upper) runs = runs.map(r => ({ ...r, text: r.text.toUpperCase() }))
    if (runs.length === 0) lines.push(`${inner}<Text></Text>`)
    for (const run of runs) lines.push(runXml(run, inner))

    lines.push(`${indent}</Paragraph>`)
    return lines.join('\n')
}

function titleParagraph(text: string, alignment: ScreenplayAlignment, style = ''): string {
    const styleAttr = style ? ` Style="${style}"` : ''
    return `            <Paragraph Alignment="${alignment}" FirstIndent="0.00" Leading="Regular" LeftIndent="1.00" RightIndent="7.50" SpaceBefore="0" Spacing="1" StartsNewPage="No">
                <Text${styleAttr}>${escapeXml(text)}</Text>
            </Paragraph>`
}

function titlePageXml(tp: FdxTitlePage): string {
    const lines: string[] = []
    const blank = (count: number) => { for (let i = 0; i < count; i++) lines.push(titleParagraph('', 'Center')) }

    // Title a third of the way down, centred; contact bottom-left, date bottom-right
    blank(14)
    lines.push(titleParagraph(tp.title || '', 'Center', 'AllCaps+Underline'))
    let used = 15
    if (tp.author || tp.credit) {
        blank(3)
        lines.push(titleParagraph(tp.credit || 'Written by', 'Center'))
        blank(1)
        lines.push(titleParagraph(tp.author || '', 'Center'))
        used += 6
    }
    if (tp.source) {
        blank(3)
        used += 3
        for (const line of tp.source.split('\n')) {
            lines.push(titleParagraph(line, 'Center'))
            used++
        }
    }
    const contact = tp.contact ? tp.contact.split('\n') : []
    const dates = tp.draftDate ? tp.draftDate.split('\n') : []
    if (contact.length || dates.length) {
        blank(Math.max(2, 50 - used - contact.length - dates.length))
        for (const line of dates) lines.push(titleParagraph(line, 'Right'))
        for (const line of contact) lines.push(titleParagraph(line, 'Left'))
    }

    return `    <TitlePage>
        <Content>
${lines.join('\n')}
        </Content>
    </TitlePage>`
}

function smartTypeXml(paragraphs: ScreenplayParagraph[]): string {
    const characters: string[] = []
    const seen = new Set<string>()
    let spanish = false
    for (const para of paragraphs) {
        if (para.type === 'Character') {
            const name = characterName(para.text)
            if (name && !seen.has(name)) {
                seen.add(name)
                characters.push(name)
            }
        } else if (para.type === 'Scene Heading' && /[-–—]\s*(DÍA|DIA|NOCHE|TARDE|MAÑANA|AMANECER|ATARDECER|MADRUGADA)\b/i.test(para.text)) {
            spanish = true
        }
    }
    const times = spanish
        ? ['DÍA', 'NOCHE', 'AMANECER', 'ATARDECER', 'MÁS TARDE', 'CONTINUO']
        : ['DAY', 'NIGHT', 'AFTERNOON', 'MORNING', 'EVENING', 'LATER', 'MOMENTS LATER', 'CONTINUOUS', 'THE NEXT DAY']
    const transitions = spanish
        ? ['CORTE A:', 'FUNDIDO A NEGRO.', 'DISOLVENCIA A:', 'FUNDIDO A:']
        : ['CUT TO:', 'FADE IN:', 'FADE OUT.', 'FADE TO:', 'DISSOLVE TO:', 'BACK TO:', 'MATCH CUT TO:', 'JUMP CUT TO:', 'FADE TO BLACK.']
    const list = (tag: string, values: string[]) => values.map(v => `            <${tag}>${escapeXml(v)}</${tag}>`).join('\n')

    return `    <SmartType>
        <Characters>
${list('Character', characters)}
        </Characters>
        <Extensions>
${list('Extension', ['(V.O.)', '(O.S.)', '(O.C.)', "(CONT'D)"])}
        </Extensions>
        <SceneIntros Separator=". ">
${list('SceneIntro', ['INT', 'EXT', 'I/E'])}
        </SceneIntros>
        <Locations>
        </Locations>
        <TimesOfDay Separator=" - ">
${list('TimeOfDay', times)}
        </TimesOfDay>
        <Transitions>
${list('Transition', transitions)}
        </Transitions>
    </SmartType>`
}

export interface FdxMetadata extends FdxTitlePage {
    title?: string
    author?: string
}

/**
 * Generate FDX XML from screenplay paragraphs.
 * Besides the script and the title page it writes the blocks Final Draft uses to lay the
 * script out: ElementSettings for every element (Courier 12, industry indents), PageLayout,
 * header with the page number, automatic (MORE)/(CONT'D) and the SmartType lists.
 */
export function generateFdx(paragraphs: ScreenplayParagraph[], metadata?: FdxMetadata): string {
    const titlePage: FdxTitlePage = {
        title: metadata?.title || 'Untitled Screenplay',
        credit: metadata?.credit,
        author: metadata?.author,
        source: metadata?.source,
        draftDate: metadata?.draftDate,
        contact: metadata?.contact,
    }

    const body: string[] = []
    let i = 0
    while (i < paragraphs.length) {
        const para = paragraphs[i]
        if (!para.dual) {
            body.push(paragraphXml(para, '        '))
            i++
            continue
        }
        // One dual block = the left speaker's paragraphs followed by the right speaker's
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
            // Half a dual dialogue is just dialogue
            for (const single of group) body.push(paragraphXml({ ...single, dual: undefined }, '        '))
            continue
        }
        body.push(`        <Paragraph>
            <DualDialogue>
${group.map(g => paragraphXml(g, '                ')).join('\n')}
            </DualDialogue>
        </Paragraph>`)
    }

    return `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<FinalDraft DocumentType="Script" Template="No" Version="2">
    <Content>
${body.join('\n')}
    </Content>
    <HeaderAndFooter FooterFirstPage="Yes" FooterVisible="No" HeaderFirstPage="No" HeaderVisible="Yes" StartingPage="1">
        <Header>
            <Paragraph Alignment="Right" FirstIndent="0.00" Leading="Regular" LeftIndent="1.25" RightIndent="-1.25" SpaceBefore="0" Spacing="1" StartsNewPage="No">
                <DynamicLabel Type="Page #"/>
                <Text>.</Text>
            </Paragraph>
        </Header>
        <Footer>
            <Paragraph Alignment="Right" FirstIndent="0.00" Leading="Regular" LeftIndent="1.25" RightIndent="-1.25" SpaceBefore="0" Spacing="1" StartsNewPage="No">
                <Text></Text>
            </Paragraph>
        </Footer>
    </HeaderAndFooter>
    <PageLayout BackgroundColor="${FDX_WHITE}" BottomMargin="72" BreakDialogueAndActionAtSentences="Yes" DocumentLeading="Normal" FooterMargin="36" ForegroundColor="${FDX_BLACK}" HeaderMargin="36" InvisiblesColor="#A0A0A0A0A0A0" TopMargin="72" UsesSmartQuotes="No">
        <AutoCastList AddParentheses="Yes" AutomaticallyGenerate="No" CastListElement="Cast List"/>
    </PageLayout>
${elementSettingsXml()}
${titlePageXml(titlePage)}
    <MoresAndContinueds>
        <FontSpec AdornmentStyle="0" Background="${FDX_WHITE}" Color="${FDX_BLACK}" Font="${FDX_FONT}" RevisionID="0" Size="12" Style=""/>
        <DialogueBreaks AutomaticCharacterContinueds="Yes" BottomOfPage="Yes" DialogueBottom="(MORE)" DialogueTop="(CONT'D)" TopOfNext="Yes"/>
        <SceneBreaks ContinuedNumber="No" SceneBottom="(CONTINUED)" SceneBottomOfPage="No" SceneTop="CONTINUED:" SceneTopOfNext="No"/>
    </MoresAndContinueds>
${smartTypeXml(paragraphs)}
</FinalDraft>
`
}

/**
 * Download FDX file using system file browser
 * Supports: Browser (File System Access API), Fallback (download link)
 */
export async function downloadFdx(html: string, filename: string, metadata?: FdxMetadata): Promise<boolean> {
    const paragraphs = parseHtmlToScreenplay(html)
    const fdxContent = generateFdx(paragraphs, metadata)
    // A title with a slash or a colon is not a file name
    const safeName = (filename || 'screenplay').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'screenplay'

    // 0. Desktop app: the webview has no save picker and ignores download links
    if (isTauri) {
        const { save } = await import('@tauri-apps/plugin-dialog')
        const { writeTextFile } = await import('@tauri-apps/plugin-fs')
        const path = await save({
            defaultPath: `${safeName}.fdx`,
            filters: [{ name: 'Final Draft', extensions: ['fdx'] }],
        })
        if (!path) return false
        await writeTextFile(path, fdxContent)
        return true
    }

    // 1. Try File System Access API (Chrome, Edge, modern browsers)
    if ('showSaveFilePicker' in window) {
        try {
            const handle = await (window as typeof window & {
                showSaveFilePicker: (options: {
                    suggestedName?: string,
                    types?: { description: string, accept: Record<string, string[]> }[]
                }) => Promise<FileSystemFileHandle>
            }).showSaveFilePicker({
                suggestedName: `${safeName}.fdx`,
                types: [{
                    description: 'Final Draft XML',
                    accept: { 'application/xml': ['.fdx'] }
                }]
            })

            const writable = await handle.createWritable()
            await writable.write(fdxContent)
            await writable.close()
            debugLog('[FDX] Saved via File System Access API')
            return true
        } catch (err) {
            // User cancelled or API failed
            if ((err as Error).name === 'AbortError') {
                debugLog('[FDX] User cancelled save dialog')
                return false
            }
            console.warn('[FDX] File System Access API failed, falling back:', err)
        }
    }

    // 2. Browser fallback (automatic download)
    debugLog('[FDX] Using fallback download method')
    const blob = new Blob([fdxContent], { type: 'application/xml' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${safeName}.fdx`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    return true
}

/**
 * Convert HTML to FDX and return as string (for preview)
 */
export function convertToFdx(html: string, metadata?: FdxMetadata): string {
    const paragraphs = parseHtmlToScreenplay(html)
    return generateFdx(paragraphs, metadata)
}
