import { createPortal } from 'react-dom'
import { AlertTriangle } from 'lucide-react'

interface ConfirmModalProps {
    isOpen: boolean
    title?: string
    message: string
    confirmLabel?: string
    cancelLabel?: string
    variant?: 'danger' | 'warning' | 'info'
    onConfirm: () => void
    onCancel: () => void
}

const VARIANT_STYLES: Record<string, { bg: string; color: string }> = {
    danger: { bg: 'rgba(239, 68, 68, 0.1)', color: '#ef4444' },
    warning: { bg: 'rgba(245, 158, 11, 0.1)', color: '#f59e0b' },
    info: { bg: 'rgba(139, 92, 246, 0.1)', color: 'var(--color-primary)' },
}

export function ConfirmModal({
    isOpen,
    title = 'Confirm',
    message,
    confirmLabel = 'Delete',
    cancelLabel = 'Cancel',
    variant = 'danger',
    onConfirm,
    onCancel,
}: ConfirmModalProps) {
    if (!isOpen) return null

    const v = VARIANT_STYLES[variant] || VARIANT_STYLES.danger

    return createPortal(
        <div className="modal-overlay-mobile" onClick={onCancel}>
            <div className="modal-mobile" onClick={e => e.stopPropagation()} style={{ maxWidth: 400 }}>
                <div className="modal-body-mobile" style={{ paddingTop: 28, paddingBottom: 12 }}>
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: 20,
                    }}>
                        <div style={{
                            width: 56,
                            height: 56,
                            borderRadius: '50%',
                            background: v.bg,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: v.color,
                        }}>
                            <AlertTriangle size={28} />
                        </div>
                    </div>

                    <h3 style={{
                        textAlign: 'center',
                        margin: '0 0 8px',
                        fontSize: '1.05rem',
                        fontWeight: 600,
                        color: 'var(--color-text)',
                    }}>
                        {title}
                    </h3>

                    <p style={{
                        textAlign: 'center',
                        color: 'var(--color-text-muted)',
                        fontSize: '0.875rem',
                        lineHeight: 1.5,
                        margin: '0 0 8px',
                    }}>
                        {message}
                    </p>
                </div>

                <div className="modal-footer-mobile">
                    <button className="btn-cancel" onClick={onCancel}>
                        {cancelLabel}
                    </button>
                    <button
                        className="btn-save"
                        onClick={onConfirm}
                        style={variant === 'danger' ? {
                            background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                        } : undefined}
                    >
                        {confirmLabel}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    )
}
