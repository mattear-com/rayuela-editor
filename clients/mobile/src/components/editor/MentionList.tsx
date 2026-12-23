import { forwardRef, useEffect, useImperativeHandle, useState } from 'react'
import type { Entity } from '../../stores/entities'
import { entityTypeLabels } from '../../stores/entities'

export interface MentionListProps {
    items: Entity[]
    command: (item: { id: string; label: string }) => void
}

export interface MentionListRef {
    onKeyDown: (event: KeyboardEvent) => boolean
}

export const MentionList = forwardRef<MentionListRef, MentionListProps>((props, ref) => {
    const [selectedIndex, setSelectedIndex] = useState(0)

    const selectItem = (index: number) => {
        const item = props.items[index]
        if (item) {
            props.command({ id: item.id, label: item.name })
        }
    }

    const upHandler = () => {
        setSelectedIndex((selectedIndex + props.items.length - 1) % props.items.length)
    }

    const downHandler = () => {
        setSelectedIndex((selectedIndex + 1) % props.items.length)
    }

    const enterHandler = () => {
        selectItem(selectedIndex)
    }

    useEffect(() => setSelectedIndex(0), [props.items])

    useImperativeHandle(ref, () => ({
        onKeyDown: (event: KeyboardEvent) => {
            if (event.key === 'ArrowUp') {
                upHandler()
                return true
            }

            if (event.key === 'ArrowDown') {
                downHandler()
                return true
            }

            if (event.key === 'Enter') {
                enterHandler()
                return true
            }

            return false
        },
    }))

    return (
        <div className="mention-list">
            {props.items.length ? (
                props.items.map((item, index) => {
                    const typeInfo = entityTypeLabels[item.type]
                    return (
                        <button
                            className={`mention-item ${index === selectedIndex ? 'is-selected' : ''}`}
                            key={item.id}
                            onClick={() => selectItem(index)}
                            type="button"
                        >
                            <span className="mention-item-emoji">{typeInfo.emoji}</span>
                            <span className="mention-item-name">{item.name}</span>
                            <span className="mention-item-type">{typeInfo.label}</span>
                        </button>
                    )
                })
            ) : (
                <div className="mention-item-empty">No entities found</div>
            )}
        </div>
    )
})

MentionList.displayName = 'MentionList'
