import { useState, useRef, useCallback, useEffect } from 'react'
import { LANG_MAP } from './useAudioRecorder'

interface UseDictationOptions {
    language: string
    onResult: (text: string) => void
    onInterim?: (text: string) => void
    onError?: (error: string) => void
}

export function useDictation({ language, onResult, onInterim, onError }: UseDictationOptions) {
    const [isListening, setIsListening] = useState(false)
    const [dictLanguage, setDictLanguageState] = useState(language)
    const recognitionRef = useRef<any>(null)
    const isStoppingRef = useRef(false)
    const langRef = useRef(language)

    // Check browser support
    const isSupported = typeof window !== 'undefined' &&
        !!(window as any).SpeechRecognition || !!(window as any).webkitSpeechRecognition

    const stop = useCallback(() => {
        isStoppingRef.current = true
        if (recognitionRef.current) {
            recognitionRef.current.stop()
            recognitionRef.current = null
        }
        setIsListening(false)
    }, [])

    const start = useCallback(() => {
        if (!isSupported) {
            onError?.('Speech recognition not supported in this browser')
            return
        }

        // Stop any existing recognition
        if (recognitionRef.current) {
            recognitionRef.current.stop()
        }

        const SpeechRecognitionCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        if (!SpeechRecognitionCtor) return

        const recognition = new SpeechRecognitionCtor()
        recognition.continuous = true
        recognition.interimResults = true
        recognition.lang = LANG_MAP[langRef.current] || 'es-ES'

        recognition.onresult = (event: any) => {
            let interimTranscript = ''
            let finalTranscript = ''

            for (let i = event.resultIndex; i < event.results.length; i++) {
                const result = event.results[i]
                if (result.isFinal) {
                    finalTranscript += result[0].transcript
                } else {
                    interimTranscript += result[0].transcript
                }
            }

            if (finalTranscript) {
                onResult(finalTranscript)
            }
            if (interimTranscript && onInterim) {
                onInterim(interimTranscript)
            }
        }

        recognition.onerror = (event: any) => {
            // 'no-speech' and 'aborted' are not real errors
            if (event.error !== 'no-speech' && event.error !== 'aborted') {
                onError?.(event.error)
                stop()
            }
        }

        recognition.onend = () => {
            // Auto-restart if still listening (browser can stop after silence)
            if (!isStoppingRef.current && recognitionRef.current === recognition) {
                try {
                    recognition.start()
                } catch {
                    // Ignore — may fail if already started
                }
            }
        }

        isStoppingRef.current = false
        recognitionRef.current = recognition

        try {
            recognition.start()
            setIsListening(true)
        } catch {
            onError?.('Failed to start dictation')
        }
    }, [isSupported, onResult, onInterim, onError, stop])

    const toggle = useCallback(() => {
        if (isListening) {
            stop()
        } else {
            start()
        }
    }, [isListening, start, stop])

    // Change language mid-dictation (restarts recognition with new lang)
    const setDictLanguage = useCallback((lang: string) => {
        langRef.current = lang
        setDictLanguageState(lang)
        // If actively listening, restart recognition with new language
        if (recognitionRef.current && !isStoppingRef.current) {
            stop()
            setTimeout(() => {
                start()
            }, 200)
        }
    }, [stop, start])

    // Cleanup on unmount
    useEffect(() => {
        return () => {
            if (recognitionRef.current) {
                isStoppingRef.current = true
                recognitionRef.current.stop()
                recognitionRef.current = null
            }
        }
    }, [])

    return { isListening, isSupported, start, stop, toggle, dictLanguage, setDictLanguage }
}
