import { useEffect, useState, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Loader2, Pencil } from 'lucide-react'
import './SaveStatus.css'

export type SaveState = 'idle' | 'writing' | 'saving' | 'saved'

interface SaveStatusProps {
    status: SaveState
}

export function SaveStatus({ status }: SaveStatusProps) {
    const { t } = useTranslation()
    const [visible, setVisible] = useState(false)
    const [displayStatus, setDisplayStatus] = useState<SaveState>(status)
    const timeoutRef = useRef<NodeJS.Timeout | null>(null)

    useEffect(() => {
        // Clear any existing timeout
        if (timeoutRef.current) {
            clearTimeout(timeoutRef.current)
        }

        if (status === 'idle') {
            setVisible(false)
        } else {
            setVisible(true)
            setDisplayStatus(status)
            // Auto-hide after saved
            if (status === 'saved') {
                timeoutRef.current = setTimeout(() => {
                    setVisible(false)
                }, 2000)
            }
        }

        return () => {
            if (timeoutRef.current) {
                clearTimeout(timeoutRef.current)
            }
        }
    }, [status])

    // Always render the container to prevent layout shift (menu "dancing")
    // Just use CSS visibility to hide/show content
    return (
        <div className={`save-status save-status--${displayStatus} ${visible ? '' : 'save-status--hidden'}`}>
            {displayStatus === 'writing' && (
                <>
                    <Pencil size={12} className="save-status-icon" />
                    <span>{t('saveStatus.editing')}</span>
                </>
            )}
            {displayStatus === 'saving' && (
                <>
                    <Loader2 size={12} className="save-status-icon spin" />
                    <span>{t('saveStatus.saving')}</span>
                </>
            )}
            {displayStatus === 'saved' && (
                <span className="save-status-saved" title={t('saveStatus.savedHint')}>
                    <Check size={12} className="save-status-icon" />
                    <span>{t('saveStatus.savedLocally')}</span>
                </span>
            )}
        </div>
    )
}
