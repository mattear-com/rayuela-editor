import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { useProfileStore } from '../stores/profile'

/**
 * AutoCaps Extension
 * Automatically capitalizes the first letter after sentence-ending punctuation (. ! ?)
 * Reads enabled state directly from the profile store for reactive updates
 */
export const AutoCaps = Extension.create({
    name: 'autocaps',

    addProseMirrorPlugins() {
        return [
            new Plugin({
                key: new PluginKey('autocaps'),
                props: {
                    handleTextInput(view, from, to, text) {
                        // Read enabled state directly from store (reactive)
                        const { autocapsEnabled } = useProfileStore.getState()
                        if (!autocapsEnabled) return false

                        // We only care about single character inputs
                        if (text.length !== 1) return false

                        // Check if the character is a lowercase letter
                        if (!/[a-záéíóúñüàèìòùäëïöüâêîôûç]/i.test(text) || text === text.toUpperCase()) {
                            return false
                        }

                        // Get text before cursor (up to 3 chars for patterns like ". " or "! ")
                        const doc = view.state.doc
                        const startPos = Math.max(0, from - 2)
                        const textBefore = doc.textBetween(startPos, from, '')

                        // Check for sentence-ending pattern: [.!?] followed by space
                        if (/[.!?]\s$/.test(textBefore)) {
                            // Insert uppercase version
                            const tr = view.state.tr.insertText(text.toUpperCase(), from, to)
                            view.dispatch(tr)
                            return true
                        }

                        // Check for paragraph start (after newline or at beginning)
                        const $pos = doc.resolve(from)
                        if ($pos.parentOffset === 0) {
                            // Beginning of paragraph
                            const tr = view.state.tr.insertText(text.toUpperCase(), from, to)
                            view.dispatch(tr)
                            return true
                        }

                        return false
                    },
                },
            }),
        ]
    },
})
