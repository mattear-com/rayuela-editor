import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import type { Entity } from '../../stores/entities'
import { entityTypeLabels } from '../../stores/entities'

interface EntityTooltipProps {
    entity: Entity | null
    isOpen: boolean
    onClose: () => void
    onEdit?: (entity: Entity) => void
}

export function EntityTooltip({ entity, isOpen, onClose, onEdit }: EntityTooltipProps) {
    const { t } = useTranslation()
    if (!isOpen || !entity) return null

    const typeInfo = entityTypeLabels[entity.type]

    return createPortal(
        <div className="modal-overlay-mobile" onClick={onClose}>
            <div className="entity-tooltip-modal" onClick={(e) => e.stopPropagation()}>
                <div className="modal-header-mobile">
                    <div className="entity-tooltip-title">
                        <span className="entity-tooltip-emoji">{typeInfo.emoji}</span>
                        <h2>{entity.name}</h2>
                    </div>
                    <button className="close-btn" onClick={onClose}>
                        <X size={20} />
                    </button>
                </div>

                <div className="modal-body-mobile" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
                    <div className="entity-tooltip-type">
                        {typeInfo.label}
                    </div>

                    {/* Entity Image */}
                    {entity.image && (
                        <div className="entity-tooltip-section">
                            <img
                                src={entity.image}
                                alt={entity.name}
                                style={{
                                    width: '100%',
                                    maxWidth: '200px',
                                    height: 'auto',
                                    maxHeight: '200px',
                                    objectFit: 'cover',
                                    borderRadius: '12px',
                                    border: '2px solid var(--color-border)'
                                }}
                            />
                        </div>
                    )}

                    {entity.description && (
                        <div className="entity-tooltip-section">
                            <h4>{t('entityTooltip.description')}</h4>
                            <p style={{ maxHeight: '120px', overflowY: 'auto' }}>{entity.description}</p>
                        </div>
                    )}

                    {entity.notes && (
                        <div className="entity-tooltip-section">
                            <h4>{t('entityTooltip.notes')}</h4>
                            <p style={{ maxHeight: '150px', overflowY: 'auto' }}>{entity.notes}</p>
                        </div>
                    )}

                    {entity.tags && entity.tags.length > 0 && (
                        <div className="entity-tooltip-section">
                            <h4>{t('entityTooltip.tags')}</h4>
                            <div className="entity-tooltip-tags">
                                {entity.tags.map((tag, i) => (
                                    <span key={i} className="entity-tag">{tag}</span>
                                ))}
                            </div>
                        </div>
                    )}

                    {entity.urls && entity.urls.length > 0 && (
                        <div className="entity-tooltip-section">
                            <h4>{t('entityTooltip.urls')}</h4>
                            <div className="entity-tooltip-urls">
                                {entity.urls.map((url, i) => (
                                    <a key={i} href={url} target="_blank" rel="noopener noreferrer">
                                        {url}
                                    </a>
                                ))}
                            </div>
                        </div>
                    )}
                </div>

                {onEdit && (
                    <div className="modal-footer-mobile">
                        <button className="btn-save" onClick={() => onEdit(entity)}>
                            Edit Entity
                        </button>
                    </div>
                )}
            </div>
        </div>,
        document.body
    )
}
