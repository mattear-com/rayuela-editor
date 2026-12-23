import { useState, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { X, Search, FileText, BookOpen, BookMarked, Film, GraduationCap, LucideIcon } from 'lucide-react'
import { getBuiltinTemplates, ProjectTemplate, TemplateCategory } from '../../templates'
import { BinderNode } from '../../stores/editor'
import { trackProjectCreate } from '../../services/analytics'
import './NewProjectModal.css'

interface NewProjectModalProps {
    isOpen: boolean
    onClose: () => void
    onCreateProject: (name: string, binder?: BinderNode) => void
}

// Lucide icon mapping
const templateIcons: Record<string, LucideIcon> = {
    'blank': FileText,
    'novel': BookOpen,
    'shortStory': BookMarked,
    'screenplay': Film,
    'thesis': GraduationCap,
}

export function NewProjectModal({ isOpen, onClose, onCreateProject }: NewProjectModalProps) {
    const [projectName, setProjectName] = useState('')
    const { t } = useTranslation()
    const [selectedTemplate, setSelectedTemplate] = useState<ProjectTemplate | null>(null)
    const [selectedCategory, setSelectedCategory] = useState<TemplateCategory | 'all'>('all')
    const [searchQuery, setSearchQuery] = useState('')

    const templates = useMemo(() => getBuiltinTemplates(), [])

    // Always use English for the entire modal UI and template names
    const locale = 'en'

    const filteredTemplates = useMemo(() => {
        let filtered = templates

        // Filter by category
        if (selectedCategory !== 'all') {
            filtered = filtered.filter(t => t.category === selectedCategory)
        }

        // Filter by search
        if (searchQuery.trim()) {
            const query = searchQuery.toLowerCase()
            filtered = filtered.filter(t => {
                const name = t.i18n[locale]?.name || t.i18n.en?.name || ''
                const desc = t.i18n[locale]?.description || t.i18n.en?.description || ''
                const tags = t.tags?.join(' ') || ''
                return name.toLowerCase().includes(query) ||
                    desc.toLowerCase().includes(query) ||
                    tags.toLowerCase().includes(query)
            })
        }

        return filtered
    }, [templates, selectedCategory, searchQuery, locale])

    const handleSubmit = () => {
        if (projectName.trim()) {
            // Track project creation with template name
            trackProjectCreate(selectedTemplate?.id)
            // Pass the binder directly from selected template
            onCreateProject(projectName.trim(), selectedTemplate?.binder)
            resetAndClose()
        }
    }

    const resetAndClose = () => {
        setProjectName('')
        setSelectedTemplate(null)
        setSelectedCategory('all')
        setSearchQuery('')
        onClose()
    }

    const handleTemplateClick = (template: ProjectTemplate) => {
        setSelectedTemplate(template)
        // Auto-populate name based on template if empty
        if (!projectName.trim()) {
            const templateName = template.i18n[locale]?.name || template.i18n.en?.name || 'Project'
            setProjectName(`My ${templateName}`)
        }
    }

    const categories: { key: TemplateCategory | 'all'; label: string; icon?: string }[] = [
        { key: 'all', label: 'All' },
        { key: 'fiction', label: 'Fiction' },
        { key: 'screenwriting', label: 'Screenwriting' },
        { key: 'academic', label: 'Academic' },
    ]

    if (!isOpen) return null

    return createPortal(
        <div className="modal-overlay-mobile new-project-modal-overlay" onClick={resetAndClose}>
            <div className="modal-mobile new-project-modal" onClick={e => e.stopPropagation()}>
                <div className="modal-header-mobile">
                    <h2>{t('newProjectModal.title')}</h2>
                    <button className="close-btn" onClick={resetAndClose}>
                        <X size={20} />
                    </button>
                </div>

                <div className="modal-body-mobile new-project-body">
                    {/* Category Pills */}
                    <div className="category-filter">
                        {categories.map(cat => (
                            <button
                                key={cat.key}
                                className={`category-pill ${selectedCategory === cat.key ? 'active' : ''}`}
                                onClick={() => setSelectedCategory(cat.key)}
                            >
                                {cat.label}
                            </button>
                        ))}
                    </div>

                    {/* Search */}
                    <div className="template-search">
                        <Search size={16} className="search-icon" />
                        <input
                            type="text"
                            placeholder={t('newProjectModal.searchTemplates')}
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                        />
                    </div>

                    {/* Template Grid */}
                    <div className="template-grid">
                        {filteredTemplates.map(template => {
                            const name = template.i18n[locale]?.name || template.i18n.en?.name || template.slug
                            const desc = template.i18n[locale]?.description || template.i18n.en?.description || ''
                            const isSelected = selectedTemplate?.id === template.id
                            const IconComponent = templateIcons[template.slug] || FileText

                            return (
                                <div
                                    key={template.id}
                                    className={`template-card ${isSelected ? 'selected' : ''}`}
                                    onClick={() => handleTemplateClick(template)}
                                    title={desc}
                                >
                                    <div className="template-icon-wrapper">
                                        <IconComponent size={28} className="template-icon" />
                                    </div>
                                    <div className="template-name">{name}</div>
                                </div>
                            )
                        })}
                    </div>

                    {/* Project Name Input */}
                    <div className="form-group-mobile project-name-input">
                        <label>Project name:</label>
                        <input
                            type="text"
                            value={projectName}
                            onChange={(e) => setProjectName(e.target.value)}
                            placeholder={t('newProjectModal.projectName')}
                            className="input-mobile"
                            autoFocus
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSubmit()
                                if (e.key === 'Escape') resetAndClose()
                            }}
                        />
                    </div>
                </div>

                <div className="modal-footer-mobile">
                    <button className="btn-cancel" onClick={resetAndClose}>
                        Cancel
                    </button>
                    <button
                        className="btn-save"
                        onClick={handleSubmit}
                        disabled={!projectName.trim()}
                    >
                        Create Project
                    </button>
                </div>
            </div>
        </div>,
        document.body
    )
}
