import {
    Sun, Moon, Globe, History, Clock, Save
} from 'lucide-react'
import { useSnapshotStore } from '../../stores/snapshots'
import { useProfileStore } from '../../stores/profile'

interface SettingsPanelProps {
    isDark: boolean
    onToggleTheme: () => void
}

export function SettingsPanel({ isDark, onToggleTheme }: SettingsPanelProps) {
    const { settings, updateSettings } = useSnapshotStore()
    const { autosaveEnabled, autosaveDelaySeconds, setAutosaveEnabled, setAutosaveDelaySeconds } = useProfileStore()
    const languages = [
        { value: 'en', label: 'English' },
        { value: 'es', label: 'Español' },
    ]

    return (
        <div className="settings-panel">
            <div className="settings-scroll">

                {/* Appearance Section */}
                <div className="settings-section">
                    <div className="section-title">Appearance</div>

                    <div className="setting-row" onClick={onToggleTheme}>
                        <div className="setting-icon">
                            {isDark ? <Moon size={20} /> : <Sun size={20} />}
                        </div>
                        <div className="setting-content">
                            <div className="setting-label">Theme</div>
                            <div className="setting-value">{isDark ? 'Dark' : 'Light'}</div>
                        </div>
                        <div className="toggle-switch">
                            <div className={`toggle ${isDark ? 'active' : ''}`} />
                        </div>
                    </div>
                </div>

                {/* Auto-Snapshot Section */}
                <div className="settings-section">
                    <div className="section-title">Auto-Snapshot</div>

                    <div className="setting-row" onClick={() => updateSettings({ autoSnapshotEnabled: !settings.autoSnapshotEnabled })}>
                        <div className="setting-icon">
                            <History size={20} />
                        </div>
                        <div className="setting-content">
                            <div className="setting-label">Automatic Snapshots</div>
                            <div className="setting-description">
                                {settings.autoSnapshotEnabled
                                    ? `Creates a snapshot every ${settings.autoSnapshotIntervalMinutes} min`
                                    : 'Disabled — only manual snapshots'}
                            </div>
                        </div>
                        <div className="toggle-switch">
                            <div className={`toggle ${settings.autoSnapshotEnabled ? 'active' : ''}`} />
                        </div>
                    </div>

                    {settings.autoSnapshotEnabled && (
                        <div className="setting-row">
                            <div className="setting-icon">
                                <Clock size={20} />
                            </div>
                            <div className="setting-content">
                                <div className="setting-label">Interval</div>
                                <select
                                    className="setting-select"
                                    value={settings.autoSnapshotIntervalMinutes}
                                    onChange={e => updateSettings({ autoSnapshotIntervalMinutes: Number(e.target.value) })}
                                    onClick={e => e.stopPropagation()}
                                >
                                    <option value={1}>Every 1 minute</option>
                                    <option value={3}>Every 3 minutes</option>
                                    <option value={5}>Every 5 minutes</option>
                                    <option value={10}>Every 10 minutes</option>
                                    <option value={15}>Every 15 minutes</option>
                                    <option value={30}>Every 30 minutes</option>
                                </select>
                            </div>
                        </div>
                    )}
                </div>

                {/* Autosave Section */}
                <div className="settings-section">
                    <div className="section-title">Autosave</div>

                    <div className="setting-row" onClick={() => setAutosaveEnabled(!autosaveEnabled)}>
                        <div className="setting-icon">
                            <Save size={20} />
                        </div>
                        <div className="setting-content">
                            <div className="setting-label">Autosave</div>
                            <div className="setting-description">
                                {autosaveEnabled
                                    ? `Saves ${autosaveDelaySeconds || 2}s after you stop typing`
                                    : 'Disabled — save manually'}
                            </div>
                        </div>
                        <div className="toggle-switch">
                            <div className={`toggle ${autosaveEnabled ? 'active' : ''}`} />
                        </div>
                    </div>

                    {autosaveEnabled && (
                        <div className="setting-row">
                            <div className="setting-icon">
                                <Clock size={20} />
                            </div>
                            <div className="setting-content">
                                <div className="setting-label">Delay</div>
                                <select
                                    className="setting-select"
                                    value={autosaveDelaySeconds || 2}
                                    onChange={e => setAutosaveDelaySeconds(Number(e.target.value))}
                                    onClick={e => e.stopPropagation()}
                                >
                                    <option value={1}>1 second</option>
                                    <option value={2}>2 seconds</option>
                                    <option value={3}>3 seconds</option>
                                    <option value={5}>5 seconds</option>
                                    <option value={10}>10 seconds</option>
                                </select>
                            </div>
                        </div>
                    )}
                </div>

                {/* Language Section */}
                <div className="settings-section">
                    <div className="section-title">Language</div>

                    <div className="setting-row">
                        <div className="setting-icon"><Globe size={20} /></div>
                        <div className="setting-content">
                            <div className="setting-label">Interface Language</div>
                            <select
                                defaultValue="en"
                                className="setting-select"
                            >
                                {languages.map(l => <option key={l.value} value={l.value}>{l.label}</option>)}
                            </select>
                        </div>
                    </div>
                </div>

                {/* About Section */}
                <div className="settings-section">
                    <div className="section-title">About</div>

                    <div className="setting-row">
                        <div className="setting-content">
                            <div className="setting-label">Version</div>
                            <div className="setting-value">Rayuela Mobile v0.1.0</div>
                        </div>
                    </div>

                    <div className="setting-row">
                        <div className="setting-content">
                            <div className="setting-label">Storage</div>
                            <div className="setting-description">All data saved locally on device</div>
                        </div>
                    </div>

                    <a
                        href="https://rayuela.app/terms"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="setting-row"
                        style={{ textDecoration: 'none', color: 'inherit' }}
                    >
                        <div className="setting-content">
                            <div className="setting-label">Terms of Service</div>
                            <div className="setting-description">View our terms and conditions</div>
                        </div>
                        <span style={{ color: 'var(--color-text-muted)' }}>→</span>
                    </a>

                    <a
                        href="https://rayuela.app/privacy"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="setting-row"
                        style={{ textDecoration: 'none', color: 'inherit' }}
                    >
                        <div className="setting-content">
                            <div className="setting-label">Privacy Policy</div>
                            <div className="setting-description">How we handle your data</div>
                        </div>
                        <span style={{ color: 'var(--color-text-muted)' }}>→</span>
                    </a>
                </div>

            </div>

            <style>{`
        .settings-panel {
          height: 100%;
          overflow: hidden;
          display: flex;
          flex-direction: column;
        }

        .settings-scroll {
          flex: 1;
          overflow-y: auto;
          padding: 16px;
          -webkit-overflow-scrolling: touch;
        }

        .settings-section {
          margin-bottom: 32px;
        }

        .section-title {
          font-size: 0.75rem;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          color: var(--color-text-muted);
          margin-bottom: 12px;
          padding-left: 4px;
        }

        /* Setting Rows */
        .setting-row {
          display: flex;
          align-items: center;
          gap: 16px;
          padding: 16px;
          background: var(--color-bg-card);
          border-radius: 14px;
          margin-bottom: 8px;
          cursor: pointer;
          -webkit-tap-highlight-color: transparent;
        }
        .setting-row:active { opacity: 0.9; }

        .setting-icon {
          width: 40px;
          height: 40px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: var(--color-bg-secondary);
          border-radius: 10px;
          flex-shrink: 0;
        }
        .setting-icon svg { color: var(--color-primary); }

        .setting-content { flex: 1; min-width: 0; }
        .setting-label { font-size: 0.9375rem; font-weight: 500; }
        .setting-description { font-size: 0.75rem; color: var(--color-text-muted); margin-top: 2px; }
        .setting-value { font-size: 0.8125rem; color: var(--color-text-muted); margin-top: 2px; }

        .setting-select {
          width: 100%;
          padding: 8px 0;
          background: transparent;
          border: none;
          color: var(--color-text-muted);
          font-size: 0.875rem;
          cursor: pointer;
          -webkit-appearance: none;
        }
        .setting-select:focus { outline: none; }

        /* Toggle Switch */
        .toggle-switch { flex-shrink: 0; }
        .toggle {
          width: 52px;
          height: 32px;
          background: var(--color-border);
          border-radius: 16px;
          position: relative;
          transition: background 0.2s ease;
        }
        .toggle.active { background: var(--color-primary); }
        .toggle::after {
          content: '';
          position: absolute;
          top: 4px;
          left: 4px;
          width: 24px;
          height: 24px;
          background: white;
          border-radius: 50%;
          transition: transform 0.2s ease;
          box-shadow: 0 2px 4px rgba(0,0,0,0.2);
        }
        .toggle.active::after { transform: translateX(20px); }
      `}</style>
        </div>
    )
}
