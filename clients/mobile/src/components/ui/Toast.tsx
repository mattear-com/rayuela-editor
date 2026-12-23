import { useEffect, useState } from 'react'
import { CheckCircle, XCircle, AlertCircle, X } from 'lucide-react'
import './Toast.css'

export type ToastType = 'success' | 'error' | 'info'

interface Toast {
    id: string
    message: string
    type: ToastType
}

// Global toast state
let toasts: Toast[] = []
let listeners: ((toasts: Toast[]) => void)[] = []
let toastSeq = 0

function emitChange() {
    listeners.forEach(listener => listener([...toasts]))
}

export function showToast(message: string, type: ToastType = 'info', durationMs: number = 4000) {
    // Date.now() alone collides when several toasts fire in the same millisecond
    // (duplicate React keys + one dismiss removing all of them)
    const id = `${Date.now()}-${++toastSeq}`
    toasts = [...toasts, { id, message, type }]
    emitChange()

    // Auto-dismiss
    setTimeout(() => {
        dismissToast(id)
    }, durationMs)
}

export function dismissToast(id: string) {
    toasts = toasts.filter(t => t.id !== id)
    emitChange()
}

export function ToastContainer() {
    const [currentToasts, setCurrentToasts] = useState<Toast[]>([])

    useEffect(() => {
        listeners.push(setCurrentToasts)
        return () => {
            listeners = listeners.filter(l => l !== setCurrentToasts)
        }
    }, [])

    if (currentToasts.length === 0) return null

    return (
        <div className="toast-container">
            {currentToasts.map(toast => (
                <div key={toast.id} className={`toast toast-${toast.type}`}>
                    <span className="toast-icon">
                        {toast.type === 'success' && <CheckCircle size={18} />}
                        {toast.type === 'error' && <XCircle size={18} />}
                        {toast.type === 'info' && <AlertCircle size={18} />}
                    </span>
                    <span className="toast-message">{toast.message}</span>
                    <button className="toast-close" onClick={() => dismissToast(toast.id)}>
                        <X size={14} />
                    </button>
                </div>
            ))}
        </div>
    )
}
