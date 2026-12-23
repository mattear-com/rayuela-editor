import { Node, mergeAttributes } from '@tiptap/core'
import { ReactNodeViewRenderer, NodeViewWrapper } from '@tiptap/react'
import type { NodeViewProps } from '@tiptap/react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import { useState, useEffect } from 'react'

// Math block component
function MathBlockComponent({ node, updateAttributes, selected }: NodeViewProps) {
    const [isEditing, setIsEditing] = useState(false)
    const [formula, setFormula] = useState((node.attrs.formula as string) || '')
    const [error, setError] = useState('')

    useEffect(() => {
        setFormula((node.attrs.formula as string) || '')
    }, [node.attrs.formula])

    const renderMath = (tex: string) => {
        try {
            return katex.renderToString(tex, {
                displayMode: true,
                throwOnError: false,
                errorColor: '#ff6b6b'
            })
        } catch {
            return `<span style="color: #ff6b6b;">Invalid formula</span>`
        }
    }

    const handleSave = () => {
        try {
            katex.renderToString(formula, { throwOnError: true })
            setError('')
            updateAttributes({ formula })
            setIsEditing(false)
        } catch (e: unknown) {
            const error = e as Error
            setError(error.message || 'Invalid LaTeX')
        }
    }

    if (isEditing) {
        return (
            <NodeViewWrapper className="math-block-wrapper editing">
                <div className="math-block-editor">
                    <textarea
                        value={formula}
                        onChange={(e) => setFormula(e.target.value)}
                        placeholder="Enter LaTeX formula, e.g.: E = mc^2"
                        autoFocus
                        rows={3}
                    />
                    {error && <div className="math-error">{error}</div>}
                    <div className="math-preview" dangerouslySetInnerHTML={{ __html: renderMath(formula) }} />
                    <div className="math-actions">
                        <button onClick={handleSave}>Save</button>
                        <button
                            onClick={() => {
                                // Discard the unsaved draft, otherwise it shows up again on next edit
                                setFormula((node.attrs.formula as string) || '')
                                setError('')
                                setIsEditing(false)
                            }}
                            className="cancel"
                        >Cancel</button>
                    </div>
                </div>
            </NodeViewWrapper>
        )
    }

    return (
        <NodeViewWrapper className={`math-block-wrapper ${selected ? 'selected' : ''}`}>
            <div
                className="math-block-display"
                onClick={() => setIsEditing(true)}
                dangerouslySetInnerHTML={{ __html: renderMath(node.attrs.formula as string) }}
            />
        </NodeViewWrapper>
    )
}

// TipTap Math Extension
export const MathExtension = Node.create({
    name: 'mathBlock',
    group: 'block',
    atom: true,
    draggable: true,

    addAttributes() {
        return {
            formula: {
                // Backslashes must be escaped: '\f' in a JS string is a form feed, not "\f"
                default: 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}',
            },
        }
    },

    parseHTML() {
        return [
            {
                tag: 'div[data-type="math-block"]',
            },
        ]
    },

    renderHTML({ HTMLAttributes, node }) {
        return ['div', mergeAttributes(HTMLAttributes, {
            'data-type': 'math-block',
            'formula': node.attrs.formula
        })]
    },

    addNodeView() {
        return ReactNodeViewRenderer(MathBlockComponent)
    },
})
