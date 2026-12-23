import { useState, useEffect, useRef, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { X, Settings, Globe, Cpu, RotateCcw, SpellCheck, Save, Type, FileText, Info, Monitor, History, Clock, Paintbrush, Image, Download, Timer, Layout, User as UserIcon, ChevronLeft, ChevronRight, HelpCircle, Sun, Moon, Keyboard, Trophy, Flame } from 'lucide-react'
import { useProfileStore, type LanguageSetting, type EditorFont, type LineHeight, type FontSize, type PageBreakStyle, type UIScale, type LayoutMode, type ToolbarScale } from '../../stores/profile'

import { useSnapshotStore } from '../../stores/snapshots'

import { trackSettings } from '../../services/telemetry'
import { changeLanguage } from '../../i18n/i18n'
import { useEditorStore } from '../../stores/editor'
import { useGoalStore, ACHIEVEMENTS, getWriterLevel } from '../../stores/goals'
import { useSessionStatsStore } from '../../stores/sessionStats'

interface SettingsModalProps {
    isOpen: boolean
    onClose: () => void
}

export function SettingsModal({ isOpen, onClose }: SettingsModalProps) {
    const {
        language,
        aiEnabled,
        apiKey,
        spellCheckEnabled,
        autosaveEnabled,
        autosaveDelaySeconds,
        compressDownloads,
        editorFont,
        lineHeight,
        fontSize,
        pageBreakStyle,

        setAiEnabled,
        setApiKey,
        setSpellCheckEnabled,
        setAutosaveEnabled,
        setAutosaveDelaySeconds,
        setCompressDownloads,
        autoDownloadEnabled,
        autoDownloadIntervalMinutes,
        setAutoDownloadEnabled,
        setAutoDownloadIntervalMinutes,
        setEditorFont,
        setLineHeight,
        setFontSize,
        setPageBreakStyle,
        uiScale,
        setUiScale,
        editorOpacity,
        setEditorOpacity,
        editorBgType,
        setEditorBgType,
        editorBgColor,
        setEditorBgColor,
        editorBgImage,
        setEditorBgImage,

        resetToDefaults,
        layoutMode,
        setLayoutMode,
        toolbarScale,
        setToolbarScale,
        floatingToolbarShortcuts,
        setFloatingToolbarShortcuts,
        userName,
        setUserName,
    } = useProfileStore()

    const { setLanguage } = useProfileStore()
    const { t } = useTranslation()
    const { theme, toggleTheme } = useEditorStore()
    const isDark = theme === 'dark'

    const { settings: snapshotSettings, updateSettings: updateSnapshotSettings } = useSnapshotStore()
    // Subscribe so the Writer tab re-renders when daily goals are enabled from it
    const goalsEnabled = useGoalStore(s => s.isEnabled)

    // Tab state
    type SettingsTab = 'general' | 'layout' | 'typography' | 'page' | 'ai' | 'writer' | 'about' | 'help' | 'account'
    const [activeTab, setActiveTab] = useState<SettingsTab>('general')

    // Scrollable tabs
    const tabsContainerRef = useRef<HTMLDivElement>(null)
    const [showLeftArrow, setShowLeftArrow] = useState(false)
    const [showRightArrow, setShowRightArrow] = useState(false)

    const checkTabsScroll = useCallback(() => {
        const el = tabsContainerRef.current
        if (!el) return
        setShowLeftArrow(el.scrollLeft > 4)
        setShowRightArrow(el.scrollLeft + el.clientWidth < el.scrollWidth - 4)
    }, [])

    useEffect(() => {
        const el = tabsContainerRef.current
        if (!el) return
        // Initial check
        const timer = setTimeout(checkTabsScroll, 100)
        el.addEventListener('scroll', checkTabsScroll, { passive: true })
        window.addEventListener('resize', checkTabsScroll)
        return () => {
            clearTimeout(timer)
            el.removeEventListener('scroll', checkTabsScroll)
            window.removeEventListener('resize', checkTabsScroll)
        }
    }, [isOpen, checkTabsScroll])

    const scrollTabs = (direction: 'left' | 'right') => {
        const el = tabsContainerRef.current
        if (!el) return
        el.scrollBy({ left: direction === 'left' ? -120 : 120, behavior: 'smooth' })
    }

    const [customAutoMinutes, setCustomAutoMinutes] = useState('')

    // AI Personas (built-in)
    const [personas] = useState<Array<{ slug: string; name: string; icon: string | null; description: string | null; is_default: boolean }>>([{ slug: 'cortazar', name: 'Julio Cortázar', icon: '✍️', description: null, is_default: true }])
    const [selectedPersonaSlug, setSelectedPersonaSlug] = useState(useProfileStore.getState().selectedPersonaSlug || 'cortazar')

    if (!isOpen) return null

    // Track settings modal open (fires once per render/open)
    trackSettings('open')

    const handleReset = () => {
        if (confirm(t('settingsUI.general.resetConfirm'))) {
            resetToDefaults()
        }
    }

    const languageOptions: { value: LanguageSetting; label: string }[] = [
        { value: 'default', label: 'System Default' },
        { value: 'en', label: 'English' },
        { value: 'es', label: 'Español' },
        { value: 'it', label: 'Italiano' },
        { value: 'pt', label: 'Português' },
    ]

    const handleBackdropClick = (e: React.MouseEvent) => {
        if (e.target === e.currentTarget) {
            onClose()
        }
    }

    return (
        <div className="modal-backdrop-mobile" onClick={handleBackdropClick}>
            <div className="modal-content-mobile settings-modal-shell">
                {/* Header */}
                <div className="modal-header-mobile">
                    <h2><Settings size={20} /> {t('settingsUI.header')}</h2>
                    <button className="modal-close-mobile" onClick={onClose}>
                        <X size={20} />
                    </button>
                </div>

                {/* Tab Navigation — scrollable on small screens */}
                <div style={{
                    position: 'relative',
                    borderBottom: '1px solid var(--color-border)',
                    background: 'var(--color-bg-secondary)',
                }}>
                    {/* Left scroll arrow */}
                    {showLeftArrow && (
                        <button
                            onClick={() => scrollTabs('left')}
                            style={{
                                position: 'absolute',
                                left: 0,
                                top: 0,
                                bottom: 0,
                                width: 28,
                                zIndex: 2,
                                border: 'none',
                                background: 'linear-gradient(to right, var(--color-bg-secondary) 60%, transparent)',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: 'var(--color-text-muted)',
                                padding: 0,
                            }}
                            aria-label="Scroll tabs left"
                        >
                            <ChevronLeft size={16} />
                        </button>
                    )}
                    {/* Right scroll arrow */}
                    {showRightArrow && (
                        <button
                            onClick={() => scrollTabs('right')}
                            style={{
                                position: 'absolute',
                                right: 0,
                                top: 0,
                                bottom: 0,
                                width: 28,
                                zIndex: 2,
                                border: 'none',
                                background: 'linear-gradient(to left, var(--color-bg-secondary) 60%, transparent)',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: 'var(--color-text-muted)',
                                padding: 0,
                            }}
                            aria-label="Scroll tabs right"
                        >
                            <ChevronRight size={16} />
                        </button>
                    )}
                    {/* Scrollable tabs container */}
                    <div
                        ref={tabsContainerRef}
                        style={{
                            display: 'flex',
                            overflowX: 'auto',
                            scrollbarWidth: 'none',
                            msOverflowStyle: 'none',
                            WebkitOverflowScrolling: 'touch',
                            padding: '0 8px',
                        }}
                    >
                        {[
                            { id: 'general' as const, label: t('settingsUI.tabs.general'), icon: <Settings size={14} /> },
                            { id: 'layout' as const, label: t('settingsUI.tabs.layout'), icon: <Layout size={14} /> },
                            { id: 'typography' as const, label: t('settingsUI.tabs.typography'), icon: <Type size={14} /> },
                            { id: 'page' as const, label: t('settingsUI.tabs.page'), icon: <FileText size={14} /> },
                            { id: 'ai' as const, label: t('settingsUI.tabs.ai'), icon: <Cpu size={14} /> },
                            { id: 'writer' as const, label: 'Writer', icon: <Trophy size={14} /> },
                            { id: 'about' as const, label: t('settingsUI.tabs.about'), icon: <Info size={14} /> },
                            { id: 'help' as const, label: t('settingsUI.tabs.help', 'Help'), icon: <HelpCircle size={14} /> },
                            { id: 'account' as const, label: t('settingsUI.tabs.account'), icon: <UserIcon size={14} /> },
                        ].map(tab => (
                            <button
                                key={tab.id}
                                onClick={() => setActiveTab(tab.id)}
                                style={{
                                    flexShrink: 0,
                                    padding: '12px 12px',
                                    border: 'none',
                                    background: 'transparent',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: 6,
                                    fontSize: '0.85rem',
                                    whiteSpace: 'nowrap',
                                    fontWeight: activeTab === tab.id ? 600 : 400,
                                    color: activeTab === tab.id ? 'var(--color-primary)' : 'var(--color-text-muted)',
                                    borderBottom: activeTab === tab.id ? '2px solid var(--color-primary)' : '2px solid transparent',
                                    transition: 'all 0.2s ease',
                                }}
                            >
                                {tab.icon}
                                {tab.label}
                            </button>
                        ))}
                    </div>
                </div>

                {/* Content - Scrollable */}
                <div className="modal-body-mobile">
                    {/* ===== GENERAL TAB ===== */}
                    {activeTab === 'general' && (
                        <>
                            {/* Language Selector */}
                            <div className="settings-section">
                                <label className="settings-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <Globe size={16} /> {t('settingsUI.general.language')}
                                    <span style={{
                                        fontSize: '0.65rem',
                                        fontWeight: 700,
                                        padding: '2px 6px',
                                        borderRadius: 6,
                                        background: 'linear-gradient(135deg, #8b5cf6, #6366f1)',
                                        color: 'white',
                                        textTransform: 'uppercase',
                                        letterSpacing: '0.5px',
                                    }}>Beta</span>
                                </label>
                                <select
                                    className="metadata-select"
                                    value={language}
                                    onChange={(e) => {
                                        const val = e.target.value as LanguageSetting
                                        setLanguage(val)
                                        changeLanguage(val)
                                    }}
                                >
                                    {languageOptions.map(opt => (
                                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                                    ))}
                                </select>
                                <p className="settings-hint">{t('settingsUI.general.languageHint')}</p>
                            </div>

                            {/* Dark Mode Toggle */}
                            <div className="settings-section">
                                <div className="settings-toggle-row">
                                    <label className="settings-toggle-label">
                                        {isDark ? <Moon size={16} /> : <Sun size={16} />} {isDark ? t('settingsUI.general.darkMode', 'Dark Mode') : t('settingsUI.general.lightMode', 'Light Mode')}
                                    </label>
                                    <div
                                        className={`toggle-switch ${isDark ? 'active' : ''}`}
                                        onClick={toggleTheme}
                                    >
                                        <div className="toggle-knob" />
                                    </div>
                                </div>
                                <p className="settings-hint">
                                    {isDark
                                        ? t('settingsUI.general.darkModeHint', 'Using dark theme — easier on the eyes')
                                        : t('settingsUI.general.lightModeHint', 'Using light theme — bright and clear')
                                    }
                                </p>
                            </div>

                            {/* Spell Check Toggle */}
                            <div className="settings-section">
                                <div className="settings-toggle-row">
                                    <label className="settings-toggle-label">
                                        <SpellCheck size={16} /> {t('settingsUI.general.spellCheck')}
                                    </label>
                                    <div
                                        className={`toggle-switch ${spellCheckEnabled ? 'active' : ''}`}
                                        onClick={() => setSpellCheckEnabled(!spellCheckEnabled)}
                                    >
                                        <div className="toggle-knob" />
                                    </div>
                                </div>
                                <p className="settings-hint">
                                    {spellCheckEnabled
                                        ? t('settingsUI.general.spellCheckEnabled')
                                        : t('settingsUI.general.spellCheckDisabled')
                                    }
                                </p>
                            </div>

                            <div className="settings-section">
                                <div className="settings-toggle-row">
                                    <label className="settings-toggle-label">
                                        <Save size={16} /> {t('settingsUI.general.autosave')}
                                    </label>
                                    <div
                                        className={`toggle-switch ${autosaveEnabled ? 'active' : ''}`}
                                        onClick={() => setAutosaveEnabled(!autosaveEnabled)}
                                    >
                                        <div className="toggle-knob" />
                                    </div>
                                </div>
                                <p className="settings-hint">
                                    {autosaveEnabled
                                        ? t('settingsUI.general.autosaveEnabled', { delay: autosaveDelaySeconds || 2 })
                                        : t('settingsUI.general.autosaveDisabled')
                                    }
                                </p>
                                {autosaveEnabled && (
                                    <div style={{ marginTop: 8 }}>
                                        <label className="settings-label" style={{ fontSize: '0.8rem', marginBottom: 6 }}>{t('settingsUI.general.saveDelay')}</label>
                                        <div style={{ display: 'flex', gap: 6 }}>
                                            {[
                                                { value: 1, label: '1s' },
                                                { value: 2, label: '2s' },
                                                { value: 3, label: '3s' },
                                                { value: 5, label: '5s' },
                                                { value: 10, label: '10s' },
                                            ].map(opt => (
                                                <button
                                                    key={opt.value}
                                                    onClick={() => setAutosaveDelaySeconds(opt.value)}
                                                    style={{
                                                        flex: 1,
                                                        padding: '8px',
                                                        border: (autosaveDelaySeconds || 2) === opt.value ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                                                        borderRadius: 8,
                                                        background: (autosaveDelaySeconds || 2) === opt.value ? 'rgba(139, 92, 246, 0.15)' : 'transparent',
                                                        cursor: 'pointer',
                                                        fontSize: '0.85rem',
                                                        fontWeight: (autosaveDelaySeconds || 2) === opt.value ? 600 : 400,
                                                        color: 'var(--color-text)',
                                                    }}
                                                >
                                                    {opt.label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Compress Downloads Section */}
                            <div className="settings-section">
                                <div className="settings-toggle-row">
                                    <label className="settings-toggle-label">
                                        <Download size={16} /> {t('settingsUI.general.compressDownloads')}
                                    </label>
                                    <div
                                        className={`toggle-switch ${compressDownloads ? 'active' : ''}`}
                                        onClick={() => setCompressDownloads(!compressDownloads)}
                                    >
                                        <div className="toggle-knob" />
                                    </div>
                                </div>
                                <p className="settings-hint">
                                    {compressDownloads
                                        ? t('settingsUI.general.compressEnabled')
                                        : t('settingsUI.general.compressDisabled')
                                    }
                                </p>
                            </div>

                            {/* Auto-Download Section */}
                            <div className="settings-section">
                                <div className="settings-toggle-row">
                                    <label className="settings-toggle-label">
                                        <Timer size={16} /> {t('settingsUI.general.autoDownload')}
                                    </label>
                                    <div
                                        className={`toggle-switch ${autoDownloadEnabled ? 'active' : ''}`}
                                        onClick={() => setAutoDownloadEnabled(!autoDownloadEnabled)}
                                    >
                                        <div className="toggle-knob" />
                                    </div>
                                </div>
                                <p className="settings-hint">
                                    {autoDownloadEnabled
                                        ? t('settingsUI.general.autoDownloadEnabled', { interval: autoDownloadIntervalMinutes >= 60 ? (autoDownloadIntervalMinutes / 60) + 'h' : autoDownloadIntervalMinutes + ' min' })
                                        : t('settingsUI.general.autoDownloadDisabled')
                                    }
                                </p>
                                {autoDownloadEnabled && (
                                    <>
                                        <div style={{ marginTop: 8 }}>
                                            <label className="settings-label" style={{ fontSize: '0.8rem', marginBottom: 6 }}>
                                                <Clock size={14} style={{ marginRight: 4 }} /> {t('settingsUI.general.interval')}
                                            </label>
                                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                                {[
                                                    { value: 10, label: '10m' },
                                                    { value: 15, label: '15m' },
                                                    { value: 30, label: '30m' },
                                                    { value: 60, label: '1h' },
                                                    { value: 120, label: '2h' },
                                                    { value: 300, label: '5h' },
                                                ].map(opt => (
                                                    <button
                                                        key={opt.value}
                                                        onClick={() => setAutoDownloadIntervalMinutes(opt.value)}
                                                        style={{
                                                            flex: 1,
                                                            minWidth: 44,
                                                            padding: '8px 4px',
                                                            border: autoDownloadIntervalMinutes === opt.value ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                                                            borderRadius: 8,
                                                            background: autoDownloadIntervalMinutes === opt.value ? 'rgba(139, 92, 246, 0.15)' : 'transparent',
                                                            cursor: 'pointer',
                                                            fontSize: '0.8rem',
                                                            fontWeight: autoDownloadIntervalMinutes === opt.value ? 600 : 400,
                                                            color: 'var(--color-text)',
                                                        }}
                                                    >
                                                        {opt.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                        <div style={{ marginTop: 8, display: 'flex', gap: 6, alignItems: 'center' }}>
                                            <input
                                                type="number"
                                                min="1"
                                                placeholder={t('settingsUI.general.customMin')}
                                                value={customAutoMinutes}
                                                onChange={(e) => setCustomAutoMinutes(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') {
                                                        const val = parseInt(customAutoMinutes)
                                                        if (val > 0) {
                                                            setAutoDownloadIntervalMinutes(val)
                                                            setCustomAutoMinutes('')
                                                        }
                                                    }
                                                }}
                                                style={{
                                                    flex: 1,
                                                    padding: '8px 10px',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 8,
                                                    background: 'var(--color-bg)',
                                                    color: 'var(--color-text)',
                                                    fontSize: '0.8rem',
                                                }}
                                            />
                                            <button
                                                onClick={() => {
                                                    const val = parseInt(customAutoMinutes)
                                                    if (val > 0) {
                                                        setAutoDownloadIntervalMinutes(val)
                                                        setCustomAutoMinutes('')
                                                    }
                                                }}
                                                style={{
                                                    padding: '8px 14px',
                                                    border: 'none',
                                                    borderRadius: 8,
                                                    background: 'var(--color-primary)',
                                                    color: 'white',
                                                    cursor: 'pointer',
                                                    fontSize: '0.8rem',
                                                    fontWeight: 600,
                                                }}
                                            >
                                                Set
                                            </button>
                                        </div>
                                        <p className="settings-hint" style={{ marginTop: 4, fontSize: '0.7rem' }}>
                                            Format: projectname_AUTO_YYYY_MM_DD_HH_mm.ray.zip
                                        </p>
                                    </>
                                )}
                            </div>

                            {/* Auto-Snapshot Section */}
                            <div className="settings-section">
                                <div className="settings-toggle-row">
                                    <label className="settings-toggle-label">
                                        <History size={16} /> {t('settingsUI.general.autoSnapshot')}
                                    </label>
                                    <div
                                        className={`toggle-switch ${snapshotSettings.autoSnapshotEnabled ? 'active' : ''}`}
                                        onClick={() => updateSnapshotSettings({ autoSnapshotEnabled: !snapshotSettings.autoSnapshotEnabled })}
                                    >
                                        <div className="toggle-knob" />
                                    </div>
                                </div>
                                <p className="settings-hint">
                                    {snapshotSettings.autoSnapshotEnabled
                                        ? t('settingsUI.general.autoSnapshotEnabled', { interval: snapshotSettings.autoSnapshotIntervalMinutes })
                                        : t('settingsUI.general.autoSnapshotDisabled')
                                    }
                                </p>
                                {snapshotSettings.autoSnapshotEnabled && (
                                    <>
                                        <div style={{ marginTop: 8 }}>
                                            <label className="settings-label" style={{ fontSize: '0.8rem', marginBottom: 6 }}>
                                                <Clock size={14} style={{ marginRight: 4 }} /> {t('settingsUI.general.interval')}
                                            </label>
                                            <div style={{ display: 'flex', gap: 6 }}>
                                                {[
                                                    { value: 1, label: '1m' },
                                                    { value: 3, label: '3m' },
                                                    { value: 5, label: '5m' },
                                                    { value: 10, label: '10m' },
                                                    { value: 15, label: '15m' },
                                                    { value: 30, label: '30m' },
                                                ].map(opt => (
                                                    <button
                                                        key={opt.value}
                                                        onClick={() => updateSnapshotSettings({ autoSnapshotIntervalMinutes: opt.value })}
                                                        style={{
                                                            flex: 1,
                                                            padding: '8px 4px',
                                                            border: snapshotSettings.autoSnapshotIntervalMinutes === opt.value ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                                                            borderRadius: 8,
                                                            background: snapshotSettings.autoSnapshotIntervalMinutes === opt.value ? 'rgba(139, 92, 246, 0.15)' : 'transparent',
                                                            cursor: 'pointer',
                                                            fontSize: '0.8rem',
                                                            fontWeight: snapshotSettings.autoSnapshotIntervalMinutes === opt.value ? 600 : 400,
                                                            color: 'var(--color-text)',
                                                        }}
                                                    >
                                                        {opt.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                        <div style={{ marginTop: 8 }}>
                                            <label className="settings-label" style={{ fontSize: '0.8rem', marginBottom: 6 }}>{t('settingsUI.general.maxAutoSnapshots')}</label>
                                            <div style={{ display: 'flex', gap: 6 }}>
                                                {[
                                                    { value: 5, label: '5' },
                                                    { value: 10, label: '10' },
                                                    { value: 20, label: '20' },
                                                    { value: 50, label: '50' },
                                                    { value: 0, label: '∞' },
                                                ].map(opt => (
                                                    <button
                                                        key={opt.value}
                                                        onClick={() => updateSnapshotSettings({ maxSnapshotsPerDocument: opt.value })}
                                                        style={{
                                                            flex: 1,
                                                            padding: '8px',
                                                            border: snapshotSettings.maxSnapshotsPerDocument === opt.value ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                                                            borderRadius: 8,
                                                            background: snapshotSettings.maxSnapshotsPerDocument === opt.value ? 'rgba(139, 92, 246, 0.15)' : 'transparent',
                                                            cursor: 'pointer',
                                                            fontSize: '0.85rem',
                                                            fontWeight: snapshotSettings.maxSnapshotsPerDocument === opt.value ? 600 : 400,
                                                            color: 'var(--color-text)',
                                                        }}
                                                    >
                                                        {opt.label}
                                                    </button>
                                                ))}
                                            </div>
                                            <p className="settings-hint" style={{ marginTop: 4 }}>
                                                {snapshotSettings.maxSnapshotsPerDocument === 0
                                                    ? t('settingsUI.general.keepAll')
                                                    : t('settingsUI.general.keepUpTo', { count: snapshotSettings.maxSnapshotsPerDocument })
                                                }
                                            </p>
                                        </div>
                                    </>
                                )}
                            </div>

                            {/* UI Scale */}
                            <div className="settings-section">
                                <label className="settings-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <Monitor size={16} /> {t('settingsUI.general.interfaceScale')}
                                </label>
                                <p className="settings-hint" style={{ marginBottom: 12 }}>
                                    Reduce UI size for small screens (16" and below)
                                </p>
                                <div style={{ display: 'flex', gap: 8 }}>
                                    {[
                                        { value: 0.8 as UIScale, label: '80%' },
                                        { value: 0.85 as UIScale, label: '85%' },
                                        { value: 0.9 as UIScale, label: '90%' },
                                        { value: 0.95 as UIScale, label: '95%' },
                                        { value: 1.0 as UIScale, label: '100%' },
                                    ].map(opt => (
                                        <button
                                            key={opt.value}
                                            onClick={() => setUiScale(opt.value)}
                                            style={{
                                                flex: 1,
                                                padding: '10px',
                                                border: uiScale === opt.value ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                                                borderRadius: 8,
                                                background: uiScale === opt.value ? 'rgba(139, 92, 246, 0.15)' : 'transparent',
                                                cursor: 'pointer',
                                                fontSize: '0.85rem',
                                                fontWeight: uiScale === opt.value ? 600 : 400,
                                                color: 'var(--color-text)',
                                            }}
                                        >
                                            {opt.label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </>
                    )}

                    {/* ===== LAYOUT TAB ===== */}
                    {activeTab === 'layout' && (
                        <>
                            {/* Layout Mode - Desktop only */}
                            {window.innerWidth >= 768 && (
                                <div className="settings-section">
                                    <label className="settings-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <Monitor size={16} /> Layout Mode
                                    </label>
                                    <p className="settings-hint" style={{ marginBottom: 12 }}>
                                        Choose how panels are arranged on desktop
                                    </p>
                                    <div style={{ display: 'flex', gap: 10 }}>
                                        {[
                                            { value: 'classic' as LayoutMode, label: t('settingsUI.layout.classic'), icon: '📐', desc: t('settingsUI.layout.classicDesc') },
                                            { value: 'outlook' as LayoutMode, label: t('settingsUI.layout.lLayout'), icon: '⬓', desc: t('settingsUI.layout.lLayoutDesc') },
                                        ].map(opt => (
                                            <button
                                                key={opt.value}
                                                onClick={() => setLayoutMode(opt.value)}
                                                style={{
                                                    flex: 1,
                                                    padding: '16px 12px',
                                                    border: layoutMode === opt.value ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                                                    borderRadius: 12,
                                                    background: layoutMode === opt.value ? 'rgba(139, 92, 246, 0.15)' : 'var(--color-bg)',
                                                    cursor: 'pointer',
                                                    textAlign: 'center',
                                                    transition: 'all 0.2s ease',
                                                }}
                                            >
                                                <div style={{ fontSize: '1.4rem', marginBottom: 6 }}>{opt.icon}</div>
                                                <div style={{ fontWeight: 600, fontSize: '0.9rem', color: 'var(--color-text)', marginBottom: 4 }}>{opt.label}</div>
                                                <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', lineHeight: 1.3 }}>{opt.desc}</div>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Toolbar Size */}
                            <div className="settings-section">
                                <label className="settings-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    {t('settingsUI.layout.toolbarSize')}
                                </label>
                                <p className="settings-hint" style={{ marginBottom: 12 }}>
                                    Adjust the editor toolbar button size
                                </p>
                                <div style={{ display: 'flex', gap: 8 }}>
                                    {[
                                        { value: 'small' as ToolbarScale, label: 'S', desc: t('settingsUI.layout.compact') },
                                        { value: 'medium' as ToolbarScale, label: 'M', desc: t('settingsUI.layout.default') },
                                        { value: 'large' as ToolbarScale, label: 'L', desc: t('settingsUI.layout.large') },
                                    ].map(opt => (
                                        <button
                                            key={opt.value}
                                            onClick={() => setToolbarScale(opt.value)}
                                            style={{
                                                flex: 1,
                                                padding: '12px 8px',
                                                border: toolbarScale === opt.value ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                                                borderRadius: 10,
                                                background: toolbarScale === opt.value ? 'rgba(139, 92, 246, 0.15)' : 'var(--color-bg)',
                                                cursor: 'pointer',
                                                textAlign: 'center',
                                                transition: 'all 0.2s ease',
                                            }}
                                        >
                                            <div style={{ fontWeight: 700, fontSize: '1.1rem', color: 'var(--color-text)', marginBottom: 2 }}>{opt.label}</div>
                                            <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>{opt.desc}</div>
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Floating Toolbar */}
                            <div style={{ marginBottom: 16 }}>
                                <label className="settings-label" style={{ fontSize: '0.85rem', marginBottom: 8 }}>
                                    {t('settingsUI.floatingToolbar.title', 'Floating Toolbar')}
                                </label>
                                <p style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginBottom: 10 }}>
                                    {t('settingsUI.floatingToolbar.desc', 'Choose which shortcuts appear in the floating toolbar')}
                                </p>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                    {[
                                        { id: 'search', label: t('topBar.search', 'Search'), desc: 'Ctrl/Cmd+F' },
                                        { id: 'viewMode', label: t('settingsUI.floatingToolbar.viewMode', 'View Mode'), desc: t('settingsUI.floatingToolbar.viewModeDesc', 'Toggle Scrivenings') },
                                        { id: 'themeToggle', label: t('settingsUI.floatingToolbar.theme', 'Theme Toggle'), desc: '' },
                                        { id: 'focusMode', label: t('settingsUI.floatingToolbar.focusMode', 'Focus Mode'), desc: t('settingsUI.floatingToolbar.focusRequired', '(always visible)'), locked: true },
                                        { id: 'navPrev', label: t('settingsUI.floatingToolbar.navPrev', '↑ Previous Document'), desc: t('settingsUI.floatingToolbar.navPrevDesc', 'Navigate to previous item in binder') },
                                        { id: 'navNext', label: t('settingsUI.floatingToolbar.navNext', '↓ Next Document'), desc: t('settingsUI.floatingToolbar.navNextDesc', 'Navigate to next item in binder') },
                                        { id: 'quickOpen', label: t('settingsUI.floatingToolbar.quickOpen', '🔍 Quick Open'), desc: t('settingsUI.floatingToolbar.quickOpenDesc', 'Search & open documents by name') },
                                    ].map(opt => {
                                        const isLocked = (opt as any).locked
                                        const isEnabled = isLocked || floatingToolbarShortcuts.includes(opt.id)
                                        return (
                                            <label
                                                key={opt.id}
                                                style={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: 10,
                                                    padding: '8px 12px',
                                                    borderRadius: 8,
                                                    background: isEnabled ? 'rgba(139, 92, 246, 0.1)' : 'transparent',
                                                    border: '1px solid var(--color-border)',
                                                    cursor: isLocked ? 'not-allowed' : 'pointer',
                                                    transition: 'background 0.2s',
                                                    opacity: isLocked ? 0.7 : 1,
                                                }}
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={isEnabled}
                                                    disabled={isLocked}
                                                    onChange={() => {
                                                        if (isLocked) return
                                                        const next = isEnabled
                                                            ? floatingToolbarShortcuts.filter((s: string) => s !== opt.id)
                                                            : [...floatingToolbarShortcuts, opt.id]
                                                        setFloatingToolbarShortcuts(next)
                                                    }}
                                                    style={{ accentColor: 'var(--color-primary)' }}
                                                />
                                                <div style={{ flex: 1 }}>
                                                    <div style={{ fontWeight: 500, fontSize: '0.85rem', color: 'var(--color-text)' }}>{opt.label}</div>
                                                    {opt.desc && <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>{opt.desc}</div>}
                                                </div>
                                            </label>
                                        )
                                    })}
                                </div>
                            </div>
                        </>
                    )}

                    {/* ===== TYPOGRAPHY TAB ===== */}
                    {activeTab === 'typography' && (
                        <>
                            {/* Font Selector */}
                            <div style={{ marginBottom: 16 }}>
                                <label className="settings-label" style={{ fontSize: '0.85rem', marginBottom: 8 }}>{t('settingsUI.typography.writerFont')}</label>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                                    {[
                                        { value: 'merriweather' as EditorFont, label: 'Merriweather', sample: 'Aa', family: 'Merriweather' },
                                        { value: 'literata' as EditorFont, label: 'Literata', sample: 'Aa', family: 'Literata' },
                                        { value: 'source-serif' as EditorFont, label: 'Source Serif', sample: 'Aa', family: 'Source Serif 4' },
                                        { value: 'crimson-pro' as EditorFont, label: 'Crimson Pro', sample: 'Aa', family: 'Crimson Pro' },
                                        { value: 'lora' as EditorFont, label: 'Lora', sample: 'Aa', family: 'Lora' },
                                        { value: 'jetbrains-mono' as EditorFont, label: 'JetBrains Mono', sample: 'Aa', family: 'JetBrains Mono' },
                                    ].map(font => (
                                        <button
                                            key={font.value}
                                            onClick={() => setEditorFont(font.value)}
                                            style={{
                                                padding: '12px 6px',
                                                border: editorFont === font.value ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                                                borderRadius: 10,
                                                background: editorFont === font.value ? 'rgba(139, 92, 246, 0.15)' : 'transparent',
                                                cursor: 'pointer',
                                                textAlign: 'center',
                                                transition: 'all 0.2s ease',
                                                color: 'var(--color-text)',
                                            }}
                                        >
                                            <div style={{
                                                fontSize: '1.4rem',
                                                fontFamily: font.family,
                                                marginBottom: 4,
                                                color: 'var(--color-text)',
                                            }}>
                                                {font.sample}
                                            </div>
                                            <div style={{ fontSize: '0.65rem', color: 'var(--color-text-muted)' }}>{font.label}</div>
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Line Height */}
                            <div style={{ marginBottom: 16 }}>
                                <label className="settings-label" style={{ fontSize: '0.85rem', marginBottom: 8 }}>{t('settingsUI.typography.lineSpacing')}</label>
                                <div style={{ display: 'flex', gap: 8 }}>
                                    {[
                                        { value: 1.5 as LineHeight, label: t('settingsUI.typography.compactSpacing') },
                                        { value: 1.8 as LineHeight, label: t('settingsUI.typography.normalSpacing') },
                                        { value: 2.0 as LineHeight, label: t('settingsUI.typography.relaxedSpacing') },
                                    ].map(opt => (
                                        <button
                                            key={opt.value}
                                            onClick={() => setLineHeight(opt.value)}
                                            style={{
                                                flex: 1,
                                                padding: '10px',
                                                border: lineHeight === opt.value ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                                                borderRadius: 8,
                                                background: lineHeight === opt.value ? 'rgba(139, 92, 246, 0.15)' : 'transparent',
                                                cursor: 'pointer',
                                                fontSize: '0.85rem',
                                                fontWeight: lineHeight === opt.value ? 600 : 400,
                                                color: 'var(--color-text)',
                                            }}
                                        >
                                            {opt.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Font Size */}
                            <div style={{ marginBottom: 16 }}>
                                <label className="settings-label" style={{ fontSize: '0.85rem', marginBottom: 8 }}>{t('settingsUI.typography.fontSize')}</label>
                                <div style={{ display: 'flex', gap: 8 }}>
                                    {[
                                        { value: 'small' as FontSize, label: t('settingsUI.typography.small') },
                                        { value: 'medium' as FontSize, label: t('settingsUI.typography.medium') },
                                        { value: 'large' as FontSize, label: t('settingsUI.typography.large') },
                                    ].map(opt => (
                                        <button
                                            key={opt.value}
                                            onClick={() => setFontSize(opt.value)}
                                            style={{
                                                flex: 1,
                                                padding: '10px',
                                                border: fontSize === opt.value ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                                                borderRadius: 8,
                                                background: fontSize === opt.value ? 'rgba(139, 92, 246, 0.15)' : 'transparent',
                                                cursor: 'pointer',
                                                fontSize: '0.85rem',
                                                fontWeight: fontSize === opt.value ? 600 : 400,
                                                color: 'var(--color-text)',
                                            }}
                                        >
                                            {opt.label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </>
                    )}

                    {/* ===== PAGE TAB ===== */}
                    {activeTab === 'page' && (
                        <>
                            {/* Page Break Style */}
                            <div className="settings-section">
                                <label className="settings-label" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                                    <FileText size={16} /> {t('settingsUI.page.pageBreakStyle')}
                                </label>
                                <p className="settings-hint" style={{ marginBottom: 12 }}>
                                    Choose how page breaks appear in your document.
                                </p>
                                <div style={{ display: 'flex', gap: 10 }}>
                                    {[
                                        { value: 'simple' as PageBreakStyle, label: t('settingsUI.page.simple'), desc: t('settingsUI.page.simpleDesc') },
                                        { value: 'realistic' as PageBreakStyle, label: t('settingsUI.page.realistic'), desc: t('settingsUI.page.realisticDesc') },
                                    ].map(opt => (
                                        <button
                                            key={opt.value}
                                            onClick={() => setPageBreakStyle(opt.value)}
                                            style={{
                                                flex: 1,
                                                padding: '20px 16px',
                                                border: pageBreakStyle === opt.value ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                                                borderRadius: 12,
                                                background: pageBreakStyle === opt.value ? 'rgba(139, 92, 246, 0.15)' : 'var(--color-bg)',
                                                cursor: 'pointer',
                                                textAlign: 'center',
                                                transition: 'all 0.2s ease',
                                            }}
                                        >
                                            <div style={{ fontWeight: 600, fontSize: '1rem', marginBottom: 6, color: 'var(--color-text)' }}>{opt.label}</div>
                                            <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>{opt.desc}</div>
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Editor Appearance */}
                            <div className="settings-section" style={{ marginTop: 24 }}>
                                <label className="settings-label" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                                    <Paintbrush size={16} /> {t('settingsUI.page.editorAppearance')}
                                </label>

                                {/* Opacity Slider */}
                                <div style={{ marginBottom: 16 }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                                        <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>{t('settingsUI.page.paperTransparency')}</span>
                                        <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--color-primary)', minWidth: 40, textAlign: 'right' }}>{Math.round(editorOpacity * 100)}%</span>
                                    </div>
                                    <input
                                        type="range"
                                        min="30"
                                        max="100"
                                        value={Math.round(editorOpacity * 100)}
                                        onChange={(e) => setEditorOpacity(Number(e.target.value) / 100)}
                                        style={{ width: '100%', accentColor: 'var(--color-primary)' }}
                                    />
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', color: 'var(--color-text-muted)', marginTop: 2 }}>
                                        <span>{t('settingsUI.page.transparent')}</span>
                                        <span>{t('settingsUI.page.opaque')}</span>
                                    </div>
                                </div>

                                {/* Background Type */}
                                <div style={{ marginBottom: 12 }}>
                                    <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', display: 'block', marginBottom: 8 }}>{t('settingsUI.page.background')}</span>
                                    <div style={{ display: 'flex', gap: 8 }}>
                                        {[
                                            { value: 'default' as const, label: t('settingsUI.page.bgDefault'), icon: '🎨' },
                                            { value: 'color' as const, label: t('settingsUI.page.bgColor'), icon: '🖌️' },
                                            { value: 'image' as const, label: t('settingsUI.page.bgImage'), icon: '🖼️' },
                                        ].map(opt => (
                                            <button
                                                key={opt.value}
                                                onClick={() => setEditorBgType(opt.value)}
                                                style={{
                                                    flex: 1,
                                                    padding: '12px 8px',
                                                    border: editorBgType === opt.value ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                                                    borderRadius: 10,
                                                    background: editorBgType === opt.value ? 'rgba(139, 92, 246, 0.15)' : 'var(--color-bg)',
                                                    cursor: 'pointer',
                                                    textAlign: 'center',
                                                    transition: 'all 0.2s ease',
                                                }}
                                            >
                                                <div style={{ fontSize: '1.2rem', marginBottom: 4 }}>{opt.icon}</div>
                                                <div style={{ fontSize: '0.75rem', fontWeight: 500, color: 'var(--color-text)' }}>{opt.label}</div>
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Color Picker */}
                                {editorBgType === 'color' && (
                                    <div style={{ marginTop: 12 }}>
                                        <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', display: 'block', marginBottom: 8 }}>{t('settingsUI.page.backgroundColor')}</span>
                                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                                            {[
                                                '#2d1b69', '#1a1a2e', '#0d1117', '#1b2838',
                                                '#2d3436', '#6c5ce7', '#a29bfe', '#fd79a8',
                                                '#e17055', '#00b894', '#55efc4', '#74b9ff',
                                                '#dfe6e9', '#ffeaa7', '#fab1a0', '#b2bec3',
                                            ].map(color => (
                                                <button
                                                    key={color}
                                                    onClick={() => setEditorBgColor(color)}
                                                    style={{
                                                        width: 32,
                                                        height: 32,
                                                        borderRadius: 8,
                                                        background: color,
                                                        border: editorBgColor === color ? '3px solid var(--color-primary)' : '2px solid var(--color-border)',
                                                        cursor: 'pointer',
                                                        transition: 'all 0.2s ease',
                                                        boxShadow: editorBgColor === color ? '0 0 8px rgba(139, 92, 246, 0.5)' : 'none',
                                                    }}
                                                />
                                            ))}
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                            <input
                                                type="color"
                                                value={editorBgColor}
                                                onChange={(e) => setEditorBgColor(e.target.value)}
                                                style={{ width: 40, height: 32, border: 'none', cursor: 'pointer', borderRadius: 6 }}
                                            />
                                            <input
                                                type="text"
                                                value={editorBgColor}
                                                onChange={(e) => setEditorBgColor(e.target.value)}
                                                style={{
                                                    flex: 1,
                                                    padding: '6px 10px',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 8,
                                                    background: 'var(--color-bg)',
                                                    color: 'var(--color-text)',
                                                    fontSize: '0.85rem',
                                                    fontFamily: 'monospace',
                                                }}
                                            />
                                        </div>
                                    </div>
                                )}

                                {/* Image - Drag & Drop + URL */}
                                {editorBgType === 'image' && (
                                    <div style={{ marginTop: 12 }}>
                                        <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', display: 'block', marginBottom: 8 }}>
                                            <Image size={14} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 4 }} />
                                            {t('settingsUI.page.backgroundImage')}
                                        </span>

                                        {/* Drop Zone */}
                                        <div
                                            onDragOver={(e) => { e.preventDefault(); e.currentTarget.setAttribute('data-dragging', 'true') }}
                                            onDragLeave={(e) => { e.currentTarget.removeAttribute('data-dragging') }}
                                            onDrop={(e) => {
                                                e.preventDefault()
                                                e.currentTarget.removeAttribute('data-dragging')
                                                const file = e.dataTransfer.files[0]
                                                if (file && file.type.startsWith('image/')) {
                                                    const reader = new FileReader()
                                                    reader.onload = () => setEditorBgImage(reader.result as string)
                                                    reader.readAsDataURL(file)
                                                }
                                            }}
                                            onClick={() => {
                                                const input = document.createElement('input')
                                                input.type = 'file'
                                                input.accept = 'image/*'
                                                input.onchange = (e) => {
                                                    const file = (e.target as HTMLInputElement).files?.[0]
                                                    if (file) {
                                                        const reader = new FileReader()
                                                        reader.onload = () => setEditorBgImage(reader.result as string)
                                                        reader.readAsDataURL(file)
                                                    }
                                                }
                                                input.click()
                                            }}
                                            style={{
                                                border: '2px dashed var(--color-border)',
                                                borderRadius: 12,
                                                padding: editorBgImage ? 0 : '24px 16px',
                                                textAlign: 'center',
                                                cursor: 'pointer',
                                                transition: 'all 0.2s ease',
                                                overflow: 'hidden',
                                                position: 'relative',
                                                minHeight: editorBgImage ? 100 : 'auto',
                                                backgroundImage: editorBgImage ? `url(${editorBgImage})` : 'none',
                                                backgroundSize: 'cover',
                                                backgroundPosition: 'center',
                                            }}
                                        >
                                            {!editorBgImage && (
                                                <>
                                                    <div style={{ fontSize: '2rem', marginBottom: 6 }}>🖼️</div>
                                                    <div style={{ fontSize: '0.85rem', fontWeight: 500, color: 'var(--color-text)' }}>
                                                        {t('settingsUI.page.dropImage')}
                                                    </div>
                                                    <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: 4 }}>
                                                        {t('settingsUI.page.imageFormats')}
                                                    </div>
                                                </>
                                            )}
                                            {editorBgImage && (
                                                <div style={{
                                                    position: 'absolute',
                                                    bottom: 0,
                                                    left: 0,
                                                    right: 0,
                                                    padding: '6px 10px',
                                                    background: 'rgba(0,0,0,0.6)',
                                                    color: '#fff',
                                                    fontSize: '0.75rem',
                                                    textAlign: 'center',
                                                }}>
                                                    {t('settingsUI.page.clickToChange')}
                                                </div>
                                            )}
                                        </div>

                                        {/* Clear button */}
                                        {editorBgImage && (
                                            <button
                                                onClick={() => setEditorBgImage('')}
                                                style={{
                                                    marginTop: 8,
                                                    padding: '6px 14px',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 8,
                                                    background: 'var(--color-bg)',
                                                    color: 'var(--color-text-muted)',
                                                    cursor: 'pointer',
                                                    fontSize: '0.8rem',
                                                    width: '100%',
                                                }}
                                            >
                                                {t('settingsUI.page.removeBackground')}
                                            </button>
                                        )}

                                        {/* Also accept URL */}
                                        <details style={{ marginTop: 10 }}>
                                            <summary style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', cursor: 'pointer' }}>
                                                {t('settingsUI.page.pasteImageUrl')}
                                            </summary>
                                            <input
                                                type="text"
                                                value={editorBgImage.startsWith('data:') ? '' : editorBgImage}
                                                onChange={(e) => setEditorBgImage(e.target.value)}
                                                placeholder="https://example.com/background.jpg"
                                                style={{
                                                    width: '100%',
                                                    padding: '8px 10px',
                                                    border: '1px solid var(--color-border)',
                                                    borderRadius: 8,
                                                    background: 'var(--color-bg)',
                                                    color: 'var(--color-text)',
                                                    fontSize: '0.8rem',
                                                    boxSizing: 'border-box',
                                                    marginTop: 6,
                                                }}
                                            />
                                        </details>
                                    </div>
                                )}
                            </div>
                        </>
                    )}

                    {/* ===== AI TAB ===== */}
                    {activeTab === 'ai' && (
                        <>
                            {/* AI Toggle */}
                            <div className="settings-section">
                                <div className="settings-toggle-row">
                                    <label className="settings-toggle-label">
                                        <Cpu size={16} /> {t('settingsUI.aiSettings.enableAI')}
                                    </label>
                                    <div
                                        className={`toggle-switch ${aiEnabled ? 'active' : ''}`}
                                        onClick={() => setAiEnabled(!aiEnabled)}
                                    >
                                        <div className="toggle-knob" />
                                    </div>
                                </div>
                                <p className="settings-hint">
                                    {t('settingsUI.aiSettings.aiHintEnabled')}
                                </p>
                            </div>

                            {/* AI Configuration - Only when enabled */}
                            {aiEnabled && (
                                <>
                                    {/* API Key */}
                                    <div className="settings-section">
                                        <label className="settings-label">
                                            🔑 {t('settingsUI.aiSettings.apiKey')}
                                        </label>
                                        <input
                                            type="password"
                                            className="metadata-input"
                                            value={apiKey}
                                            onChange={(e) => setApiKey(e.target.value)}
                                            placeholder="sk-..."
                                        />
                                        <p className="settings-hint">
                                            {t('settingsUI.aiSettings.apiKeyHint')}{' '}
                                            <a href="https://ollama.com/settings/keys" target="_blank" rel="noopener noreferrer"
                                                style={{ color: 'var(--color-accent)', textDecoration: 'underline' }}>
                                                ollama.com/settings/keys
                                            </a>
                                        </p>
                                    </div>

                                    {/* Persona Selection */}
                                    <div className="settings-section">
                                        <label className="settings-label">
                                            🤖 {t('settingsUI.aiSettings.persona', 'AI Persona')}
                                        </label>
                                        <select
                                            className="metadata-input"
                                            value={selectedPersonaSlug}
                                            onChange={(e) => {
                                                setSelectedPersonaSlug(e.target.value)
                                                useProfileStore.getState().setSelectedPersonaSlug(e.target.value)
                                            }}
                                            style={{ padding: '10px 12px', cursor: 'pointer' }}
                                        >
                                            {personas.map(p => (
                                                <option key={p.slug} value={p.slug}>
                                                    {p.icon || '🤖'} {p.name}{p.is_default ? ` (${t('settingsUI.aiSettings.defaultLabel', 'default')})` : ''}
                                                </option>
                                            ))}
                                        </select>
                                        {personas.find(p => p.slug === selectedPersonaSlug)?.description && (
                                            <p className="settings-hint">
                                                {personas.find(p => p.slug === selectedPersonaSlug)?.description}
                                            </p>
                                        )}
                                    </div>
                                </>
                            )}

                            {/* Video Tutorials */}
                            <div className="settings-section" style={{
                                marginTop: 16,
                                padding: '16px',
                                background: 'var(--color-bg-tertiary)',
                                borderRadius: 12,
                                border: '1px solid var(--color-border)',
                            }}>
                                <label className="settings-label" style={{ marginBottom: 12 }}>
                                    🎬 {t('settingsUI.aiSettings.videoTutorials', 'Video Tutorials')}
                                </label>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                    {/* Config tutorial */}
                                    <a
                                        href="https://www.youtube.com/watch?v=liji2c7mW8s"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: 12,
                                            padding: '10px 12px',
                                            borderRadius: 8,
                                            background: 'var(--color-bg-secondary)',
                                            border: '1px solid var(--color-border)',
                                            textDecoration: 'none',
                                            transition: 'all 0.2s ease',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <div style={{
                                            width: 80,
                                            height: 45,
                                            borderRadius: 6,
                                            overflow: 'hidden',
                                            flexShrink: 0,
                                            position: 'relative',
                                            background: '#000',
                                        }}>
                                            <img
                                                src="https://img.youtube.com/vi/liji2c7mW8s/mqdefault.jpg"
                                                alt=""
                                                style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: 0.8 }}
                                            />
                                            <div style={{
                                                position: 'absolute',
                                                inset: 0,
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                color: '#fff',
                                                fontSize: '1.2rem',
                                            }}>▶</div>
                                        </div>
                                        <div>
                                            <div style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--color-text)' }}>
                                                {t('settingsUI.aiSettings.videoConfig', 'Cómo configurar la IA')}
                                            </div>
                                            <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: 2 }}>
                                                YouTube · Rayuela Editor
                                            </div>
                                        </div>
                                    </a>
                                    {/* Critic bot demo */}
                                    <a
                                        href="https://www.youtube.com/watch?v=lH61IjttWAs"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: 12,
                                            padding: '10px 12px',
                                            borderRadius: 8,
                                            background: 'var(--color-bg-secondary)',
                                            border: '1px solid var(--color-border)',
                                            textDecoration: 'none',
                                            transition: 'all 0.2s ease',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <div style={{
                                            width: 80,
                                            height: 45,
                                            borderRadius: 6,
                                            overflow: 'hidden',
                                            flexShrink: 0,
                                            position: 'relative',
                                            background: '#000',
                                        }}>
                                            <img
                                                src="https://img.youtube.com/vi/lH61IjttWAs/mqdefault.jpg"
                                                alt=""
                                                style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: 0.8 }}
                                            />
                                            <div style={{
                                                position: 'absolute',
                                                inset: 0,
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                color: '#fff',
                                                fontSize: '1.2rem',
                                            }}>▶</div>
                                        </div>
                                        <div>
                                            <div style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--color-text)' }}>
                                                {t('settingsUI.aiSettings.videoCritic', 'Demo: Bot Crítico en acción')}
                                            </div>
                                            <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: 2 }}>
                                                YouTube · Rayuela Editor
                                            </div>
                                        </div>
                                    </a>
                                </div>
                            </div>
                        </>
                    )}

                    {/* ===== ABOUT TAB ===== */}
                    {activeTab === 'about' && (
                        <>
                            {/* Version Info */}
                            <div className="settings-section" style={{ textAlign: 'center', padding: 32 }}>
                                <img
                                    src={`${import.meta.env.BASE_URL}logo.png`}
                                    alt="Rayuela Editor"
                                    style={{
                                        width: 80,
                                        height: 80,
                                        margin: '0 auto 16px',
                                        borderRadius: 20,
                                        display: 'block',
                                    }}
                                />
                                <h2 style={{ fontSize: '1.5rem', fontWeight: 700, marginBottom: 8, color: 'var(--color-text)' }}>
                                    Rayuela Editor
                                </h2>
                                <div style={{ fontSize: '1rem', color: 'var(--color-text-muted)', marginBottom: 8 }}>
                                    Version 0.1.0 (Beta)
                                </div>
                                <div style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', marginBottom: 24 }}>
                                    A distraction-free writing app for novelists
                                </div>
                            </div>

                            {/* Links */}
                            <div className="settings-section" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                <a
                                    href="https://rayuela.app"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        padding: '14px 16px',
                                        background: 'var(--color-bg-secondary)',
                                        borderRadius: 12,
                                        color: 'var(--color-text)',
                                        textDecoration: 'none',
                                        fontSize: '0.9rem',
                                    }}
                                >
                                    <span>{t('settingsUI.about.website')}</span>
                                    <span style={{ color: 'var(--color-primary)' }}>→</span>
                                </a>
                                <a
                                    href="https://rayuela.app/terms"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        padding: '14px 16px',
                                        background: 'var(--color-bg-secondary)',
                                        borderRadius: 12,
                                        color: 'var(--color-text)',
                                        textDecoration: 'none',
                                        fontSize: '0.9rem',
                                    }}
                                >
                                    <span>{t('settingsUI.about.terms')}</span>
                                    <span style={{ color: 'var(--color-primary)' }}>→</span>
                                </a>
                                <a
                                    href="https://rayuela.app/privacy"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        padding: '14px 16px',
                                        background: 'var(--color-bg-secondary)',
                                        borderRadius: 12,
                                        color: 'var(--color-text)',
                                        textDecoration: 'none',
                                        fontSize: '0.9rem',
                                    }}
                                >
                                    <span>{t('settingsUI.about.privacy')}</span>
                                    <span style={{ color: 'var(--color-primary)' }}>→</span>
                                </a>
                            </div>

                            {/* Made with love */}
                            <div style={{ textAlign: 'center', marginTop: 32, fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>
                                {t('settingsUI.about.madeWith')}
                            </div>
                        </>
                    )}

                    {/* ===== HELP / VIDEOS TAB ===== */}
                    {activeTab === 'help' && (
                        <>
                            {/* Restart Tour */}
                            <div className="settings-section">
                                <button
                                    onClick={() => {
                                        onClose()
                                        setTimeout(() => window.dispatchEvent(new Event('rayuela:restartTour')), 150)
                                    }}
                                    style={{
                                        width: '100%',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 10,
                                        padding: '12px 16px',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 10,
                                        background: 'var(--color-bg)',
                                        cursor: 'pointer',
                                        color: 'var(--color-text)',
                                        fontSize: '0.9rem',
                                        fontWeight: 500,
                                        transition: 'all 0.15s ease',
                                        marginBottom: 10,
                                    }}
                                    onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--color-primary)'; e.currentTarget.style.background = 'rgba(139, 92, 246, 0.08)' }}
                                    onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--color-border)'; e.currentTarget.style.background = 'var(--color-bg)' }}
                                >
                                    <RotateCcw size={18} style={{ color: 'var(--color-primary)' }} />
                                    {t('settingsUI.help.restartTour', 'Restart Editor Tour')}
                                </button>
                            </div>

                            {/* Keyboard Shortcuts */}
                            <div className="settings-section">
                                <button
                                    onClick={() => {
                                        onClose()
                                        setTimeout(() => window.dispatchEvent(new Event('rayuela:openShortcuts')), 150)
                                    }}
                                    style={{
                                        width: '100%',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 10,
                                        padding: '12px 16px',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 10,
                                        background: 'var(--color-bg)',
                                        cursor: 'pointer',
                                        color: 'var(--color-text)',
                                        fontSize: '0.9rem',
                                        fontWeight: 500,
                                        transition: 'all 0.15s ease',
                                    }}
                                    onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--color-primary)'; e.currentTarget.style.background = 'rgba(139, 92, 246, 0.08)' }}
                                    onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--color-border)'; e.currentTarget.style.background = 'var(--color-bg)' }}
                                >
                                    <Keyboard size={18} style={{ color: 'var(--color-primary)' }} />
                                    {t('topBar.keyboardShortcuts', 'Keyboard Shortcuts')}
                                </button>
                            </div>

                            <div className="settings-section" style={{ padding: '16px 0' }}>
                                <p className="settings-hint" style={{ marginBottom: 16, textAlign: 'center' }}>
                                    {t('settingsUI.help.subtitle', 'Tutoriales en video para sacar el máximo provecho de Rayuela Editor')}
                                </p>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                    {[
                                        { id: 'liji2c7mW8s', title: t('settingsUI.help.videoAIConfig', 'Cómo configurar la IA'), category: '🤖 IA' },
                                        { id: 'lH61IjttWAs', title: t('settingsUI.help.videoCriticDemo', 'Demo: Bot Crítico en acción'), category: '🤖 IA' },
                                        { id: 'iTE8wIHCc1E', title: t('settingsUI.help.videoExportScrivener', 'Export a Scrivener'), category: '📤 Export' },
                                        { id: 'gNgCV_GeVf8', title: t('settingsUI.help.videoExportScrivenerWin', 'Export a Scrivener (Windows)'), category: '📤 Export' },
                                        { id: 'qQXAmV2MO-Y', title: t('settingsUI.help.videoGenerateEpub', 'Cómo generar un EPUB'), category: '📖 EPUB' },
                                        { id: 'oI6XpcUDiCI', title: t('settingsUI.help.videoHotspots', 'Demo: Agregar Hotspots'), category: '🗺️ Mapas' },
                                    ].map(video => (
                                        <a
                                            key={video.id}
                                            href={`https://www.youtube.com/watch?v=${video.id}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: 12,
                                                padding: '10px 12px',
                                                borderRadius: 8,
                                                background: 'var(--color-bg-secondary)',
                                                border: '1px solid var(--color-border)',
                                                textDecoration: 'none',
                                                transition: 'all 0.2s ease',
                                                cursor: 'pointer',
                                            }}
                                        >
                                            <div style={{
                                                width: 100,
                                                height: 56,
                                                borderRadius: 6,
                                                overflow: 'hidden',
                                                flexShrink: 0,
                                                position: 'relative',
                                                background: '#000',
                                            }}>
                                                <img
                                                    src={`https://img.youtube.com/vi/${video.id}/mqdefault.jpg`}
                                                    alt=""
                                                    style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: 0.8 }}
                                                />
                                                <div style={{
                                                    position: 'absolute',
                                                    inset: 0,
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    color: '#fff',
                                                    fontSize: '1.4rem',
                                                    textShadow: '0 1px 4px rgba(0,0,0,0.6)',
                                                }}>▶</div>
                                            </div>
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                                <div style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--color-text)' }}>
                                                    {video.title}
                                                </div>
                                                <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', marginTop: 3, display: 'flex', alignItems: 'center', gap: 6 }}>
                                                    <span style={{
                                                        background: 'var(--color-bg-tertiary)',
                                                        padding: '1px 6px',
                                                        borderRadius: 4,
                                                        fontSize: '0.65rem',
                                                    }}>{video.category}</span>
                                                    YouTube
                                                </div>
                                            </div>
                                        </a>
                                    ))}
                                </div>
                            </div>
                        </>
                    )}

                    {/* ===== ACCOUNT TAB (local profile) ===== */}
                    {activeTab === 'account' && (
                        <>
                            {/* Display Name — stored on this device only */}
                            <div className="settings-section">
                                <label className="settings-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <UserIcon size={16} /> {t('settingsUI.account.displayName')}
                                </label>
                                <input
                                    type="text"
                                    className="metadata-input"
                                    value={userName}
                                    onChange={e => setUserName(e.target.value)}
                                    placeholder={t('settingsUI.account.displayNamePlaceholder')}
                                    maxLength={100}
                                />
                                <p className="settings-hint">{t('settingsUI.account.displayNameHint')}</p>
                            </div>
                        </>
                    )}

                    {/* ─── Writer Tab ─── */}
                    {activeTab === 'writer' && (() => {
                        const {
                            dailyGoal, todayWords, currentStreak, longestStreak,
                            totalWordsWritten, bestSessionWords, bestWPM,
                            unlockedAchievements, getProgress, isGoalMet
                        } = useGoalStore.getState()
                        const { sessionWords, sessionMinutes, wordsPerMinute } = useSessionStatsStore.getState()
                        const { level, nextLevel, progress: levelProgress } = getWriterLevel(totalWordsWritten)
                        const goalMet = isGoalMet()
                        const progress = getProgress()
                        const unlockedCount = Object.keys(unlockedAchievements).length

                        return (
                            <>
                                {/* Writer Level Header */}
                                <div style={{ textAlign: 'center', padding: '16px 0 8px' }}>
                                    <div style={{ fontSize: '2.5rem', marginBottom: 4 }}>{level.icon}</div>
                                    <div style={{
                                        fontSize: '1.2rem', fontWeight: 700,
                                        background: 'linear-gradient(135deg, var(--color-primary), #a855f7)',
                                        WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
                                    }}>{level.name}</div>
                                    <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: 2 }}>
                                        {totalWordsWritten.toLocaleString()} total words
                                    </div>
                                    {nextLevel && (
                                        <div style={{ margin: '8px 20%', height: 6, borderRadius: 3, background: 'var(--color-border)', overflow: 'hidden' }}>
                                            <div style={{
                                                width: `${levelProgress}%`, height: '100%', borderRadius: 3,
                                                background: 'linear-gradient(90deg, var(--color-primary), #a855f7)',
                                            }} />
                                        </div>
                                    )}
                                    {nextLevel && (
                                        <div style={{ fontSize: '0.68rem', color: 'var(--color-text-muted)' }}>
                                            {(nextLevel.minXP - totalWordsWritten).toLocaleString()} words to {nextLevel.icon} {nextLevel.name}
                                        </div>
                                    )}
                                </div>

                                <hr className="settings-divider" />

                                {/* Daily Goal */}
                                <h3 className="settings-section-title">🎯 Daily Goal</h3>
                                {!goalsEnabled ? (
                                    <div className="settings-row">
                                        <span>Daily goals are disabled</span>
                                        <button className="btn-save" style={{ padding: '4px 12px', fontSize: '0.78rem' }}
                                            onClick={() => { useGoalStore.getState().setEnabled(true) }}>
                                            Enable
                                        </button>
                                    </div>
                                ) : (
                                    <>
                                        <div className="settings-row">
                                            <span>Today</span>
                                            <span style={{ fontWeight: 600 }}>{todayWords.toLocaleString()} / {dailyGoal.toLocaleString()} words</span>
                                        </div>
                                        <div style={{ margin: '4px 0 8px', height: 6, borderRadius: 3, background: 'var(--color-border)', overflow: 'hidden' }}>
                                            <div style={{
                                                width: `${Math.min(100, progress)}%`, height: '100%', borderRadius: 3,
                                                background: goalMet ? 'linear-gradient(90deg, #10b981, #34d399)' : 'var(--gradient-primary)',
                                            }} />
                                        </div>
                                    </>
                                )}

                                <hr className="settings-divider" />

                                {/* Session Stats */}
                                <h3 className="settings-section-title">✍️ Current Session</h3>
                                <div className="settings-row">
                                    <span>Session Words</span><span style={{ fontWeight: 600 }}>+{sessionWords}</span>
                                </div>
                                <div className="settings-row">
                                    <span>Writing Time</span>
                                    <span style={{ fontWeight: 600 }}>{sessionMinutes < 60 ? `${sessionMinutes}m` : `${Math.floor(sessionMinutes / 60)}h${sessionMinutes % 60}m`}</span>
                                </div>
                                <div className="settings-row">
                                    <span>Speed</span><span style={{ fontWeight: 600 }}>⚡ {wordsPerMinute} wpm</span>
                                </div>

                                <hr className="settings-divider" />

                                {/* Streaks */}
                                <h3 className="settings-section-title">🔥 Streaks</h3>
                                <div className="settings-row">
                                    <span><Flame size={14} style={{ color: '#f97316' }} /> Current</span>
                                    <span style={{ fontWeight: 600 }}>{currentStreak} days</span>
                                </div>
                                <div className="settings-row">
                                    <span>🏆 Longest</span>
                                    <span style={{ fontWeight: 600 }}>{longestStreak} days</span>
                                </div>

                                <hr className="settings-divider" />

                                {/* Records */}
                                <h3 className="settings-section-title">📊 Records</h3>
                                <div className="settings-row">
                                    <span>Best Session</span><span style={{ fontWeight: 600 }}>{bestSessionWords.toLocaleString()} words</span>
                                </div>
                                <div className="settings-row">
                                    <span>Best Speed</span><span style={{ fontWeight: 600 }}>{bestWPM} wpm</span>
                                </div>

                                <hr className="settings-divider" />

                                {/* Achievements */}
                                <h3 className="settings-section-title">🏆 Achievements ({unlockedCount}/{ACHIEVEMENTS.length})</h3>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, padding: '4px 0' }}>
                                    {ACHIEVEMENTS.map(ach => {
                                        const isUnlocked = !!unlockedAchievements[ach.id]
                                        return (
                                            <div key={ach.id} title={`${ach.title}\n${ach.description}`} style={{
                                                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
                                                padding: '10px 4px', borderRadius: 10,
                                                background: isUnlocked ? 'rgba(139,92,246,0.12)' : 'rgba(128,128,128,0.06)',
                                                border: `1px solid ${isUnlocked ? 'rgba(139,92,246,0.3)' : 'var(--color-border)'}`,
                                                opacity: isUnlocked ? 1 : 0.4,
                                                cursor: 'default',
                                            }}>
                                                <span style={{ fontSize: '1.4rem' }}>{isUnlocked ? ach.icon : '🔒'}</span>
                                                <span style={{ fontSize: '0.62rem', fontWeight: 600, textAlign: 'center', lineHeight: 1.2, color: 'var(--color-text)' }}>{ach.title}</span>
                                                <span style={{ fontSize: '0.52rem', textAlign: 'center', lineHeight: 1.2, color: 'var(--color-text-muted)' }}>{ach.description}</span>
                                            </div>
                                        )
                                    })}
                                </div>
                            </>
                        )
                    })()}
                </div>

                {/* Footer */}
                <div className="modal-footer-mobile">
                    <button className="btn-reset" onClick={handleReset}>
                        <RotateCcw size={14} /> {t('settingsUI.general.resetDefaults')}
                    </button>
                    <button className="btn-save" onClick={onClose}>{t('settingsUI.done')}</button>
                </div>
            </div>
        </div>
    )
}
