/**
 * Session Statistics Widget
 * Floating badge showing writing session metrics with expandable details
 * Uses React Portal to avoid DOM conflicts with ProseMirror
 */
import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Pencil, Clock, Zap, Calendar, X, BookOpen } from 'lucide-react'
import { useSessionStatsStore } from '../../stores/sessionStats'
import './editor.css'

interface SessionStatsWidgetProps {
    wordCount: number
}

// Average reading speed (words per minute)
const READING_WPM = 200

export function SessionStatsWidget({ wordCount }: SessionStatsWidgetProps) {
    const [isExpanded, setIsExpanded] = useState(false)
    const [elapsedMinutes, setElapsedMinutes] = useState(0)

    const {
        isActive,
        sessionStartTime,
        sessionWords,
        todayWordCount,
        startSession,
        updateWordCount
    } = useSessionStatsStore()

    // Track local word count to debounce updates
    const [localWordCount, setLocalWordCount] = useState(wordCount)

    // Start session on mount if not active
    useEffect(() => {
        if (!isActive) {
            startSession(wordCount)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // Debounce word count updates to avoid conflicts with ProseMirror
    useEffect(() => {
        const timer = setTimeout(() => {
            setLocalWordCount(wordCount)
        }, 500)
        return () => clearTimeout(timer)
    }, [wordCount])

    // Update store word count when local changes (debounced)
    useEffect(() => {
        if (isActive) {
            updateWordCount(localWordCount)
        }
    }, [localWordCount, isActive, updateWordCount])

    // Update timer every minute
    useEffect(() => {
        if (!sessionStartTime) return

        const updateTimer = () => {
            const minutes = Math.floor((Date.now() - sessionStartTime) / 1000 / 60)
            setElapsedMinutes(minutes)
        }

        updateTimer()
        const interval = setInterval(updateTimer, 30000) // Update every 30s

        return () => clearInterval(interval)
    }, [sessionStartTime])

    // Calculate WPM (words per minute typed)
    const wpm = elapsedMinutes > 0 ? Math.round(sessionWords / elapsedMinutes) : 0

    // Calculate reading time based on total word count
    const readingTimeMinutes = Math.ceil(wordCount / READING_WPM)

    // Format time display
    const formatTime = (minutes: number) => {
        if (minutes < 60) return `${minutes}m`
        const hours = Math.floor(minutes / 60)
        const mins = minutes % 60
        return `${hours}h ${mins}m`
    }

    // Use portal to render outside TipTap container, avoiding DOM conflicts
    return createPortal(
        <div
            className={`session-stats-widget ${isExpanded ? 'expanded' : ''}`}
            onClick={() => setIsExpanded(!isExpanded)}
        >
            {/* Collapsed view - show word count and reading time */}
            <div className="session-stats-collapsed">
                <Pencil size={14} />
                <span className="session-stats-value">{wordCount}w</span>
                <span className="session-stats-separator">·</span>
                <BookOpen size={14} />
                <span className="session-stats-value">{formatTime(readingTimeMinutes)}</span>
                {isExpanded && <X size={14} className="session-stats-close" />}
            </div>

            {/* Expanded view */}
            {isExpanded && (
                <div className="session-stats-expanded" onClick={(e) => e.stopPropagation()}>
                    <div className="session-stats-header">Session Stats</div>
                    <div className="session-stats-divider" />

                    <div className="session-stats-row">
                        <Pencil size={14} />
                        <span>{wordCount} words</span>
                    </div>

                    <div className="session-stats-row">
                        <BookOpen size={14} />
                        <span>~{formatTime(readingTimeMinutes)} read</span>
                    </div>

                    <div className="session-stats-row">
                        <Clock size={14} />
                        <span>{formatTime(elapsedMinutes)} writing</span>
                    </div>

                    <div className="session-stats-row">
                        <Zap size={14} />
                        <span>{wpm} wpm</span>
                    </div>

                    <div className="session-stats-divider" />

                    <div className="session-stats-row">
                        <Pencil size={14} />
                        <span>Session: +{sessionWords}w</span>
                    </div>

                    <div className="session-stats-row today">
                        <Calendar size={14} />
                        <span>Today: {todayWordCount}w</span>
                    </div>
                </div>
            )}
        </div>,
        document.body
    )
}

export default SessionStatsWidget

