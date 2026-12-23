import { Extension } from '@tiptap/core'

/**
 * NovelIndent Extension
 * Adds first-line indent to paragraphs (novel/book style)
 * This extension adds a CSS class to the editor to enable novel-style indentation
 */
export const NovelIndent = Extension.create({
    name: 'novelIndent',

    addOptions() {
        return {
            enabled: false,
            indentSize: '1.5em',
        }
    },

    addGlobalAttributes() {
        return [
            {
                types: ['paragraph'],
                attributes: {
                    class: {
                        default: null,
                        renderHTML: (attributes) => {
                            if (!this.options.enabled) return {}
                            return {
                                class: attributes.class || null,
                            }
                        },
                    },
                },
            },
        ]
    },
})

/**
 * CSS to be added to editor.css:
 * 
 * .novel-indent .ProseMirror p {
 *     text-indent: 1.5em;
 * }
 * 
 * .novel-indent .ProseMirror p:first-child {
 *     text-indent: 0; // First paragraph of chapter doesn't indent
 * }
 */
