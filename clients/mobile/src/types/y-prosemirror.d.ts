declare module 'y-prosemirror' {
    import type { Plugin } from '@tiptap/pm/state'
    import type { Awareness } from 'y-protocols/awareness'

    interface CursorBuilderOptions {
        cursorBuilder?: (user: { name?: string; color?: string }) => HTMLElement
        selectionBuilder?: (user: { name?: string; color?: string }) => any
        getSelection?: (state: any) => any
    }

    export function yCursorPlugin(
        awareness: Awareness,
        opts?: CursorBuilderOptions
    ): Plugin

    export function defaultSelectionBuilder(user: { name?: string; color?: string }): any
}
