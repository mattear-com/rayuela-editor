/**
 * UnsavedChangesModal — Shown when creating a new project while one is already open.
 *
 * Warns the user about unsaved changes and offers:
 *  - Download to device (.ray)
 *  - Proceed without saving
 *  - Cancel
 *
 * Matches Rayuela's modal design language.
 */
import { createPortal } from 'react-dom'
import { X, AlertTriangle, Download, ArrowRight } from 'lucide-react'

interface UnsavedChangesModalProps {
    isOpen: boolean
    projectName: string
    onClose: () => void
    onDownload: () => void
    onProceed: () => void
}

export function UnsavedChangesModal({
    isOpen,
    projectName,
    onClose,
    onDownload,
    onProceed,
}: UnsavedChangesModalProps) {
    if (!isOpen) return null

    return createPortal(
        <div className="modal-overlay" onClick={onClose} style={{ zIndex: 10000 }}>
            <div
                onClick={e => e.stopPropagation()}
                style={{
                    maxWidth: 440,
                    borderRadius: 16,
                    padding: 0,
                    overflow: 'hidden',
                    background: 'var(--color-bg-card)',
                    boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
                }}
            >
                {/* Header gradient — amber for warning */}
                <div
                    style={{
                        background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                        padding: '22px 24px 18px',
                        position: 'relative',
                    }}
                >
                    <button
                        onClick={onClose}
                        style={{
                            position: 'absolute',
                            top: 10,
                            right: 10,
                            background: 'rgba(255,255,255,0.2)',
                            border: 'none',
                            borderRadius: '50%',
                            width: 30,
                            height: 30,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            color: 'white',
                        }}
                    >
                        <X size={14} />
                    </button>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <div
                            style={{
                                width: 44,
                                height: 44,
                                borderRadius: 11,
                                background: 'rgba(255,255,255,0.2)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                            }}
                        >
                            <AlertTriangle size={24} color="white" />
                        </div>
                        <div>
                            <h2 style={{ color: 'white', fontSize: '1.1rem', fontWeight: 700, margin: 0 }}>
                                Unsaved changes
                            </h2>
                            <p style={{ color: 'rgba(255,255,255,0.85)', fontSize: '0.82rem', margin: '3px 0 0' }}>
                                Your current project will be closed
                            </p>
                        </div>
                    </div>
                </div>

                {/* Body */}
                <div style={{ padding: '18px 24px 22px' }}>
                    <p style={{ fontSize: '0.9rem', lineHeight: 1.6, color: 'var(--color-text)', margin: '0 0 6px' }}>
                        <strong>{projectName}</strong> has unsaved changes that will be lost when you create a new project.
                    </p>
                    <p style={{ fontSize: '0.82rem', lineHeight: 1.5, color: 'var(--color-text-secondary)', margin: '0 0 18px' }}>
                        Save your work first, or proceed to create a new project.
                    </p>

                    {/* Action buttons */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {/* Download to device */}
                        <button
                            onClick={() => {
                                onDownload()
                                onClose()
                            }}
                            style={{
                                width: '100%',
                                padding: '11px 16px',
                                border: 'none',
                                borderRadius: 10,
                                background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                                color: 'white',
                                cursor: 'pointer',
                                fontSize: '0.85rem',
                                fontWeight: 600,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 8,
                            }}
                        >
                            <Download size={16} />
                            Download to device
                        </button>

                        {/* Secondary row */}
                        <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                            <button
                                onClick={onClose}
                                style={{
                                    flex: 1,
                                    padding: '10px 14px',
                                    border: '1px solid var(--color-border)',
                                    borderRadius: 10,
                                    background: 'transparent',
                                    color: 'var(--color-text)',
                                    cursor: 'pointer',
                                    fontSize: '0.85rem',
                                    fontWeight: 500,
                                }}
                            >
                                Cancel
                            </button>
                            <button
                                onClick={() => {
                                    onProceed()
                                    onClose()
                                }}
                                style={{
                                    flex: 1,
                                    padding: '10px 14px',
                                    border: '1px solid var(--color-border)',
                                    borderRadius: 10,
                                    background: 'transparent',
                                    color: 'var(--color-text-muted)',
                                    cursor: 'pointer',
                                    fontSize: '0.85rem',
                                    fontWeight: 500,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: 6,
                                }}
                            >
                                <ArrowRight size={14} />
                                Don't save
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    )
}
