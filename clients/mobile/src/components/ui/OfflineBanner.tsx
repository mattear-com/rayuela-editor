/**
 * OfflineBanner — Floating warning shown when the app detects no network.
 * Warns users that shared/collaborative data may not sync until reconnected.
 * Visible everywhere, including focus mode, as a fixed overlay.
 */
import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { WifiOff, X } from 'lucide-react'
import './OfflineBanner.css'

export function OfflineBanner() {
    const { t } = useTranslation()
    const [isOffline, setIsOffline] = useState(!navigator.onLine)
    const [dismissed, setDismissed] = useState(false)

    useEffect(() => {
        const handleOffline = () => {
            setIsOffline(true)
            setDismissed(false) // Re-show when going offline again
        }
        const handleOnline = () => {
            setIsOffline(false)
        }

        window.addEventListener('offline', handleOffline)
        window.addEventListener('online', handleOnline)

        return () => {
            window.removeEventListener('offline', handleOffline)
            window.removeEventListener('online', handleOnline)
        }
    }, [])

    if (!isOffline || dismissed) return null

    return (
        <div className="offline-banner" role="alert">
            <div className="offline-banner-content">
                <WifiOff size={16} className="offline-banner-icon" />
                <span>
                    {t('offline.warning', 'You are offline. Shared documents may lose unsaved changes until reconnected.')}
                </span>
                <button
                    className="offline-banner-dismiss"
                    onClick={() => setDismissed(true)}
                    aria-label={t('common.close', 'Close')}
                >
                    <X size={14} />
                </button>
            </div>
        </div>
    )
}

export default OfflineBanner
