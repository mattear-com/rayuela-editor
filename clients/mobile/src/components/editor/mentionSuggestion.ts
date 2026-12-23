import { ReactRenderer } from '@tiptap/react'
import tippy from 'tippy.js'
import { MentionList } from './MentionList'
import type { Entity } from '../../stores/entities'
import type { SuggestionOptions, SuggestionProps } from '@tiptap/suggestion'

export function getSuggestionProps(
    projectId: string,
    getEntitiesByProject: (projectId: string) => Entity[]
): Omit<SuggestionOptions, 'editor'> {
    return {
        items: ({ query }) => {
            if (!projectId) return []

            const allEntities = getEntitiesByProject(projectId)

            if (!query) {
                return allEntities.slice(0, 10) // Limit to 10 when no query
            }

            const normalizedQuery = query.toLowerCase().trim()
            return allEntities
                .filter(entity =>
                    entity.name.toLowerCase().includes(normalizedQuery)
                )
                .slice(0, 10) // Limit results
        },

        render: () => {
            let component: ReactRenderer
            let popup: any

            return {
                onStart: (props: SuggestionProps) => {
                    component = new ReactRenderer(MentionList, {
                        props,
                        editor: props.editor,
                    })

                    if (!props.clientRect) {
                        return
                    }

                    popup = tippy('body', {
                        getReferenceClientRect: props.clientRect as any,
                        appendTo: () => document.body,
                        content: component.element,
                        showOnCreate: true,
                        interactive: true,
                        trigger: 'manual',
                        placement: 'bottom-start',
                    })
                },

                onUpdate(props: SuggestionProps) {
                    component.updateProps(props)

                    if (!props.clientRect) {
                        return
                    }

                    popup[0].setProps({
                        getReferenceClientRect: props.clientRect as any,
                    })
                },

                onKeyDown(props: { event: KeyboardEvent }) {
                    if (props.event.key === 'Escape') {
                        popup[0].hide()
                        return true
                    }

                    const ref = component.ref as any
                    return ref?.onKeyDown?.(props.event) ?? false
                },

                onExit() {
                    if (popup && popup[0]) {
                        popup[0].destroy()
                    }
                    if (component) {
                        component.destroy()
                    }
                },
            }
        },
    }
}
