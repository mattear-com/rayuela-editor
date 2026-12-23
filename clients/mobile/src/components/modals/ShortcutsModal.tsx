/**
 * ShortcutsModal — Keyboard shortcuts cheatsheet
 * Triggered by Cmd+? (or Ctrl+?)
 */
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { X, Keyboard } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import './ShortcutsModal.css'

interface ShortcutsModalProps {
    isOpen: boolean
    onClose: () => void
}

const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0
const mod = isMac ? '⌘' : 'Ctrl'

interface ShortcutItem {
    keys: string[]
    label: string
}

interface ShortcutGroup {
    title: string
    icon: string
    shortcuts: ShortcutItem[]
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
    {
        title: 'General',
        icon: '⚡',
        shortcuts: [
            { keys: [mod, 'Z'], label: 'Undo' },
            { keys: [mod, '⇧', 'Z'], label: 'Redo' },
        ]
    },
    {
        title: 'Text Formatting',
        icon: '✍️',
        shortcuts: [
            { keys: [mod, 'B'], label: 'Bold' },
            { keys: [mod, 'I'], label: 'Italic' },
            { keys: [mod, 'U'], label: 'Underline' },
        ]
    },
    {
        title: 'Search & Navigation',
        icon: '🔍',
        shortcuts: [
            { keys: [mod, 'F'], label: 'Find & Replace' },
            { keys: [mod, '⇧', 'F'], label: 'Global Search' },
            { keys: ['Ctrl', '⇧', 'I'], label: 'Info panel' },
            { keys: ['Ctrl', '⇧', 'P'], label: 'Project panel' },
            { keys: ['Ctrl', '⇧', 'D'], label: 'Docs panel' },
            { keys: ['Ctrl', '⇧', 'E'], label: 'Entities panel' },
            { keys: ['Ctrl', '⇧', 'M'], label: 'Marks panel' },
            { keys: ['Ctrl', '⇧', 'C'], label: 'Comments panel' },
            { keys: ['Ctrl', '⇧', 'H'], label: 'History panel' },
            { keys: ['Ctrl', '⇧', 'A'], label: 'AI panel' },
        ]
    },
    {
        title: 'Binder Navigation',
        icon: '📂',
        shortcuts: [
            { keys: [mod, '⇧', '↓'], label: 'Next document / Enter folder' },
            { keys: [mod, '⇧', '↑'], label: 'Previous document / Exit folder' },
            { keys: [mod, '⇧', '←'], label: 'Go to parent folder' },
        ]
    },
    {
        title: 'Application',
        icon: '🖥️',
        shortcuts: [
            { keys: ['Ctrl', '⇧', 'B'], label: 'Toggle Project panel' },
            { keys: ['Ctrl', '⇧', 'L'], label: 'Toggle Classic / L Layout' },
            { keys: ['Ctrl', '⇧', 'K'], label: 'Open Settings' },
            { keys: ['Ctrl', '⇧', 'T'], label: 'Toggle Dark / Light mode' },
            { keys: ['Ctrl', '⇧', 'S'], label: 'Download .ray file' },
        ]
    },
    {
        title: 'Headings',
        icon: '🔤',
        shortcuts: [
            { keys: [mod, 'Alt', '1'], label: 'Heading 1' },
            { keys: [mod, 'Alt', '2'], label: 'Heading 2' },
            { keys: [mod, 'Alt', '3'], label: 'Heading 3' },
            { keys: [mod, 'Alt', '4'], label: 'Heading 4' },
            { keys: [mod, 'Alt', '5'], label: 'Heading 5' },
            { keys: [mod, 'Alt', '6'], label: 'Heading 6' },
            { keys: [mod, 'Alt', '0'], label: 'Normal paragraph' },
        ]
    },
    {
        title: 'Editor',
        icon: '📝',
        shortcuts: [
            { keys: ['Tab'], label: 'Insert tab / indent' },
            { keys: ['Enter'], label: 'New paragraph' },
            { keys: ['⇧', 'Enter'], label: 'Line break (same paragraph)' },
        ]
    },
]

export function ShortcutsModal({ isOpen, onClose }: ShortcutsModalProps) {
    const { t } = useTranslation()

    // Close on Escape
    useEffect(() => {
        if (!isOpen) return
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose()
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [isOpen, onClose])

    if (!isOpen) return null

    const modal = (
        <div className="modal-overlay shortcuts-overlay" onClick={onClose}>
            <div
                className="shortcuts-modal"
                onClick={e => e.stopPropagation()}
            >
                {/* Header */}
                <div className="shortcuts-header">
                    <div className="shortcuts-title">
                        <Keyboard size={20} />
                        <span>{t('shortcuts.title', 'Keyboard Shortcuts')}</span>
                    </div>
                    <button className="shortcuts-close" onClick={onClose}>
                        <X size={18} />
                    </button>
                </div>

                {/* Shortcut Groups */}
                <div className="shortcuts-body">
                    {SHORTCUT_GROUPS.map(group => (
                        <div key={group.title} className="shortcut-group">
                            <h3 className="shortcut-group-title">
                                <span className="shortcut-group-icon">{group.icon}</span>
                                {group.title}
                            </h3>
                            <div className="shortcut-list">
                                {group.shortcuts.map((shortcut, idx) => (
                                    <div key={idx} className="shortcut-row">
                                        <span className="shortcut-label">{shortcut.label}</span>
                                        <span className="shortcut-keys">
                                            {shortcut.keys.map((key, ki) => (
                                                <span key={ki}>
                                                    <kbd className="shortcut-key">{key}</kbd>
                                                    {ki < shortcut.keys.length - 1 && (
                                                        <span className="shortcut-plus">+</span>
                                                    )}
                                                </span>
                                            ))}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ))}
                </div>

                {/* Footer */}
                <div className="shortcuts-footer">
                    <span className="shortcuts-hint">
                        {t('shortcuts.hint', 'Click')} <kbd className="shortcut-key">⌨️</kbd>
                        {' '}{t('shortcuts.hintEnd', 'in the toolbar to toggle this panel')}
                    </span>
                </div>
            </div>
        </div>
    )

    return createPortal(modal, document.body)
}

export default ShortcutsModal
