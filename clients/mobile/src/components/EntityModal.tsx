import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'

import { X, Save, ImagePlus, Trash2 } from 'lucide-react'
import { useEntitiesStore, type EntityType, type Entity } from '../stores/entities'
import { trackEntity } from '../services/telemetry'

const entityTypes: { type: EntityType; emoji: string }[] = [
    { type: 'character', emoji: '👤' },
    { type: 'place', emoji: '📍' },
    { type: 'memory', emoji: '💭' },
    { type: 'thing', emoji: '📦' },
]

interface EntityModalProps {
    isOpen: boolean
    onClose: () => void
    initialName?: string
    projectId: string
    editEntity?: Entity | null
}

export function EntityModal({ isOpen, onClose, initialName = '', projectId, editEntity }: EntityModalProps) {
    // const { t } = useTranslation()
    const { addEntity, updateEntity } = useEntitiesStore()

    const [name, setName] = useState('')
    const [type, setType] = useState<EntityType>('character')
    const [description, setDescription] = useState('')
    const [notes, setNotes] = useState('')
    const [tags, setTags] = useState<string[]>([])
    const [image, setImage] = useState<string>('')

    useEffect(() => {
        if (isOpen) {
            if (editEntity) {
                setName(editEntity.name)
                setType(editEntity.type)
                setDescription(editEntity.description || '')
                setNotes(editEntity.notes || '')
                setTags(editEntity.tags || [])
                setImage(editEntity.image || '')
            } else {
                setName(initialName)
                setType('character')
                setDescription('')
                setNotes('')
                setTags([])
                setImage('')
            }
        }
    }, [editEntity, initialName, isOpen])

    const handleSave = () => {
        if (!name.trim()) return

        const cleanTags = tags.filter(t => t.trim().length > 0)

        if (editEntity) {
            updateEntity(editEntity.id, {
                name: name.trim(),
                type,
                description,
                notes,
                tags: cleanTags,
                image: image || undefined,
            })
        } else {
            addEntity({
                name: name.trim(),
                type,
                description,
                notes,
                tags: cleanTags,
                image: image || undefined,
                projectId,
            })
            trackEntity('create')
        }
        onClose()
    }

    if (!isOpen) return null


    return createPortal(
        <div className="modal-overlay-mobile" onClick={onClose}>
            <div className="modal-mobile" onClick={e => e.stopPropagation()}>
                <div className="modal-header-mobile">
                    <h2>{editEntity ? 'Edit Entity' : 'New Entity'}</h2>
                    <button className="close-btn" onClick={onClose}>
                        <X size={20} />
                    </button>
                </div>

                <div className="modal-body-mobile">
                    {/* Type Selector */}
                    <div className="form-group-mobile horizontal-scroll">
                        {entityTypes.map(({ type: entityType, emoji }) => (
                            <button
                                key={entityType}
                                className={`type-btn ${type === entityType ? 'active' : ''}`}
                                onClick={() => setType(entityType)}
                            >
                                <span className="emoji">{emoji}</span>
                                <span className="label">{entityType}</span>
                            </button>
                        ))}
                    </div>

                    {/* Name */}
                    <div className="form-group-mobile">
                        <label>Name</label>
                        <input
                            type="text"
                            value={name}
                            onChange={e => setName(e.target.value)}
                            placeholder="Entity Name"
                            className="input-mobile"
                            autoFocus
                        />
                    </div>

                    {/* Description */}
                    <div className="form-group-mobile">
                        <label>Description</label>
                        <textarea
                            value={description}
                            onChange={e => setDescription(e.target.value)}
                            placeholder="Short description..."
                            rows={2}
                            className="textarea-mobile"
                        />
                    </div>

                    {/* Notes */}
                    <div className="form-group-mobile">
                        <label>Notes</label>
                        <textarea
                            value={notes}
                            onChange={e => setNotes(e.target.value)}
                            placeholder="Detailed notes..."
                            rows={4}
                            className="textarea-mobile"
                        />
                    </div>

                    {/* Image Upload */}
                    <div className="form-group-mobile">
                        <label>Image</label>
                        {image ? (
                            <div className="entity-image-preview">
                                <img src={image} alt="Entity" />
                                <button
                                    type="button"
                                    className="entity-image-remove"
                                    onClick={() => setImage('')}
                                >
                                    <Trash2 size={16} />
                                </button>
                            </div>
                        ) : (
                            <div
                                className="entity-image-upload"
                                onClick={() => {
                                    const input = document.createElement('input')
                                    input.type = 'file'
                                    input.accept = 'image/*'
                                    input.onchange = async (e) => {
                                        const file = (e.target as HTMLInputElement).files?.[0]
                                        if (file) {
                                            const reader = new FileReader()
                                            reader.onloadend = () => {
                                                setImage(reader.result as string)
                                            }
                                            reader.readAsDataURL(file)
                                        }
                                    }
                                    input.click()
                                }}
                                onDragOver={(e) => {
                                    e.preventDefault()
                                    e.stopPropagation()
                                    e.currentTarget.classList.add('drag-over')
                                }}
                                onDragLeave={(e) => {
                                    e.preventDefault()
                                    e.stopPropagation()
                                    e.currentTarget.classList.remove('drag-over')
                                }}
                                onDrop={(e) => {
                                    e.preventDefault()
                                    e.stopPropagation()
                                    e.currentTarget.classList.remove('drag-over')
                                    const file = e.dataTransfer.files?.[0]
                                    if (file && file.type.startsWith('image/')) {
                                        const reader = new FileReader()
                                        reader.onloadend = () => {
                                            setImage(reader.result as string)
                                        }
                                        reader.readAsDataURL(file)
                                    }
                                }}
                            >
                                <ImagePlus size={24} />
                                <span>Click or drag image here</span>
                            </div>
                        )}
                    </div>
                </div>

                <div className="modal-footer-mobile">
                    <button className="btn-cancel" onClick={onClose}>Cancel</button>
                    <button
                        className="btn-save"
                        onClick={handleSave}
                        disabled={!name.trim()}
                    >
                        <Save size={16} /> Save
                    </button>
                </div>
            </div>

            <style>{`
                .modal-overlay-mobile {
                    position: fixed;
                    top: 0;
                    left: 0;
                    right: 0;
                    bottom: 0;
                    background: rgba(0, 0, 0, 0.5);
                    backdrop-filter: blur(4px);
                    z-index: 9999; /* High z-index to stay on top */
                    display: flex;
                    align-items: flex-end; /* Bottom sheet style */
                    justify-content: center;
                }

                .modal-mobile {
                    width: 100%;
                    max-width: 600px;
                    background: var(--color-bg-card);
                    border-top-left-radius: 20px;
                    border-top-right-radius: 20px;
                    display: flex;
                    flex-direction: column;
                    max-height: 90vh;
                    box-shadow: 0 -4px 20px rgba(0, 0, 0, 0.2);
                    animation: slideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1);
                }

                @keyframes slideUp {
                    from { transform: translateY(100%); }
                    to { transform: translateY(0); }
                }

                .modal-header-mobile {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    padding: 16px 20px;
                    border-bottom: 1px solid var(--color-border);
                }
                .modal-header-mobile h2 {
                    font-size: 1.125rem;
                    font-weight: 600;
                    margin: 0;
                }
                .close-btn {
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
                }

                .modal-body-mobile {
                    padding: 20px;
                    overflow-y: auto;
                    display: flex;
                    flex-direction: column;
                    gap: 20px;
                }

                .form-group-mobile {
                    display: flex;
                    flex-direction: column;
                    gap: 8px;
                }
                .form-group-mobile label {
                    font-size: 0.8125rem;
                    font-weight: 500;
                    color: var(--color-text-muted);
                    text-transform: uppercase;
                }

                .input-mobile, .textarea-mobile {
                    width: 100%;
                    padding: 12px;
                    background: var(--color-bg-secondary);
                    border: 1px solid var(--color-border);
                    border-radius: 12px;
                    color: var(--color-text);
                    font-size: 0.9375rem;
                    font-family: inherit;
                }
                .input-mobile:focus, .textarea-mobile:focus {
                    outline: none;
                    border-color: var(--color-primary);
                    background: var(--color-bg-card);
                }

                .horizontal-scroll {
                    flex-direction: row;
                    flex-wrap: nowrap;
                    overflow-x: auto;
                    overflow-y: hidden;
                    padding-bottom: 8px;
                    gap: 10px;
                    scrollbar-width: none; /* Firefox */
                    -ms-overflow-style: none; /* IE/Edge */
                    -webkit-overflow-scrolling: touch;
                    min-height: 90px; /* Fixed height to prevent collapse */
                    flex-shrink: 0; /* Prevent compression */
                }
                .horizontal-scroll::-webkit-scrollbar {
                    display: none; /* Chrome/Safari */
                }
                .type-btn {
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justify-content: center;
                    padding: 12px 16px;
                    min-width: 80px;
                    background: var(--color-bg-secondary);
                    border: 2px solid var(--color-border);
                    border-radius: 12px;
                    cursor: pointer;
                    transition: all 0.2s ease;
                    color: var(--color-text);
                }
                .type-btn.active {
                    background: rgba(139, 92, 246, 0.15);
                    border-color: var(--color-primary);
                    border-width: 2px;
                }
                .type-btn:not(.active):active {
                    transform: scale(0.96);
                }
                .emoji { 
                    font-size: 2rem; 
                    margin-bottom: 6px; 
                }
                .label { 
                    font-size: 0.875rem; 
                    font-weight: 600; 
                    text-transform: capitalize;
                    color: var(--color-text);
                }
                .type-btn.active .label {
                    color: var(--color-primary);
                }

                .modal-footer-mobile {
                    padding: 16px 20px;
                    border-top: 1px solid var(--color-border);
                    display: flex;
                    gap: 12px;
                    padding-bottom: calc(16px + env(safe-area-inset-bottom));
                }

                .btn-cancel {
                    flex: 1;
                    padding: 12px;
                    background: transparent;
                    border: 1px solid var(--color-border);
                    border-radius: 12px;
                    color: var(--color-text);
                    font-weight: 500;
                    cursor: pointer;
                }
                .btn-save {
                    flex: 2;
                    padding: 12px;
                    background: var(--color-primary);
                    color: white;
                    border: none;
                    border-radius: 12px;
                    font-weight: 600;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    gap: 8px;
                    cursor: pointer;
                }
                .btn-save:disabled {
                    opacity: 0.5;
                    cursor: not-allowed;
                }

                /* Entity Image Upload Styles */
                .entity-image-preview {
                    position: relative;
                    width: 100%;
                    max-width: 200px;
                    border-radius: 12px;
                    overflow: hidden;
                    border: 2px solid var(--color-border);
                }
                .entity-image-preview img {
                    width: 100%;
                    height: auto;
                    display: block;
                    max-height: 200px;
                    object-fit: cover;
                }
                .entity-image-remove {
                    position: absolute;
                    top: 8px;
                    right: 8px;
                    width: 32px;
                    height: 32px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    background: rgba(239, 68, 68, 0.9);
                    border: none;
                    border-radius: 50%;
                    color: white;
                    cursor: pointer;
                    transition: all 0.2s ease;
                }
                .entity-image-remove:hover {
                    background: rgba(220, 38, 38, 1);
                    transform: scale(1.1);
                }
                .entity-image-upload {
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justify-content: center;
                    gap: 8px;
                    padding: 24px;
                    background: var(--color-bg-secondary);
                    border: 2px dashed var(--color-border);
                    border-radius: 12px;
                    color: var(--color-text-muted);
                    cursor: pointer;
                    transition: all 0.2s ease;
                }
                .entity-image-upload:hover,
                .entity-image-upload.drag-over {
                    border-color: var(--color-primary);
                    color: var(--color-primary);
                    background: rgba(139, 92, 246, 0.1);
                }
                .entity-image-upload.drag-over {
                    border-color: var(--color-primary);
                    background: rgba(139, 92, 246, 0.2);
                    transform: scale(1.02);
                }
                .entity-image-upload span {
                    font-size: 0.875rem;
                    font-weight: 500;
                }
            `}</style>
        </div>,
        document.body
    )
}
