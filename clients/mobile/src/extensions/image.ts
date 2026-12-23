import Image from '@tiptap/extension-image'
import { ReactNodeViewRenderer } from '@tiptap/react'
import { ResizableImage } from '../components/editor/ResizableImage'

export const ResizableImageExtension = Image.extend({
    addAttributes() {
        return {
            ...this.parent?.(),
            width: {
                default: '100%',
                renderHTML: attributes => ({
                    width: attributes.width,
                    style: `width: ${attributes.width}`
                }),
                parseHTML: element => element.getAttribute('width') || element.style.width || '100%',
            },
            textAlign: {
                default: 'left',
                parseHTML: element => element.style.textAlign || element.getAttribute('align') || 'left',
                renderHTML: attributes => {
                    if (!attributes.textAlign || attributes.textAlign === 'left') {
                        return {}
                    }
                    return {
                        style: `text-align: ${attributes.textAlign}`,
                    }
                },
            },
        }
    },

    addCommands() {
        return {
            ...this.parent?.(),
            setImageAlign: (alignment: string) => ({ commands, state }: { commands: any; state: any }) => {
                const { selection } = state
                const node = state.doc.nodeAt(selection.from)
                if (node?.type.name === 'image') {
                    return commands.updateAttributes('image', { textAlign: alignment })
                }
                return false
            },
        }
    },

    addNodeView() {
        return ReactNodeViewRenderer(ResizableImage)
    },
})

