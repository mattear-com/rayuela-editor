import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { X, FolderPlus, Upload, Download } from 'lucide-react'
import { useEditorStore } from '../../stores/editor'
import { showToast } from '../ui/Toast'
import { exportRayFile } from '../../utils/rayfileExport'

interface ProjectMenuProps {
    isOpen: boolean
    onClose: () => void
    onNewProject: () => void
    onOpenRay: () => void
    /** Desktop: open a Scrivener project from disk */
    onOpenScrivener?: () => void
    onCloseProject: () => void
    hasProject: boolean
}

export function ProjectMenu({
    isOpen,
    onClose,
    onNewProject,
    onOpenRay,
    onOpenScrivener,
    onCloseProject,
    hasProject
}: ProjectMenuProps) {
    const { currentProjectId, projects } = useEditorStore()
    const { t } = useTranslation()

    const currentProject = projects.find(p => p.id === currentProjectId)

    if (!isOpen) return null

    return createPortal(
        <div className="modal-overlay-mobile" onClick={onClose}>
            <div className="modal-mobile project-menu-modal" onClick={e => e.stopPropagation()}>
                <div className="modal-header-mobile">
                    <h2>{t('projectMenu.title')}</h2>
                    <button className="close-btn" onClick={onClose}>
                        <X size={20} />
                    </button>
                </div>

                <div className="modal-body-mobile">
                    <button className="menu-option-btn" onClick={() => { onNewProject(); onClose(); }}>
                        <div className="menu-option-icon">
                            <FolderPlus size={24} />
                        </div>
                        <div className="menu-option-content">
                            <div className="menu-option-title">{t('projectMenu.newProject')}</div>
                            <div className="menu-option-description">{t('projectMenu.newProjectDesc')}</div>
                        </div>
                    </button>

                    <button className="menu-option-btn" onClick={() => { onOpenRay(); onClose(); }}>
                        <div className="menu-option-icon">
                            <Upload size={24} />
                        </div>
                        <div className="menu-option-content">
                            <div className="menu-option-title">{t('projectMenu.openProject')}</div>
                            <div className="menu-option-description">{t('projectMenu.openProjectDesc')}</div>
                        </div>
                    </button>

                    {onOpenScrivener && (
                        <button className="menu-option-btn" onClick={() => { onOpenScrivener(); onClose(); }}>
                            <div className="menu-option-icon">
                                <Upload size={24} />
                            </div>
                            <div className="menu-option-content">
                                <div className="menu-option-title">{t('binderPanel.openScrivener')}</div>
                                <div className="menu-option-description">.scriv</div>
                            </div>
                        </button>
                    )}

                    {/* Save to Computer - only show if there's a project */}
                    {hasProject && (
                        <button
                            className="menu-option-btn"
                            onClick={async () => {
                                if (!currentProject) return
                                try {
                                    const { documents, updateProject } = useEditorStore.getState()
                                    // Use exportRayFile which shows system Save As dialog
                                    // exportRayFile is statically imported for offline support
                                    const chosenName = await exportRayFile(currentProject, documents)

                                    // If user chose a different name, update the project
                                    if (chosenName && chosenName !== currentProject.name) {
                                        updateProject(currentProject.id, { name: chosenName })
                                    }

                                    onClose()
                                } catch (error) {
                                    showToast(`❌ ${error instanceof Error ? error.message : t('projectMenu.failedSave')}`, 'error')
                                }
                            }}
                        >
                            <div className="menu-option-icon">
                                <Download size={24} />
                            </div>
                            <div className="menu-option-content">
                                <div className="menu-option-title">{t('projectMenu.saveToComputer')}</div>
                                <div className="menu-option-description">{t('projectMenu.saveToComputerDesc')}</div>
                            </div>
                        </button>
                    )}

                    {hasProject && (
                        <button
                            className="menu-option-btn danger"
                            onClick={() => { onCloseProject(); onClose(); }}
                        >
                            <div className="menu-option-icon">
                                <X size={24} />
                            </div>
                            <div className="menu-option-content">
                                <div className="menu-option-title">{t('projectMenu.closeProject')}</div>
                                <div className="menu-option-description">{t('projectMenu.closeProjectDesc')}</div>
                            </div>
                        </button>
                    )}
                </div>
            </div>

            <style>{`
                .project-menu-modal {
                    max-height: 60vh;
                }

                .menu-option-btn {
                    width: 100%;
                    display: flex;
                    align-items: center;
                    gap: 16px;
                    padding: 16px;
                    background: var(--color-bg-card);
                    border: 1px solid var(--color-border);
                    border-radius: 12px;
                    margin-bottom: 12px;
                    cursor: pointer;
                    transition: all 0.2s ease;
                }

                .menu-option-btn:active {
                    transform: scale(0.98);
                    background: var(--color-bg-secondary);
                }

                .menu-option-btn.danger {
                    border-color: rgba(239, 68, 68, 0.3);
                }

                .menu-option-btn.danger .menu-option-icon {
                    background: rgba(239, 68, 68, 0.1);
                }

                .menu-option-btn.danger .menu-option-icon svg {
                    color: var(--color-danger);
                }

                .menu-option-btn.danger .menu-option-title {
                    color: var(--color-danger);
                }

                .menu-option-icon {
                    width: 56px;
                    height: 56px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    background: rgba(139, 92, 246, 0.1);
                    border-radius: 14px;
                    flex-shrink: 0;
                }

                .menu-option-icon svg {
                    color: var(--color-primary);
                }

                .menu-option-content {
                    flex: 1;
                    text-align: left;
                }

                .menu-option-title {
                    font-size: 1rem;
                    font-weight: 600;
                    color: var(--color-text);
                    margin-bottom: 4px;
                }

                .menu-option-description {
                    font-size: 0.875rem;
                    color: var(--color-text-muted);
                }

                .menu-section-divider {
                    display: flex;
                    align-items: center;
                    gap: 12px;
                    margin: 16px 0 12px;
                    color: var(--color-text-muted);
                    font-size: 0.75rem;
                    text-transform: uppercase;
                    letter-spacing: 0.05em;
                }

                .menu-section-divider::before,
                .menu-section-divider::after {
                    content: '';
                    flex: 1;
                    height: 1px;
                    background: var(--color-border);
                }

            `}</style>
        </div>,
        document.body
    )
}
