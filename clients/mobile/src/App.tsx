import { useEffect, useCallback, useRef } from 'react'
import { preloadProjectImages, revokeAll as revokeImageCache } from './utils/imageRegistry'
import { TopBar } from './components/layout/TopBar'
import { PanelIndicator } from './components/layout/PanelIndicator'
import { BinderPanel } from './components/panels/BinderPanel'
import { EditorPanel } from './components/panels/EditorPanel'
import { ContextPanel } from './components/panels/ContextPanel'
import { SettingsModal } from './components/modals/SettingsModal'
import { ProjectMenu } from './components/modals/ProjectMenu'
import { useDueDateChecker } from './hooks/useDueDateChecker'
import { NewProjectModal } from './components/modals/NewProjectModal'
import { PasswordPromptModal } from './components/modals/PasswordPromptModal'
import { ShortcutsModal } from './components/modals/ShortcutsModal'
import { QuickOpenModal } from './components/modals/QuickOpenModal'
import { ToastContainer, showToast } from './components/ui/Toast'
import { FloatingToolbar } from './components/ui/FloatingToolbar'
import { OnboardingTour } from './components/ui/OnboardingTour'

import { UpdateBanner } from './components/ui/UpdateBanner'
import { useEditorStore, type BinderNode } from './stores/editor'
import { useProfileStore } from './stores/profile'
import { useSnapshotStore } from './stores/snapshots'
import { trackAppVisit } from './services/analytics'
import { startHeartbeat, trackLayoutChange } from './services/telemetry'
import { useState } from 'react'
import { ResizeHandle, CollapseTab, PanelDividerButton } from './components/layout/ResizeHandle'
import { ChevronLeft, ChevronRight, ChevronDown, ArrowLeftRight, ArrowUpDown, Columns3, PanelBottom } from 'lucide-react'
import './responsive.css'
import './avatar-fix.css'
import { debugLog } from './utils/debug'
import { checkIfEncrypted } from './stores/rayfile'
import { importRayFile } from './utils/rayfileImport'
import { importProject as importScrivenerProject, type ImportResult as ScrivenerImportResult } from './services/scrivenerImporter'
import { useEntitiesStore } from './stores/entities'
import { exportRayFile } from './utils/rayfileExport'
import { useAutoDownload } from './hooks/useAutoDownload'
import { UnsavedChangesModal } from './components/modals/UnsavedChangesModal'
import { setupDesktopFileOpen } from './desktop/openFile'
import {
    saveProject,
    setupDesktopAutosave,
    openRayFileWithRecovery,
    syncRecentFilesMenu,
    clearRecentFiles,
} from './desktop/projectFile'
import { pickRayFilePath } from './desktop/nativeFiles'
import { isTauri } from './utils/platform'
import i18n from './i18n/i18n'

export type ViewMode = 'editor' | 'corkboard' | 'cards' | 'teleprompter'
export type PanelIndex = 0 | 1 | 2

export default function App() {
    const [activePanel, setActivePanel] = useState<PanelIndex>(1)
    const [viewMode, setViewMode] = useState<ViewMode>('editor')
    const [showSettings, setShowSettings] = useState(false)
    const [showProjectMenu, setShowProjectMenu] = useState(false)
    const [showNewProject, setShowNewProject] = useState(false)
    const [showPasswordPrompt, setShowPasswordPrompt] = useState(false)
    const [pendingRayFile, setPendingRayFile] = useState<{ file: File; filename: string } | null>(null)
    const [showShortcuts, setShowShortcuts] = useState(false)
    const [showQuickOpen, setShowQuickOpen] = useState(false)
    const [showTour, setShowTour] = useState(false)

    // Due date notification worker
    useDueDateChecker()

    // Listen for shortcuts modal open event (from Settings Help tab)
    useEffect(() => {
        const handler = () => setShowShortcuts(true)
        window.addEventListener('rayuela:openShortcuts', handler)
        return () => window.removeEventListener('rayuela:openShortcuts', handler)
    }, [])

    // Listen for tour restart event (from Settings Help tab)
    useEffect(() => {
        const handler = () => {
            localStorage.removeItem('rayuela-seen-tour')
            setShowTour(true)
        }
        window.addEventListener('rayuela:restartTour', handler)
        return () => window.removeEventListener('rayuela:restartTour', handler)
    }, [])

    // Listen for quick open event (from floating toolbar)
    useEffect(() => {
        const handler = () => setShowQuickOpen(true)
        window.addEventListener('rayuela:openQuickOpen', handler)
        return () => window.removeEventListener('rayuela:openQuickOpen', handler)
    }, [])

    // Listen for panel empty-state actions
    useEffect(() => {
        const handleNewProject = () => {
            if (currentProjectId) {
                setShowUnsavedChanges(true)
            } else {
                setShowNewProject(true)
            }
        }
        const handleOpenProject = () => {
            const input = document.createElement('input')
            input.type = 'file'
            input.accept = '.ray,.zip,.scriv.zip'
            input.onchange = async (e) => {
                const file = (e.target as HTMLInputElement).files?.[0]
                if (file) await handleImportFile(file)
            }
            input.click()
        }
        const handleOpenSettings = () => setShowSettings(true)

        window.addEventListener('rayuela:newProject', handleNewProject)
        window.addEventListener('rayuela:openProject', handleOpenProject)
        window.addEventListener('rayuela:openSettings', handleOpenSettings)

        // Toolbar: toggle scrivenings for current document's parent folder
        const handleToggleScrivenings = () => {
            const store = useEditorStore.getState()
            if (store.scriveningsFolderId) {
                // Already in scrivenings → exit
                store.setScrivenings(null)
            } else if (store.currentDocumentId && store.currentProjectId) {
                // Find current doc's parent folder from the binder tree
                const project = store.projects.find(p => p.id === store.currentProjectId)
                if (!project?.binder?.children) return
                const findParent = (nodes: BinderNode[], targetId: string): BinderNode | null => {
                    for (const node of nodes) {
                        if (node.children?.some((c: BinderNode) => c.id === targetId)) return node
                        if (node.children) {
                            const found = findParent(node.children, targetId)
                            if (found) return found
                        }
                    }
                    return null
                }
                const parent = findParent(project.binder.children, store.currentDocumentId)
                if (parent) {
                    store.setScrivenings(parent.id, parent.name || parent.title || 'Manuscript')
                }
            }
        }
        window.addEventListener('toolbar:toggleScrivenings', handleToggleScrivenings)

        return () => {
            window.removeEventListener('rayuela:newProject', handleNewProject)
            window.removeEventListener('rayuela:openProject', handleOpenProject)
            window.removeEventListener('rayuela:openSettings', handleOpenSettings)
            window.removeEventListener('toolbar:toggleScrivenings', handleToggleScrivenings)
        }
    })

    const [contextTabRequest, setContextTabRequest] = useState<{ tab: string; seq: number } | null>(null)
    const [showUnsavedChanges, setShowUnsavedChanges] = useState(false)

    // Store integration
    const {
        currentProjectId,
        createProject,
        setCurrentProject,
        theme,
        toggleTheme,
        projects,
        currentDocumentId,
        documents,

        setCurrentDocument
    } = useEditorStore()

    const { clearBookmarks } = useSnapshotStore()
    const hideFloatingWidgets = useProfileStore(s => s.hideFloatingWidgets)
    const layoutMode = useProfileStore(s => s.layoutMode)
    const setLayoutMode = useProfileStore(s => s.setLayoutMode)
    const outlookSplitPercent = useProfileStore(s => s.outlookSplitPercent)
    const setOutlookSplitPercent = useProfileStore(s => s.setOutlookSplitPercent)
    const outlookSwapped = useProfileStore(s => s.outlookSwapped)
    const setOutlookSwapped = useProfileStore(s => s.setOutlookSwapped)

    // Auto-download periodic backups
    useAutoDownload()

    const [isDraggingFile, setIsDraggingFile] = useState(false)

    // Load an imported Scrivener project (from a ZIP or, on desktop, from its folder)
    const applyScrivenerImport = useCallback((result: ScrivenerImportResult): string => {
        const { project, documents, entities } = result
        useEditorStore.getState().importProjectData(project, documents)

        if (entities && entities.length > 0) {
            const { setEntities, entities: existing } = useEntitiesStore.getState()
            const newEntities = entities.filter(
                ent => !existing.some(
                    ex => ex.name.toLowerCase() === ent.name.toLowerCase() && ex.projectId === ent.projectId
                )
            )
            if (newEntities.length > 0) {
                setEntities([...existing, ...newEntities])
            }
        }

        setCurrentProject(project.id)
        showToast(i18n.t('binderPanel.scrivenerImported', { name: project.name, docs: documents.length }), 'success')
        return project.id
    }, [setCurrentProject])

    // Desktop: open a Scrivener project straight from disk (.scriv folder/package or ZIP)
    const openScrivenerFromDisk = useCallback(async () => {
        try {
            const { pickScrivenerProject, importScrivenerFromDisk } = await import('./desktop/scrivenerFolder')
            const path = await pickScrivenerProject()
            if (!path) return
            const result = await importScrivenerFromDisk(path)
            applyScrivenerImport(result)
            if (result.openInScrivener) showToast(i18n.t('binderPanel.scrivenerOpenWarning'), 'info')
        } catch (error) {
            console.error('📂 Scrivener open failed:', error)
            showToast(`${i18n.t('binderPanel.scrivenerImportFailed')}: ${(error as Error).message || error}`, 'error')
        }
    }, [applyScrivenerImport])

    // Desktop: a project linked to a .scriv folder follows it. Coming back to Rayuela reads what
    // was done in Scrivener; leaving Rayuela writes what was done here. Nothing is asked: when
    // both sides changed the same thing the user is told, and decides from the project menu.
    useEffect(() => {
        if (!isTauri) return
        let running = false
        let lastRun = 0
        let toldConflict = false
        const sync = async () => {
            const { currentProjectId: projectId, projects } = useEditorStore.getState()
            if (!projectId || !projects.find(p => p.id === projectId)?.scrivener?.folderPath) return
            if (running || Date.now() - lastRun < 2000) return
            running = true
            try {
                const { autoSyncScrivener } = await import('./desktop/scrivenerFolder')
                const outcome = await autoSyncScrivener(projectId)
                if (outcome.status === 'synced') {
                    toldConflict = false
                    if (outcome.pulled) showToast(i18n.t('binderPanel.scrivenerPulled'), 'success')
                } else if (outcome.status === 'conflict' && !toldConflict) {
                    toldConflict = true
                    showToast(i18n.t('binderPanel.scrivenerConflict'), 'info')
                }
            } catch (error) {
                console.warn('Scrivener sync failed:', error)
            } finally {
                running = false
                lastRun = Date.now()
            }
        }
        window.addEventListener('focus', sync)
        window.addEventListener('blur', sync)
        return () => {
            window.removeEventListener('focus', sync)
            window.removeEventListener('blur', sync)
        }
    }, [])

    // Reusable file import handler — shared by Open Project and drag-and-drop
    const handleImportFile = useCallback(async (file: File): Promise<string | null> => {
        try {
            // Detect if this is a zip file (magic bytes PK\x03\x04)
            const header = await file.slice(0, 4).arrayBuffer()
            const headerBytes = new Uint8Array(header)
            const isZip = headerBytes[0] === 0x50 && headerBytes[1] === 0x4B && headerBytes[2] === 0x03 && headerBytes[3] === 0x04

            if (isZip) {
                // Try Rayuela .ray zip first
                try {
                    debugLog('📂 Detected zip, trying Rayuela import...')
                    const projectId = await importRayFile(file)
                    setCurrentProject(projectId)
                    showToast('Project imported successfully!', 'success')
                    return projectId
                } catch (rayError) {
                    // Rayuela zip failed → try Scrivener import as fallback
                    debugLog('📂 Rayuela import failed, trying Scrivener fallback...', rayError)
                    try {
                        showToast('📦 Trying Scrivener import...', 'info')
                        return applyScrivenerImport(await importScrivenerProject(file))
                    } catch (scrivError) {
                        console.error('📂 Both imports failed:', scrivError)
                        showToast(`Import failed: not a valid Rayuela or Scrivener file`, 'error')
                    }
                }
            } else {
                // Non-zip: treat as .ray file
                const isEncrypted = await checkIfEncrypted(file)
                if (isEncrypted) {
                    setPendingRayFile({ file, filename: file.name })
                    setShowPasswordPrompt(true)
                } else {
                    const projectId = await importRayFile(file)
                    setCurrentProject(projectId)
                    showToast('Project imported successfully!', 'success')
                    return projectId
                }
            }
        } catch (error) {
            console.error('📂 Error:', error)
            showToast(`Import failed: ${error}`, 'error')
        }
        return null
    }, [setCurrentProject, setPendingRayFile, setShowPasswordPrompt, applyScrivenerImport])

    // Desktop only: open .ray files from the OS (double-click / "Open with")
    useEffect(() => {
        let unlisten: (() => void) | void
        let cancelled = false
        setupDesktopFileOpen(handleImportFile).then((fn) => {
            // Effect already cleaned up before the listener resolved → drop it now
            if (cancelled) { if (fn) fn() } else { unlisten = fn }
        })
        return () => { cancelled = true; if (unlisten) unlisten() }
    }, [handleImportFile])

    // Desktop only: debounced autosave of the bound project to its .ray file.
    useEffect(() => {
        if (!isTauri) return
        return setupDesktopAutosave()
    }, [])

    // Desktop only: Cmd/Ctrl+S saves the active project to its bound .ray file
    // (Save As if not bound yet). Open (Cmd/Ctrl+O) is the native File menu item.
    useEffect(() => {
        if (!isTauri) return
        const handler = async (e: KeyboardEvent) => {
            const mod = e.metaKey || e.ctrlKey
            if (!mod || e.shiftKey || e.altKey) return
            if (e.key.toLowerCase() !== 's') return
            e.preventDefault()
            const pid = useEditorStore.getState().currentProjectId
            if (!pid) return
            try {
                const path = await saveProject(pid)
                if (path) showToast('Saved', 'success')
            } catch (err) {
                showToast(`Save failed: ${err}`, 'error')
            }
        }
        window.addEventListener('keydown', handler, true)
        return () => window.removeEventListener('keydown', handler, true)
    }, [])

    // Desktop only: native File menu events — Open…, Open Recent, Clear Menu.
    // Mirror the persisted recent list into the menu on boot.
    useEffect(() => {
        if (!isTauri) return
        syncRecentFilesMenu()

        const openPath = async (path: string) => {
            try {
                await openRayFileWithRecovery(path, handleImportFile)
            } catch (err) {
                showToast(`Open failed: ${err}`, 'error')
            }
        }

        let cleanups: Array<() => void> = []
        let cancelled = false
        import('@tauri-apps/api/event').then(({ listen }) => {
            Promise.all([
                listen('menu-open', async () => {
                    const path = await pickRayFilePath()
                    if (path) await openPath(path)
                }),
                listen<string>('menu-open-recent', (e) => openPath(e.payload)),
                listen('menu-clear-recent', () => clearRecentFiles()),
            ]).then((unlistens) => {
                // Effect already cleaned up before the listeners resolved → drop them now
                if (cancelled) unlistens.forEach((fn) => fn())
                else cleanups = unlistens
            })
        })
        return () => { cancelled = true; cleanups.forEach((fn) => fn()) }
    }, [handleImportFile])

    // Swipe handling
    // const touchStartX = useRef(0)
    // const touchEndX = useRef(0)

    // Initialize project if none exists - DISABLED to allow no-project state
    // useEffect(() => {
    //     if (projects.length === 0) {
    //         createProject('My First Mobile Project')
    //     } else if (!currentProjectId) {
    //         setCurrentProject(projects[0].id)
    //     }
    // }, [projects.length, currentProjectId])

    // Apply theme from store and sync with localStorage
    useEffect(() => {
        document.documentElement.classList.toggle('light', theme === 'light')
        document.documentElement.setAttribute('data-theme', theme)
        // Sync to localStorage for fast hydration on next load
        localStorage.setItem('rayuela-theme', theme)
    }, [theme])

    // Preload all project images in background for instant display
    const prevProjectIdRef = useRef<string | null>(null)
    useEffect(() => {
        // Only revoke cache when actually switching projects
        if (prevProjectIdRef.current !== currentProjectId) {
            revokeImageCache()
            prevProjectIdRef.current = currentProjectId
        }
        if (currentProjectId) {
            const project = projects.find(p => p.id === currentProjectId)
            if (project?.binder) {
                preloadProjectImages(project.binder)
            }
        }
    }, [currentProjectId])

    // Apply UI scale from profile store
    useEffect(() => {
        import('./stores/profile').then(({ useProfileStore }) => {
            const uiScale = useProfileStore.getState().uiScale
            if (uiScale && uiScale !== 1.0) {
                document.documentElement.style.zoom = String(uiScale)
            }
        })
    }, [])

    // Track anonymous visit on app load + start heartbeat.
    // Guarded: telemetry must never be able to crash the app (e.g. sendBeacon
    // throwing on the tauri:// desktop origin).
    useEffect(() => {
        try {
            trackAppVisit()
            startHeartbeat()
        } catch (e) {
            console.error('Telemetry init failed (non-fatal):', e)
        }
    }, [])

    // Focus Mode Logic
    const { focusMode, toggleFocusMode } = useEditorStore()
    useEffect(() => {
        document.body.classList.toggle('focus-mode', focusMode)
    }, [focusMode])

    // Responsive Check
    const [isDesktop, setIsDesktop] = useState(window.innerWidth >= 768)
    useEffect(() => {
        const handleResize = () => setIsDesktop(window.innerWidth >= 768)
        window.addEventListener('resize', handleResize)
        return () => window.removeEventListener('resize', handleResize)
    }, [])

    // Listen for open-epub-preview event to open context panel
    useEffect(() => {
        const handleOpenPreview = () => {
            // For desktop: ensure context panel is visible
            setOutlookContextHidden(false)
            // For mobile: switch to panel 2 (right/context)
            setActivePanel(2)
        }
        window.addEventListener('open-epub-preview', handleOpenPreview)
        return () => window.removeEventListener('open-epub-preview', handleOpenPreview)
    }, [])

    // Listen for open-teleprompter event from Binder context menu
    useEffect(() => {
        const handleOpenTeleprompter = (e: Event) => {
            const docId = (e as CustomEvent).detail?.docId
            if (docId) {
                setCurrentDocument(docId)
                setViewMode('teleprompter')
            }
        }
        window.addEventListener('open-teleprompter', handleOpenTeleprompter)
        return () => window.removeEventListener('open-teleprompter', handleOpenTeleprompter)
    }, [setCurrentDocument])

    // Listen for critical storage errors (when IndexedDB + localStorage both fail)
    useEffect(() => {
        const handleSaveError = (e: Event) => {
            const detail = (e as CustomEvent).detail
            showToast(`⚠️ ${detail?.error || 'Storage error. Export your project now!'}`, 'error')
        }
        window.addEventListener('rayuela-save-error', handleSaveError)
        return () => window.removeEventListener('rayuela-save-error', handleSaveError)
    }, [])

    // First-save toast: explain auto-save to new users
    useEffect(() => {
        const handleFirstSave = () => {
            const hasSeenFirstSave = localStorage.getItem('rayuela-seen-first-save')
            if (!hasSeenFirstSave) {
                localStorage.setItem('rayuela-seen-first-save', '1')
                showToast('✅ Your work is automatically saved on this device', 'success')
            }
            // Only need to fire once
            window.removeEventListener('rayuela-first-save', handleFirstSave)
        }
        window.addEventListener('rayuela-first-save', handleFirstSave)
        return () => window.removeEventListener('rayuela-first-save', handleFirstSave)
    }, [])

    // Binder project menu: "Save .ray" event
    useEffect(() => {
        const handleDownloadRay = async () => {
            const { projects, documents, updateProject } = useEditorStore.getState()
            const proj = projects.find(p => p.id === currentProjectId)
            if (!proj) return
            try {
                const chosenName = await exportRayFile(proj, documents)
                if (chosenName && chosenName !== proj.name) {
                    updateProject(proj.id, { name: chosenName })
                }
            } catch (error) {
                showToast(`❌ ${error instanceof Error ? error.message : 'Failed to save'}`, 'error')
            }
        }
        window.addEventListener('project:download-ray', handleDownloadRay)
        return () => window.removeEventListener('project:download-ray', handleDownloadRay)
    }, [currentProjectId])

    // Keyboard shortcuts for panels: Ctrl+Shift+key → open right panel tab
    useEffect(() => {
        let seq = 0
        const panelMap: Record<string, string> = {
            i: 'info',
            p: 'notes',      // Project tab (internal id: 'notes')
            d: 'document',
            e: 'entities',
            m: 'bookmarks',
            c: 'comments',
            h: 'history',
            a: 'ai',
        }
        const handlePanelShortcut = (e: KeyboardEvent) => {
            if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return
            const key = e.key.toLowerCase()

            // Special shortcuts that don't open a context panel tab
            if (key === 'b') {
                e.preventDefault()
                setOutlookBinderHidden(h => !h)
                return
            }
            if (key === 'l') {
                e.preventDefault()
                const { layoutMode: currentLayout, setLayoutMode: setLayout } = useProfileStore.getState()
                const next = currentLayout === 'classic' ? 'outlook' : 'classic'
                setLayout(next)
                showToast(next === 'outlook' ? '⬓ L Layout' : '📐 Classic layout', 'success')
                return
            }
            if (key === 'k') {
                e.preventDefault()
                setShowSettings(true)
                return
            }
            if (key === 't') {
                e.preventDefault()
                toggleTheme()
                return
            }
            if (key === 's') {
                e.preventDefault()
                // Download .ray file
                const { projects, documents, updateProject, currentProjectId: projId } = useEditorStore.getState()
                const proj = projects.find(p => p.id === projId)
                if (!proj) return
                exportRayFile(proj, documents).then(chosenName => {
                    if (chosenName && chosenName !== proj.name) {
                        updateProject(proj.id, { name: chosenName })
                    }
                }).catch(error => {
                    showToast(`❌ ${error instanceof Error ? error.message : 'Failed to save'}`, 'error')
                })
                return
            }

            // Navigate to next/previous document in binder
            if (key === 'arrowdown' || key === 'arrowup' || key === 'arrowleft') {
                e.preventDefault()
                e.stopPropagation()
                const store = useEditorStore.getState()
                const project = store.projects.find(p => p.id === store.currentProjectId)
                if (!project?.binder?.children) return

                // ArrowLeft → go to parent folder
                if (key === 'arrowleft') {
                    const currentId = store.currentDocumentId || store.scriveningsFolderId
                    if (!currentId) return

                    // Find parent of current node
                    const findParent = (node: BinderNode, targetId: string, parent: BinderNode | null): BinderNode | null => {
                        if (node.id === targetId || node.documentId === targetId) return parent
                        if (node.children) {
                            for (const child of node.children) {
                                const found = findParent(child, targetId, node)
                                if (found) return found
                            }
                        }
                        return null
                    }
                    const parentNode = findParent(project.binder, currentId, null)
                    if (parentNode && parentNode.id !== project.binder.id) {
                        const targetId = parentNode.documentId || parentNode.id
                        store.setCurrentDocument(targetId)
                        // Auto-expand tree to reveal this node
                        window.dispatchEvent(new CustomEvent('binder:reveal-node', { detail: { nodeId: targetId } }))
                        // If parent is a folder, apply default folder view
                        if (parentNode.children && parentNode.children.length > 0) {
                            const { defaultFolderView } = useProfileStore.getState()
                            if (defaultFolderView === 'scrivenings') {
                                store.setScrivenings(parentNode.id, parentNode.name || parentNode.title || 'Manuscript')
                            }
                        }
                    }
                    return
                }

                // ArrowUp/ArrowDown → navigate sequentially through flattened tree
                const flatDocs: { id: string; name: string; documentId?: string; hasChildren: boolean }[] = []
                const flatten = (nodes: BinderNode[]) => {
                    for (const node of nodes) {
                        flatDocs.push({
                            id: node.id,
                            name: node.name || node.title || 'Untitled',
                            documentId: node.documentId,
                            hasChildren: !!(node.children && node.children.length > 0),
                        })
                        if (node.children && node.children.length > 0) {
                            flatten(node.children)
                        }
                    }
                }
                flatten(project.binder.children)
                if (flatDocs.length === 0) return

                // In scrivenings mode pressing Down: enter the first child of the scrivenings folder
                if (key === 'arrowdown' && store.scriveningsFolderId) {
                    const findFolder = (node: BinderNode): BinderNode | null => {
                        if (node.id === store.scriveningsFolderId) return node
                        if (node.children) {
                            for (const c of node.children) {
                                const f = findFolder(c)
                                if (f) return f
                            }
                        }
                        return null
                    }
                    const folder = findFolder(project.binder)
                    if (folder?.children && folder.children.length > 0) {
                        const firstChild = folder.children[0]
                        const targetId = firstChild.documentId || firstChild.id
                        store.setCurrentDocument(targetId)
                        window.dispatchEvent(new CustomEvent('binder:reveal-node', { detail: { nodeId: firstChild.id } }))
                        if (firstChild.children && firstChild.children.length > 0) {
                            const { defaultFolderView } = useProfileStore.getState()
                            if (defaultFolderView === 'scrivenings') {
                                store.setScrivenings(firstChild.id, firstChild.name || firstChild.title || 'Manuscript')
                            }
                        }
                        return
                    }
                }

                // In scrivenings mode pressing Up: go to the item just before this folder in the flat tree
                if (key === 'arrowup' && store.scriveningsFolderId) {
                    const folderIdx = flatDocs.findIndex(d => d.id === store.scriveningsFolderId)
                    if (folderIdx > 0) {
                        const target = flatDocs[folderIdx - 1]
                        const targetId = target.documentId || target.id
                        store.setCurrentDocument(targetId)
                        window.dispatchEvent(new CustomEvent('binder:reveal-node', { detail: { nodeId: target.id } }))
                        if (target.hasChildren) {
                            const { defaultFolderView } = useProfileStore.getState()
                            if (defaultFolderView === 'scrivenings') {
                                store.setScrivenings(target.id, target.name)
                            }
                        }
                        return
                    }
                }

                const currentId = store.currentDocumentId || store.scriveningsFolderId
                const currentIdx = flatDocs.findIndex(d => d.id === currentId || d.documentId === currentId)
                const nextIdx = key === 'arrowdown'
                    ? Math.min(flatDocs.length - 1, currentIdx + 1)
                    : Math.max(0, currentIdx - 1)

                if (nextIdx !== currentIdx && nextIdx >= 0) {
                    const target = flatDocs[nextIdx]
                    const targetId = target.documentId || target.id
                    store.setCurrentDocument(targetId)

                    // Auto-expand tree to reveal this node
                    window.dispatchEvent(new CustomEvent('binder:reveal-node', { detail: { nodeId: target.id } }))

                    // If target is a folder, apply default folder view
                    if (target.hasChildren) {
                        const { defaultFolderView } = useProfileStore.getState()
                        if (defaultFolderView === 'scrivenings') {
                            store.setScrivenings(target.id, target.name)
                        }
                    } else {
                        // Clear scrivenings if navigating to a leaf doc
                        if (store.scriveningsFolderId) {
                            store.setScrivenings(null, '')
                        }
                    }
                }
                return
            }

            const tab = panelMap[key]
            if (tab) {
                e.preventDefault()
                setOutlookContextHidden(false)
                setContextTabRequest({ tab, seq: ++seq })
            }
        }
        window.addEventListener('keydown', handlePanelShortcut, true)
        return () => window.removeEventListener('keydown', handlePanelShortcut, true)
    }, [])

    // Onboarding tour: show guided tour on first visit when a project is open
    useEffect(() => {
        if (!currentProjectId) return
        const hasSeenTour = localStorage.getItem('rayuela-seen-tour')
        if (!hasSeenTour) {
            // Delay to let the UI settle
            const timer = setTimeout(() => {
                setShowTour(true)
            }, 1500)
            return () => clearTimeout(timer)
        }
    }, [currentProjectId])

    // Resizable panel widths (as percentage) - with localStorage persistence
    const [leftPanelWidth, setLeftPanelWidth] = useState(() => {
        const saved = localStorage.getItem('rayuela-left-panel-width')
        return saved ? parseFloat(saved) : 25
    })
    const [rightPanelWidth, setRightPanelWidth] = useState(() => {
        const saved = localStorage.getItem('rayuela-right-panel-width')
        return saved ? parseFloat(saved) : 30
    })



    // Resize handlers
    const handleLeftResize = useCallback((deltaX: number) => {
        const containerWidth = window.innerWidth
        const deltaPercent = (deltaX / containerWidth) * 100
        setLeftPanelWidth(prev => Math.min(50, Math.max(15, prev + deltaPercent)))
    }, [])

    const handleRightResize = useCallback((deltaX: number) => {
        const containerWidth = window.innerWidth
        const deltaPercent = (deltaX / containerWidth) * 100
        // For right panel, dragging left increases width
        setRightPanelWidth(prev => Math.min(50, Math.max(20, prev - deltaPercent)))
    }, [])

    const handleResizeEnd = useCallback(() => {
        localStorage.setItem('rayuela-left-panel-width', leftPanelWidth.toString())
        localStorage.setItem('rayuela-right-panel-width', rightPanelWidth.toString())
    }, [leftPanelWidth, rightPanelWidth])

    // Outlook layout: horizontal resize between editor and context panel
    const handleOutlookResize = useCallback((deltaY: number) => {
        const containerHeight = window.innerHeight
        const deltaPercent = (deltaY / containerHeight) * 100
        setOutlookSplitPercent(Math.min(80, Math.max(20, outlookSplitPercent + deltaPercent)))
    }, [outlookSplitPercent, setOutlookSplitPercent])

    const handleOutlookResizeEnd = useCallback(() => {
        // outlookSplitPercent is auto-persisted via zustand profile store
    }, [])

    const handleCloseProject = () => {
        debugLog('❌ Closing project cleanup')
        // 1. Clear Bookmarks in Context Panel
        clearBookmarks()
        // 2. Close menu if open
        setShowProjectMenu(false)
        // 3. Full project cleanup (clears documents, entities, comments)
        useEditorStore.getState().closeProject()
    }

    const project = projects.find(p => p.id === currentProjectId)
    const currentDoc = currentDocumentId ? documents.get(currentDocumentId) : null
    const projectName = project?.name || ''
    const currentWordCount = currentDoc?.wordCount || 0

    // Outlook panel visibility
    const [outlookBinderHidden, setOutlookBinderHidden] = useState(false)
    const [outlookContextHidden, setOutlookContextHidden] = useState(false)
    const [editorHidden, setEditorHidden] = useState(false)

    // When bell is muted → hide side panels (focus mode), restore on unmute
    const panelStateBeforeFocus = useRef<{ binder: boolean; context: boolean; mobilePanel?: PanelIndex } | null>(null)
    useEffect(() => {
        if (hideFloatingWidgets) {
            // Save current panel states before hiding
            panelStateBeforeFocus.current = {
                binder: outlookBinderHidden,
                context: outlookContextHidden,
                mobilePanel: activePanel,
            }
            setOutlookBinderHidden(true)
            setOutlookContextHidden(true)
            // On mobile, force center panel (editor)
            if (!isDesktop) setActivePanel(1)
        } else if (panelStateBeforeFocus.current) {
            // Restore saved panel states
            setOutlookBinderHidden(panelStateBeforeFocus.current.binder)
            setOutlookContextHidden(panelStateBeforeFocus.current.context)
            if (!isDesktop && panelStateBeforeFocus.current.mobilePanel !== undefined) {
                setActivePanel(panelStateBeforeFocus.current.mobilePanel)
            }
            panelStateBeforeFocus.current = null
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hideFloatingWidgets])


    // Compute data-active-side for layout states
    const computeActiveSide = () => {
        if (!isDesktop) return 'mobile'
        if (layoutMode !== 'outlook') {
            // Classic: 3-column vertical grid
            if (editorHidden) {
                if (outlookBinderHidden) return 'classic-context-only'
                return 'classic-context-with-binder'
            }
            if (outlookBinderHidden && outlookContextHidden) return 'classic-editor-only'
            if (outlookBinderHidden) return 'classic-no-left'
            if (outlookContextHidden) return 'classic-no-right'
            return 'classic'
        }
        // Outlook: horizontal L layout
        if (editorHidden) {
            if (outlookBinderHidden) return 'outlook-context-only'
            return 'outlook-context-only-with-binder'
        }
        if (outlookBinderHidden && outlookContextHidden) return 'outlook-editor-only'
        if (outlookBinderHidden) return 'outlook-no-left'
        if (outlookContextHidden) return 'outlook-no-bottom'
        return 'outlook'
    }


    const translateX = -(activePanel * 33.333)

    return (
        <>
            <UpdateBanner />
            <div
                className={`mobile-shell${isDraggingFile ? ' drag-over-active' : ''}`}
                onDragOver={(e) => {
                    // Only react to file drags, not internal element drags
                    if (e.dataTransfer?.types?.includes('Files')) {
                        e.preventDefault()
                        e.stopPropagation()
                        setIsDraggingFile(true)
                    }
                }}
                onDragLeave={(e) => {
                    // Only reset when actually leaving the shell (not entering child)
                    if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) {
                        setIsDraggingFile(false)
                    }
                }}
                onDrop={async (e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setIsDraggingFile(false)
                    const file = e.dataTransfer?.files?.[0]
                    if (!file) return
                    const name = file.name.toLowerCase()
                    if (name.endsWith('.ray') || name.endsWith('.zip') || name.endsWith('.scriv')) {
                        await handleImportFile(file)
                    } else {
                        showToast('❌ Unsupported file. Drop a .ray, .zip, or .scriv.zip file.', 'error')
                    }
                }}
            >
                {!hideFloatingWidgets && (
                    <TopBar
                        panel={activePanel}
                        viewMode={viewMode}
                        onViewModeChange={setViewMode}
                        projectName={projectName}
                        isDesktop={isDesktop}
                        focusMode={focusMode}
                        onToggleFocusMode={toggleFocusMode}
                        currentWordCount={currentWordCount}
                        hasProject={!!currentProjectId}
                    />
                )}

                {!currentProjectId ? (
                    /* Welcome screen when no project is open */
                    <div className="start-screen">
                        <h1>Rayuela</h1>
                        <p>{i18n.t('app.startHint')}</p>
                        <div className="start-actions">
                            <button className="primary" onClick={() => setShowNewProject(true)}>
                                {i18n.t('projectMenu.newProject')}
                            </button>
                            <button
                                onClick={() => {
                                    const input = document.createElement('input')
                                    input.type = 'file'
                                    input.accept = '.ray,.zip,.scriv.zip'
                                    input.onchange = async (e) => {
                                        const file = (e.target as HTMLInputElement).files?.[0]
                                        if (file) await handleImportFile(file)
                                    }
                                    input.click()
                                }}
                            >
                                {i18n.t('projectMenu.openProject')}
                            </button>
                            {isTauri && (
                                <button onClick={openScrivenerFromDisk}>
                                    {i18n.t('binderPanel.openScrivener')}
                                </button>
                            )}
                        </div>
                    </div>
                ) : (
                    <>
                        <div
                            className="panel-container"
                            data-active-side={computeActiveSide()}
                            data-outlook-swapped={outlookSwapped ? 'true' : undefined}
                            style={{
                                '--left-panel-width': `${leftPanelWidth}%`,
                                '--right-panel-width': `${rightPanelWidth}%`,
                                '--outlook-top': `${outlookSplitPercent}%`,
                                '--outlook-bottom': `${100 - outlookSplitPercent}%`,
                            } as React.CSSProperties}
                        >
                            <div
                                className="panel-wrapper"
                                style={{ transform: `translateX(${translateX}%)` }}
                            >
                                <div className="panel panel-left">
                                    <BinderPanel
                                        projectName={projectName}
                                        onSelectDocument={() => setActivePanel(1)}
                                    />
                                    {isDesktop && !outlookBinderHidden && (
                                        <ResizeHandle
                                            side="left"
                                            onResize={handleLeftResize}
                                            onResizeEnd={handleResizeEnd}
                                        />
                                    )}
                                </div>
                                <div className="panel panel-center">
                                    {isDesktop && !outlookContextHidden && layoutMode !== 'outlook' && outlookSwapped && (
                                        <ResizeHandle
                                            side="right"
                                            onResize={handleRightResize}
                                            onResizeEnd={handleResizeEnd}
                                        />
                                    )}
                                    <EditorPanel viewMode={viewMode} onExitTeleprompter={() => setViewMode('editor')} onSwitchToEditor={() => setViewMode('editor')} />
                                </div>
                                {isDesktop && layoutMode === 'outlook' && !outlookContextHidden && (
                                    <ResizeHandle
                                        side="left"
                                        direction="horizontal"
                                        onResize={handleOutlookResize}
                                        onResizeEnd={handleOutlookResizeEnd}
                                    />
                                )}
                                <div className="panel panel-right">
                                    {isDesktop && !outlookContextHidden && layoutMode !== 'outlook' && !outlookSwapped && (
                                        <ResizeHandle
                                            side="right"
                                            onResize={handleRightResize}
                                            onResizeEnd={handleResizeEnd}
                                        />
                                    )}
                                    <ContextPanel onNavigate={() => setActivePanel(1)} requestedTab={contextTabRequest?.tab as any} requestedTabSeq={contextTabRequest?.seq} />
                                </div>
                            </div>

                            {/* Panel divider buttons: hide, swap, layout */}
                            {isDesktop && !outlookBinderHidden && !editorHidden && (
                                <PanelDividerButton position="left" icon={ChevronLeft} onClick={() => setOutlookBinderHidden(true)} title="Hide binder" />
                            )}

                            {/* Right divider (classic layout) — 3 grouped buttons */}
                            {isDesktop && !outlookContextHidden && !editorHidden && layoutMode !== 'outlook' && (
                                <>
                                    <PanelDividerButton position="right" offset={-28} icon={ArrowLeftRight} onClick={() => setOutlookSwapped(!outlookSwapped)} title="Swap panels" active={outlookSwapped} />
                                    <PanelDividerButton position="right" offset={0} icon={ChevronRight} onClick={() => { outlookSwapped ? setEditorHidden(true) : setOutlookContextHidden(true); if (outlookSwapped) setOutlookContextHidden(false) }} title={outlookSwapped ? 'Hide editor' : 'Hide panel'} />
                                    <PanelDividerButton position="right" offset={28} icon={PanelBottom} onClick={() => { setLayoutMode('outlook'); trackLayoutChange('outlook') }} title="Switch to L layout" />
                                </>
                            )}

                            {/* Bottom divider (L/outlook layout) — 3 grouped buttons */}
                            {isDesktop && !outlookContextHidden && !editorHidden && layoutMode === 'outlook' && (
                                <>
                                    <PanelDividerButton position="bottom" offset={-28} icon={ArrowUpDown} onClick={() => setOutlookSwapped(!outlookSwapped)} title="Swap panels" active={outlookSwapped} />
                                    <PanelDividerButton position="bottom" offset={0} icon={ChevronDown} onClick={() => { outlookSwapped ? setEditorHidden(true) : setOutlookContextHidden(true); if (outlookSwapped) setOutlookContextHidden(false) }} title={outlookSwapped ? 'Hide editor' : 'Hide panel'} />
                                    <PanelDividerButton position="bottom" offset={28} icon={Columns3} onClick={() => { setLayoutMode('classic'); trackLayoutChange('classic') }} title="Switch to Classic layout" />
                                </>
                            )}

                            {/* Collapse tabs for hidden panels */}
                            {isDesktop && outlookBinderHidden && (
                                <CollapseTab position="left" onClick={() => setOutlookBinderHidden(false)} />
                            )}
                            {isDesktop && outlookContextHidden && !editorHidden && layoutMode !== 'outlook' && (
                                <CollapseTab position="right" onClick={() => setOutlookContextHidden(false)} />
                            )}
                            {isDesktop && outlookContextHidden && !editorHidden && layoutMode === 'outlook' && (
                                <CollapseTab position="bottom" onClick={() => setOutlookContextHidden(false)} />
                            )}

                            {/* Collapse tab for hidden editor */}
                            {isDesktop && editorHidden && layoutMode !== 'outlook' && outlookSwapped && (
                                <CollapseTab position="right" onClick={() => setEditorHidden(false)} />
                            )}
                            {isDesktop && editorHidden && layoutMode !== 'outlook' && !outlookSwapped && (
                                <CollapseTab position="right" onClick={() => setEditorHidden(false)} />
                            )}
                            {isDesktop && editorHidden && layoutMode === 'outlook' && (
                                <CollapseTab position="bottom" onClick={() => setEditorHidden(false)} />
                            )}
                        </div>

                        {!hideFloatingWidgets && (
                            <PanelIndicator activePanel={activePanel} onPanelChange={setActivePanel} />
                        )}
                    </>
                )}

                {/* Modals */}
                <SettingsModal
                    isOpen={showSettings}
                    onClose={() => setShowSettings(false)}
                />


                <ProjectMenu
                    isOpen={showProjectMenu}
                    onClose={() => setShowProjectMenu(false)}
                    onNewProject={() => {
                        setShowProjectMenu(false)
                        if (currentProjectId) {
                            // Project is open — show unsaved changes modal first
                            setShowUnsavedChanges(true)
                        } else {
                            setShowNewProject(true)
                        }
                    }}
                    onOpenRay={() => {
                        debugLog('📂 Opening file explorer...')
                        const input = document.createElement('input')
                        input.type = 'file'
                        input.accept = '.ray,.zip,.scriv.zip'
                        input.onchange = async (e) => {
                            const file = (e.target as HTMLInputElement).files?.[0]
                            if (file) await handleImportFile(file)
                        }
                        input.click()
                        setShowProjectMenu(false)
                    }}
                    onOpenScrivener={isTauri ? openScrivenerFromDisk : undefined}
                    onCloseProject={handleCloseProject}
                    hasProject={!!currentProjectId}
                />

                <NewProjectModal
                    isOpen={showNewProject}
                    onClose={() => setShowNewProject(false)}
                    onCreateProject={(name, binder) => {
                        createProject(name, binder)
                    }}
                />

                <UnsavedChangesModal
                    isOpen={showUnsavedChanges}
                    projectName={projects.find(p => p.id === currentProjectId)?.name || 'Untitled'}
                    onClose={() => setShowUnsavedChanges(false)}
                    onDownload={async () => {
                        const proj = projects.find(p => p.id === currentProjectId)
                        if (proj) {
                            try {
                                await exportRayFile(proj, documents)
                                showToast('📥 Project downloaded', 'success')
                            } catch (e) {
                                showToast('❌ Download failed', 'error')
                                console.error(e)
                            }
                        }
                        setShowNewProject(true)
                    }}
                    onProceed={() => {
                        setShowNewProject(true)
                    }}
                />
            </div>

            {/* Password Modal - rendered outside main container */}
            <PasswordPromptModal
                isOpen={showPasswordPrompt}
                onClose={() => {
                    debugLog('📂 Closing password modal')
                    setShowPasswordPrompt(false)
                    setPendingRayFile(null)
                }}
                filename={pendingRayFile?.filename || ''}
                onSubmit={async (password) => {
                    debugLog('📂 Password submitted')
                    if (pendingRayFile) {
                        try {
                            // importRayFile is statically imported for offline support
                            const projectId = await importRayFile(pendingRayFile.file, password)
                            setCurrentProject(projectId)
                            setShowPasswordPrompt(false)
                            setPendingRayFile(null)
                            showToast('Project imported successfully!', 'success')
                        } catch (error) {
                            console.error('📂 Password error:', error)
                            showToast('Incorrect password or corrupted file', 'error')
                        }
                    }
                }}
            />
            <ShortcutsModal
                isOpen={showShortcuts}
                onClose={() => setShowShortcuts(false)}
            />
            <QuickOpenModal
                isOpen={showQuickOpen}
                onClose={() => setShowQuickOpen(false)}
            />
            {showTour && currentProjectId && (
                <OnboardingTour
                    onComplete={() => {
                        localStorage.setItem('rayuela-seen-tour', '1')
                        setShowTour(false)
                    }}
                    onPanelChange={setActivePanel}
                    isDesktop={isDesktop}
                />
            )}
            <FloatingToolbar />
            <ToastContainer />
        </>
    )
}
