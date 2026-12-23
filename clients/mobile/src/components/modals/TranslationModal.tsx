import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Globe, Loader2 } from 'lucide-react'

const LANGUAGES = [
    { code: 'es', name: 'Español', flag: '🇪🇸' },
    { code: 'en', name: 'English', flag: '🇺🇸' },
    { code: 'pt', name: 'Português', flag: '🇧🇷' },
    { code: 'it', name: 'Italiano', flag: '🇮🇹' },
    { code: 'fr', name: 'Français', flag: '🇫🇷' },
    { code: 'de', name: 'Deutsch', flag: '🇩🇪' },
    { code: 'ja', name: '日本語', flag: '🇯🇵' },
    { code: 'zh', name: '中文', flag: '🇨🇳' },
    { code: 'ko', name: '한국어', flag: '🇰🇷' },
    { code: 'ru', name: 'Русский', flag: '🇷🇺' },
    { code: 'ar', name: 'العربية', flag: '🇸🇦' },
    { code: 'ca', name: 'Català', flag: '🏴' },
]

interface TranslationModalProps {
    isOpen: boolean
    onClose: () => void
    onTranslate: (language: string, languageName: string) => void
    isLoading: boolean
    sourceTitle: string
}

export function TranslationModal({ isOpen, onClose, onTranslate, isLoading, sourceTitle }: TranslationModalProps) {
    const [selected, setSelected] = useState<string | null>(null)

    if (!isOpen) return null

    const selectedLang = LANGUAGES.find(l => l.code === selected)

    return createPortal(
        <div className="modal-overlay-mobile" onClick={() => { if (!isLoading) onClose() }}>
            <div className="modal-mobile" onClick={e => e.stopPropagation()} style={{ maxWidth: 420 }}>
                <div className="modal-body-mobile" style={{ paddingTop: 28, paddingBottom: 16 }}>
                    {/* Icon */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 20 }}>
                        <div style={{
                            width: 56, height: 56, borderRadius: '50%',
                            background: 'rgba(139,92,246,0.1)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            color: 'var(--color-primary)',
                        }}>
                            <Globe size={28} />
                        </div>
                    </div>

                    <h3 style={{ textAlign: 'center', margin: '0 0 4px', fontSize: '1.05rem', fontWeight: 600, color: 'var(--color-text)' }}>
                        Translate Document
                    </h3>
                    <p style={{ textAlign: 'center', color: 'var(--color-text-muted)', fontSize: '0.82rem', margin: '0 0 20px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {sourceTitle}
                    </p>

                    {/* Language Grid */}
                    <div style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(3, 1fr)',
                        gap: 8,
                    }}>
                        {LANGUAGES.map(lang => (
                            <button
                                key={lang.code}
                                onClick={() => setSelected(lang.code)}
                                disabled={isLoading}
                                style={{
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'center',
                                    gap: 4,
                                    padding: '12px 4px',
                                    borderRadius: 12,
                                    border: selected === lang.code
                                        ? '2px solid var(--color-primary)'
                                        : '1px solid var(--color-border)',
                                    background: selected === lang.code
                                        ? 'rgba(139,92,246,0.1)'
                                        : 'var(--color-bg-card)',
                                    cursor: isLoading ? 'wait' : 'pointer',
                                    transition: 'all 0.15s ease',
                                    color: 'var(--color-text)',
                                    fontSize: '0.75rem',
                                }}
                            >
                                <span style={{ fontSize: '1.5rem' }}>{lang.flag}</span>
                                <span style={{ fontWeight: selected === lang.code ? 600 : 400 }}>{lang.name}</span>
                            </button>
                        ))}
                    </div>
                </div>

                <div className="modal-footer-mobile">
                    <button className="btn-cancel" onClick={onClose} disabled={isLoading}>Cancel</button>
                    <button
                        className="btn-save"
                        disabled={!selected || isLoading}
                        onClick={() => {
                            if (selected && selectedLang) {
                                onTranslate(selected, selectedLang.name)
                            }
                        }}
                        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                    >
                        {isLoading
                            ? <><Loader2 size={16} className="spin" /> Translating...</>
                            : <><Globe size={16} /> Translate</>
                        }
                    </button>
                </div>
            </div>
        </div>,
        document.body
    )
}
