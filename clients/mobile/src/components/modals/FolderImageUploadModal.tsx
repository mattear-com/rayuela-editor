import { useState, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { X, Upload, Image as ImageIcon } from 'lucide-react'
import { useEditorStore, type FolderImage } from '../../stores/editor'

interface FolderImageUploadModalProps {
    isOpen: boolean
    onClose: () => void
    folderId: string
    projectId: string
}

export function FolderImageUploadModal({ isOpen, onClose, folderId, projectId }: FolderImageUploadModalProps) {
    const { t } = useTranslation()
    const [isDragging, setIsDragging] = useState(false)
    const [preview, setPreview] = useState<string | null>(null)
    const [fileName, setFileName] = useState('')
    const fileInputRef = useRef<HTMLInputElement>(null)
    const { addFolderImage } = useEditorStore()

    if (!isOpen) return null

    const handleFile = (file: File) => {
        if (!file.type.startsWith('image/')) {
            alert('Please select an image file (JPG, PNG, GIF)')
            return
        }

        // Max 5MB
        if (file.size > 5 * 1024 * 1024) {
            alert('Image must be less than 5MB')
            return
        }

        const reader = new FileReader()
        reader.onload = (e) => {
            setPreview(e.target?.result as string)
            setFileName(file.name.replace(/\.[^/.]+$/, ''))
        }
        reader.readAsDataURL(file)
    }

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault()
        setIsDragging(false)
        const file = e.dataTransfer.files[0]
        if (file) handleFile(file)
    }

    const handleSave = () => {
        if (!preview || !fileName) return

        const image: FolderImage = {
            id: crypto.randomUUID(),
            name: fileName,
            data: preview,
            hotspots: [],
            createdAt: new Date().toISOString()
        }

        addFolderImage(projectId, folderId, image)
        onClose()
        setPreview(null)
        setFileName('')
    }

    return createPortal(
        <div className="modal-backdrop-mobile" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <div className="modal-content-mobile" style={{ maxWidth: 500 }}>
                <div className="modal-header-mobile">
                    <h2><ImageIcon size={20} /> Add Image to Folder</h2>
                    <button className="modal-close-btn" onClick={onClose}>
                        <X size={20} />
                    </button>
                </div>

                <div className="modal-body-mobile">
                    {!preview ? (
                        <div
                            className={`drop-zone ${isDragging ? 'dragging' : ''}`}
                            style={{
                                border: '2px dashed var(--color-border)',
                                borderRadius: 12,
                                padding: 40,
                                textAlign: 'center',
                                cursor: 'pointer',
                                background: isDragging ? 'rgba(139, 92, 246, 0.1)' : 'transparent',
                                transition: 'all 0.2s'
                            }}
                            onDragOver={(e) => { e.preventDefault(); setIsDragging(true) }}
                            onDragLeave={() => setIsDragging(false)}
                            onDrop={handleDrop}
                            onClick={() => fileInputRef.current?.click()}
                        >
                            <Upload size={48} style={{ opacity: 0.5, marginBottom: 16 }} />
                            <p style={{ margin: 0, fontSize: '1rem' }}>
                                Drag & drop an image here
                            </p>
                            <p style={{ margin: '8px 0 0', opacity: 0.6, fontSize: '0.85rem' }}>
                                or click to browse (JPG, PNG, max 5MB)
                            </p>
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/*"
                                style={{ display: 'none' }}
                                onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
                            />
                        </div>
                    ) : (
                        <div>
                            <img
                                src={preview}
                                alt={t('imageUpload.preview')}
                                style={{
                                    width: '100%',
                                    maxHeight: 300,
                                    objectFit: 'contain',
                                    borderRadius: 8,
                                    marginBottom: 16
                                }}
                            />
                            <input
                                type="text"
                                value={fileName}
                                onChange={(e) => setFileName(e.target.value)}
                                placeholder={t('imageUpload.imageName')}
                                style={{
                                    width: '100%',
                                    padding: '12px 16px',
                                    borderRadius: 8,
                                    border: '1px solid var(--color-border)',
                                    background: 'var(--color-bg)',
                                    color: 'var(--color-text)',
                                    fontSize: '1rem'
                                }}
                            />
                        </div>
                    )}
                </div>

                <div style={{
                    display: 'flex',
                    gap: 12,
                    padding: '16px 20px',
                    borderTop: '1px solid var(--color-border)',
                    justifyContent: 'flex-end'
                }}>
                    <button
                        onClick={onClose}
                        style={{
                            padding: '10px 20px',
                            borderRadius: 8,
                            border: '1px solid var(--color-border)',
                            background: 'transparent',
                            color: 'var(--color-text)',
                            fontSize: '0.9rem',
                            cursor: 'pointer'
                        }}
                    >
                        Cancel
                    </button>
                    <button
                        onClick={handleSave}
                        disabled={!preview || !fileName}
                        style={{
                            padding: '10px 20px',
                            borderRadius: 8,
                            border: 'none',
                            background: !preview || !fileName ? 'rgba(139, 92, 246, 0.3)' : 'var(--color-primary)',
                            color: 'white',
                            fontSize: '0.9rem',
                            cursor: !preview || !fileName ? 'not-allowed' : 'pointer',
                            fontWeight: 500
                        }}
                    >
                        Add Image
                    </button>
                </div>
            </div>
        </div>,
        document.body
    )
}
