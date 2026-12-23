/**
 * Collections Panel — Smart Folders
 * 
 * Static collections (manually curated lists) and
 * dynamic collections (filter-based smart folders).
 */
import { useState, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
    FolderSearch, FolderPlus, FileText, Trash2,
    Search
} from 'lucide-react'
import { useEditorStore, generateId } from '../../stores/editor'
import type { Collection, Document, BinderNode } from '../../stores/editor'
import './CollectionsPanel.css'

interface CollectionsPanelProps {
    projectId: string
    onSelectDocument: (docId: string) => void
}

export function CollectionsPanel({ projectId, onSelectDocument }: CollectionsPanelProps) {
    const { t } = useTranslation()
    const {
        projects, documents,
        addCollection, removeCollection
    } = useEditorStore()

    const project = projects.find(p => p.id === projectId)
    const collections = project?.metadata.collections || []
    const projectLabels = project?.metadata.labels || []

    const [selectedCollection, setSelectedCollection] = useState<string | null>(null)
    const [showCreateWizard, setShowCreateWizard] = useState(false)
    const [newName, setNewName] = useState('')
    const [newType, setNewType] = useState<'static' | 'dynamic'>('dynamic')
    const [filterStatus, setFilterStatus] = useState('')
    const [filterLabels, setFilterLabels] = useState<string[]>([])
    const [filterKeywords, setFilterKeywords] = useState('')
    const [filterText, setFilterText] = useState('')

    // Get all documents from the binder (recursive flatten).
    // The documents map is global (it also holds other projects' documents),
    // so walk THIS project's binder instead of dumping the whole map.
    const allDocs = useMemo(() => {
        const docs: Document[] = []
        const seen = new Set<string>()
        const traverse = (node: BinderNode) => {
            const doc = documents.get(node.documentId || node.id)
            if (doc && !seen.has(doc.id)) {
                seen.add(doc.id)
                docs.push(doc)
            }
            node.children?.forEach(traverse)
        }
        if (project) traverse(project.binder)
        return docs
    }, [documents, project])

    // Resolve collection to matching documents
    const resolveCollection = (collection: Collection): Document[] => {
        if (collection.type === 'static') {
            const inProject = new Set(allDocs.map(d => d.id))
            return (collection.documentIds || [])
                .map(id => documents.get(id))
                .filter((d): d is Document => !!d && inProject.has(d.id))
        }

        // Dynamic: apply filters
        const filters = collection.filters
        if (!filters) return allDocs

        return allDocs.filter(doc => {
            // The store saves the "None" status as undefined
            if (filters.status && (doc.status || 'None') !== filters.status) return false
            if (filters.labels && filters.labels.length > 0) {
                const docLabels = doc.labels || []
                if (!filters.labels.some(l => docLabels.includes(l))) return false
            }
            if (filters.keywords && filters.keywords.length > 0) {
                const docKws = doc.keywords || []
                if (!filters.keywords.some((k: string) => docKws.includes(k))) return false
            }
            if (filters.textContains) {
                const searchLower = filters.textContains.toLowerCase()
                const titleMatch = doc.title.toLowerCase().includes(searchLower)
                // Search the text, not the markup ("strong" or "class" would match every doc)
                const contentMatch = doc.content.replace(/<[^>]*>/g, ' ').toLowerCase().includes(searchLower)
                if (!titleMatch && !contentMatch) return false
            }
            return true
        })
    }

    const selectedCol = collections.find(c => c.id === selectedCollection)
    const matchingDocs = selectedCol ? resolveCollection(selectedCol) : []

    const handleCreate = () => {
        if (!newName.trim()) return

        const collection: Collection = {
            id: generateId(),
            name: newName.trim(),
            type: newType,
            ...(newType === 'dynamic' ? {
                filters: {
                    status: filterStatus || undefined,
                    labels: filterLabels.length > 0 ? filterLabels : undefined,
                    keywords: filterKeywords ? filterKeywords.split(',').map((k: string) => k.trim()).filter(Boolean) : undefined,
                    textContains: filterText || undefined,
                }
            } : {
                documentIds: []
            })
        }

        addCollection(projectId, collection)
        setNewName('')
        setFilterStatus('')
        setFilterLabels([])
        setFilterKeywords('')
        setFilterText('')
        setShowCreateWizard(false)
        setSelectedCollection(collection.id)
    }

    if (!project) return null

    return (
        <div className="collections-panel">
            <div className="collections-header">
                <h3>{t('collections.title')}</h3>
                <button
                    className="collections-add"
                    onClick={() => setShowCreateWizard(!showCreateWizard)}
                    title={t('collections.newCollection')}
                >
                    <FolderPlus size={15} />
                </button>
            </div>

            {/* Collection list */}
            <div className="collections-list">
                {collections.map(col => (
                    <div
                        key={col.id}
                        className={`collection-item ${selectedCollection === col.id ? 'active' : ''}`}
                        onClick={() => setSelectedCollection(selectedCollection === col.id ? null : col.id)}
                    >
                        <div className="collection-icon">
                            {col.type === 'dynamic' ? <FolderSearch size={14} /> : <FolderPlus size={14} />}
                        </div>
                        <span className="collection-name">{col.name}</span>
                        <span className="collection-count">
                            {resolveCollection(col).length}
                        </span>
                        <button
                            className="collection-delete"
                            onClick={e => { e.stopPropagation(); removeCollection(projectId, col.id) }}
                        >
                            <Trash2 size={11} />
                        </button>
                    </div>
                ))}
                {collections.length === 0 && !showCreateWizard && (
                    <div className="collections-empty">
                        <FolderSearch size={24} />
                        <p>{t('collections.noCollections')}</p>
                        <button onClick={() => setShowCreateWizard(true)}>{t('collections.createFirst')}</button>
                    </div>
                )}
            </div>

            {/* Selected collection: show matching docs */}
            {selectedCol && (
                <div className="collection-matches">
                    <h4>{selectedCol.name} ({matchingDocs.length} docs)</h4>
                    {matchingDocs.map(doc => (
                        <div
                            key={doc.id}
                            className="collection-doc"
                            onClick={() => onSelectDocument(doc.id)}
                        >
                            <FileText size={13} />
                            <span>{doc.title}</span>
                            <span className="doc-word-count">{doc.wordCount.toLocaleString()} w</span>
                        </div>
                    ))}
                    {matchingDocs.length === 0 && (
                        <p className="no-matches">No documents match filters</p>
                    )}
                </div>
            )}

            {/* Create wizard */}
            {showCreateWizard && (
                <div className="collection-wizard">
                    <h4>{t('collections.newCollectionTitle')}</h4>
                    <input
                        value={newName}
                        onChange={e => setNewName(e.target.value)}
                        placeholder={t('collections.collectionName')}
                        className="wizard-input"
                        autoFocus
                    />
                    <div className="wizard-type-row">
                        <button
                            className={`wizard-type ${newType === 'dynamic' ? 'active' : ''}`}
                            onClick={() => setNewType('dynamic')}
                        >
                            <Search size={12} /> Smart
                        </button>
                        <button
                            className={`wizard-type ${newType === 'static' ? 'active' : ''}`}
                            onClick={() => setNewType('static')}
                        >
                            <FolderPlus size={12} /> Manual
                        </button>
                    </div>

                    {newType === 'dynamic' && (
                        <div className="wizard-filters">
                            <label>
                                <span>{t('collections.status')}</span>
                                <select
                                    value={filterStatus}
                                    onChange={e => setFilterStatus(e.target.value)}
                                    className="wizard-input"
                                >
                                    <option value="">{t('collections.any')}</option>
                                    <option value="None">{t('cardsView.none')}</option>
                                    <option value="To Do">{t('cardsView.toDo')}</option>
                                    <option value="In Progress">{t('cardsView.inProgress')}</option>
                                    <option value="First Draft">{t('cardsView.firstDraft')}</option>
                                    <option value="Revised Draft">{t('cardsView.revisedDraft')}</option>
                                    <option value="Final Draft">{t('cardsView.finalDraft')}</option>
                                    <option value="Done">{t('cardsView.done')}</option>
                                </select>
                            </label>
                            {projectLabels.length > 0 && (
                                <label>
                                    <span>{t('collections.labels')}</span>
                                    <div className="wizard-label-pills">
                                        {projectLabels.map(l => (
                                            <button
                                                key={l.id}
                                                className={`wizard-label-pill ${filterLabels.includes(l.id) ? 'active' : ''}`}
                                                onClick={() => {
                                                    setFilterLabels(prev =>
                                                        prev.includes(l.id) ? prev.filter(x => x !== l.id) : [...prev, l.id]
                                                    )
                                                }}
                                                style={{ '--label-color': l.color } as React.CSSProperties}
                                            >
                                                <span style={{ background: l.color, width: 6, height: 6, borderRadius: '50%', display: 'inline-block' }} />
                                                {l.name}
                                            </button>
                                        ))}
                                    </div>
                                </label>
                            )}
                            <label>
                                <span>{t('collections.keywords')}</span>
                                <input
                                    value={filterKeywords}
                                    onChange={e => setFilterKeywords(e.target.value)}
                                    placeholder={t('collections.keywordsPlaceholder')}
                                    className="wizard-input"
                                />
                            </label>
                            <label>
                                <span>{t('collections.containsText')}</span>
                                <input
                                    value={filterText}
                                    onChange={e => setFilterText(e.target.value)}
                                    placeholder={t('collections.searchPlaceholder')}
                                    className="wizard-input"
                                />
                            </label>
                        </div>
                    )}

                    <div className="wizard-actions">
                        <button className="btn-create" onClick={handleCreate}>Create</button>
                        <button className="btn-cancel" onClick={() => setShowCreateWizard(false)}>Cancel</button>
                    </div>
                </div>
            )}
        </div>
    )
}
