import { useEffect, useRef, useCallback } from 'react'
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { html } from '@codemirror/lang-html'
import { oneDark } from '@codemirror/theme-one-dark'
import { defaultKeymap, indentWithTab, history, historyKeymap } from '@codemirror/commands'
import { bracketMatching, indentOnInput, syntaxHighlighting, defaultHighlightStyle } from '@codemirror/language'
import { autocompletion, closeBrackets } from '@codemirror/autocomplete'
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search'
import './HtmlRawEditor.css'

interface HtmlRawEditorProps {
    content: string
    onChange: (content: string) => void
    isDark: boolean
}

export function HtmlRawEditor({ content, onChange, isDark }: HtmlRawEditorProps) {
    const containerRef = useRef<HTMLDivElement>(null)
    const viewRef = useRef<EditorView | null>(null)
    const onChangeRef = useRef(onChange)

    // Keep onChange ref current
    onChangeRef.current = onChange

    const formatHtml = useCallback((rawHtml: string): string => {
        try {
            const INDENT = '  '
            const INLINE_TAGS = new Set([
                'a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data',
                'del', 'dfn', 'em', 'i', 'ins', 'kbd', 'mark', 'q', 's', 'samp',
                'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var',
                'mention', 'math-inline'
            ])
            const VOID_TAGS = new Set([
                'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
                'link', 'meta', 'source', 'track', 'wbr'
            ])

            // textContent / attr.value are DECODED values: they must be re-escaped, or
            // "a &lt; b" comes back as "a < b" and literal text turns into markup.
            const escapeText = (text: string): string =>
                text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            const escapeAttr = (value: string): string =>
                value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

            const isInlineNode = (node: Node): boolean => {
                if (node.nodeType !== Node.ELEMENT_NODE) return true
                const tag = (node as Element).tagName.toLowerCase()
                return INLINE_TAGS.has(tag) || tag === 'br' || tag === 'img'
            }

            const formatNode = (node: Node, level: number): string => {
                if (node.nodeType === Node.TEXT_NODE) {
                    const trimmed = (node.textContent || '').trim()
                    return trimmed ? `${INDENT.repeat(level)}${escapeText(trimmed)}` : ''
                }

                if (node.nodeType !== Node.ELEMENT_NODE) return ''

                const el = node as Element
                const tag = el.tagName.toLowerCase()
                const pad = INDENT.repeat(level)
                const childPad = INDENT.repeat(level + 1)

                // Build attrs string, break long attrs onto separate lines
                let attrs = ''
                const attrList = Array.from(el.attributes)
                if (attrList.length <= 2) {
                    for (const attr of attrList) {
                        attrs += ` ${attr.name}="${escapeAttr(attr.value)}"`
                    }
                } else {
                    // Multiple attrs: each on its own line
                    for (const attr of attrList) {
                        attrs += `\n${childPad}${attr.name}="${escapeAttr(attr.value)}"`
                    }
                }

                // Void element
                if (VOID_TAGS.has(tag)) {
                    return `${pad}<${tag}${attrs}>`
                }

                const children = Array.from(el.childNodes)

                // Empty element
                if (children.length === 0) {
                    return `${pad}<${tag}${attrs}></${tag}>`
                }

                // Preformatted: whitespace is content, keep it byte for byte
                if (tag === 'pre') {
                    return `${pad}<${tag}${attrs}>${el.innerHTML}</${tag}>`
                }

                // Inline-only content (text and inline tags): keep it verbatim on one run.
                // Re-indenting or trimming here changes the text itself: it drops the
                // spaces in "a <b>b</b> c" or inserts one in "foo<b>bar</b>".
                if (children.every(isInlineNode)) {
                    const inner = el.innerHTML.trim()
                    const isTextOnly = children.length === 1 && children[0].nodeType === Node.TEXT_NODE
                    // Long plain text: indent on next line
                    if (isTextOnly && inner.length >= 60) {
                        return `${pad}<${tag}${attrs}>\n${childPad}${inner}\n${pad}</${tag}>`
                    }
                    return `${pad}<${tag}${attrs}>${inner}</${tag}>`
                }

                // Has block children — each block on its own line; adjacent text/inline
                // siblings stay together on one line so no whitespace is added between them
                const childLines: string[] = []
                let inlineRun = ''
                const flushInlineRun = () => {
                    const run = inlineRun.trim()
                    if (run) childLines.push(`${childPad}${run}`)
                    inlineRun = ''
                }
                for (const child of children) {
                    if (child.nodeType === Node.TEXT_NODE) {
                        inlineRun += escapeText(child.textContent || '')
                    } else if (child.nodeType === Node.ELEMENT_NODE) {
                        if (isInlineNode(child)) {
                            inlineRun += (child as Element).outerHTML
                        } else {
                            flushInlineRun()
                            // Block element: recurse
                            const formatted = formatNode(child, level + 1)
                            if (formatted) childLines.push(formatted)
                        }
                    }
                }
                flushInlineRun()

                return `${pad}<${tag}${attrs}>\n${childLines.join('\n')}\n${pad}</${tag}>`
            }

            const parser = new DOMParser()
            const doc = parser.parseFromString(`<body>${rawHtml}</body>`, 'text/html')

            const result = Array.from(doc.body.childNodes)
                .map(node => formatNode(node, 0))
                .filter(Boolean)
                .join('\n\n')

            return result || rawHtml
        } catch {
            return rawHtml
        }
    }, [])

    useEffect(() => {
        if (!containerRef.current) return

        // Format the HTML for better readability
        const formattedContent = formatHtml(content)

        const updateListener = EditorView.updateListener.of((update) => {
            if (update.docChanged) {
                const newContent = update.state.doc.toString()
                onChangeRef.current(newContent)
            }
        })

        const extensions = [
            lineNumbers(),
            highlightActiveLine(),
            highlightActiveLineGutter(),
            bracketMatching(),
            indentOnInput(),
            closeBrackets(),
            autocompletion(),
            highlightSelectionMatches(),
            history(),
            html(),
            syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
            keymap.of([
                ...defaultKeymap,
                ...historyKeymap,
                ...searchKeymap,
                indentWithTab,
            ]),
            updateListener,
            EditorView.lineWrapping,
            // Theme
            ...(isDark ? [oneDark] : []),
        ]

        const state = EditorState.create({
            doc: formattedContent,
            extensions,
        })

        const view = new EditorView({
            state,
            parent: containerRef.current,
        })

        viewRef.current = view

        return () => {
            view.destroy()
            viewRef.current = null
        }
        // Only recreate on mount or when isDark changes
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isDark])

    return (
        <div className="html-raw-editor" ref={containerRef} />
    )
}
