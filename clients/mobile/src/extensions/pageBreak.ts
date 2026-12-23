import { Node, mergeAttributes } from '@tiptap/core'

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        pageBreak: {
            /**
             * Insert a page break (salto de hoja)
             */
            setPageBreak: () => ReturnType
        }
    }
}

/**
 * Page Break Extension
 * Creates a visual page break that simulates real paper sheets
 */
export const PageBreak = Node.create({
    name: 'pageBreak',

    group: 'block',

    parseHTML() {
        return [
            {
                tag: 'div[data-page-break]',
            },
            // Also parse horizontal rules with page-break class (from imports)
            {
                tag: 'hr.page-break',
            },
        ]
    },

    renderHTML({ HTMLAttributes }) {
        return ['div', mergeAttributes(HTMLAttributes, {
            'data-page-break': '',
            class: 'page-break-node',
            contenteditable: 'false',
        }),
            // Inner structure for realistic page effect
            ['div', { class: 'page-break-end' }],
            ['div', { class: 'page-break-gap' }],
            ['div', { class: 'page-break-start' }],
        ]
    },

    addCommands() {
        return {
            setPageBreak: () => ({ chain }) => {
                return chain()
                    .insertContent({ type: this.name })
                    .run()
            },
        }
    },

    addKeyboardShortcuts() {
        return {
            // Ctrl/Cmd + Enter for page break
            'Mod-Enter': () => this.editor.commands.setPageBreak(),
        }
    },
})
