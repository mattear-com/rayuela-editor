import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Play, Pause, X, FlipHorizontal, RotateCcw, Focus, PictureInPicture2, AlertCircle } from 'lucide-react'
import DOMPurify from 'dompurify'

// Document HTML can come from imported files (.ray / Scrivener) — sanitize before
// injecting it raw so things like <img onerror=…> can't run script in the app.
const SAFE_URI = /^(?:(?:https?|mailto|tel|blob|rayuela-img):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i
const safeHtml = (html: string) => DOMPurify.sanitize(html, { ALLOWED_URI_REGEXP: SAFE_URI })

// Type declaration for Document Picture-in-Picture API (experimental)
declare global {
    interface Window {
        documentPictureInPicture?: {
            requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>
        }
    }
}

interface TeleprompterViewProps {
    content: string
    onClose: () => void
}

export function TeleprompterView({ content, onClose }: TeleprompterViewProps) {
    const { t } = useTranslation()
    const [isPlaying, setIsPlaying] = useState(false)
    const [speed, setSpeed] = useState(3) // 1-10 for finer control
    const [fontSize, setFontSize] = useState(32)
    const [isMirrored, setIsMirrored] = useState(false)
    const [spotlightOn, setSpotlightOn] = useState(true) // Spotlight effect on by default
    const [pipError, setPipError] = useState<string | null>(null)
    const [isPipOpen, setIsPipOpen] = useState(false)

    const containerRef = useRef<HTMLDivElement>(null)
    const scrollIntervalRef = useRef<number | null>(null)
    const pipWindowRef = useRef<Window | null>(null)
    // Fractional scroll position: scrollTop reads back as an integer in some
    // engines (WebKit), so `scrollTop += 0.45` would never advance at low speeds.
    const scrollPosRef = useRef(0)
    const safeContent = useMemo(() => safeHtml(content), [content])

    // Reset to top
    const resetScroll = useCallback(() => {
        if (containerRef.current) {
            containerRef.current.scrollTop = 0
            setIsPlaying(false)
        }
    }, [])

    // Open Picture-in-Picture window
    const openPiP = useCallback(async () => {
        // Check if Document PiP API is supported
        if (!('documentPictureInPicture' in window)) {
            setPipError('Tu navegador no soporta Picture-in-Picture. Usa Chrome o Edge para esta función.')
            setTimeout(() => setPipError(null), 5000)
            return
        }

        try {
            const pipWindow = await window.documentPictureInPicture!.requestWindow({
                width: 400,
                height: 300
            })

            pipWindowRef.current = pipWindow
            setIsPipOpen(true)

            // Copy styles to PiP window
            const styleSheets = Array.from(document.styleSheets)
            styleSheets.forEach(sheet => {
                try {
                    if (sheet.cssRules) {
                        const css = Array.from(sheet.cssRules).map(rule => rule.cssText).join('\n')
                        const style = pipWindow.document.createElement('style')
                        style.textContent = css
                        pipWindow.document.head.appendChild(style)
                    }
                } catch {
                    // CORS error on external stylesheets - ignore
                }
            })

            // Add base styles for PiP window
            const pipStyles = pipWindow.document.createElement('style')
            pipStyles.textContent = `
                body {
                    margin: 0;
                    padding: 0;
                    background: #000;
                    color: #fff;
                    font-family: system-ui, -apple-system, sans-serif;
                    overflow: hidden;
                }
                .pip-teleprompter {
                    height: 100vh;
                    overflow-y: auto;
                    padding: 16px;
                    font-size: 18px;
                    font-weight: 600;
                    text-align: center;
                    scrollbar-width: none;
                }
                .pip-teleprompter::-webkit-scrollbar {
                    display: none;
                }
                .pip-teleprompter.mirrored {
                    transform: scaleX(-1);
                }
                .pip-status {
                    position: fixed;
                    bottom: 8px;
                    left: 50%;
                    transform: translateX(-50%);
                    background: rgba(139, 92, 246, 0.9);
                    color: #fff;
                    padding: 4px 12px;
                    border-radius: 12px;
                    font-size: 11px;
                    font-weight: 600;
                    opacity: 0;
                    transition: opacity 0.2s;
                }
                .pip-status.show {
                    opacity: 1;
                }
            `
            pipWindow.document.head.appendChild(pipStyles)

            // Create teleprompter content in PiP window
            const pipContainer = pipWindow.document.createElement('div')
            pipContainer.className = 'pip-teleprompter'
            pipContainer.innerHTML = `
                <div style="height: 30vh;"></div>
                ${safeHtml(content)}
                <div style="height: 30vh;"></div>
            `
            pipWindow.document.body.appendChild(pipContainer)

            // Status indicator
            const statusEl = pipWindow.document.createElement('div')
            statusEl.className = 'pip-status'
            pipWindow.document.body.appendChild(statusEl)

            const showStatus = (msg: string) => {
                statusEl.textContent = msg
                statusEl.classList.add('show')
                setTimeout(() => statusEl.classList.remove('show'), 1000)
            }

            // PiP internal state
            let pipIsPlaying = isPlaying
            let pipSpeed = speed
            let pipScrollInterval: ReturnType<typeof setInterval> | null = null
            let pipScrollPos = 0

            const startScroll = () => {
                stopScroll() // Clear any existing first
                pipScrollPos = pipContainer.scrollTop
                pipScrollInterval = setInterval(() => {
                    // Keep a fractional accumulator (scrollTop may read back rounded);
                    // resync if the user scrolled manually
                    if (Math.abs(pipContainer.scrollTop - pipScrollPos) > 1) pipScrollPos = pipContainer.scrollTop
                    pipScrollPos += pipSpeed * 0.15 // Slower base speed
                    pipContainer.scrollTop = pipScrollPos
                }, 16)
            }

            const stopScroll = () => {
                if (pipScrollInterval !== null) {
                    clearInterval(pipScrollInterval)
                    pipScrollInterval = null
                }
            }

            // Start if playing
            if (pipIsPlaying) startScroll()

            // Keyboard shortcuts in PiP window
            pipWindow.document.addEventListener('keydown', (e: KeyboardEvent) => {
                switch (e.key) {
                    case ' ':
                        e.preventDefault()
                        pipIsPlaying = !pipIsPlaying
                        if (pipIsPlaying) {
                            startScroll()
                            showStatus('▶ Play')
                        } else {
                            stopScroll()
                            showStatus('⏸ Pause')
                        }
                        break
                    case 'ArrowUp':
                    case '+':
                        e.preventDefault()
                        pipSpeed = Math.min(pipSpeed + 1, 10)
                        showStatus(`Speed: ${pipSpeed}`)
                        break
                    case 'ArrowDown':
                    case '-':
                        e.preventDefault()
                        pipSpeed = Math.max(pipSpeed - 1, 1)
                        showStatus(`Speed: ${pipSpeed}`)
                        break
                    case 'm':
                    case 'M':
                        pipContainer.classList.toggle('mirrored')
                        showStatus(pipContainer.classList.contains('mirrored') ? '↔ Mirrored' : '↔ Normal')
                        break
                    case 'r':
                    case 'R':
                        pipContainer.scrollTop = 0
                        pipIsPlaying = false
                        stopScroll()
                        showStatus('⟲ Reset')
                        break
                }
            })

            // Handle PiP window close
            pipWindow.addEventListener('pagehide', () => {
                stopScroll()
                setIsPipOpen(false)
                pipWindowRef.current = null
            })

        } catch (err) {
            console.error('PiP error:', err)
            setPipError('Error al abrir Picture-in-Picture. Intenta de nuevo.')
            setTimeout(() => setPipError(null), 3000)
        }
    }, [content, isPlaying, speed])

    // Keyboard shortcuts
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            // Don't hijack app/system shortcuts (Cmd+S save, Cmd+R, Ctrl+Shift+M, …)
            if (e.metaKey || e.ctrlKey || e.altKey) return
            switch (e.key) {
                case ' ':
                    e.preventDefault()
                    setIsPlaying(prev => !prev)
                    break
                case 'ArrowUp':
                case '+':
                    e.preventDefault()
                    setSpeed(s => Math.min(s + 1, 10))
                    break
                case 'ArrowDown':
                case '-':
                    e.preventDefault()
                    setSpeed(s => Math.max(s - 1, 1))
                    break
                case 'Escape':
                    onClose()
                    break
                case 'm':
                case 'M':
                    setIsMirrored(prev => !prev)
                    break
                case 's':
                case 'S':
                    setSpotlightOn(prev => !prev)
                    break
                case 'r':
                case 'R':
                    resetScroll()
                    break
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [onClose, resetScroll])

    // Auto-scroll logic
    useEffect(() => {
        if (isPlaying) {
            if (containerRef.current) scrollPosRef.current = containerRef.current.scrollTop
            scrollIntervalRef.current = window.setInterval(() => {
                if (containerRef.current) {
                    const scrollAmount = speed * 0.15 // Slower base speed
                    // Resync if the user scrolled manually, then advance the fractional position
                    if (Math.abs(containerRef.current.scrollTop - scrollPosRef.current) > 1) {
                        scrollPosRef.current = containerRef.current.scrollTop
                    }
                    scrollPosRef.current += scrollAmount
                    containerRef.current.scrollTop = scrollPosRef.current

                    // Stop at bottom
                    if (containerRef.current.scrollTop + containerRef.current.clientHeight >=
                        containerRef.current.scrollHeight - 50) {
                        setIsPlaying(false)
                    }
                }
            }, 16)
        } else {
            if (scrollIntervalRef.current) {
                clearInterval(scrollIntervalRef.current)
            }
        }

        return () => {
            if (scrollIntervalRef.current) {
                clearInterval(scrollIntervalRef.current)
            }
        }
    }, [isPlaying, speed])

    // Close the Picture-in-Picture window when the teleprompter unmounts
    useEffect(() => {
        return () => {
            pipWindowRef.current?.close()
            pipWindowRef.current = null
        }
    }, [])

    // Toggle play on tap (content area only)
    const handleContentTap = () => {
        setIsPlaying(prev => !prev)
    }

    return (
        <div className="teleprompter-mobile">
            {/* ALWAYS VISIBLE Exit button - emergency escape */}
            <button
                className="teleprompter-exit-always"
                onClick={onClose}
                title={t('teleprompterView.exit')}
            >
                <X size={24} />
            </button>

            <div
                ref={containerRef}
                className={`teleprompter-content ${spotlightOn ? 'spotlight-on' : ''}`}
                style={{
                    fontSize: `${fontSize}px`,
                    transform: isMirrored ? 'scaleX(-1)' : 'none'
                }}
                onClick={handleContentTap}
            >
                <div style={{ height: '40vh' }} />
                <div
                    dangerouslySetInnerHTML={{ __html: safeContent }}
                    style={{ maxWidth: '90%', margin: '0 auto' }}
                />
                <div style={{ height: '40vh' }} />
            </div>

            {/* Reading marker */}
            <div className="reading-marker">
                <div className="marker-line" />
            </div>

            {/* Controls - Always visible */}
            <div className="teleprompter-controls-mobile visible">
                <div className="tel-controls-top-row">
                    <button
                        onClick={resetScroll}
                        className="tel-btn-secondary"
                        title={t('teleprompterView.reset')}
                    >
                        <RotateCcw size={20} />
                    </button>
                    <button
                        onClick={() => setSpotlightOn(!spotlightOn)}
                        className={`tel-btn-secondary ${spotlightOn ? 'active' : ''}`}
                        title={t('teleprompterView.spotlight')}
                    >
                        <Focus size={20} />
                    </button>
                    <button
                        onClick={() => setIsPlaying(!isPlaying)}
                        className="tel-btn-play"
                        title={t('teleprompterView.playPause')}
                    >
                        {isPlaying ? <Pause size={28} /> : <Play size={28} />}
                    </button>
                    <button
                        onClick={() => setIsMirrored(!isMirrored)}
                        className={`tel-btn-secondary ${isMirrored ? 'active' : ''}`}
                        title={t('teleprompterView.mirror')}
                    >
                        <FlipHorizontal size={20} />
                    </button>
                    <button
                        onClick={openPiP}
                        className={`tel-btn-secondary ${isPipOpen ? 'active' : ''}`}
                        title={t('teleprompterView.pip')}
                    >
                        <PictureInPicture2 size={20} />
                    </button>
                </div>

                {/* PiP Error Message */}
                {pipError && (
                    <div className="tel-pip-error">
                        <AlertCircle size={16} />
                        <span>{pipError}</span>
                    </div>
                )}

                <div className="tel-controls-row">
                    <span className="tel-label">{t('teleprompterView.speed')}</span>
                    <button
                        className="tel-btn-adjust"
                        onClick={() => setSpeed(s => Math.max(s - 1, 1))}
                        title={t('teleprompterView.slower')}
                    >
                        −
                    </button>
                    <input
                        type="range"
                        min="1"
                        max="10"
                        value={speed}
                        onChange={(e) => setSpeed(Number(e.target.value))}
                        className="tel-slider"
                    />
                    <button
                        className="tel-btn-adjust"
                        onClick={() => setSpeed(s => Math.min(s + 1, 10))}
                        title={t('teleprompterView.faster')}
                    >
                        +
                    </button>
                    <span className="tel-value">{speed}</span>
                </div>

                <div className="tel-controls-row">
                    <span className="tel-label">{t('teleprompterView.size')}</span>
                    <button
                        className="tel-btn-adjust"
                        onClick={() => setFontSize(s => Math.max(s - 4, 20))}
                    >
                        −
                    </button>
                    <input
                        type="range"
                        min="20"
                        max="72"
                        value={fontSize}
                        onChange={(e) => setFontSize(Number(e.target.value))}
                        className="tel-slider"
                    />
                    <button
                        className="tel-btn-adjust"
                        onClick={() => setFontSize(s => Math.min(s + 4, 72))}
                    >
                        +
                    </button>
                    <span className="tel-value">{fontSize}px</span>
                </div>

                <button onClick={onClose} className="tel-btn-close" title={t('teleprompterView.exitEsc')}>
                    <X size={20} />
                    Exit
                </button>
            </div>
        </div>
    )
}
