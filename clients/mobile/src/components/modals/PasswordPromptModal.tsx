import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { X, Lock } from 'lucide-react'

interface PasswordPromptModalProps {
    isOpen: boolean
    onClose: () => void
    onSubmit: (password: string) => void
    filename: string
}

export function PasswordPromptModal({ isOpen, onClose, onSubmit, filename }: PasswordPromptModalProps) {
    const { t } = useTranslation()
    const [password, setPassword] = useState('')

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault()
        if (password.trim()) {
            onSubmit(password)
            setPassword('')
        }
    }

    if (!isOpen) return null

    return createPortal(
        <div className="modal-overlay-mobile" onClick={onClose}>
            <div className="modal-mobile" onClick={e => e.stopPropagation()}>
                <div className="modal-header-mobile">
                    <h2>{t('passwordPrompt.title')}</h2>
                    <button className="close-btn" onClick={onClose}>
                        <X size={20} />
                    </button>
                </div>

                <form onSubmit={handleSubmit}>
                    <div className="modal-body-mobile">
                        <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            marginBottom: '20px'
                        }}>
                            <div style={{
                                width: '60px',
                                height: '60px',
                                borderRadius: '50%',
                                background: 'rgba(139, 92, 246, 0.1)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: 'var(--color-primary)'
                            }}>
                                <Lock size={30} />
                            </div>
                        </div>

                        <p style={{
                            textAlign: 'center',
                            color: 'var(--color-text-muted)',
                            marginBottom: '24px'
                        }}>
                            This project file is encrypted. Please enter the password to open:
                        </p>

                        <p style={{
                            textAlign: 'center',
                            fontWeight: 600,
                            color: 'var(--color-text)',
                            marginBottom: '24px',
                            fontSize: '0.875rem'
                        }}>
                            {filename}
                        </p>

                        <div className="form-group-mobile">
                            <label>{t('passwordPrompt.password')}</label>
                            <input
                                type="password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                placeholder={t('passwordPrompt.enterPassword')}
                                className="input-mobile"
                                autoFocus
                            />
                        </div>
                    </div>

                    <div className="modal-footer-mobile">
                        <button type="button" className="btn-cancel" onClick={onClose}>
                            Cancel
                        </button>
                        <button
                            type="submit"
                            className="btn-save"
                            disabled={!password.trim()}
                        >
                            Unlock
                        </button>
                    </div>
                </form>
            </div>
        </div>,
        document.body
    )
}
