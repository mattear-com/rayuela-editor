import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { Mic, MicOff } from 'lucide-react'
import { useDictation } from '../../hooks/useDictation'
import { LANG_FLAGS, LANG_MAP } from '../../hooks/useAudioRecorder'
import type { Editor } from '@tiptap/core'
import { trackDictation } from '../../services/telemetry'

interface DictationButtonProps {
    editor: Editor | null
    language: string
}

export function DictationButton({ editor, language }: DictationButtonProps) {
    const { t } = useTranslation()
    const [interimText, setInterimText] = useState('')

    const handleResult = useCallback((text: string) => {
        if (!editor) return
        // Insert the dictated text at cursor with a trailing space
        editor.chain().focus().insertContent(text + ' ').run()
        setInterimText('')
    }, [editor])

    const handleInterim = useCallback((text: string) => {
        setInterimText(text)
    }, [])

    const handleError = useCallback((error: string) => {
        console.warn('[Dictation] Error:', error)
        setInterimText('')
    }, [])

    const { isListening, isSupported, toggle, dictLanguage, setDictLanguage } = useDictation({
        language,
        onResult: handleResult,
        onInterim: handleInterim,
        onError: handleError,
    })

    if (!isSupported) return null

    const langKeys = Object.keys(LANG_FLAGS)

    return (
        <>
            <button
                className={`dictation-btn ${isListening ? 'dictation-active' : ''}`}
                onClick={() => { if (!isListening) trackDictation(); toggle() }}
                title={isListening ? t('dictation.stopDictation') : t('dictation.startDictation')}
            >
                {isListening ? <MicOff size={18} /> : <Mic size={18} />}
            </button>

            {/* Floating footer — portaled to body for Safari compatibility */}
            {isListening && createPortal(
                <div className="dictation-footer">
                    <div className="dictation-footer-inner">
                        <span className="dictation-dot" />
                        <span className="dictation-label">
                            {interimText || 'Listening...'}
                        </span>

                        {/* Language flags */}
                        <div className="audio-rec-lang-selector">
                            {langKeys.map(lang => (
                                <button
                                    key={lang}
                                    className={`audio-rec-lang-btn ${dictLanguage === lang ? 'audio-rec-lang-active' : ''}`}
                                    onClick={() => setDictLanguage(lang)}
                                    title={LANG_MAP[lang]}
                                >
                                    {LANG_FLAGS[lang]}
                                </button>
                            ))}
                        </div>

                        <button className="dictation-stop" onClick={toggle}>
                            ■ Stop
                        </button>
                    </div>
                </div>,
                document.body
            )}
        </>
    )
}
