/**
 * Session Statistics Store
 * Tracks writing session metrics: time, words, speed
 */
import { create } from 'zustand'
import { useGoalStore } from './goals'

interface SessionStats {
    // Session state
    sessionStartTime: number | null
    sessionStartWordCount: number
    currentWordCount: number
    isActive: boolean

    // Today's totals (persisted in localStorage separately)
    todayWordCount: number
    todayDate: string

    // Computed (not stored)
    sessionWords: number
    sessionMinutes: number
    wordsPerMinute: number
}

interface SessionStatsState extends SessionStats {
    // Actions
    startSession: (currentWordCount: number) => void
    updateWordCount: (count: number) => void
    rebaseWordCount: (newTotal: number) => void
    endSession: () => void
    resetSession: () => void

    // Computed getters are calculated in the component
}

// Local calendar day (same format as the goals store) — toISOString() is UTC and
// would roll the "day" over at the wrong hour for anyone not on UTC.
const getTodayDate = () => new Date().toLocaleDateString('en-CA')

// Load today's word count from localStorage
const loadTodayStats = (): { todayWordCount: number; todayDate: string } => {
    try {
        const saved = localStorage.getItem('rayuela-session-today')
        if (saved) {
            const parsed = JSON.parse(saved)
            if (parsed.todayDate === getTodayDate()) {
                return parsed
            }
        }
    } catch (e) {
        console.warn('[SessionStats] Failed to load today stats:', e)
    }
    return { todayWordCount: 0, todayDate: getTodayDate() }
}

const saveTodayStats = (todayWordCount: number, todayDate: string) => {
    try {
        localStorage.setItem('rayuela-session-today', JSON.stringify({ todayWordCount, todayDate }))
    } catch (e) {
        console.warn('[SessionStats] Failed to save today stats:', e)
    }
}

export const useSessionStatsStore = create<SessionStatsState>((set, get) => {
    const todayStats = loadTodayStats()

    return {
        // Initial state
        sessionStartTime: null,
        sessionStartWordCount: 0,
        currentWordCount: 0,
        isActive: false,
        todayWordCount: todayStats.todayWordCount,
        todayDate: todayStats.todayDate,

        // Computed (placeholders - real values calculated in component)
        sessionWords: 0,
        sessionMinutes: 0,
        wordsPerMinute: 0,

        startSession: (currentWordCount: number) => {
            const state = get()
            // Check if it's a new day
            const today = getTodayDate()
            const todayWordCount = state.todayDate === today ? state.todayWordCount : 0

            set({
                sessionStartTime: Date.now(),
                sessionStartWordCount: currentWordCount,
                currentWordCount,
                isActive: true,
                todayDate: today,
                todayWordCount,
            })
        },

        updateWordCount: (count: number) => {
            const state = get()
            if (!state.isActive || !state.sessionStartTime) return

            const sessionWords = Math.max(0, count - state.sessionStartWordCount)
            const sessionMinutes = (Date.now() - state.sessionStartTime) / 1000 / 60
            const wordsPerMinute = sessionMinutes > 0.5 ? Math.round(sessionWords / sessionMinutes) : 0

            // Update today's total
            const today = getTodayDate()
            const todayWordCount = state.todayDate === today
                ? state.todayWordCount + Math.max(0, count - state.currentWordCount)
                : Math.max(0, count - state.currentWordCount)

            const delta = Math.max(0, count - state.currentWordCount)

            saveTodayStats(todayWordCount, today)

            set({
                currentWordCount: count,
                sessionWords,
                sessionMinutes: Math.round(sessionMinutes),
                wordsPerMinute,
                todayWordCount,
                todayDate: today,
            })

            // Sync to goals store: accumulate total words & check achievements
            if (delta > 0) {
                const goals = useGoalStore.getState()
                goals.addTotalWords(delta)
                goals.addWords(todayWordCount)
                goals.checkAchievements(sessionWords, wordsPerMinute)
            }
        },

        endSession: () => {
            set({ isActive: false })
        },

        // Rebase word count when switching contexts (e.g., single doc → scrivenings)
        // Preserves existing sessionWords and timer, adjusts baseline for new total
        rebaseWordCount: (newTotal: number) => {
            const state = get()
            if (!state.isActive || !state.sessionStartTime) return
            // Adjust start so that sessionWords stays the same:
            // sessionWords = newTotal - newStart => newStart = newTotal - sessionWords
            set({
                sessionStartWordCount: newTotal - state.sessionWords,
                currentWordCount: newTotal,
            })
        },

        resetSession: () => {
            set({
                sessionStartTime: null,
                sessionStartWordCount: 0,
                currentWordCount: 0,
                isActive: false,
                sessionWords: 0,
                sessionMinutes: 0,
                wordsPerMinute: 0,
            })
        },
    }
})
