import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

// Icon categories with common emojis for folder organization
const FOLDER_ICONS = [
    // Writing & Documents
    '📝', '✏️', '📖', '📚', '📜', '📄',
    // Organization
    '📁', '📂', '🗂️', '📋', '🗃️', '🏷️',
    // Ideas & Concepts
    '💡', '⭐', '🎯', '🔖', '🔗', '💭',
    // Creative
    '🎨', '🎬', '🎭', '🎵', '📸', '🎥',
    // Characters & World
    '👤', '👥', '🏰', '🌍', '🗺️', '🌟',
    // Status & Progress
    '✅', '⏳', '🔒', '🔓', '❗', '❓',
]

interface FolderIconModalProps {
    isOpen: boolean
    onClose: () => void
    onSelectIcon: (icon: string | undefined) => void
    currentIcon?: string
    folderName: string
}

export function FolderIconModal({ isOpen, onClose, onSelectIcon, currentIcon, folderName }: FolderIconModalProps) {
    if (!isOpen) return null

    const handleSelectIcon = (icon: string) => {
        onSelectIcon(icon)
        onClose()
    }

    const handleRemoveIcon = () => {
        onSelectIcon(undefined)
        onClose()
    }

    return createPortal(
        <div className="folder-icon-modal-overlay" onClick={onClose}>
            <div className="folder-icon-modal" onClick={e => e.stopPropagation()}>
                <div className="folder-icon-modal-header">
                    <h2>Select Icon for "{folderName}"</h2>
                    <button className="close-btn" onClick={onClose}>
                        <X size={20} />
                    </button>
                </div>

                <div className="folder-icon-modal-body">
                    <div className="icon-grid">
                        {FOLDER_ICONS.map((icon, index) => (
                            <button
                                key={index}
                                className={`icon-btn ${currentIcon === icon ? 'active' : ''}`}
                                onClick={() => handleSelectIcon(icon)}
                            >
                                {icon}
                            </button>
                        ))}
                    </div>

                    {currentIcon && (
                        <button className="remove-icon-btn" onClick={handleRemoveIcon}>
                            Remove Icon
                        </button>
                    )}
                </div>
            </div>

            <style>{`
                .folder-icon-modal-overlay {
                    position: fixed;
                    top: 0;
                    left: 0;
                    right: 0;
                    bottom: 0;
                    background: rgba(0, 0, 0, 0.5);
                    backdrop-filter: blur(4px);
                    z-index: 9999;
                    display: flex;
                    align-items: flex-end;
                    justify-content: center;
                }

                .folder-icon-modal {
                    width: 100%;
                    max-width: 400px;
                    background: var(--color-bg-card);
                    border-top-left-radius: 20px;
                    border-top-right-radius: 20px;
                    display: flex;
                    flex-direction: column;
                    max-height: 80vh;
                    box-shadow: 0 -4px 20px rgba(0, 0, 0, 0.2);
                    animation: slideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1);
                }

                @keyframes slideUp {
                    from { transform: translateY(100%); }
                    to { transform: translateY(0); }
                }

                .folder-icon-modal-header {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    padding: 16px 20px;
                    border-bottom: 1px solid var(--color-border);
                }

                .folder-icon-modal-header h2 {
                    font-size: 1rem;
                    font-weight: 600;
                    margin: 0;
                    overflow: hidden;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                    max-width: 280px;
                }

                .folder-icon-modal-header .close-btn {
                    width: 32px;
                    height: 32px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    background: var(--color-bg-secondary);
                    border: none;
                    border-radius: 50%;
                    color: var(--color-text-muted);
                    cursor: pointer;
                    flex-shrink: 0;
                }

                .folder-icon-modal-body {
                    padding: 20px;
                    overflow-y: auto;
                    display: flex;
                    flex-direction: column;
                    gap: 16px;
                    padding-bottom: calc(20px + env(safe-area-inset-bottom));
                }

                .icon-grid {
                    display: grid;
                    grid-template-columns: repeat(6, 1fr);
                    gap: 8px;
                }

                .icon-btn {
                    width: 100%;
                    aspect-ratio: 1;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-size: 1.75rem;
                    background: var(--color-bg-secondary);
                    border: 2px solid var(--color-border);
                    border-radius: 12px;
                    cursor: pointer;
                    transition: all 0.15s ease;
                }

                .icon-btn:hover {
                    background: var(--color-bg-card);
                    border-color: var(--color-primary);
                    transform: scale(1.05);
                }

                .icon-btn.active {
                    background: rgba(139, 92, 246, 0.15);
                    border-color: var(--color-primary);
                    border-width: 2px;
                }

                .icon-btn:active {
                    transform: scale(0.95);
                }

                .remove-icon-btn {
                    width: 100%;
                    padding: 12px;
                    background: transparent;
                    border: 1px solid var(--color-border);
                    border-radius: 12px;
                    color: var(--color-text-muted);
                    font-weight: 500;
                    cursor: pointer;
                    transition: all 0.15s ease;
                }

                .remove-icon-btn:hover {
                    border-color: #ef4444;
                    color: #ef4444;
                    background: rgba(239, 68, 68, 0.1);
                }
            `}</style>
        </div>,
        document.body
    )
}
