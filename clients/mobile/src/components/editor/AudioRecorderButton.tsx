import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { Circle, Square, Pause, Play } from 'lucide-react'
import { useAudioRecorder, LANG_FLAGS, LANG_MAP } from '../../hooks/useAudioRecorder'
import { saveAudioBlob } from '../../stores/audioStore'
import type { AudioFile } from '../../stores/editor'

interface AudioRecorderButtonProps {
    documentId: string | null
    documentTitle?: string
    language?: string
}

function formatTime(seconds: number): string {
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    return `${m}:${s.toString().padStart(2, '0')}`
}

export function AudioRecorderButton({ documentId, documentTitle, language = 'es' }: AudioRecorderButtonProps) {
    const { t } = useTranslation()
    const { isRecording, isPaused, elapsedSeconds, transcript, interimText, recLanguage, setRecLanguage, start, stop, pause, resume, transcriptRef, elapsedRef } = useAudioRecorder(language)

    const handleToggle = useCallback(async () => {
        if (isRecording) {
            console.log('[AudioBtn] Stop pressed, calling stop()...')
            const blob = await stop()
            console.log('[AudioBtn] stop() returned, blob:', blob?.size, 'documentId:', documentId)
            if (blob && blob.size > 0 && documentId) {
                const id = crypto.randomUUID()
                const timestamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
                const name = documentTitle
                    ? `${documentTitle} — ${timestamp}`
                    : `Recording ${timestamp}`

                // Save blob to dedicated IDB store (not in document JSON)
                console.log('[AudioBtn] Saving blob to IDB, id:', id)
                await saveAudioBlob(id, blob)
                console.log('[AudioBtn] Blob saved successfully')

                // Build audio metadata — use refs for current values (stable, no stale closures)
                const finalTranscript = transcriptRef.current.trim()
                const audio: AudioFile = {
                    id,
                    name,
                    mimeType: blob.type,
                    duration: elapsedRef.current,
                    transcript: finalTranscript || undefined,
                    createdAt: new Date().toISOString(),
                }
                console.log('[AudioBtn] Audio metadata:', JSON.stringify(audio))

                // Notify binder to create transcript doc + associate audio with it
                console.log('[AudioBtn] Dispatching audio-recorded event')
                window.dispatchEvent(new CustomEvent('audio-recorded', {
                    detail: { documentId, audio }
                }))
                console.log('[AudioBtn] Event dispatched successfully')
            } else {
                console.warn('[AudioBtn] Skipped: blob=', blob?.size, 'documentId=', documentId)
            }
        } else {
            console.log('[AudioBtn] Start pressed')
            await start()
        }
    }, [isRecording, start, stop, documentId, documentTitle, transcriptRef, elapsedRef])

    const handlePauseResume = useCallback(() => {
        if (isPaused) {
            resume()
        } else {
            pause()
        }
    }, [isPaused, pause, resume])

    const langKeys = Object.keys(LANG_FLAGS)

    return (
        <>
            <button
                className={`audio-rec-btn ${isRecording ? 'audio-rec-active' : ''}`}
                onClick={handleToggle}
                title={isRecording ? t('audioRecorder.stopRecording') : t('audioRecorder.recordAudio')}
                disabled={!documentId}
            >
                {isRecording ? <Square size={16} fill="currentColor" /> : <Circle size={18} />}
            </button>

            {/* Recording footer — portaled to body for Safari compatibility */}
            {isRecording && createPortal(
                <div className="audio-rec-footer">
                    <div className="audio-rec-footer-inner">
                        <span className="audio-rec-dot" />
                        <span className="audio-rec-time">{formatTime(elapsedSeconds)}</span>
                        {isPaused && <span className="audio-rec-paused">PAUSED</span>}

                        {/* Language flags */}
                        <div className="audio-rec-lang-selector">
                            {langKeys.map(lang => (
                                <button
                                    key={lang}
                                    className={`audio-rec-lang-btn ${recLanguage === lang ? 'audio-rec-lang-active' : ''}`}
                                    onClick={() => setRecLanguage(lang)}
                                    title={LANG_MAP[lang]}
                                >
                                    {LANG_FLAGS[lang]}
                                </button>
                            ))}
                        </div>

                        {(interimText || transcript) && (
                            <span className="audio-rec-transcript-preview" title={transcript}>
                                {interimText || transcript.slice(-60)}
                            </span>
                        )}
                        <div className="audio-rec-controls">
                            <button
                                className="audio-rec-ctrl-btn"
                                onClick={handlePauseResume}
                                title={isPaused ? t('audioRecorder.resume') : t('audioRecorder.pause')}
                            >
                                {isPaused ? <Play size={16} /> : <Pause size={16} />}
                            </button>
                            <button
                                className="audio-rec-stop-btn"
                                onClick={handleToggle}
                                title={t('audioRecorder.stopSave')}
                            >
                                ■ Stop
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </>
    )
}
