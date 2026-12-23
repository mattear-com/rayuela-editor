import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { ViewMode } from '../../App'
import { FileText } from 'lucide-react'
import { useEditorStore } from '../../stores/editor'
import { TipTapEditor } from '../editor/TipTapEditor'
import { TeleprompterView } from '../views/TeleprompterView'
import { GlobalSearchPanel } from '../editor/GlobalSearchPanel'
import { ScrivenigsView } from '../editor/ScrivenigsView'

interface EditorPanelProps {
    viewMode: ViewMode
    onExitTeleprompter?: () => void
    onSwitchToEditor?: () => void
}

export function EditorPanel({ viewMode, onExitTeleprompter, onSwitchToEditor }: EditorPanelProps) {
    const { t } = useTranslation()
    const {
        currentDocumentId, currentProjectId, documents, updateDocument,
        theme, setCurrentDocument, scriveningsFolderId, scriveningsFolderName, setScrivenings
    } = useEditorStore()
    const [showTeleprompter, setShowTeleprompter] = useState(false)
    const [showGlobalSearch, setShowGlobalSearch] = useState(false)

    const doc = currentDocumentId ? documents.get(currentDocumentId) : null
    const isDark = theme === 'dark'

    // Global keyboard shortcut: Cmd+Shift+F
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
                e.preventDefault()
                setShowGlobalSearch(prev => !prev)
            }
        }
        const handleToggle = () => setShowGlobalSearch(prev => !prev)
        window.addEventListener('keydown', handleKeyDown)
        window.addEventListener('globalsearch:toggle', handleToggle)
        return () => {
            window.removeEventListener('keydown', handleKeyDown)
            window.removeEventListener('globalsearch:toggle', handleToggle)
        }
    }, [])

    // Trigger teleprompter when viewMode changes to 'teleprompter'
    useEffect(() => {
        if (viewMode === 'teleprompter' && doc && !showTeleprompter) {
            setShowTeleprompter(true)
        }
        // Reset when leaving teleprompter mode
        if (viewMode !== 'teleprompter' && showTeleprompter) {
            setShowTeleprompter(false)
        }
    }, [viewMode, doc, showTeleprompter])

    // Handle teleprompter close
    const handleCloseTeleprompter = () => {
        setShowTeleprompter(false)
        onExitTeleprompter?.() // Switch back to editor mode
    }

    // Handle navigate from global search
    const handleSearchNavigate = (docId: string) => {
        setCurrentDocument(docId)
        onSwitchToEditor?.()
    }

    // Navigate from Scrivenings to individual document
    const handleScrivenigsNavigate = (docId: string) => {
        setScrivenings(null)
        setCurrentDocument(docId)
        onSwitchToEditor?.()
    }

    // Teleprompter mode - full screen overlay
    if (showTeleprompter && doc) {
        return (
            <TeleprompterView
                content={doc.content}
                onClose={handleCloseTeleprompter}
            />
        )
    }

    // Check if we need teleprompter mode (no doc selected)
    if (viewMode === 'teleprompter' && !doc) {
        return (
            <div className="panel-content">
                <div className="empty-state">
                    <FileText className="empty-state-icon" />
                    <h3 className="empty-state-title">No Document Selected</h3>
                    <p className="empty-state-description">
                        Select a document to use teleprompter
                    </p>
                </div>
            </div>
        )
    }

    // Scrivenings mode — continuous manuscript view of a folder
    if (scriveningsFolderId && viewMode === 'editor') {
        return (
            <div className="editor-wrapper">
                <ScrivenigsView
                    folderId={scriveningsFolderId}
                    folderName={scriveningsFolderName || 'Manuscript'}
                    onNavigateToDoc={handleScrivenigsNavigate}
                />
                <GlobalSearchPanel isOpen={showGlobalSearch} onClose={() => setShowGlobalSearch(false)} onNavigate={handleSearchNavigate} />
            </div>
        )
    }

    // Editor view (default)
    if (!doc) {
        return (
            <div className="panel-content">
                <div className="empty-state">
                    <FileText className="empty-state-icon" />
                    <h3 className="empty-state-title">No Document Selected</h3>
                    <p className="empty-state-description">
                        Select a document from the Binder to start editing
                    </p>
                </div>
                <GlobalSearchPanel isOpen={showGlobalSearch} onClose={() => setShowGlobalSearch(false)} onNavigate={handleSearchNavigate} />
            </div>
        )
    }

    return (
        <div className="editor-wrapper">
            <TipTapEditor
                content={doc.content}
                onChange={(newContent) => updateDocument(doc.id, newContent)}
                isDark={isDark}
                placeholder={t('editorPanel.placeholder')}
                projectId={currentProjectId || undefined}
                documentId={doc.id}
                documentTitle={doc.title}
            />
            <GlobalSearchPanel isOpen={showGlobalSearch} onClose={() => setShowGlobalSearch(false)} onNavigate={handleSearchNavigate} />
        </div>
    )
}
