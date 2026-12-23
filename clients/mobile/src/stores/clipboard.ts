import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface ClipboardItem {
    id: string
    content: string
    timestamp: number
    starred: boolean
    preview: string // First 100 chars
}

interface ClipboardStore {
    items: ClipboardItem[]
    searchQuery: string

    // Actions
    addItem: (content: string) => void
    removeItem: (id: string) => void
    toggleStar: (id: string) => void
    setSearchQuery: (query: string) => void
    clearAll: () => void

    // Getters
    getFilteredItems: () => ClipboardItem[]
}

const MAX_ITEMS = 100

export const useClipboardStore = create<ClipboardStore>()(
    persist(
        (set, get) => ({
            items: [],
            searchQuery: '',

            addItem: (content: string) => {
                const trimmed = content.trim()
                if (!trimmed) return

                // Check if already exists (don't duplicate)
                const existing = get().items.find(item => item.content === trimmed)
                if (existing) {
                    // Move to top
                    set(state => ({
                        items: [
                            { ...existing, timestamp: Date.now() },
                            ...state.items.filter(item => item.id !== existing.id)
                        ]
                    }))
                    return
                }

                const newItem: ClipboardItem = {
                    id: crypto.randomUUID(),
                    content: trimmed,
                    timestamp: Date.now(),
                    starred: false,
                    preview: trimmed.slice(0, 100) + (trimmed.length > 100 ? '...' : '')
                }

                set(state => ({
                    items: [newItem, ...state.items].slice(0, MAX_ITEMS)
                }))
            },

            removeItem: (id: string) => {
                set(state => ({
                    items: state.items.filter(item => item.id !== id)
                }))
            },

            toggleStar: (id: string) => {
                set(state => ({
                    items: state.items.map(item =>
                        item.id === id ? { ...item, starred: !item.starred } : item
                    )
                }))
            },

            setSearchQuery: (query: string) => {
                set({ searchQuery: query })
            },

            clearAll: () => {
                set(state => ({
                    items: state.items.filter(item => item.starred) // Keep starred
                }))
            },

            getFilteredItems: () => {
                const { items, searchQuery } = get()
                const query = searchQuery.toLowerCase()

                let filtered = items
                if (query) {
                    filtered = items.filter(item =>
                        item.content.toLowerCase().includes(query)
                    )
                }

                // Sort: starred first, then by timestamp
                return [...filtered].sort((a, b) => {
                    if (a.starred && !b.starred) return -1
                    if (!a.starred && b.starred) return 1
                    return b.timestamp - a.timestamp
                })
            }
        }),
        {
            name: 'rayuela-clipboard-history',
            version: 1
        }
    )
)

// Helper to format relative time
export function formatRelativeTime(timestamp: number): string {
    const now = Date.now()
    const diff = now - timestamp

    const minutes = Math.floor(diff / 60000)
    const hours = Math.floor(diff / 3600000)
    const days = Math.floor(diff / 86400000)

    if (minutes < 1) return 'just now'
    if (minutes < 60) return `${minutes}m ago`
    if (hours < 24) return `${hours}h ago`
    if (days < 7) return `${days}d ago`

    return new Date(timestamp).toLocaleDateString()
}
