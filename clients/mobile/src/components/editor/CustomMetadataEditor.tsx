/**
 * Custom Metadata Editor
 * 
 * Renders dynamic custom fields for a document based on
 * project-level field definitions. Supports text, checkbox,
 * dropdown, date, and number field types.
 * Also includes Labels and Keywords management.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
    Plus, X, Tag, Hash,
    Type, Trash2
} from 'lucide-react'
import { useEditorStore, generateId } from '../../stores/editor'
import type { CustomField, Label } from '../../stores/editor'
import './CustomMetadataEditor.css'

interface CustomMetadataEditorProps {
    documentId: string
    projectId: string
}

// Predefined label colors
const LABEL_COLORS = [
    '#ef4444', '#f97316', '#f59e0b', '#eab308',
    '#84cc16', '#22c55e', '#10b981', '#06b6d4',
    '#3b82f6', '#6366f1', '#8b5cf6', '#a855f7',
    '#d946ef', '#ec4899', '#f43f5e', '#78716c'
]

export function CustomMetadataEditor({ documentId, projectId }: CustomMetadataEditorProps) {
    const { t } = useTranslation()
    const {
        projects, documents,
        addCustomField, removeCustomField, updateDocCustomMetadata,
        addLabel, toggleDocLabel,
        addDocKeyword, removeDocKeyword
    } = useEditorStore()

    const project = projects.find(p => p.id === projectId)
    const doc = documents.get(documentId)

    const [showAddField, setShowAddField] = useState(false)
    const [newFieldName, setNewFieldName] = useState('')
    const [newFieldType, setNewFieldType] = useState<CustomField['type']>('text')
    const [newFieldOptions, setNewFieldOptions] = useState('')
    const [showAddLabel, setShowAddLabel] = useState(false)
    const [newLabelName, setNewLabelName] = useState('')
    const [newLabelColor, setNewLabelColor] = useState(LABEL_COLORS[0])
    const [newKeyword, setNewKeyword] = useState('')

    if (!project || !doc) return null

    const customFields = project.metadata.customFields || []
    const projectLabels = project.metadata.labels || []
    const docLabels = doc.labels || []
    const docKeywords = doc.keywords || []
    const docMeta = doc.customMetadata || {}

    const handleAddField = () => {
        if (!newFieldName.trim()) return
        const field: CustomField = {
            id: generateId(),
            name: newFieldName.trim(),
            type: newFieldType,
            options: newFieldType === 'dropdown' ? newFieldOptions.split(',').map(o => o.trim()).filter(Boolean) : undefined,
        }
        addCustomField(projectId, field)
        setNewFieldName('')
        setNewFieldOptions('')
        setShowAddField(false)
    }

    const handleAddLabel = () => {
        if (!newLabelName.trim()) return
        const label: Label = {
            id: generateId(),
            name: newLabelName.trim(),
            color: newLabelColor,
        }
        addLabel(projectId, label)
        setNewLabelName('')
        setShowAddLabel(false)
    }

    const handleAddKeyword = () => {
        if (!newKeyword.trim() || docKeywords.includes(newKeyword.trim())) return
        addDocKeyword(documentId, newKeyword.trim())
        setNewKeyword('')
    }

    return (
        <div className="custom-metadata-editor">
            {/* Labels Section */}
            <div className="cmd-section">
                <div className="cmd-section-header">
                    <Tag size={13} />
                    <span>{t('customMetadata.labels')}</span>
                    <button className="cmd-add-btn" onClick={() => setShowAddLabel(!showAddLabel)}>
                        <Plus size={12} />
                    </button>
                </div>

                <div className="labels-grid">
                    {projectLabels.map(label => (
                        <button
                            key={label.id}
                            className={`label-chip ${docLabels.includes(label.id) ? 'active' : ''}`}
                            onClick={() => toggleDocLabel(documentId, label.id)}
                            style={{ '--label-color': label.color } as React.CSSProperties}
                        >
                            <span className="label-dot" style={{ background: label.color }} />
                            {label.name}
                        </button>
                    ))}
                    {projectLabels.length === 0 && (
                        <span className="cmd-empty">No labels defined yet</span>
                    )}
                </div>

                {showAddLabel && (
                    <div className="cmd-add-form">
                        <input
                            value={newLabelName}
                            onChange={e => setNewLabelName(e.target.value)}
                            placeholder={t('customMetadata.labelName')}
                            className="cmd-input"
                            onKeyDown={e => e.key === 'Enter' && handleAddLabel()}
                            autoFocus
                        />
                        <div className="color-picker-row">
                            {LABEL_COLORS.map(c => (
                                <button
                                    key={c}
                                    className={`color-swatch ${newLabelColor === c ? 'active' : ''}`}
                                    style={{ background: c }}
                                    onClick={() => setNewLabelColor(c)}
                                />
                            ))}
                        </div>
                        <div className="cmd-form-actions">
                            <button className="btn-add" onClick={handleAddLabel}>Add Label</button>
                            <button className="btn-cancel" onClick={() => setShowAddLabel(false)}>Cancel</button>
                        </div>
                    </div>
                )}
            </div>

            {/* Keywords Section */}
            <div className="cmd-section">
                <div className="cmd-section-header">
                    <Hash size={13} />
                    <span>{t('customMetadata.keywords')}</span>
                </div>
                <div className="keywords-row">
                    {docKeywords.map(kw => (
                        <span key={kw} className="keyword-chip">
                            {kw}
                            <button onClick={() => removeDocKeyword(documentId, kw)}>
                                <X size={10} />
                            </button>
                        </span>
                    ))}
                    <div className="keyword-input-row">
                        <input
                            value={newKeyword}
                            onChange={e => setNewKeyword(e.target.value)}
                            placeholder={t('customMetadata.addKeyword')}
                            className="keyword-input"
                            onKeyDown={e => e.key === 'Enter' && handleAddKeyword()}
                        />
                    </div>
                </div>
            </div>

            {/* Custom Fields Section */}
            <div className="cmd-section">
                <div className="cmd-section-header">
                    <Type size={13} />
                    <span>{t('customMetadata.customFields')}</span>
                    <button className="cmd-add-btn" onClick={() => setShowAddField(!showAddField)}>
                        <Plus size={12} />
                    </button>
                </div>

                {customFields.map(field => (
                    <div key={field.id} className="custom-field-row">
                        <label className="field-label">{field.name}</label>
                        <div className="field-input-wrapper">
                            {field.type === 'text' && (
                                <input
                                    className="cmd-input"
                                    value={(docMeta[field.id] as string) || ''}
                                    onChange={e => updateDocCustomMetadata(documentId, field.id, e.target.value)}
                                    placeholder="—"
                                />
                            )}
                            {field.type === 'number' && (
                                <input
                                    type="number"
                                    className="cmd-input"
                                    value={(docMeta[field.id] as number) || ''}
                                    onChange={e => updateDocCustomMetadata(documentId, field.id, Number(e.target.value))}
                                />
                            )}
                            {field.type === 'checkbox' && (
                                <label className="checkbox-wrapper">
                                    <input
                                        type="checkbox"
                                        checked={!!docMeta[field.id]}
                                        onChange={e => updateDocCustomMetadata(documentId, field.id, e.target.checked)}
                                    />
                                    <span className="checkmark" />
                                </label>
                            )}
                            {field.type === 'dropdown' && (
                                <select
                                    className="cmd-select"
                                    value={(docMeta[field.id] as string) || ''}
                                    onChange={e => updateDocCustomMetadata(documentId, field.id, e.target.value)}
                                >
                                    <option value="">— Select —</option>
                                    {(field.options || []).map(opt => (
                                        <option key={opt} value={opt}>{opt}</option>
                                    ))}
                                </select>
                            )}
                            {field.type === 'date' && (
                                <input
                                    type="date"
                                    className="cmd-input"
                                    value={(docMeta[field.id] as string) || ''}
                                    onChange={e => updateDocCustomMetadata(documentId, field.id, e.target.value)}
                                />
                            )}
                            <button
                                className="field-delete"
                                onClick={() => removeCustomField(projectId, field.id)}
                                title={t('customMetadata.removeField')}
                            >
                                <Trash2 size={11} />
                            </button>
                        </div>
                    </div>
                ))}

                {customFields.length === 0 && !showAddField && (
                    <span className="cmd-empty">No custom fields — click + to create</span>
                )}

                {showAddField && (
                    <div className="cmd-add-form">
                        <input
                            value={newFieldName}
                            onChange={e => setNewFieldName(e.target.value)}
                            placeholder={t('customMetadata.fieldName')}
                            className="cmd-input"
                            autoFocus
                        />
                        <div className="field-type-select">
                            <select
                                value={newFieldType}
                                onChange={e => setNewFieldType(e.target.value as CustomField['type'])}
                                className="cmd-select"
                            >
                                <option value="text">{t('customMetadata.text')}</option>
                                <option value="number">{t('customMetadata.number')}</option>
                                <option value="checkbox">{t('customMetadata.checkbox')}</option>
                                <option value="dropdown">{t('customMetadata.dropdown')}</option>
                                <option value="date">{t('customMetadata.date')}</option>
                            </select>
                        </div>
                        {newFieldType === 'dropdown' && (
                            <input
                                value={newFieldOptions}
                                onChange={e => setNewFieldOptions(e.target.value)}
                                placeholder={t('customMetadata.optionsPlaceholder')}
                                className="cmd-input"
                            />
                        )}
                        <div className="cmd-form-actions">
                            <button className="btn-add" onClick={handleAddField}>Add Field</button>
                            <button className="btn-cancel" onClick={() => setShowAddField(false)}>Cancel</button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    )
}
