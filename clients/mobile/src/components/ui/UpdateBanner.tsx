/**
 * PWA Update Banner — shows when a new version of the app is available.
 * Appears at the top of the screen with a smooth slide-in animation.
 */
import { useState, useEffect } from 'react'
import { RefreshCw, X } from 'lucide-react'
import './UpdateBanner.css'

export function UpdateBanner() {
    const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null)
    const [show, setShow] = useState(false)
    const [updating, setUpdating] = useState(false)

    useEffect(() => {
        if (!('serviceWorker' in navigator)) return

        const registerSW = async () => {
            try {
                const registration = await navigator.serviceWorker.register('/sw.js')

                // If there's already a waiting worker, show the banner immediately
                if (registration.waiting) {
                    setWaitingWorker(registration.waiting)
                    setShow(true)
                }

                // Listen for new service worker installations
                registration.addEventListener('updatefound', () => {
                    const newWorker = registration.installing
                    if (!newWorker) return

                    newWorker.addEventListener('statechange', () => {
                        // When new SW is installed and waiting, show the banner
                        if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                            setWaitingWorker(newWorker)
                            setShow(true)
                        }
                    })
                })

                // Periodically check for updates (every 60 minutes)
                setInterval(() => {
                    registration.update()
                }, 60 * 60 * 1000)
            } catch (error) {
                console.warn('[PWA] Service worker registration failed:', error)
            }
        }

        registerSW()

        // When a new SW takes control, reload the page
        let refreshing = false
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (!refreshing) {
                refreshing = true
                window.location.reload()
            }
        })
    }, [])

    const handleUpdate = () => {
        if (waitingWorker) {
            setUpdating(true)
            waitingWorker.postMessage({ type: 'SKIP_WAITING' })
        }
    }

    const handleDismiss = () => {
        setShow(false)
    }

    if (!show) return null

    return (
        <div className="update-banner" role="alert">
            <div className="update-banner-content">
                <RefreshCw size={16} className={`update-banner-icon ${updating ? 'spinning' : ''}`} />
                <span className="update-banner-text">
                    {updating ? 'Updating…' : 'A new version of Rayuela is available!'}
                </span>
                {!updating && (
                    <button className="update-banner-btn" onClick={handleUpdate}>
                        Update Now
                    </button>
                )}
                {!updating && (
                    <button className="update-banner-dismiss" onClick={handleDismiss} aria-label="Dismiss">
                        <X size={14} />
                    </button>
                )}
            </div>
        </div>
    )
}

export default UpdateBanner
