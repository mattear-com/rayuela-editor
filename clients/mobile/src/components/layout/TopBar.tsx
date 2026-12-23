import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import type { ViewMode, PanelIndex } from '../../App'
import { UserMenu } from './UserMenu'

import { usePwaInstall } from '../../hooks/usePwaInstall'
import { SaveStatus } from '../ui/SaveStatus'
import { useSaveStatusStore } from '../../stores/saveStatus'

interface TopBarProps {
    panel: PanelIndex
    viewMode: ViewMode
    onViewModeChange: (mode: ViewMode) => void
    projectName: string

    hasProject?: boolean
    isDesktop?: boolean
    focusMode?: boolean
    onToggleFocusMode?: () => void
    currentWordCount?: number
}

export function TopBar({
    panel: _panel,
    viewMode: _viewMode,
    onViewModeChange: _onViewModeChange,
    projectName: _projectName,

    hasProject: _hasProject = false,
    isDesktop = false,
    currentWordCount = 0
}: TopBarProps) {
    // PWA Install hook
    const { isInstallable, install } = usePwaInstall()
    const saveStatus = useSaveStatusStore(state => state.status)
    const { t } = useTranslation()

    if (isDesktop) {
        // 🖥️ Desktop / Laptop Unified Bar
        return (
            <div className="top-bar">
                <div className="top-bar-left">
                    <img
                        src={`${import.meta.env.BASE_URL}logo-signature.png`}
                        alt="Rayuela"
                        className="top-bar-logo"
                    />
                </div>

                <div className="top-bar-center">
                </div>

                <div className="top-bar-right">
                    {/* Save Status Indicator */}
                    <SaveStatus status={saveStatus} />

                    {/* PWA Install Button */}
                    {isInstallable && (
                        <button
                            className="icon-btn install-pwa"
                            onClick={install}
                            title={t('topBar.installApp')}
                            style={{ color: 'var(--color-primary)' }}
                        >
                            <Download size={18} />
                        </button>
                    )}

                    <div className="divider-vertical" style={{ width: 1, height: 20, background: 'var(--color-border)', margin: '0 8px' }} />

                    {/* User Menu with Goals */}
                    <UserMenu currentWordCount={currentWordCount} />

                    <div className="divider-vertical" style={{ width: 1, height: 20, background: 'var(--color-border)', margin: '0 8px' }} />

                </div>
            </div>
        )
    }

    // 📱 Mobile: Unified bar — same for all panels
    return (
        <div className="top-bar">
            <div className="top-bar-left">
                <img
                    src={`${import.meta.env.BASE_URL}logo-signature.png`}
                    alt="Rayuela"
                    className="top-bar-logo"
                />
            </div>
            <div className="top-bar-right">
                <SaveStatus status={saveStatus} />
                <UserMenu currentWordCount={currentWordCount} />
            </div>
        </div>
    )
}
