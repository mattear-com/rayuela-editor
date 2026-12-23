/**
 * React wrapper for TipTap v3 BubbleMenu.
 *
 * In TipTap v3, BubbleMenu is no longer exported as a React component
 * from @tiptap/react. Instead, it's a framework-agnostic Extension.
 *
 * This wrapper provides the same <BubbleMenu> JSX API we had in v2
 * using the BubbleMenuPlugin under the hood.
 */
import { useEffect, useRef, useState } from 'react'
import { BubbleMenuPlugin } from '@tiptap/extension-bubble-menu'
import type { Editor } from '@tiptap/core'
import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

interface BubbleMenuWrapperProps {
    editor: Editor | null
    children: React.ReactNode
    className?: string
    shouldShow?: (props: {
        editor: Editor
        element: HTMLElement
        view: EditorView
        state: EditorState
        oldState?: EditorState
        from: number
        to: number
    }) => boolean
    tippyOptions?: Record<string, any> // Ignored in v3, kept for compat
    options?: {
        placement?: 'top' | 'bottom' | 'left' | 'right'
        offset?: { mainAxis?: number; crossAxis?: number } | number | boolean
        flip?: { fallbackPlacements?: Array<'top' | 'bottom' | 'left' | 'right'> } | boolean
        shift?: { padding?: number } | boolean
    }
    updateDelay?: number
    pluginKey?: string
}

export function BubbleMenu({
    editor,
    children,
    className,
    shouldShow,
    options,
    updateDelay = 250,
    pluginKey = 'bubbleMenu',
}: BubbleMenuWrapperProps) {
    const menuRef = useRef<HTMLDivElement>(null)
    const [isVisible, setIsVisible] = useState(false)

    useEffect(() => {
        if (!editor || !menuRef.current) return

        const element = menuRef.current

        const plugin = BubbleMenuPlugin({
            pluginKey,
            editor,
            element,
            updateDelay,
            shouldShow: shouldShow || null,
            options: {
                placement: options?.placement || 'top',
                offset: options?.offset ?? { mainAxis: 8 },
                flip: options?.flip ?? true,
                shift: options?.shift ?? { padding: 8 },
                onShow: () => setIsVisible(true),
                onHide: () => setIsVisible(false),
            },
        })

        editor.registerPlugin(plugin)

        return () => {
            editor.unregisterPlugin(pluginKey)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editor])

    // Don't render at all if no editor
    if (!editor) return null

    return (
        <div
            ref={menuRef}
            className={className}
            style={{
                visibility: isVisible ? 'visible' : 'hidden',
                position: 'absolute',
                zIndex: 9999,
            }}
        >
            {children}
        </div>
    )
}
