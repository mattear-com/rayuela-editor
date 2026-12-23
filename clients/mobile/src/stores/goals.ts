import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'

// Get today's date in YYYY-MM-DD format (timezone-safe)
const getTodayDate = (): string => {
    return new Date().toLocaleDateString('en-CA') // Returns "YYYY-MM-DD"
}

// Get yesterday's date in YYYY-MM-DD format
const getYesterdayDate = (): string => {
    const yesterday = new Date()
    yesterday.setDate(yesterday.getDate() - 1)
    return yesterday.toLocaleDateString('en-CA')
}

// ─── Achievement System ───
export interface Achievement {
    id: string
    title: string
    description: string
    icon: string
    unlockedAt?: string    // ISO date when unlocked, undefined = locked
}

export const ACHIEVEMENTS: Achievement[] = [
    { id: 'first_words', title: 'First Words', description: 'Write 100 words in a session', icon: '✏️' },
    { id: 'warm_up', title: 'Warm Up', description: 'Write 500 words in a session', icon: '🔥' },
    { id: 'marathon', title: 'Marathon Writer', description: 'Write 1,000 words in a session', icon: '🏃' },
    { id: 'prolific', title: 'Prolific', description: 'Write 5,000 words in a session', icon: '💪' },
    { id: 'streak_3', title: 'On a Roll', description: 'Reach a 3-day streak', icon: '⚡' },
    { id: 'streak_7', title: 'Weekly Warrior', description: 'Reach a 7-day streak', icon: '🗓️' },
    { id: 'streak_30', title: 'Monthly Master', description: 'Reach a 30-day streak', icon: '👑' },
    { id: 'speed_20', title: 'Quick Fingers', description: 'Reach 20 words per minute', icon: '⌨️' },
    { id: 'speed_40', title: 'Speed Demon', description: 'Reach 40 words per minute', icon: '🚀' },
    { id: 'total_10k', title: 'Storyteller', description: 'Write 10,000 total words', icon: '📖' },
    { id: 'total_50k', title: 'NaNoWriMo', description: 'Write 50,000 total words', icon: '🏆' },
    { id: 'night_owl', title: 'Night Owl', description: 'Write after 11 PM', icon: '🦉' },
    { id: 'early_bird', title: 'Early Bird', description: 'Write before 7 AM', icon: '🐦' },
]

// ─── Writer Level System ───
export interface WriterLevel {
    name: string
    icon: string
    minXP: number
}

export const WRITER_LEVELS: WriterLevel[] = [
    { name: 'Novice', icon: '📝', minXP: 0 },
    { name: 'Apprentice', icon: '✍️', minXP: 1000 },
    { name: 'Writer', icon: '📖', minXP: 5000 },
    { name: 'Author', icon: '📚', minXP: 15000 },
    { name: 'Novelist', icon: '🏅', minXP: 50000 },
    { name: 'Master', icon: '👑', minXP: 100000 },
    { name: 'Legend', icon: '⭐', minXP: 250000 },
]

export function getWriterLevel(totalWords: number): { level: WriterLevel; nextLevel: WriterLevel | null; progress: number } {
    let current = WRITER_LEVELS[0]
    let nextIdx = 1
    for (let i = WRITER_LEVELS.length - 1; i >= 0; i--) {
        if (totalWords >= WRITER_LEVELS[i].minXP) {
            current = WRITER_LEVELS[i]
            nextIdx = i + 1
            break
        }
    }
    const next = nextIdx < WRITER_LEVELS.length ? WRITER_LEVELS[nextIdx] : null
    const progress = next
        ? Math.min(100, Math.round(((totalWords - current.minXP) / (next.minXP - current.minXP)) * 100))
        : 100
    return { level: current, nextLevel: next, progress }
}

interface GoalState {
    // Settings
    dailyGoal: number           // Target words per day (default: 500)
    isEnabled: boolean          // Feature toggle

    // Today's progress
    todayWords: number          // Words written today
    todayDate: string           // "YYYY-MM-DD" for reset detection

    // Streak tracking
    currentStreak: number       // Consecutive days meeting goal
    longestStreak: number       // Personal best
    lastCompletedDate: string   // Last day goal was met ("YYYY-MM-DD")

    // Achievements
    unlockedAchievements: Record<string, string>  // { achievementId: unlockedDate }

    // Lifetime stats
    totalWordsWritten: number   // All-time words
    bestSessionWords: number    // Best single session
    bestWPM: number             // Best words-per-minute

    // Actions
    setDailyGoal: (goal: number) => void
    setEnabled: (enabled: boolean) => void
    addWords: (count: number) => void
    setTodayWords: (count: number) => void
    checkAndResetDaily: () => void
    checkAchievements: (sessionWords: number, wpm: number) => string[]  // returns newly unlocked IDs
    addTotalWords: (delta: number) => void

    // Getters
    getProgress: () => number   // 0-100 percentage
    isGoalMet: () => boolean
}

export const useGoalStore = create<GoalState>()(
    persist(
        (set, get) => ({
            // Default values
            dailyGoal: 500,
            isEnabled: true,
            todayWords: 0,
            todayDate: getTodayDate(),
            currentStreak: 0,
            longestStreak: 0,
            lastCompletedDate: '',

            // Achievements & lifetime
            unlockedAchievements: {},
            totalWordsWritten: 0,
            bestSessionWords: 0,
            bestWPM: 0,

            setDailyGoal: (goal) => set({ dailyGoal: Math.max(1, goal) }),

            setEnabled: (enabled) => set({ isEnabled: enabled }),

            addWords: (count) => {
                const state = get()

                // Check if we need to reset for new day
                const today = getTodayDate()
                if (state.todayDate !== today) {
                    // It's a new day - check streak
                    const yesterday = getYesterdayDate()
                    const wasGoalMetYesterday = state.lastCompletedDate === yesterday

                    // If yesterday's goal was met, streak continues; if not, streak resets.
                    // (state.todayDate may be several days old if the app stayed open, so
                    // "goal met on the stored day" must not keep the streak alive.)
                    const newStreak = wasGoalMetYesterday
                        ? state.currentStreak
                        : 0

                    set({
                        todayDate: today,
                        todayWords: count,
                        currentStreak: newStreak
                    })
                } else {
                    set({ todayWords: count })
                }

                // Check if goal is now met
                const newState = get()
                if (newState.todayWords >= newState.dailyGoal &&
                    newState.lastCompletedDate !== today) {
                    // Goal just achieved!
                    const newStreak = newState.currentStreak + 1
                    set({
                        lastCompletedDate: today,
                        currentStreak: newStreak,
                        longestStreak: Math.max(newState.longestStreak, newStreak)
                    })
                }
            },

            setTodayWords: (count) => {
                get().addWords(count)
            },

            checkAndResetDaily: () => {
                const state = get()
                const today = getTodayDate()

                if (state.todayDate !== today) {
                    const yesterday = getYesterdayDate()
                    const wasGoalMetYesterday = state.lastCompletedDate === yesterday

                    set({
                        todayDate: today,
                        todayWords: 0,
                        currentStreak: wasGoalMetYesterday ? state.currentStreak : 0
                    })
                }
            },

            addTotalWords: (delta) => {
                if (delta <= 0) return
                set({ totalWordsWritten: get().totalWordsWritten + delta })
            },

            checkAchievements: (sessionWords: number, wpm: number) => {
                const state = get()
                const unlocked = { ...state.unlockedAchievements }
                const newlyUnlocked: string[] = []
                const now = new Date().toISOString()
                const hour = new Date().getHours()

                const tryUnlock = (id: string) => {
                    if (!unlocked[id]) {
                        unlocked[id] = now
                        newlyUnlocked.push(id)
                    }
                }

                // Session word milestones
                if (sessionWords >= 100) tryUnlock('first_words')
                if (sessionWords >= 500) tryUnlock('warm_up')
                if (sessionWords >= 1000) tryUnlock('marathon')
                if (sessionWords >= 5000) tryUnlock('prolific')

                // Streak milestones
                if (state.currentStreak >= 3) tryUnlock('streak_3')
                if (state.currentStreak >= 7) tryUnlock('streak_7')
                if (state.currentStreak >= 30) tryUnlock('streak_30')

                // Speed milestones
                if (wpm >= 20) tryUnlock('speed_20')
                if (wpm >= 40) tryUnlock('speed_40')

                // Total words milestones
                if (state.totalWordsWritten >= 10000) tryUnlock('total_10k')
                if (state.totalWordsWritten >= 50000) tryUnlock('total_50k')

                // Time-based
                if (hour >= 23 || hour < 4) tryUnlock('night_owl')
                if (hour >= 4 && hour < 7) tryUnlock('early_bird')

                if (newlyUnlocked.length > 0) {
                    set({
                        unlockedAchievements: unlocked,
                        bestSessionWords: Math.max(state.bestSessionWords, sessionWords),
                        bestWPM: Math.max(state.bestWPM, wpm),
                    })
                } else {
                    // Still update bests even without new achievements
                    const updates: Partial<GoalState> = {}
                    if (sessionWords > state.bestSessionWords) updates.bestSessionWords = sessionWords
                    if (wpm > state.bestWPM) updates.bestWPM = wpm
                    if (Object.keys(updates).length > 0) set(updates)
                }

                return newlyUnlocked
            },

            getProgress: () => {
                const { todayWords, dailyGoal } = get()
                return Math.min(100, Math.round((todayWords / dailyGoal) * 100))
            },

            isGoalMet: () => {
                const { todayWords, dailyGoal } = get()
                return todayWords >= dailyGoal
            }
        }),
        {
            name: 'rayuela-daily-goals',
            storage: createJSONStorage(() => localStorage),
            partialize: (state) => ({
                dailyGoal: state.dailyGoal,
                isEnabled: state.isEnabled,
                todayWords: state.todayWords,
                todayDate: state.todayDate,
                currentStreak: state.currentStreak,
                longestStreak: state.longestStreak,
                lastCompletedDate: state.lastCompletedDate,
                unlockedAchievements: state.unlockedAchievements,
                totalWordsWritten: state.totalWordsWritten,
                bestSessionWords: state.bestSessionWords,
                bestWPM: state.bestWPM,
            }),
            onRehydrateStorage: () => {
                return (state) => {
                    // Check for daily reset on app load
                    if (state) {
                        state.checkAndResetDaily()
                        // Bootstrap totalWordsWritten for existing users
                        if (state.totalWordsWritten === 0 && state.todayWords > 0) {
                            state.addTotalWords(state.todayWords)
                        }
                    }
                }
            }
        }
    )
)
