import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
    AlertCircle, BookOpen, ChevronDown, ChevronLeft, ChevronRight, List, Loader2, Palette, Pencil, RefreshCw, Save, Type
} from 'lucide-react'
import { useEditorStore, type BinderNode, type ProjectMetadata } from '../../stores/editor'
import { collectDocumentIds, saveBinaryWithDialog, getImageDimensions } from '../../services/compile'
import { isTrashFolder } from '../../services/compileUtils'
import {
    buildEpub, suggestEpubFilename, EpubBuildError,
    type EpubBuildOptions, type EpubBuildResult, type EpubTocEntry
} from '../../services/epubCompiler'
import { runEpubPreflight } from '../../services/epubPreflight'
import { showToast } from '../ui/Toast'
import { EpubReader, type EpubReaderHandle, type ReaderLocation, type ReaderPrefs } from './epub/EpubReader'
import { EpubPublishSheet } from './epub/EpubPublishSheet'
import './epub-preview.css'

// ───────────────────────── Persisted preferences ─────────────────────────

const READER_KEY = 'rayuela-epub-reader'
const DESIGN_KEY = 'rayuela-epub-design'
const PRESETS_KEY = 'rayuela-epub-presets'
const POSITIONS_KEY = 'rayuela-epub-reading-positions'
const PENDING_FOLDER_KEY = 'rayuela-epub-pending-folder'

type Level = 'h1' | 'h2' | 'h3'
type Align = 'left' | 'center' | 'right'
type Size = 'small' | 'medium' | 'large'

/** How the exported book looks. Everything here ends up in the file. */
interface BookDesign {
    preset: string
    chapterMode: 'document' | 'folder'
    fontFamily: 'default' | 'serif' | 'sans-serif'
    textJustify: 'left' | 'justify' | 'center'
    textSpacing: 'compact' | 'normal' | 'spacious'
    paragraphIndent: 'none' | 'small' | 'large'
    paragraphSpacing: 'none' | 'normal' | 'large'
    dropCaps: 'none' | 'simple' | 'fancy' | 'block' | 'outline'
    dropCapLines: 2 | 3 | 4 | 5
    sectionOrnament: 'none' | 'asterisk' | 'fleuron' | 'dinkus' | 'line'
    imageAlignment: Align
    headingAlignment: Record<Level, Align>
    headingSize: Record<Level, Size>
    headingStyle: Record<Level, { bold: boolean; italic: boolean; underline: boolean }>
    includeToc: boolean
    tocTitle: string
}

type PresetValues = Pick<BookDesign, 'textJustify' | 'textSpacing' | 'paragraphIndent' | 'paragraphSpacing' | 'dropCaps' | 'sectionOrnament'>

const BUILT_IN_PRESETS: Record<string, PresetValues> = {
    novel: { textJustify: 'justify', textSpacing: 'normal', paragraphIndent: 'small', paragraphSpacing: 'none', dropCaps: 'none', sectionOrnament: 'none' },
    technical: { textJustify: 'left', textSpacing: 'spacious', paragraphIndent: 'none', paragraphSpacing: 'large', dropCaps: 'none', sectionOrnament: 'line' },
    poetry: { textJustify: 'center', textSpacing: 'spacious', paragraphIndent: 'none', paragraphSpacing: 'large', dropCaps: 'none', sectionOrnament: 'fleuron' }
}

const DEFAULT_DESIGN: BookDesign = {
    preset: 'novel',
    chapterMode: 'document',
    fontFamily: 'default',
    ...BUILT_IN_PRESETS.novel,
    dropCapLines: 3,
    imageAlignment: 'center',
    headingAlignment: { h1: 'center', h2: 'left', h3: 'left' },
    headingSize: { h1: 'medium', h2: 'medium', h3: 'medium' },
    headingStyle: {
        h1: { bold: true, italic: false, underline: false },
        h2: { bold: true, italic: false, underline: false },
        h3: { bold: true, italic: false, underline: false }
    },
    includeToc: true,
    tocTitle: ''
}

const DEFAULT_PREFS: ReaderPrefs = { theme: 'light', fontScale: 100, device: 'ereader', flow: 'paginated' }

function loadStored<T extends object>(key: string, fallback: T): T {
    try {
        const raw = localStorage.getItem(key)
        if (!raw) return fallback
        const parsed = JSON.parse(raw)
        return parsed && typeof parsed === 'object' ? { ...fallback, ...parsed } : fallback
    } catch {
        return fallback
    }
}

function store(key: string, value: unknown): void {
    try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* storage full or unavailable */ }
}

// ───────────────────────── Small UI pieces ─────────────────────────

function Segmented<T extends string | number>({ value, options, onChange, label }: {
    value: T
    options: { value: NoInfer<T>; label: string }[]
    onChange: (value: T) => void
    label: string
}) {
    return (
        <div className="epv-seg" role="group" aria-label={label}>
            {options.map(o => (
                <button key={String(o.value)} type="button" className={o.value === value ? 'is-active' : ''} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
                    {o.label}
                </button>
            ))}
        </div>
    )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="epv-row">
            <span className="epv-row-label">{label}</span>
            <div className="epv-row-control">{children}</div>
        </div>
    )
}

function findNode(root: BinderNode, id: string): BinderNode | null {
    if (root.id === id) return root
    for (const child of root.children || []) {
        const found = findNode(child, id)
        if (found) return found
    }
    return null
}

// ───────────────────────── Panel ─────────────────────────

export function EpubPreviewPanel() {
    const { currentProjectId, currentDocumentId, projects, documents, updateProjectMetadata } = useEditorStore()
    const { t, i18n } = useTranslation()
    const project = projects.find(p => p.id === currentProjectId)

    const [selectedFolder, setSelectedFolder] = useState<string | null>(null)
    const [build, setBuild] = useState<EpubBuildResult | null>(null)
    const [builtDocuments, setBuiltDocuments] = useState<typeof documents | null>(null)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [location, setLocation] = useState<ReaderLocation | null>(null)
    const [menu, setMenu] = useState<null | 'toc' | 'reader' | 'design'>(null)
    const [showAdvanced, setShowAdvanced] = useState(false)
    const [publishOpen, setPublishOpen] = useState(false)
    const [exporting, setExporting] = useState(false)
    const [exportError, setExportError] = useState<string | null>(null)
    const [savedAs, setSavedAs] = useState<string | null>(null)
    const [coverSize, setCoverSize] = useState<{ width: number; height: number } | null>(null)
    const [presetName, setPresetName] = useState<string | null>(null)

    const [prefs, setPrefsState] = useState<ReaderPrefs>(() => loadStored(READER_KEY, DEFAULT_PREFS))
    // First visit: pick the device that reads best at the panel's width
    const bodyRef = useRef<HTMLDivElement>(null)
    useEffect(() => {
        if (!selectedFolder || localStorage.getItem(READER_KEY)) return
        const width = bodyRef.current?.clientWidth || 0
        if (width > 0 && width < 480) setPrefsState(prev => ({ ...prev, device: 'phone' }))
    }, [selectedFolder])
    const [design, setDesignState] = useState<BookDesign>(() => loadStored(DESIGN_KEY, DEFAULT_DESIGN))
    const [customPresets, setCustomPresets] = useState<Record<string, Partial<PresetValues>>>(() => loadStored(PRESETS_KEY, {}))

    const readerRef = useRef<EpubReaderHandle>(null)
    const buildSeqRef = useRef(0)
    const documentsRef = useRef(documents)
    documentsRef.current = documents
    const selfNavigationRef = useRef(false)
    const initialItemRef = useRef<string | null>(null)

    const setPrefs = (patch: Partial<ReaderPrefs>) => setPrefsState(prev => {
        const next = { ...prev, ...patch }
        store(READER_KEY, next)
        return next
    })
    /** A manual tweak turns the style into "custom"; applying a preset passes its own name */
    const setDesign = (patch: Partial<BookDesign>) => setDesignState(prev => {
        const next = { ...prev, preset: 'custom', ...patch }
        store(DESIGN_KEY, next)
        return next
    })

    const metadata: Partial<ProjectMetadata> = project?.metadata || {}
    const fallbackLanguage = (i18n.language || 'en').split('-')[0]
    const folderNode = useMemo(
        () => (project && selectedFolder ? findNode(project.binder, selectedFolder) : null),
        [project, selectedFolder]
    )

    // ── Folders that can become a book ──
    const folders = useMemo(() => {
        if (!project) return []
        const list: { id: string; name: string; docCount: number; depth: number }[] = []
        const visit = (node: BinderNode, depth: number) => {
            if (node.type === 'image' || (depth > 0 && isTrashFolder(node))) return
            if (node.children && node.children.length > 0) {
                const docCount = collectDocumentIds(node).length
                if (docCount > 0) list.push({ id: node.id, name: node.name || node.title || t('editor.untitled', 'Untitled'), docCount, depth })
                node.children.forEach(child => visit(child, depth + 1))
            }
        }
        visit(project.binder, 0)
        return list
    }, [project, t])

    // ── Build ──
    const buildOptions = useMemo<EpubBuildOptions>(() => ({
        title: folderNode?.name || folderNode?.title || '',
        metadata: project?.metadata,
        language: fallbackLanguage,
        identifier: project && folderNode ? `${project.id}:${folderNode.id}` : undefined,
        chapterMode: design.chapterMode,
        fontFamily: design.fontFamily === 'default' ? undefined : design.fontFamily,
        textJustify: design.textJustify,
        textSpacing: design.textSpacing,
        paragraphIndent: design.paragraphIndent,
        paragraphSpacing: design.paragraphSpacing,
        dropCaps: design.dropCaps,
        dropCapLines: design.dropCapLines,
        sectionOrnament: design.sectionOrnament,
        imageAlignment: design.imageAlignment,
        headingAlignment: design.headingAlignment,
        headingSize: design.headingSize,
        headingStyle: design.headingStyle,
        generateToc: design.includeToc,
        tocTitle: design.tocTitle
    }), [folderNode, project, fallbackLanguage, design])

    const describeError = useCallback((err: unknown): string => {
        if (err instanceof EpubBuildError && err.code === 'no-content') return t('epubPreview.reader.errorNoContent')
        return t('epubPreview.reader.errorGeneric', { message: err instanceof Error ? err.message : String(err) })
    }, [t])

    const runBuild = useCallback(async () => {
        if (!folderNode) return
        const seq = ++buildSeqRef.current
        const docs = documentsRef.current
        setLoading(true)
        try {
            const result = await buildEpub(folderNode, docs, buildOptions)
            if (seq !== buildSeqRef.current) return
            setBuild(result)
            setBuiltDocuments(docs)
            setError(null)
        } catch (err) {
            if (seq !== buildSeqRef.current) return
            console.error('EPUB preview build failed:', err)
            setBuild(null)
            setBuiltDocuments(docs)
            setError(describeError(err))
        } finally {
            if (seq === buildSeqRef.current) setLoading(false)
        }
    }, [folderNode, buildOptions, describeError])

    // Rebuild when the folder, the design or the book details change (not on every keystroke)
    const hasBuiltRef = useRef(false)
    useEffect(() => {
        if (!folderNode) return
        const timer = setTimeout(() => { hasBuiltRef.current = true; runBuild() }, hasBuiltRef.current ? 300 : 0)
        return () => clearTimeout(timer)
    }, [folderNode?.id, buildOptions]) // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => () => { buildSeqRef.current++ }, [])

    const stale = !!builtDocuments && builtDocuments !== documents && !loading

    // ── Opening from the binder menu ──
    const openFolder = useCallback((folderId: string) => {
        hasBuiltRef.current = false
        setBuild(null)
        setError(null)
        setLocation(null)
        setMenu(null)
        setPublishOpen(false)
        try {
            const saved = JSON.parse(localStorage.getItem(POSITIONS_KEY) || '{}')[folderId]
            initialItemRef.current = saved && Date.now() - saved.timestamp < 7 * 24 * 60 * 60 * 1000 ? saved.href : null
        } catch {
            initialItemRef.current = null
        }
        setSelectedFolder(folderId)
    }, [])

    useEffect(() => {
        const pending = localStorage.getItem(PENDING_FOLDER_KEY)
        if (pending) {
            localStorage.removeItem(PENDING_FOLDER_KEY)
            openFolder(pending)
        }
        const handleOpen = (e: Event) => {
            const folderId = (e as CustomEvent<{ folderId: string }>).detail?.folderId
            if (folderId) {
                localStorage.removeItem(PENDING_FOLDER_KEY)
                openFolder(folderId)
            }
        }
        window.addEventListener('open-epub-preview', handleOpen)
        return () => window.removeEventListener('open-epub-preview', handleOpen)
    }, [openFolder])

    // The folder was deleted while the preview was open
    useEffect(() => {
        if (selectedFolder && project && !folderNode) setSelectedFolder(null)
    }, [selectedFolder, project, folderNode])

    // ── Reading position ──
    const handleRelocate = useCallback((loc: ReaderLocation) => {
        setLocation(loc)
        if (!selectedFolder) return
        try {
            const positions = JSON.parse(localStorage.getItem(POSITIONS_KEY) || '{}')
            positions[selectedFolder] = { href: loc.itemId, timestamp: Date.now() }
            localStorage.setItem(POSITIONS_KEY, JSON.stringify(positions))
        } catch { /* ignore */ }
    }, [selectedFolder])

    const currentItem = build && location ? build.spine[location.index] : null

    const openInEditor = useCallback((docId: string) => {
        selfNavigationRef.current = true
        useEditorStore.getState().setCurrentDocument(docId)
        setTimeout(() => { selfNavigationRef.current = false }, 500)
    }, [])

    // Follow the document being edited
    useEffect(() => {
        if (selfNavigationRef.current || !build || !currentDocumentId) return
        const index = build.spine.findIndex(s => s.docId === currentDocumentId)
        if (index >= 0) readerRef.current?.goTo(index)
    }, [currentDocumentId]) // eslint-disable-line react-hooks/exhaustive-deps

    // Keyboard: arrows turn pages, E opens the chapter in the editor
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement | null
            if (!build || publishOpen || e.ctrlKey || e.metaKey || e.altKey) return
            if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
            if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); readerRef.current?.next() }
            else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); readerRef.current?.prev() }
            else if ((e.key === 'e' || e.key === 'E') && currentItem?.docId) { e.preventDefault(); openInEditor(currentItem.docId) }
            else if (e.key === 'Escape' && menu) setMenu(null)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [build, publishOpen, currentItem, menu, openInEditor])

    // ── Pre-publication checks ──
    useEffect(() => {
        let cancelled = false
        setCoverSize(null)
        const cover = metadata.coverImage
        if (cover && cover.startsWith('data:image/')) {
            getImageDimensions(cover).then(size => { if (!cancelled) setCoverSize(size) })
        }
        return () => { cancelled = true }
    }, [metadata.coverImage])

    const issues = useMemo(() => {
        if (!folderNode || !builtDocuments) return []
        return runEpubPreflight({
            folderNode, documents: builtDocuments, metadata, chapterMode: design.chapterMode, build, coverSize
        })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [folderNode, builtDocuments, project?.metadata, design.chapterMode, build, coverSize])
    const pendingIssues = issues.filter(i => i.severity !== 'info').length

    const openPublish = () => {
        setMenu(null)
        setExportError(null)
        setSavedAs(null)
        setPublishOpen(true)
        if (stale) runBuild()
    }

    const handleExport = async () => {
        if (!folderNode) return
        setExporting(true)
        setExportError(null)
        setSavedAs(null)
        try {
            // always export the text as it is right now
            const docs = documentsRef.current
            const fresh = await buildEpub(folderNode, docs, buildOptions)
            buildSeqRef.current++
            setBuild(fresh)
            setBuiltDocuments(docs)
            setError(null)
            setLoading(false)
            const filename = suggestEpubFilename(metadata, folderNode.name || folderNode.title)
            await saveBinaryWithDialog(fresh.blob, filename, 'epub')
            setSavedAs(filename)
            showToast(t('epubPreview.publish.saved', { filename }), 'success')
        } catch (err) {
            if (err instanceof Error && err.message === 'Save cancelled') return
            console.error('EPUB export failed:', err)
            const message = err instanceof EpubBuildError
                ? describeError(err)
                : t('epubPreview.publish.exportError', { message: err instanceof Error ? err.message : String(err) })
            setExportError(message)
            showToast(message, 'error', 7000)
        } finally {
            setExporting(false)
        }
    }

    // ── Presets ──
    const applyPreset = (name: string) => {
        const values = BUILT_IN_PRESETS[name] || customPresets[name]
        if (values) setDesign({ ...values, preset: name })
    }
    const savePreset = () => {
        const name = (presetName || '').trim()
        if (!name) return
        const values: PresetValues = {
            textJustify: design.textJustify, textSpacing: design.textSpacing, paragraphIndent: design.paragraphIndent,
            paragraphSpacing: design.paragraphSpacing, dropCaps: design.dropCaps, sectionOrnament: design.sectionOrnament
        }
        const next = { ...customPresets, [name]: values }
        setCustomPresets(next)
        store(PRESETS_KEY, next)
        setDesign({ preset: name })
        setPresetName(null)
    }

    // ───────────────────────── Folder picker ─────────────────────────
    if (!selectedFolder || !folderNode) {
        return (
            <div className="epv-panel">
                <div className="epv-picker">
                    <h3><BookOpen size={18} /> {t('epubPreview.title')}</h3>
                    <p className="epv-hint">{t('epubPreview.selectHint')}</p>
                    {folders.length === 0 ? (
                        <p className="epv-empty">{t('epubPreview.noFolders')}</p>
                    ) : (
                        <div className="epv-folder-list">
                            {folders.map(folder => (
                                <button key={folder.id} className="epv-folder" style={{ paddingLeft: 12 + Math.min(folder.depth, 4) * 14 }} onClick={() => openFolder(folder.id)}>
                                    <span className="epv-folder-name">{folder.name}</span>
                                    <span className="epv-folder-count">{t('epubPreview.docCount', { count: folder.docCount })}</span>
                                    <ChevronRight size={15} />
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        )
    }

    // ───────────────────────── Preview ─────────────────────────
    const spineIndexOf = (href: string) => build ? build.spine.findIndex(s => s.href === href) : -1
    const goToHref = (href: string) => {
        const index = spineIndexOf(href)
        if (index >= 0) readerRef.current?.goTo(index)
        setMenu(null)
    }
    const renderToc = (entries: EpubTocEntry[], depth = 0): React.ReactNode => entries.map(entry => (
        <div key={entry.href}>
            <button
                className={`epv-toc-item ${currentItem?.href === entry.href ? 'is-active' : ''}`}
                style={{ paddingLeft: 12 + depth * 14 }}
                onClick={() => goToHref(entry.href)}
            >
                {entry.title}
            </button>
            {entry.children.length > 0 && renderToc(entry.children, depth + 1)}
        </div>
    ))
    const frontMatter = build ? build.spine.filter(s => !['chapter', 'part'].includes(s.kind)) : []
    const percent = location ? Math.round(location.progress * 100) : 0
    const atStart = !location || (location.index === 0 && location.page === 0)
    const atEnd = !!location && !!build && location.index === build.spine.length - 1 && location.page >= location.pages - 1

    const opt = <const T extends string>(values: readonly T[], prefix: string): { value: T; label: string }[] => values.map(v => ({ value: v, label: t(`${prefix}.${v}` as string) }))

    return (
        <div className="epv-panel">
            <div className="epv-toolbar">
                <button className="epv-icon-btn" onClick={() => { setSelectedFolder(null); setMenu(null) }} title={t('epubPreview.backToFolders')} aria-label={t('epubPreview.backToFolders')}>
                    <ChevronLeft size={18} />
                </button>
                <button className={`epv-icon-btn ${menu === 'toc' ? 'is-active' : ''}`} onClick={() => setMenu(menu === 'toc' ? null : 'toc')} disabled={!build} title={t('epubPreview.tableOfContents')} aria-label={t('epubPreview.tableOfContents')}>
                    <List size={17} />
                </button>

                <span className="epv-title" title={currentItem?.title || ''}>{currentItem?.title || folderNode.name || ''}</span>

                {currentItem?.docId && (
                    <button className="epv-icon-btn" onClick={() => openInEditor(currentItem.docId!)} title={t('epubPreview.reader.editChapter', { title: currentItem.title })} aria-label={t('epubPreview.reader.editChapter', { title: currentItem.title })}>
                        <Pencil size={15} />
                    </button>
                )}
                {(stale || loading) && (
                    <button className="epv-icon-btn epv-stale" onClick={() => runBuild()} disabled={loading} title={t('epubPreview.reader.stale')} aria-label={t('epubPreview.refreshPreview')}>
                        {loading ? <Loader2 size={15} className="epv-spin" /> : <RefreshCw size={15} />}
                    </button>
                )}
                <button className={`epv-icon-btn ${menu === 'reader' ? 'is-active' : ''}`} onClick={() => setMenu(menu === 'reader' ? null : 'reader')} title={t('epubPreview.reader.settings')} aria-label={t('epubPreview.reader.settings')}>
                    <Type size={16} />
                </button>
                <button className={`epv-icon-btn ${menu === 'design' ? 'is-active' : ''}`} onClick={() => setMenu(menu === 'design' ? null : 'design')} title={t('epubPreview.design.title')} aria-label={t('epubPreview.design.title')}>
                    <Palette size={16} />
                </button>
                <button className="epv-primary-btn" onClick={openPublish}>
                    {t('epubPreview.publish.button')}
                    {pendingIssues > 0 && <span className="epv-badge">{pendingIssues}</span>}
                </button>
            </div>

            <div className="epv-body" ref={bodyRef}>
                {menu && <div className="epv-backdrop" onClick={() => setMenu(null)} />}

                {menu === 'toc' && build && (
                    <div className="epv-popover epv-popover-left">
                        <h4>{t('epubPreview.contents')}</h4>
                        <div className="epv-toc">
                            {frontMatter.map(item => (
                                <button key={item.id} className={`epv-toc-item is-front ${currentItem?.id === item.id ? 'is-active' : ''}`} onClick={() => goToHref(item.href)}>
                                    {item.title}
                                </button>
                            ))}
                            {renderToc(build.toc)}
                        </div>
                    </div>
                )}

                {menu === 'reader' && (
                    <div className="epv-popover">
                        <h4>{t('epubPreview.reader.settings')}</h4>
                        <Row label={t('epubPreview.reader.fontSize')}>
                            <div className="epv-stepper">
                                <button onClick={() => setPrefs({ fontScale: Math.max(70, prefs.fontScale - 10) })} disabled={prefs.fontScale <= 70} aria-label="−">A−</button>
                                <span>{prefs.fontScale}%</span>
                                <button onClick={() => setPrefs({ fontScale: Math.min(200, prefs.fontScale + 10) })} disabled={prefs.fontScale >= 200} aria-label="+">A+</button>
                            </div>
                        </Row>
                        <Row label={t('epubPreview.reader.theme')}>
                            <div className="epv-swatches">
                                {(['light', 'sepia', 'dark'] as const).map(theme => (
                                    <button key={theme} className={`epv-swatch epv-swatch-${theme} ${prefs.theme === theme ? 'is-active' : ''}`} onClick={() => setPrefs({ theme })} title={t(`epubPreview.${theme}Theme`)} aria-label={t(`epubPreview.${theme}Theme`)} aria-pressed={prefs.theme === theme}>
                                        Aa
                                    </button>
                                ))}
                            </div>
                        </Row>
                        <Row label={t('epubPreview.reader.flow')}>
                            <Segmented label={t('epubPreview.reader.flow')} value={prefs.flow} onChange={flow => setPrefs({ flow })} options={opt(['paginated', 'scroll'], 'epubPreview.reader')} />
                        </Row>
                        <Row label={t('epubPreview.reader.device')}>
                            <Segmented label={t('epubPreview.reader.device')} value={prefs.device} onChange={device => setPrefs({ device })} options={opt(['phone', 'ereader', 'tablet'], 'epubPreview.reader')} />
                        </Row>
                        <p className="epv-hint">{t('epubPreview.reader.note')}</p>
                    </div>
                )}

                {menu === 'design' && (
                    <div className="epv-popover">
                        <h4>{t('epubPreview.design.title')}</h4>
                        <Row label={t('epubPreview.design.preset')}>
                            <select value={design.preset} onChange={e => applyPreset(e.target.value)}>
                                {design.preset === 'custom' && <option value="custom">{t('epubPreview.custom')}</option>}
                                {Object.keys(BUILT_IN_PRESETS).map(name => <option key={name} value={name}>{t(`epubPreview.design.presets.${name}`)}</option>)}
                                {Object.keys(customPresets).map(name => <option key={name} value={name}>{name}</option>)}
                            </select>
                            {design.preset === 'custom' && presetName === null && (
                                <button className="epv-icon-btn" onClick={() => setPresetName('')} title={t('epubPreview.savePreset')} aria-label={t('epubPreview.savePreset')}>
                                    <Save size={14} />
                                </button>
                            )}
                        </Row>
                        {presetName !== null && (
                            <div className="epv-row">
                                <input
                                    autoFocus type="text" value={presetName} placeholder={t('epubPreview.enterPresetName')}
                                    onChange={e => setPresetName(e.target.value)}
                                    onKeyDown={e => { if (e.key === 'Enter') savePreset(); if (e.key === 'Escape') { e.stopPropagation(); setPresetName(null) } }}
                                />
                                <button className="epv-link-btn" onClick={savePreset} disabled={!presetName.trim()}>{t('common.save')}</button>
                            </div>
                        )}
                        <Row label={t('epubPreview.design.chapters')}>
                            <select value={design.chapterMode} onChange={e => setDesign({ chapterMode: e.target.value as BookDesign['chapterMode'], preset: design.preset })}>
                                <option value="document">{t('epubPreview.design.chaptersDocument')}</option>
                                <option value="folder">{t('epubPreview.design.chaptersFolder')}</option>
                            </select>
                        </Row>
                        <Row label={t('epubPreview.design.font')}>
                            <Segmented label={t('epubPreview.design.font')} value={design.fontFamily} onChange={fontFamily => setDesign({ fontFamily, preset: design.preset })} options={opt(['default', 'serif', 'sans-serif'], 'epubPreview.design.fonts')} />
                        </Row>

                        <button type="button" className={`epv-disclosure ${showAdvanced ? 'is-open' : ''}`} onClick={() => setShowAdvanced(v => !v)} aria-expanded={showAdvanced}>
                            <ChevronDown size={14} /> {t('epubPreview.design.more')}
                        </button>
                        {showAdvanced && (
                            <>
                                <Row label={t('epubPreview.design.justify')}>
                                    <Segmented label={t('epubPreview.design.justify')} value={design.textJustify} onChange={textJustify => setDesign({ textJustify })} options={opt(['left', 'justify', 'center'], 'epubPreview.design.align')} />
                                </Row>
                                <Row label={t('epubPreview.design.lineSpacing')}>
                                    <Segmented label={t('epubPreview.design.lineSpacing')} value={design.textSpacing} onChange={textSpacing => setDesign({ textSpacing })} options={opt(['compact', 'normal', 'spacious'], 'epubPreview.design.amount')} />
                                </Row>
                                <Row label={t('epubPreview.design.indent')}>
                                    <Segmented label={t('epubPreview.design.indent')} value={design.paragraphIndent} onChange={paragraphIndent => setDesign({ paragraphIndent })} options={opt(['none', 'small', 'large'], 'epubPreview.design.amount')} />
                                </Row>
                                <Row label={t('epubPreview.design.paragraphGap')}>
                                    <Segmented label={t('epubPreview.design.paragraphGap')} value={design.paragraphSpacing} onChange={paragraphSpacing => setDesign({ paragraphSpacing })} options={opt(['none', 'normal', 'large'], 'epubPreview.design.amount')} />
                                </Row>
                                <Row label={t('epubPreview.design.dropCap')}>
                                    <select value={design.dropCaps} onChange={e => setDesign({ dropCaps: e.target.value as BookDesign['dropCaps'] })}>
                                        {(['none', 'simple', 'fancy', 'block', 'outline'] as const).map(v => <option key={v} value={v}>{t(`epubPreview.${v}`)}</option>)}
                                    </select>
                                    {design.dropCaps !== 'none' && (
                                        <select value={design.dropCapLines} onChange={e => setDesign({ dropCapLines: Number(e.target.value) as BookDesign['dropCapLines'], preset: design.preset })} aria-label={t('epubPreview.design.lines')}>
                                            {[2, 3, 4, 5].map(n => <option key={n} value={n}>{t('epubPreview.design.linesCount', { count: n })}</option>)}
                                        </select>
                                    )}
                                </Row>
                                <Row label={t('epubPreview.design.ornament')}>
                                    <select value={design.sectionOrnament} onChange={e => setDesign({ sectionOrnament: e.target.value as BookDesign['sectionOrnament'] })}>
                                        <option value="none">{t('epubPreview.design.ornamentRule')}</option>
                                        <option value="asterisk">✦ ✦ ✦</option>
                                        <option value="fleuron">❧</option>
                                        <option value="dinkus">◆ ◇ ◆</option>
                                        <option value="line">— ✦ —</option>
                                    </select>
                                </Row>
                                <Row label={t('epubPreview.design.images')}>
                                    <Segmented label={t('epubPreview.design.images')} value={design.imageAlignment} onChange={imageAlignment => setDesign({ imageAlignment, preset: design.preset })} options={opt(['left', 'center', 'right'], 'epubPreview.design.align')} />
                                </Row>

                                <table className="epv-headings">
                                    <thead>
                                        <tr><th>{t('epubPreview.design.headings')}</th><th>{t('epubPreview.align')}</th><th>{t('epubPreview.size')}</th><th /></tr>
                                    </thead>
                                    <tbody>
                                        {(['h1', 'h2', 'h3'] as const).map(level => (
                                            <tr key={level}>
                                                <td>{level.toUpperCase()}</td>
                                                <td>
                                                    <select value={design.headingAlignment[level]} aria-label={`${level} ${t('epubPreview.align')}`} onChange={e => setDesign({ headingAlignment: { ...design.headingAlignment, [level]: e.target.value as Align }, preset: design.preset })}>
                                                        {(['left', 'center', 'right'] as const).map(v => <option key={v} value={v}>{t(`epubPreview.design.align.${v}`)}</option>)}
                                                    </select>
                                                </td>
                                                <td>
                                                    <select value={design.headingSize[level]} aria-label={`${level} ${t('epubPreview.size')}`} onChange={e => setDesign({ headingSize: { ...design.headingSize, [level]: e.target.value as Size }, preset: design.preset })}>
                                                        {(['small', 'medium', 'large'] as const).map(v => <option key={v} value={v}>{t(`epubPreview.design.sizes.${v}`)}</option>)}
                                                    </select>
                                                </td>
                                                <td className="epv-biu">
                                                    {(['bold', 'italic', 'underline'] as const).map(style => (
                                                        <button
                                                            key={style} type="button" aria-pressed={design.headingStyle[level][style]}
                                                            className={`epv-biu-${style} ${design.headingStyle[level][style] ? 'is-active' : ''}`}
                                                            onClick={() => setDesign({ headingStyle: { ...design.headingStyle, [level]: { ...design.headingStyle[level], [style]: !design.headingStyle[level][style] } }, preset: design.preset })}
                                                        >
                                                            {style === 'bold' ? 'B' : style === 'italic' ? 'I' : 'U'}
                                                        </button>
                                                    ))}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>

                                <label className="epv-checkbox">
                                    <input type="checkbox" checked={design.includeToc} onChange={e => setDesign({ includeToc: e.target.checked, preset: design.preset })} />
                                    {t('epubPreview.design.includeToc')}
                                </label>
                                {design.includeToc && (
                                    <Row label={t('epubPreview.design.tocTitle')}>
                                        <input
                                            type="text" defaultValue={design.tocTitle} placeholder={t('epubPreview.tocPlaceholder')}
                                            onBlur={e => { if (e.target.value !== design.tocTitle) setDesign({ tocTitle: e.target.value, preset: design.preset }) }}
                                            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                                        />
                                    </Row>
                                )}
                            </>
                        )}
                        <p className="epv-hint">{t('epubPreview.design.note')}</p>
                    </div>
                )}

                {error ? (
                    <div className="epv-state" role="alert">
                        <AlertCircle size={28} />
                        <p className="epv-state-title">{t('epubPreview.reader.errorTitle')}</p>
                        <p>{error}</p>
                        <button className="epv-link-btn" onClick={() => runBuild()}>{t('epubPreview.reader.retry')}</button>
                    </div>
                ) : !build ? (
                    <div className="epv-state">
                        <Loader2 size={26} className="epv-spin" />
                        <p>{t('epubPreview.reader.building')}</p>
                    </div>
                ) : (
                    <EpubReader ref={readerRef} build={build} prefs={prefs} initialItemId={initialItemRef.current} onRelocate={handleRelocate} />
                )}

                {publishOpen && (
                    <EpubPublishSheet
                        metadata={metadata}
                        build={stale || loading ? null : build}
                        issues={issues}
                        fallbackLanguage={fallbackLanguage}
                        fallbackTitle={folderNode.name || folderNode.title || ''}
                        exporting={exporting}
                        exportError={exportError}
                        savedAs={savedAs}
                        onChange={patch => { if (currentProjectId) { setSavedAs(null); updateProjectMetadata(currentProjectId, patch) } }}
                        onOpenDocument={docId => { setPublishOpen(false); openInEditor(docId) }}
                        onExport={handleExport}
                        onClose={() => setPublishOpen(false)}
                    />
                )}
            </div>

            {build && !error && (
                <div className="epv-footer">
                    <button className="epv-icon-btn" onClick={() => readerRef.current?.prev()} disabled={atStart} title={t('epubPreview.reader.prev')} aria-label={t('epubPreview.reader.prev')}>
                        <ChevronLeft size={18} />
                    </button>
                    <div className="epv-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                        <div className="epv-progress-bar" style={{ width: `${percent}%` }} />
                    </div>
                    <span className="epv-progress-label">
                        {prefs.flow === 'paginated' && location ? `${location.page + 1}/${location.pages} · ` : ''}{percent}%
                    </span>
                    <button className="epv-icon-btn" onClick={() => readerRef.current?.next()} disabled={atEnd} title={t('epubPreview.reader.next')} aria-label={t('epubPreview.reader.next')}>
                        <ChevronRight size={18} />
                    </button>
                </div>
            )}
        </div>
    )
}
