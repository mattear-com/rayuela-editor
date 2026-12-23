import { useState, useRef, useCallback, useEffect } from 'react'
import { showToast } from '../components/ui/Toast'

/**
 * Maps the app's spellcheck language codes to Web Speech API BCP-47 language tags.
 */
export const LANG_MAP: Record<string, string> = {
    es: 'es-ES',
    en: 'en-US',
    pt: 'pt-BR',
    it: 'it-IT',
}

export const LANG_FLAGS: Record<string, string> = {
    es: '🇪🇸',
    en: '🇺🇸',
    pt: '🇧🇷',
    it: '🇮🇹',
}

interface UseAudioRecorderReturn {
    isRecording: boolean
    isPaused: boolean
    elapsedSeconds: number
    transcript: string
    interimText: string
    recLanguage: string
    setRecLanguage: (lang: string) => void
    start: () => Promise<void>
    stop: () => Promise<Blob | null>
    pause: () => void
    resume: () => void
    transcriptRef: React.MutableRefObject<string>
    elapsedRef: React.MutableRefObject<number>
}

export function useAudioRecorder(language: string = 'es'): UseAudioRecorderReturn {
    const [isRecording, setIsRecording] = useState(false)
    const [isPaused, setIsPaused] = useState(false)
    const [elapsedSeconds, setElapsedSeconds] = useState(0)
    const [transcript, setTranscript] = useState('')
    const [interimText, setInterimText] = useState('')
    const [recLanguage, setRecLanguageState] = useState(language)
    const mediaRecorderRef = useRef<MediaRecorder | null>(null)
    const chunksRef = useRef<Blob[]>([])
    const timerRef = useRef<number | null>(null)
    const recognitionRef = useRef<any>(null)
    const transcriptRef = useRef('')
    const interimRef = useRef('')
    const elapsedRef = useRef(0)
    const langRef = useRef(language)

    const startTimer = useCallback(() => {
        if (timerRef.current) return
        timerRef.current = window.setInterval(() => {
            setElapsedSeconds(prev => {
                elapsedRef.current = prev + 1
                return prev + 1
            })
        }, 1000)
    }, [])

    const stopTimer = useCallback(() => {
        if (timerRef.current) {
            clearInterval(timerRef.current)
            timerRef.current = null
        }
    }, [])

    const startRecognition = useCallback(() => {
        const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        if (!SpeechRecognition) return // Not supported

        // Detect Safari (has issues with continuous mode)
        const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent)

        const recognition = new SpeechRecognition()
        recognition.continuous = !isSafari // Safari doesn't support continuous well
        recognition.interimResults = true
        recognition.lang = LANG_MAP[langRef.current] || langRef.current
        recognition.maxAlternatives = 1

        recognition.onresult = (event: any) => {
            let interim = ''
            let finalText = ''
            for (let i = event.resultIndex; i < event.results.length; i++) {
                const result = event.results[i]
                if (result.isFinal) {
                    finalText += result[0].transcript + ' '
                } else {
                    interim += result[0].transcript
                }
            }
            if (finalText) {
                transcriptRef.current += finalText
                setTranscript(transcriptRef.current)
            }
            setInterimText(interim)
            interimRef.current = interim
        }

        recognition.onerror = (event: any) => {
            if (event.error !== 'no-speech' && event.error !== 'aborted') {
                console.warn('[AudioRecorder] Recognition error:', event.error)
            }
        }

        // Auto-restart on end (speech recognition stops after silence or on Safari after each utterance)
        recognition.onend = () => {
            if (recognitionRef.current === recognition && mediaRecorderRef.current?.state === 'recording') {
                // Small delay to avoid rapid-fire restarts on mobile browsers
                setTimeout(() => {
                    if (recognitionRef.current === recognition && mediaRecorderRef.current?.state === 'recording') {
                        try {
                            recognition.start()
                        } catch {
                            // Already started or stopped
                        }
                    }
                }, 300)
            }
        }

        recognitionRef.current = recognition
        try {
            recognition.start()
        } catch {
            // Ignore if already started
        }
    }, [language])

    const stopRecognition = useCallback(() => {
        if (recognitionRef.current) {
            const ref = recognitionRef.current
            recognitionRef.current = null // Clear ref FIRST to prevent auto-restart
            try {
                ref.stop()
            } catch {
                // Already stopped
            }
        }
        // Capture any remaining interim text as final transcript
        const pending = interimRef.current.trim()
        if (pending) {
            transcriptRef.current += pending + ' '
            setTranscript(transcriptRef.current)
        }
        interimRef.current = ''
        setInterimText('')
    }, [])

    const streamRef = useRef<MediaStream | null>(null)

    const start = useCallback(async () => {
        try {
            console.log('[AudioRec] Requesting mic access...')
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
            console.log('[AudioRec] Mic access granted, tracks:', stream.getAudioTracks().length)
            streamRef.current = stream
            chunksRef.current = []
            setElapsedSeconds(0)
            elapsedRef.current = 0
            setTranscript('')
            setInterimText('')
            transcriptRef.current = ''
            interimRef.current = ''

            // Detect best supported MIME type
            const mimeTypes = [
                'audio/webm;codecs=opus',
                'audio/webm',
                'audio/mp4',
                'audio/aac',
                'audio/ogg;codecs=opus',
            ]
            const supported = mimeTypes.filter(mt => MediaRecorder.isTypeSupported(mt))
            console.log('[AudioRec] Supported MIME types:', supported)
            const mimeType = supported[0]

            // If no mime type found, let the browser choose (Safari fallback)
            const recorderOptions: MediaRecorderOptions = mimeType ? { mimeType } : {}
            console.log('[AudioRec] Creating MediaRecorder with options:', JSON.stringify(recorderOptions))
            const recorder = new MediaRecorder(stream, recorderOptions)
            console.log('[AudioRec] MediaRecorder created, actual mimeType:', recorder.mimeType, 'state:', recorder.state)

            recorder.addEventListener('dataavailable', (e) => {
                console.log('[AudioRec] dataavailable: size=', e.data.size, 'totalChunks=', chunksRef.current.length + 1)
                if (e.data.size > 0) {
                    chunksRef.current.push(e.data)
                }
            })

            recorder.addEventListener('error', (e) => {
                console.error('[AudioRec] MediaRecorder error:', e)
                showToast('⚠️ Recording error. Please try again.', 'error')
            })

            mediaRecorderRef.current = recorder
            recorder.start(1000) // collect data every 1s
            console.log('[AudioRec] Recording started, state:', recorder.state)
            setIsRecording(true)
            setIsPaused(false)
            startTimer()

            // Start speech recognition in parallel
            startRecognition()
        } catch (err) {
            console.error('[AudioRec] Failed to start:', err)
            showToast('🎙️ Could not start recording. Check microphone permissions.', 'error')
        }
    }, [startTimer, startRecognition])

    const stop = useCallback((): Promise<Blob | null> => {
        return new Promise((resolve) => {
            console.log('[AudioRec] stop() called')
            stopRecognition()

            const recorder = mediaRecorderRef.current
            console.log('[AudioRec] recorder exists:', !!recorder, 'state:', recorder?.state)
            if (!recorder || recorder.state === 'inactive') {
                console.warn('[AudioRec] No active recorder, resolving null')
                resolve(null)
                return
            }

            let resolved = false
            const finalizeBlob = (source: string) => {
                if (resolved) {
                    console.log('[AudioRec] finalizeBlob already called, skipping (source:', source, ')')
                    return
                }
                resolved = true
                console.log('[AudioRec] finalizeBlob from:', source, 'chunks:', chunksRef.current.length)

                // Stop all mic tracks
                streamRef.current?.getTracks().forEach(t => t.stop())
                streamRef.current = null
                mediaRecorderRef.current = null

                const mime = recorder.mimeType || 'audio/mp4'
                const blob = new Blob(chunksRef.current, { type: mime })
                console.log('[AudioRec] Blob created: size=', blob.size, 'type=', blob.type)
                resolve(blob)
            }

            // Timeout fallback: if 'stop' event never fires (Safari edge case)
            const timeout = setTimeout(() => {
                console.warn('[AudioRec] Timeout! stop event did not fire in 2s')
                finalizeBlob('timeout')
            }, 2000)

            // Listen for the stop event
            recorder.addEventListener('stop', () => {
                console.log('[AudioRec] stop event fired')
                clearTimeout(timeout)
                finalizeBlob('stop-event')
            }, { once: true })

            console.log('[AudioRec] Calling recorder.stop()...')
            recorder.stop()
            console.log('[AudioRec] recorder.stop() returned, state:', recorder.state)
            setIsRecording(false)
            setIsPaused(false)
            stopTimer()
        })
    }, [stopTimer, stopRecognition])

    const pause = useCallback(() => {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
            mediaRecorderRef.current.pause()
            setIsPaused(true)
            stopTimer()
            // Pause recognition too
            stopRecognition()
        }
    }, [stopTimer, stopRecognition])

    const resume = useCallback(() => {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'paused') {
            mediaRecorderRef.current.resume()
            setIsPaused(false)
            startTimer()
            // Resume recognition
            startRecognition()
        }
    }, [startTimer, startRecognition])

    // Cleanup on unmount
    useEffect(() => {
        return () => {
            if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
                mediaRecorderRef.current.stop()
            }
            streamRef.current?.getTracks().forEach(t => t.stop())
            streamRef.current = null
            stopTimer()
            stopRecognition()
        }
    }, [stopTimer, stopRecognition])

    // Change language mid-recording (restarts recognition with new lang)
    const setRecLanguage = useCallback((lang: string) => {
        langRef.current = lang
        setRecLanguageState(lang)
        // If actively recording, restart recognition with new language
        if (recognitionRef.current && mediaRecorderRef.current?.state === 'recording') {
            stopRecognition()
            // Small delay then restart with new lang
            setTimeout(() => {
                if (mediaRecorderRef.current?.state === 'recording') {
                    startRecognition()
                }
            }, 200)
        }
    }, [stopRecognition, startRecognition])

    return { isRecording, isPaused, elapsedSeconds, transcript, interimText, recLanguage, setRecLanguage, start, stop, pause, resume, transcriptRef, elapsedRef }
}
