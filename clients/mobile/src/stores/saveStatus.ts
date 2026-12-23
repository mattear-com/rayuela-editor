// Save Status Store - lightweight state for autosave indicator
import { create } from 'zustand'

export type SaveState = 'idle' | 'writing' | 'saving' | 'saved'

interface SaveStatusState {
    status: SaveState
    setStatus: (status: SaveState) => void
}

export const useSaveStatusStore = create<SaveStatusState>((set) => ({
    status: 'idle',
    setStatus: (status) => {
        set({ status })
        // Notify App.tsx for first-save onboarding toast
        if (status === 'saved') {
            window.dispatchEvent(new CustomEvent('rayuela-first-save'))
        }
    },
}))
