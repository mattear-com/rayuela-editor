import { useState, useRef, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Flame, Target, Settings, X, Trophy } from 'lucide-react'
import { useGoalStore } from '../../stores/goals'
import { useProfileStore } from '../../stores/profile'
import { Avatar } from '../common/Avatar'

interface UserMenuProps {
    currentWordCount: number
}

export function UserMenu({ currentWordCount }: UserMenuProps) {
    const { t } = useTranslation()
    const [showDropdown, setShowDropdown] = useState(false)
    const [editingGoal, setEditingGoal] = useState(false)
    const [goalInput, setGoalInput] = useState('')
    const dropdownRef = useRef<HTMLDivElement>(null)

    // Local writer profile — stored on this device only
    const userName = useProfileStore(s => s.userName)
    const setUserName = useProfileStore(s => s.setUserName)
    const {
        dailyGoal,
        todayWords,
        currentStreak,
        longestStreak,
        isEnabled,
        setDailyGoal,
        setEnabled,
        checkAndResetDaily,
        getProgress,
        isGoalMet
    } = useGoalStore()

    // Today's words are fed by the session stats store (words actually written
    // today). Do NOT push the open document's total word count here — that made
    // any long document instantly "meet" the daily goal and bump the streak.
    // Only roll the day over if the app stayed open past midnight.
    useEffect(() => {
        if (isEnabled) {
            checkAndResetDaily()
        }
    }, [currentWordCount, isEnabled, showDropdown, checkAndResetDaily])

    // Close dropdown on outside click
    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
                setShowDropdown(false)
                setEditingGoal(false)
            }
        }
        if (showDropdown) {
            document.addEventListener('mousedown', handleClickOutside)
        }
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [showDropdown])

    const progress = getProgress()
    const goalMet = isGoalMet()

    const handleSaveGoal = () => {
        const newGoal = parseInt(goalInput, 10)
        if (!isNaN(newGoal) && newGoal > 0) {
            setDailyGoal(newGoal)
        }
        setEditingGoal(false)
        setGoalInput('')
    }

    // Circular progress for avatar badge
    const radius = 18
    const circumference = 2 * Math.PI * radius
    const strokeDashoffset = isEnabled ? circumference - (progress / 100) * circumference : circumference

    return (
        <div className="user-menu-container" ref={dropdownRef}>
            <button
                className={`user-menu-trigger ${goalMet ? 'goal-complete' : ''}`}
                onClick={() => setShowDropdown(!showDropdown)}
                title={t('userMenu.accountGoals')}
            >
                {/* Progress ring around avatar */}
                <svg className="user-progress-ring" width="44" height="44">
                    <circle
                        cx="22"
                        cy="22"
                        r={radius}
                        fill="none"
                        stroke="var(--color-border)"
                        strokeWidth="3"
                    />
                    {isEnabled && (
                        <circle
                            cx="22"
                            cy="22"
                            r={radius}
                            fill="none"
                            stroke={goalMet ? 'var(--color-success)' : 'var(--color-primary)'}
                            strokeWidth="3"
                            strokeLinecap="round"
                            strokeDasharray={circumference}
                            strokeDashoffset={strokeDashoffset}
                            transform="rotate(-90 22 22)"
                            style={{ transition: 'stroke-dashoffset 0.3s ease' }}
                        />
                    )}
                </svg>
                <div className="avatar">
                    <Avatar name={userName || undefined} size={18} />
                </div>
                {/* Streak badge */}
                {isEnabled && goalMet && currentStreak > 0 && (
                    <span className="streak-badge">
                        <Flame size={10} />
                        {currentStreak}
                    </span>
                )}
            </button>

            {/* Dropdown Menu */}
            {showDropdown && (
                <div className="user-dropdown">
                    {/* Writer Header — local profile, editable name */}
                    <div className="user-dropdown-header">
                        <div className="user-dropdown-avatar">
                            <Avatar name={userName || undefined} size={24} />
                        </div>
                        <div className="user-dropdown-info">
                            <input
                                type="text"
                                className="user-dropdown-name"
                                value={userName}
                                onChange={(e) => setUserName(e.target.value)}
                                placeholder={t('userMenu.yourName')}
                                maxLength={60}
                                style={{
                                    background: 'transparent',
                                    border: 'none',
                                    borderBottom: '1px dashed var(--color-border)',
                                    color: 'var(--color-text)',
                                    fontSize: 'inherit',
                                    fontWeight: 'inherit',
                                    padding: '2px 0',
                                    width: '100%',
                                    outline: 'none',
                                }}
                            />
                        </div>
                        <button
                            className="user-dropdown-close"
                            onClick={() => setShowDropdown(false)}
                        >
                            <X size={16} />
                        </button>
                    </div>

                    {/* Settings shortcut */}
                    <div className="user-dropdown-section shortcut-section">
                        <button
                            className="shortcut-btn"
                            onClick={() => {
                                setShowDropdown(false)
                                window.dispatchEvent(new Event('rayuela:openSettings'))
                            }}
                            style={{
                                width: '100%',
                                padding: '10px 14px',
                                background: 'var(--color-bg-secondary)',
                                color: 'var(--color-text)',
                                border: '1px solid var(--color-border)',
                                borderRadius: 10,
                                fontSize: '0.9rem',
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 6,
                            }}
                        >
                            <Settings size={16} /> {t('topBar.settings')}
                        </button>
                    </div>

                    {/* Daily Goals Section */}
                    <div className="user-dropdown-section">
                        <div className="user-dropdown-section-header">
                            <Target size={16} />
                            <span>{t('userMenu.dailyGoals')}</span>
                            <div
                                className={`toggle-switch mini ${isEnabled ? 'active' : ''}`}
                                onClick={() => setEnabled(!isEnabled)}
                            >
                                <div className="toggle-knob" />
                            </div>
                        </div>

                        {isEnabled && (
                            <div className="goals-content">
                                {/* Today's Progress */}
                                <div className="goal-today">
                                    <div className="goal-today-numbers">
                                        <span className="goal-today-current">{todayWords.toLocaleString()}</span>
                                        <span className="goal-today-separator">/</span>
                                        <span className="goal-today-target">{dailyGoal.toLocaleString()}</span>
                                    </div>
                                    <span className="goal-today-label">{t('userMenu.wordsToday')}</span>
                                </div>

                                {/* Progress Bar */}
                                <div className="goal-progress-bar">
                                    <div
                                        className="goal-progress-fill"
                                        style={{
                                            width: `${Math.min(100, progress)}%`,
                                            background: goalMet
                                                ? 'linear-gradient(90deg, #10b981, #34d399)'
                                                : 'var(--gradient-primary)'
                                        }}
                                    />
                                </div>

                                {/* Streaks */}
                                <div className="goal-streaks">
                                    <div className="goal-streak-item">
                                        <Flame size={16} className={goalMet ? 'flame-icon' : ''} />
                                        <span className="streak-number">{currentStreak}</span>
                                        <span className="streak-label">{t('userMenu.dayStreak')}</span>
                                    </div>
                                    <div className="goal-streak-divider" />
                                    <div className="goal-streak-item">
                                        <Trophy size={16} />
                                        <span className="streak-number">{longestStreak}</span>
                                        <span className="streak-label">{t('userMenu.best')}</span>
                                    </div>
                                </div>

                                {/* Edit Goal */}
                                {editingGoal ? (
                                    <div className="goal-edit">
                                        <input
                                            type="number"
                                            value={goalInput}
                                            onChange={(e) => setGoalInput(e.target.value)}
                                            placeholder={dailyGoal.toString()}
                                            autoFocus
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') handleSaveGoal()
                                                if (e.key === 'Escape') setEditingGoal(false)
                                            }}
                                        />
                                        <button className="goal-save-btn" onClick={handleSaveGoal}>
                                            {t('userMenu.save')}
                                        </button>
                                    </div>
                                ) : (
                                    <button
                                        className="goal-change-btn"
                                        onClick={() => {
                                            setGoalInput(dailyGoal.toString())
                                            setEditingGoal(true)
                                        }}
                                    >
                                        <Settings size={14} />
                                        {t('userMenu.changeGoal', { goal: dailyGoal })}
                                    </button>
                                )}
                            </div>
                        )}

                        {!isEnabled && (
                            <div className="goals-disabled-hint">
                                <p>{t('userMenu.goalsHint')}</p>
                                <button
                                    className="goal-enable-btn"
                                    onClick={() => setEnabled(true)}
                                >
                                    {t('userMenu.enableGoals')}
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    )
}
