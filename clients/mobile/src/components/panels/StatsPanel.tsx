import { useMemo } from 'react'
import { BarChart3, FileText, FolderOpen, BookOpen, Clock, Type, AlignLeft, Hash } from 'lucide-react'
import { useEditorStore, type BinderNode } from '../../stores/editor'
import { useTranslation } from 'react-i18next'

interface StatRow {
    label: string
    value: string | number
    icon?: React.ReactNode
}

function StatCard({ label, value, icon }: StatRow) {
    return (
        <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 12px',
            background: 'var(--color-bg-card)',
            borderRadius: 8,
            border: '1px solid var(--color-border)',
        }}>
            {icon && <div style={{ color: 'var(--color-primary)', opacity: 0.7, flexShrink: 0 }}>{icon}</div>}
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginBottom: 2 }}>{label}</div>
                <div style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--color-text)' }}>{value}</div>
            </div>
        </div>
    )
}

function getPlainText(html: string): string {
    // <template> content is inert: no image fetches, no inline handlers run
    const tpl = document.createElement('template')
    tpl.innerHTML = html
    return tpl.content.textContent || ''
}

function computeStats(text: string) {
    const trimmed = text.trim()
    if (!trimmed) return { words: 0, chars: 0, charsNoSpaces: 0, paragraphs: 0, sentences: 0, readingTime: '0 min' }

    const words = trimmed.split(/\s+/).filter(w => w.length > 0).length
    const chars = trimmed.length
    const charsNoSpaces = trimmed.replace(/\s/g, '').length
    const paragraphs = trimmed.split(/\n\s*\n/).filter(p => p.trim().length > 0).length || 1
    const sentences = (trimmed.match(/[.!?…]+(?:\s|$)/g) || []).length || (words > 0 ? 1 : 0)

    // Reading time: ~250 words/min
    const minutes = Math.ceil(words / 250)
    const readingTime = minutes < 60
        ? `${minutes} min`
        : `${Math.floor(minutes / 60)}h ${minutes % 60}m`

    return { words, chars, charsNoSpaces, paragraphs, sentences, readingTime }
}

interface StatsSection {
    title: string
    icon: React.ReactNode
    stats: StatRow[]
}

export function StatsPanel() {
    const { t } = useTranslation()
    const { currentDocumentId, currentProjectId, projects, documents } = useEditorStore()

    const project = projects.find(p => p.id === currentProjectId)

    // Find parent folder of the current node
    const parentFolder = useMemo(() => {
        if (!project || !currentDocumentId) return null
        const find = (node: BinderNode, parent: BinderNode | null): BinderNode | null => {
            if (node.id === currentDocumentId || node.documentId === currentDocumentId) return parent
            if (node.children) {
                for (const child of node.children) {
                    const found = find(child, node)
                    if (found) return found
                }
            }
            return null
        }
        return find(project.binder, null)
    }, [project, currentDocumentId])

    // Compute stats for the current document
    const docStats = useMemo(() => {
        const doc = currentDocumentId ? documents.get(currentDocumentId) : null
        if (!doc?.content) return null
        const text = getPlainText(doc.content)
        return { ...computeStats(text), title: doc.title || 'Untitled' }
    }, [currentDocumentId, documents])

    // If we have a parent folder, compute aggregated stats for all docs in the folder
    const folderStats = useMemo(() => {
        const folder = parentFolder
        if (!folder?.children || folder.children.length === 0) return null

        // Collect all document IDs from the folder (recursively)
        const docIds: string[] = []
        const collect = (node: BinderNode) => {
            const id = node.documentId || node.id
            if (documents.has(id)) docIds.push(id)
            if (node.children) node.children.forEach(collect)
        }
        folder.children.forEach(collect)

        if (docIds.length <= 1) return null // only the current doc, no point showing folder stats

        let totalWords = 0
        let totalChars = 0
        let totalCharsNoSpaces = 0
        let totalParagraphs = 0
        let totalSentences = 0
        let docCount = 0

        for (const id of docIds) {
            const doc = documents.get(id)
            if (doc?.content) {
                const text = getPlainText(doc.content)
                const s = computeStats(text)
                totalWords += s.words
                totalChars += s.chars
                totalCharsNoSpaces += s.charsNoSpaces
                totalParagraphs += s.paragraphs
                totalSentences += s.sentences
                docCount++
            }
        }

        const mins = Math.ceil(totalWords / 250)
        const readingTime = mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`

        return {
            title: folder.name || folder.title || 'Folder',
            docCount,
            words: totalWords,
            chars: totalChars,
            charsNoSpaces: totalCharsNoSpaces,
            paragraphs: totalParagraphs,
            sentences: totalSentences,
            readingTime,
        }
    }, [parentFolder, documents])

    // Whole project stats
    const projectStats = useMemo(() => {
        if (!project) return null

        let totalWords = 0
        let totalChars = 0
        let totalParagraphs = 0
        let totalSentences = 0
        let docCount = 0

        documents.forEach(doc => {
            if (doc.content) {
                const text = getPlainText(doc.content)
                const s = computeStats(text)
                totalWords += s.words
                totalChars += s.chars
                totalParagraphs += s.paragraphs
                totalSentences += s.sentences
                docCount++
            }
        })

        const mins = Math.ceil(totalWords / 250)
        const readingTime = mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`

        return {
            title: project.name || 'Project',
            docCount,
            words: totalWords,
            chars: totalChars,
            paragraphs: totalParagraphs,
            sentences: totalSentences,
            readingTime,
        }
    }, [project, documents])

    const sections: StatsSection[] = []

    // 1. Current document stats
    if (docStats) {
        sections.push({
            title: `📄 ${docStats.title}`,
            icon: <FileText size={16} />,
            stats: [
                { label: t('stats.words', 'Words'), value: docStats.words.toLocaleString(), icon: <Type size={14} /> },
                { label: t('stats.characters', 'Characters'), value: docStats.chars.toLocaleString(), icon: <Hash size={14} /> },
                { label: t('stats.charsNoSpaces', 'Characters (no spaces)'), value: docStats.charsNoSpaces.toLocaleString() },
                { label: t('stats.paragraphs', 'Paragraphs'), value: docStats.paragraphs.toLocaleString(), icon: <AlignLeft size={14} /> },
                { label: t('stats.sentences', 'Sentences'), value: docStats.sentences.toLocaleString() },
                { label: t('stats.readingTime', 'Reading time'), value: docStats.readingTime, icon: <Clock size={14} /> },
            ],
        })
    }

    // 2. Parent folder stats (aggregated)
    if (folderStats) {
        sections.push({
            title: `📁 ${folderStats.title}`,
            icon: <FolderOpen size={16} />,
            stats: [
                { label: t('stats.documents', 'Documents'), value: folderStats.docCount, icon: <FileText size={14} /> },
                { label: t('stats.words', 'Words'), value: folderStats.words.toLocaleString(), icon: <Type size={14} /> },
                { label: t('stats.characters', 'Characters'), value: folderStats.chars.toLocaleString(), icon: <Hash size={14} /> },
                { label: t('stats.paragraphs', 'Paragraphs'), value: folderStats.paragraphs.toLocaleString(), icon: <AlignLeft size={14} /> },
                { label: t('stats.sentences', 'Sentences'), value: folderStats.sentences.toLocaleString() },
                { label: t('stats.readingTime', 'Reading time'), value: folderStats.readingTime, icon: <Clock size={14} /> },
            ],
        })
    }

    // 3. Whole project stats
    if (projectStats) {
        sections.push({
            title: `📚 ${projectStats.title}`,
            icon: <BookOpen size={16} />,
            stats: [
                { label: t('stats.documents', 'Documents'), value: projectStats.docCount, icon: <FileText size={14} /> },
                { label: t('stats.words', 'Words'), value: projectStats.words.toLocaleString(), icon: <Type size={14} /> },
                { label: t('stats.characters', 'Characters'), value: projectStats.chars.toLocaleString(), icon: <Hash size={14} /> },
                { label: t('stats.paragraphs', 'Paragraphs'), value: projectStats.paragraphs.toLocaleString(), icon: <AlignLeft size={14} /> },
                { label: t('stats.sentences', 'Sentences'), value: projectStats.sentences.toLocaleString() },
                { label: t('stats.readingTime', 'Reading time'), value: projectStats.readingTime, icon: <Clock size={14} /> },
            ],
        })
    }

    if (sections.length === 0) {
        return (
            <div className="empty-state-small" style={{ padding: '32px 16px', textAlign: 'center' }}>
                <BarChart3 size={32} style={{ color: 'var(--color-text-muted)', marginBottom: '8px' }} />
                <p style={{ color: 'var(--color-text-muted)', fontSize: '0.9rem' }}>
                    {t('stats.empty', 'Select a document to view statistics')}
                </p>
            </div>
        )
    }

    return (
        <div style={{ padding: '8px 0' }}>
            {sections.map((section, idx) => (
                <div key={idx} style={{ marginBottom: 16 }}>
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '6px 4px',
                        fontSize: '0.85rem',
                        fontWeight: 600,
                        color: 'var(--color-text)',
                        borderBottom: '1px solid var(--color-border)',
                        marginBottom: 8,
                    }}>
                        {section.title}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                        {section.stats.map((stat, si) => (
                            <StatCard key={si} {...stat} />
                        ))}
                    </div>
                </div>
            ))}
        </div>
    )
}
