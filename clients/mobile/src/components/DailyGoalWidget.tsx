import { useState, useRef, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useGoalStore, ACHIEVEMENTS, getWriterLevel } from '../stores/goals'
import { useSessionStatsStore } from '../stores/sessionStats'
import { Flame, Target, Settings, X, Trophy, Star } from 'lucide-react'
import { trackGoal } from '../services/telemetry'

interface DailyGoalWidgetProps {
    currentWordCount: number
}

export function DailyGoalWidget({ currentWordCount }: DailyGoalWidgetProps) {
    const { t } = useTranslation()
    const [showPopover, setShowPopover] = useState(false)
    const [editingGoal, setEditingGoal] = useState(false)
    const [goalInput, setGoalInput] = useState('')
    const [activeTab, setActiveTab] = useState<'goals' | 'achievements' | 'level'>('goals')
    const [newAchievement, setNewAchievement] = useState<string | null>(null)
    const popoverRef = useRef<HTMLDivElement>(null)

    const {
        dailyGoal,
        todayWords,
        currentStreak,
        longestStreak,
        isEnabled,
        totalWordsWritten,
        bestSessionWords,
        bestWPM,
        unlockedAchievements,
        setDailyGoal,
        setEnabled,
        checkAndResetDaily,
        getProgress,
        isGoalMet,
        checkAchievements,
        addTotalWords
    } = useGoalStore()

    const { sessionWords, sessionMinutes, wordsPerMinute } = useSessionStatsStore()

    // Today's words are fed by the session stats store (words actually written
    // today), not by the open document's total word count.
    useEffect(() => {
        if (isEnabled) {
            checkAndResetDaily()
        }
    }, [currentWordCount, isEnabled, checkAndResetDaily])

    // Check achievements periodically
    useEffect(() => {
        if (!isEnabled || sessionWords <= 0) return
        const timer = setTimeout(() => {
            const newlyUnlocked = checkAchievements(sessionWords, wordsPerMinute)
            if (newlyUnlocked.length > 0) {
                setNewAchievement(newlyUnlocked[0])
                setTimeout(() => setNewAchievement(null), 4000)
            }
        }, 5000)
        return () => clearTimeout(timer)
    }, [sessionWords, wordsPerMinute, isEnabled, checkAchievements, addTotalWords, currentWordCount])

    // Close popover on outside click
    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
                setShowPopover(false)
                setEditingGoal(false)
            }
        }
        if (showPopover) {
            document.addEventListener('mousedown', handleClickOutside)
        }
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [showPopover])

    // Writer level
    const { level, nextLevel, progress: levelProgress } = getWriterLevel(totalWordsWritten)
    const unlockedCount = Object.keys(unlockedAchievements).length

    // Don't render if disabled
    if (!isEnabled) {
        return (
            <button
                className="goal-widget goal-disabled"
                onClick={() => setShowPopover(true)}
                title={t('dailyGoal.enableGoals')}
            >
                <Target size={14} />
                {showPopover && (
                    <div ref={popoverRef} className="goal-popover">
                        <div className="goal-popover-header">
                            <span>📊 Daily Goals</span>
                            <button onClick={(e) => { e.stopPropagation(); setShowPopover(false) }}>
                                <X size={14} />
                            </button>
                        </div>
                        <div className="goal-popover-content">
                            <p style={{ color: 'var(--color-text-muted)', marginBottom: 12, fontSize: '0.85rem' }}>
                                Set daily writing goals, unlock achievements, and level up! 🏆
                            </p>
                            <button
                                className="goal-enable-btn"
                                onClick={(e) => { e.stopPropagation(); setEnabled(true); setShowPopover(false) }}
                            >
                                Enable Daily Goals
                            </button>
                        </div>
                    </div>
                )}
            </button>
        )
    }

    const progress = getProgress()
    const goalMet = isGoalMet()
    const radius = 10
    const circumference = 2 * Math.PI * radius
    const strokeDashoffset = circumference - (progress / 100) * circumference

    const handleSaveGoal = () => {
        const newGoal = parseInt(goalInput, 10)
        if (!isNaN(newGoal) && newGoal > 0) {
            setDailyGoal(newGoal)
            trackGoal('daily_word_count')
        }
        setEditingGoal(false)
        setGoalInput('')
    }

    return (
        <div className="goal-widget-container" ref={popoverRef}>
            {/* Achievement toast notification */}
            {newAchievement && (
                <div style={{
                    position: 'absolute',
                    bottom: '100%',
                    left: '50%',
                    transform: 'translateX(-50%)',
                    marginBottom: 8,
                    padding: '8px 14px',
                    borderRadius: 12,
                    background: 'linear-gradient(135deg, rgba(139,92,246,0.95), rgba(168,85,247,0.95))',
                    color: '#fff',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    whiteSpace: 'nowrap',
                    boxShadow: '0 4px 20px rgba(139,92,246,0.4)',
                    animation: 'shortcutsSlideIn 0.3s ease',
                    zIndex: 1000,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                }}>
                    🏆 {ACHIEVEMENTS.find(a => a.id === newAchievement)?.title || 'Achievement Unlocked!'}
                </div>
            )}

            <button
                className={`goal-widget ${goalMet ? 'goal-complete' : ''}`}
                onClick={() => setShowPopover(!showPopover)}
                title={`${todayWords}/${dailyGoal} words today · ${level.icon} ${level.name}`}
            >
                {/* Circular Progress Ring */}
                <svg width="24" height="24" className="goal-ring">
                    <circle cx="12" cy="12" r={radius} fill="none" stroke="var(--color-border)" strokeWidth="2" />
                    <circle
                        cx="12" cy="12" r={radius} fill="none"
                        stroke={goalMet ? 'var(--color-success)' : 'var(--color-primary)'}
                        strokeWidth="2" strokeLinecap="round"
                        strokeDasharray={circumference} strokeDashoffset={strokeDashoffset}
                        transform="rotate(-90 12 12)"
                        style={{ transition: 'stroke-dashoffset 0.3s ease' }}
                    />
                </svg>

                {goalMet ? (
                    <span className="goal-streak">
                        <Flame size={12} className="flame-icon" />
                        {currentStreak}
                    </span>
                ) : (
                    <span className="goal-text">
                        {todayWords}/{dailyGoal}
                    </span>
                )}
            </button>

            {/* Popover */}
            {showPopover && (
                <div className="goal-popover" style={{ width: 300 }}>
                    <div className="goal-popover-header">
                        <span>{level.icon} {level.name}</span>
                        <button onClick={(e) => { e.stopPropagation(); setShowPopover(false) }}>
                            <X size={14} />
                        </button>
                    </div>

                    {/* Tabs */}
                    <div style={{
                        display: 'flex',
                        borderBottom: '1px solid var(--color-border)',
                        padding: '0 8px',
                    }}>
                        {(['goals', 'achievements', 'level'] as const).map(tab => (
                            <button
                                key={tab}
                                onClick={(e) => { e.stopPropagation(); setActiveTab(tab) }}
                                style={{
                                    flex: 1,
                                    padding: '8px 4px',
                                    border: 'none',
                                    background: 'transparent',
                                    color: activeTab === tab ? 'var(--color-primary)' : 'var(--color-text-muted)',
                                    fontSize: '0.72rem',
                                    fontWeight: activeTab === tab ? 600 : 400,
                                    borderBottom: activeTab === tab ? '2px solid var(--color-primary)' : '2px solid transparent',
                                    cursor: 'pointer',
                                    transition: 'all 0.15s',
                                }}
                            >
                                {tab === 'goals' ? '🎯 Goals' : tab === 'achievements' ? `🏆 ${unlockedCount}/${ACHIEVEMENTS.length}` : `${level.icon} Level`}
                            </button>
                        ))}
                    </div>

                    <div className="goal-popover-content" style={{ maxHeight: 280, overflowY: 'auto' }}>
                        {/* ─── Goals Tab ─── */}
                        {activeTab === 'goals' && (
                            <>
                                <div className="goal-stat">
                                    <span className="goal-stat-label">Today</span>
                                    <span className="goal-stat-value">
                                        {todayWords.toLocaleString()} / {dailyGoal.toLocaleString()} words
                                    </span>
                                </div>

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

                                {/* Current Session Stats */}
                                <div className="goal-stat">
                                    <span className="goal-stat-label">✍️ Session Words</span>
                                    <span className="goal-stat-value">+{sessionWords}</span>
                                </div>

                                <div className="goal-stat">
                                    <span className="goal-stat-label">⏱ Writing Time</span>
                                    <span className="goal-stat-value">{sessionMinutes < 60 ? `${sessionMinutes}m` : `${Math.floor(sessionMinutes / 60)}h${sessionMinutes % 60}m`}</span>
                                </div>

                                <div className="goal-stat">
                                    <span className="goal-stat-label">⚡ Speed</span>
                                    <span className="goal-stat-value">{wordsPerMinute} wpm</span>
                                </div>

                                <hr className="goal-divider" />

                                <div className="goal-stat">
                                    <span className="goal-stat-label">
                                        <Flame size={14} style={{ color: '#f97316' }} /> Current Streak
                                    </span>
                                    <span className="goal-stat-value">{currentStreak} days</span>
                                </div>

                                <div className="goal-stat">
                                    <span className="goal-stat-label">🏆 Longest Streak</span>
                                    <span className="goal-stat-value">{longestStreak} days</span>
                                </div>

                                <div className="goal-stat">
                                    <span className="goal-stat-label">📊 Total Written</span>
                                    <span className="goal-stat-value">{totalWordsWritten.toLocaleString()} words</span>
                                </div>

                                <div className="goal-stat">
                                    <span className="goal-stat-label">⚡ Best Session</span>
                                    <span className="goal-stat-value">{bestSessionWords.toLocaleString()} words</span>
                                </div>

                                <div className="goal-stat">
                                    <span className="goal-stat-label">🚀 Best Speed</span>
                                    <span className="goal-stat-value">{bestWPM} wpm</span>
                                </div>

                                <hr className="goal-divider" />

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
                                            Save
                                        </button>
                                    </div>
                                ) : (
                                    <button
                                        className="goal-action-btn"
                                        onClick={() => {
                                            setGoalInput(dailyGoal.toString())
                                            setEditingGoal(true)
                                        }}
                                    >
                                        <Settings size={14} /> Change Goal ({dailyGoal} words)
                                    </button>
                                )}

                                <button
                                    className="goal-action-btn goal-disable"
                                    onClick={() => {
                                        setEnabled(false)
                                        setShowPopover(false)
                                    }}
                                >
                                    Disable Goals
                                </button>
                            </>
                        )}

                        {/* ─── Achievements Tab ─── */}
                        {activeTab === 'achievements' && (
                            <div style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(3, 1fr)',
                                gap: 6,
                                padding: '4px 0',
                            }}>
                                {ACHIEVEMENTS.map(ach => {
                                    const isUnlocked = !!unlockedAchievements[ach.id]
                                    return (
                                        <div
                                            key={ach.id}
                                            title={`${ach.title}\n${ach.description}`}
                                            style={{
                                                display: 'flex',
                                                flexDirection: 'column',
                                                alignItems: 'center',
                                                gap: 3,
                                                padding: '8px 4px',
                                                borderRadius: 10,
                                                background: isUnlocked
                                                    ? 'rgba(139,92,246,0.12)'
                                                    : 'rgba(128,128,128,0.06)',
                                                border: `1px solid ${isUnlocked ? 'rgba(139,92,246,0.3)' : 'var(--color-border)'}`,
                                                opacity: isUnlocked ? 1 : 0.4,
                                                transition: 'all 0.2s',
                                                cursor: 'default',
                                            }}
                                        >
                                            <span style={{ fontSize: '1.3rem' }}>
                                                {isUnlocked ? ach.icon : '🔒'}
                                            </span>
                                            <span style={{
                                                fontSize: '0.6rem',
                                                fontWeight: 600,
                                                color: 'var(--color-text)',
                                                textAlign: 'center',
                                                lineHeight: 1.2,
                                            }}>
                                                {ach.title}
                                            </span>
                                            <span style={{
                                                fontSize: '0.52rem',
                                                color: 'var(--color-text-muted)',
                                                textAlign: 'center',
                                                lineHeight: 1.2,
                                            }}>
                                                {ach.description}
                                            </span>
                                        </div>
                                    )
                                })}
                            </div>
                        )}

                        {/* ─── Level Tab ─── */}
                        {activeTab === 'level' && (
                            <div style={{ padding: '4px 0' }}>
                                {/* Current level badge */}
                                <div style={{
                                    textAlign: 'center',
                                    padding: '12px 0',
                                }}>
                                    <div style={{ fontSize: '2.5rem', marginBottom: 4 }}>{level.icon}</div>
                                    <div style={{
                                        fontSize: '1.1rem',
                                        fontWeight: 700,
                                        color: 'var(--color-text)',
                                        background: 'linear-gradient(135deg, var(--color-primary), #a855f7)',
                                        WebkitBackgroundClip: 'text',
                                        WebkitTextFillColor: 'transparent',
                                    }}>
                                        {level.name}
                                    </div>
                                    <div style={{
                                        fontSize: '0.72rem',
                                        color: 'var(--color-text-muted)',
                                        marginTop: 4,
                                    }}>
                                        {totalWordsWritten.toLocaleString()} words written
                                    </div>
                                </div>

                                {/* Progress to next level */}
                                {nextLevel && (
                                    <>
                                        <div style={{
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            fontSize: '0.68rem',
                                            color: 'var(--color-text-muted)',
                                            marginBottom: 4,
                                        }}>
                                            <span>{level.icon} {level.name}</span>
                                            <span>{nextLevel.icon} {nextLevel.name}</span>
                                        </div>
                                        <div className="goal-progress-bar" style={{ marginBottom: 8 }}>
                                            <div
                                                className="goal-progress-fill"
                                                style={{
                                                    width: `${levelProgress}%`,
                                                    background: 'linear-gradient(90deg, var(--color-primary), #a855f7)',
                                                }}
                                            />
                                        </div>
                                        <div style={{
                                            textAlign: 'center',
                                            fontSize: '0.68rem',
                                            color: 'var(--color-text-muted)',
                                        }}>
                                            {(nextLevel.minXP - totalWordsWritten).toLocaleString()} words to {nextLevel.name}
                                        </div>
                                    </>
                                )}

                                <hr className="goal-divider" />

                                {/* Lifetime stats */}
                                <div className="goal-stat">
                                    <span className="goal-stat-label"><Trophy size={13} /> Achievements</span>
                                    <span className="goal-stat-value">{unlockedCount} / {ACHIEVEMENTS.length}</span>
                                </div>
                                <div className="goal-stat">
                                    <span className="goal-stat-label"><Star size={13} /> Longest Streak</span>
                                    <span className="goal-stat-value">{longestStreak} days</span>
                                </div>
                                <div className="goal-stat">
                                    <span className="goal-stat-label">⚡ Best Session</span>
                                    <span className="goal-stat-value">{bestSessionWords.toLocaleString()} w</span>
                                </div>
                                <div className="goal-stat">
                                    <span className="goal-stat-label">🚀 Best WPM</span>
                                    <span className="goal-stat-value">{bestWPM}</span>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    )
}
