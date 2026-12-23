import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { X, Link as LinkIcon, Trash2, Check } from 'lucide-react'

interface LinkModalProps {
    isOpen: boolean
    onClose: () => void
    initialUrl?: string
    onSave: (url: string) => void
    onRemove: () => void
}

export function LinkModal({ isOpen, onClose, initialUrl = '', onSave, onRemove }: LinkModalProps) {
    const [url, setUrl] = useState('')

    useEffect(() => {
        if (isOpen) {
            setUrl(initialUrl || '')
        }
    }, [isOpen, initialUrl])

    const handleSave = () => {
        if (url.trim()) {
            onSave(url.trim())
            onClose()
        }
    }

    if (!isOpen) return null

    return createPortal(
        <div className="modal-overlay-mobile" onClick={onClose}>
            <div className="entity-tooltip-modal" onClick={e => e.stopPropagation()}>
                <div className="modal-header-mobile">
                    <div className="entity-tooltip-title">
                        <LinkIcon size={20} className="text-purple-500" />
                        <h2>{initialUrl ? 'Edit Link' : 'Insert Link'}</h2>
                    </div>
                    <button className="close-btn" onClick={onClose}>
                        <X size={20} />
                    </button>
                </div>

                <div className="modal-body-mobile">
                    <div className="form-group-mobile">
                        <label>URL</label>
                        <input
                            type="url"
                            value={url}
                            onChange={e => setUrl(e.target.value)}
                            placeholder="https://example.com"
                            className="input-mobile"
                            autoFocus
                            onKeyDown={e => {
                                if (e.key === 'Enter') handleSave()
                            }}
                        />
                    </div>
                </div>

                <div className="modal-footer-mobile">
                    {initialUrl && (
                        <button
                            className="btn-cancel"
                            style={{ color: 'var(--color-danger)', borderColor: 'var(--color-danger)' }}
                            onClick={() => {
                                onRemove()
                                onClose()
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                                <Trash2 size={16} />
                                Remove
                            </div>
                        </button>
                    )}
                    {!initialUrl && (
                        <button className="btn-cancel" onClick={onClose}>Cancel</button>
                    )}

                    <button
                        className="btn-save"
                        onClick={handleSave}
                        disabled={!url.trim()}
                    >
                        <Check size={16} />
                        Save Link
                    </button>
                </div>
            </div>
        </div>,
        document.body
    )
}
