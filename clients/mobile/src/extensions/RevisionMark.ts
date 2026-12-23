/**
 * Revision Mark — TipTap Extension
 * 
 * Marks text with a colored background to indicate which revision pass
 * the text was written in. Each revision level has a distinct color.
 * Writers use this to track edits across multiple drafts.
 */
import { Mark, mergeAttributes } from '@tiptap/core'

export interface RevisionMarkOptions {
    HTMLAttributes: Record<string, unknown>
}

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        revisionMark: {
            setRevisionMark: (revision: number) => ReturnType
            unsetRevisionMark: () => ReturnType
            toggleRevisionMark: (revision: number) => ReturnType
        }
    }
}

// Predefined revision colors (semi-transparent for readability)
export const REVISION_COLORS: Record<number, { bg: string; label: string; dot: string }> = {
    1: { bg: 'rgba(59, 130, 246, 0.15)', label: 'First Revision', dot: '#3b82f6' },
    2: { bg: 'rgba(239, 68, 68, 0.15)', label: 'Second Revision', dot: '#ef4444' },
    3: { bg: 'rgba(16, 185, 129, 0.15)', label: 'Third Revision', dot: '#10b981' },
    4: { bg: 'rgba(245, 158, 11, 0.15)', label: 'Fourth Revision', dot: '#f59e0b' },
    5: { bg: 'rgba(139, 92, 246, 0.15)', label: 'Fifth Revision', dot: '#8b5cf6' },
}

export const RevisionMark = Mark.create<RevisionMarkOptions>({
    name: 'revisionMark',

    addOptions() {
        return {
            HTMLAttributes: {},
        }
    },

    addAttributes() {
        return {
            revision: {
                default: 1,
                parseHTML: element => parseInt(element.getAttribute('data-revision') || '1', 10),
                renderHTML: attributes => ({
                    'data-revision': attributes.revision,
                }),
            },
        }
    },

    parseHTML() {
        return [
            {
                tag: 'span[data-revision]',
            },
        ]
    },

    renderHTML({ HTMLAttributes }) {
        const revision = HTMLAttributes['data-revision'] || 1
        const color = REVISION_COLORS[revision as number] || REVISION_COLORS[1]
        return [
            'span',
            mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
                class: 'revision-mark',
                style: `background-color: ${color.bg}; border-bottom: 2px solid ${color.dot};`,
            }),
            0,
        ]
    },

    addCommands() {
        return {
            setRevisionMark: (revision: number) => ({ commands }) => {
                return commands.setMark(this.name, { revision })
            },
            unsetRevisionMark: () => ({ commands }) => {
                return commands.unsetMark(this.name)
            },
            toggleRevisionMark: (revision: number) => ({ commands }) => {
                return commands.toggleMark(this.name, { revision })
            },
        }
    },
})
