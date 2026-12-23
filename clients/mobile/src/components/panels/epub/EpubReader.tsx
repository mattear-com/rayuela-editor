/**
 * EpubReader — renders the documents produced by the EPUB compiler the way an
 * e-reader would: one spine item at a time, paginated with CSS columns or as a
 * continuous scroll, inside a device-sized frame.
 *
 * The book's XHTML and stylesheet are shown untouched (only resource URLs are
 * resolved); the reader's own preferences live in a separate <style>, the same
 * way a reading system layers user settings over the publisher's CSS.
 *
 * The iframe is sandboxed without `allow-scripts` and is inert to the pointer:
 * nothing in the book can run, and all interaction (page turns, links) is
 * handled out here by hit-testing the frame's document.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { EpubBuildResult } from '../../../services/epubCompiler'

export type ReaderTheme = 'light' | 'sepia' | 'dark'
export type ReaderDevice = 'phone' | 'ereader' | 'tablet'
export type ReaderFlow = 'paginated' | 'scroll'

export interface ReaderPrefs {
    theme: ReaderTheme
    /** percent, 100 = the reader's default size */
    fontScale: number
    device: ReaderDevice
    flow: ReaderFlow
}

export interface ReaderLocation {
    index: number
    itemId: string
    page: number
    pages: number
    /** 0–1 through the whole book */
    progress: number
}

export interface EpubReaderHandle {
    next: () => void
    prev: () => void
    /** Go to a spine item (by index) and optionally to an element id inside it */
    goTo: (index: number, fragment?: string) => void
}

interface Props {
    build: EpubBuildResult
    prefs: ReaderPrefs
    /** Spine item to open first (falls back to the beginning) */
    initialItemId?: string | null
    onRelocate: (location: ReaderLocation) => void
}

export const DEVICES: Record<ReaderDevice, { width: number; height: number; padX: number; padY: number }> = {
    phone: { width: 390, height: 760, padX: 22, padY: 28 },
    ereader: { width: 560, height: 760, padX: 40, padY: 40 },
    tablet: { width: 768, height: 1024, padX: 64, padY: 56 }
}

const THEMES: Record<ReaderTheme, { bg: string; fg: string; link: string; scheme: string }> = {
    light: { bg: '#ffffff', fg: '#1c1c1c', link: '#1a5fb4', scheme: 'light' },
    sepia: { bg: '#f6eeda', fg: '#4a3b2a', link: '#8a4b12', scheme: 'light' },
    dark: { bg: '#16171a', fg: '#d6d6d6', link: '#8ab4f8', scheme: 'dark' }
}

type Target = { kind: 'start' } | { kind: 'end' } | { kind: 'fraction'; value: number } | { kind: 'fragment'; id: string }

function readerCss(prefs: ReaderPrefs): string {
    const theme = THEMES[prefs.theme]
    const d = DEVICES[prefs.device]
    const base = `
:root { color-scheme: ${theme.scheme}; }
html { font-size: ${prefs.fontScale}%; background: ${theme.bg}; color: ${theme.fg}; font-family: Georgia, "Iowan Old Style", "Times New Roman", serif; -webkit-text-size-adjust: none; }
a { color: ${theme.link}; }
body { margin: 0 !important; box-sizing: border-box; }
`
    if (prefs.flow === 'scroll') {
        return base + `
html { overflow: hidden; }
body { padding: ${d.padY}px ${d.padX}px !important; }
div.cover-page img { max-height: none; }
.page-break { border-top: 1px dashed rgba(128,128,128,0.5); margin: 2em 0; }
`
    }
    return base + `
html { height: 100%; overflow: hidden; }
body { height: 100vh; padding: ${d.padY}px ${d.padX}px !important; column-width: calc(100vw - ${d.padX * 2}px); column-gap: ${d.padX * 2}px; column-fill: auto; overflow: visible; }
body.cover { padding: 0 !important; column-width: 100vw; column-gap: 0; }
div.cover-page { break-after: auto; page-break-after: auto; height: 100vh; display: flex; align-items: center; justify-content: center; }
div.cover-page img { max-height: 100vh; max-width: 100vw; }
img { max-height: calc(100vh - ${d.padY * 2}px - 3em); }
div.image, table, pre { break-inside: avoid; }
.page-break { break-after: column; }
`
}

function resolveHref(base: string, relative: string): string {
    const parts = base.split('/').slice(0, -1)
    for (const part of relative.split('/')) {
        if (part === '..') parts.pop()
        else if (part && part !== '.') parts.push(part)
    }
    return parts.join('/')
}

export const EpubReader = forwardRef<EpubReaderHandle, Props>(function EpubReader({ build, prefs, initialItemId, onRelocate }, ref) {
    const stageRef = useRef<HTMLDivElement>(null)
    const deviceRef = useRef<HTMLDivElement>(null)
    const iframeRef = useRef<HTMLIFrameElement>(null)

    const [index, setIndex] = useState(() => Math.max(0, build.spine.findIndex(s => s.id === initialItemId)))
    const [page, setPage] = useState(0)
    const [pages, setPages] = useState(1)
    const [contentHeight, setContentHeight] = useState(0)
    const [scale, setScale] = useState(1)
    const [ready, setReady] = useState(false)

    const targetRef = useRef<Target>({ kind: 'start' })
    const stateRef = useRef({ index, page, pages, itemId: build.spine[index]?.id || '', fraction: 0 })
    const prefsRef = useRef(prefs)
    prefsRef.current = prefs
    const onRelocateRef = useRef(onRelocate)
    onRelocateRef.current = onRelocate
    const wheelLockRef = useRef(0)
    const scaleRef = useRef(scale)
    scaleRef.current = scale

    const device = DEVICES[prefs.device]
    const item = build.spine[Math.min(index, build.spine.length - 1)]

    // Object URLs for the packaged resources (images)
    // (created in an effect so that creation and revocation are always paired)
    const [resourceUrls, setResourceUrls] = useState<{ build: EpubBuildResult; map: Map<string, string> } | null>(null)
    useEffect(() => {
        const map = new Map<string, string>()
        for (const res of build.resources) {
            map.set(res.href, URL.createObjectURL(new Blob([res.data as BlobPart], { type: res.mediaType })))
        }
        setResourceUrls({ build, map })
        return () => { map.forEach(url => URL.revokeObjectURL(url)) }
    }, [build])

    // A rebuilt book keeps the reader where it was
    const buildRef = useRef(build)
    if (buildRef.current !== build) {
        buildRef.current = build
        const found = build.spine.findIndex(s => s.id === stateRef.current.itemId)
        const nextIndex = found >= 0 ? found : Math.min(stateRef.current.index, build.spine.length - 1)
        targetRef.current = found >= 0 ? { kind: 'fraction', value: stateRef.current.fraction } : { kind: 'start' }
        if (nextIndex !== index) setIndex(nextIndex)
    }

    const srcDoc = useMemo(() => {
        // wait for the resource URLs of this very build
        if (!item || !resourceUrls || resourceUrls.build !== build) return ''
        const styles = `<style>${build.css}</style><style id="epv-reader-style">${readerCss(prefsRef.current)}</style>`
        return item.xhtml
            .replace(/^<\?xml[^>]*\?>\s*/, '')
            .replace(/<link rel="stylesheet"[^>]*\/>/, () => styles)
            .replace(/(<img\b[^>]*?\ssrc=")([^"]+)(")/g, (_m, pre, src, post) => {
                const url = resourceUrls.map.get(resolveHref(item.href, src))
                return pre + (url || '') + post
            })
    }, [build, item, resourceUrls])

    const totalWeight = useMemo(() => build.spine.reduce((sum, s) => sum + s.chars + 400, 0), [build])

    const emit = useCallback((idx: number, pg: number, total: number, fraction: number) => {
        const spineItem = buildRef.current.spine[idx]
        if (!spineItem) return
        let before = 0
        for (let i = 0; i < idx; i++) before += buildRef.current.spine[i].chars + 400
        const isLast = idx === buildRef.current.spine.length - 1
        const within = isLast && pg >= total - 1 && prefsRef.current.flow === 'paginated' ? 1 : fraction
        const progress = Math.min(1, (before + (spineItem.chars + 400) * within) / totalWeight)
        stateRef.current = { index: idx, page: pg, pages: total, itemId: spineItem.id, fraction }
        onRelocateRef.current({ index: idx, itemId: spineItem.id, page: pg, pages: total, progress })
    }, [totalWeight])

    /** Measure the laid-out document and move to the pending target */
    const layout = useCallback(() => {
        const iframe = iframeRef.current
        const doc = iframe?.contentDocument
        if (!iframe || !doc || !doc.body) return
        const p = prefsRef.current
        const d = DEVICES[p.device]
        const style = doc.getElementById('epv-reader-style')
        if (style) style.textContent = readerCss(p)
        const target = targetRef.current
        const scroller = doc.scrollingElement || doc.documentElement

        if (p.flow === 'scroll') {
            iframe.style.height = `${d.height}px`
            const height = Math.max(d.height, doc.documentElement.scrollHeight, doc.body.scrollHeight)
            iframe.style.height = `${height}px`
            scroller.scrollLeft = 0
            setContentHeight(height)
            setPages(1)
            setPage(0)
            const box = deviceRef.current
            if (box) {
                const currentScale = scaleRef.current
                const max = Math.max(0, height * currentScale - box.clientHeight)
                let top = 0
                if (target.kind === 'end') top = max
                else if (target.kind === 'fraction') top = max * target.value
                else if (target.kind === 'fragment') {
                    const el = doc.getElementById(target.id)
                    if (el) top = Math.min(max, Math.max(0, el.getBoundingClientRect().top * currentScale - 16))
                }
                // after React has applied the new height
                requestAnimationFrame(() => { box.scrollTop = top })
                emit(stateRef.current.index, 0, 1, max > 0 ? top / max : 0)
            }
        } else {
            iframe.style.height = `${d.height}px`
            scroller.scrollLeft = 0
            const total = Math.max(1, Math.ceil((scroller.scrollWidth - 2) / d.width))
            let pg = 0
            if (target.kind === 'end') pg = total - 1
            else if (target.kind === 'fraction') pg = Math.min(total - 1, Math.floor(target.value * total + 1e-6))
            else if (target.kind === 'fragment') {
                const el = doc.getElementById(target.id)
                if (el) pg = Math.min(total - 1, Math.max(0, Math.floor(el.getBoundingClientRect().left / d.width)))
            }
            scroller.scrollLeft = pg * d.width
            setContentHeight(d.height)
            setPages(total)
            setPage(pg)
            if (deviceRef.current) deviceRef.current.scrollTop = 0
            emit(stateRef.current.index, pg, total, total > 1 ? pg / total : 0)
        }
        // from here on, a re-layout (font size, device…) should stay in place
        targetRef.current = { kind: 'fraction', value: stateRef.current.fraction }
        setReady(true)
    }, [emit])

    const handleLoad = useCallback(() => {
        if (!iframeRef.current?.contentDocument?.getElementById('epv-reader-style')) return // blank placeholder
        stateRef.current.index = index
        layout()
        // late image decodes / font swaps can change the page count
        const doc = iframeRef.current?.contentDocument
        const fonts = (doc as unknown as { fonts?: { ready: Promise<unknown> } } | null)?.fonts
        fonts?.ready.then(() => { if (iframeRef.current?.contentDocument === doc) layout() }).catch(() => { /* ignore */ })
    }, [index, layout])

    // Preferences changed → restyle in place (no reload)
    useLayoutEffect(() => {
        if (ready) layout()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [prefs.theme, prefs.fontScale, prefs.device, prefs.flow])

    // Fit the device into the available space
    useLayoutEffect(() => {
        const stage = stageRef.current
        if (!stage) return
        const fit = () => {
            const availW = stage.clientWidth - 32
            const availH = stage.clientHeight - 32
            if (availW <= 0 || availH <= 0) return
            setScale(Math.max(0.2, Math.min(1, availW / device.width, availH / device.height)))
        }
        fit()
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(fit)
        observer.observe(stage)
        return () => observer.disconnect()
    }, [device.width, device.height])

    const openItem = useCallback((nextIndex: number, target: Target) => {
        if (nextIndex < 0 || nextIndex >= buildRef.current.spine.length) return
        targetRef.current = target
        if (nextIndex === stateRef.current.index) {
            layout()
            return
        }
        setReady(false)
        setIndex(nextIndex)
    }, [layout])

    const turn = useCallback((direction: 1 | -1) => {
        const s = stateRef.current
        if (prefsRef.current.flow === 'paginated') {
            const nextPage = s.page + direction
            if (nextPage >= 0 && nextPage < s.pages) {
                const doc = iframeRef.current?.contentDocument
                const scroller = doc?.scrollingElement || doc?.documentElement
                if (scroller) scroller.scrollLeft = nextPage * DEVICES[prefsRef.current.device].width
                setPage(nextPage)
                emit(s.index, nextPage, s.pages, nextPage / s.pages)
                targetRef.current = { kind: 'fraction', value: nextPage / s.pages }
                return
            }
        }
        openItem(s.index + direction, { kind: direction === 1 ? 'start' : (prefsRef.current.flow === 'paginated' ? 'end' : 'start') })
    }, [emit, openItem])

    useImperativeHandle(ref, () => ({
        next: () => turn(1),
        prev: () => turn(-1),
        goTo: (nextIndex: number, fragment?: string) => {
            if (nextIndex === stateRef.current.index && !fragment) return
            openItem(nextIndex, fragment ? { kind: 'fragment', id: fragment } : { kind: 'start' })
        }
    }), [turn, openItem])

    // Pointer: links first, then page-turn zones
    const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
        const doc = iframeRef.current?.contentDocument
        const rect = e.currentTarget.getBoundingClientRect()
        const x = (e.clientX - rect.left) / scale
        const y = (e.clientY - rect.top) / scale
        const link = doc?.elementFromPoint(x, y)?.closest('a[href]')
        if (link && item) {
            const href = link.getAttribute('href') || ''
            if (href.startsWith('#')) {
                openItem(stateRef.current.index, { kind: 'fragment', id: decodeURIComponent(href.slice(1)) })
                return
            }
            if (!/^[a-z][a-z0-9+.-]*:/i.test(href)) {
                const [path, fragment] = href.split('#')
                const target = build.spine.findIndex(s => s.href === resolveHref(item.href, path))
                if (target >= 0) openItem(target, fragment ? { kind: 'fragment', id: decodeURIComponent(fragment) } : { kind: 'start' })
                return
            }
            return // external links are not followed from the preview
        }
        if (prefs.flow === 'paginated') {
            const ratio = (e.clientX - rect.left) / rect.width
            if (ratio < 0.3) turn(-1)
            else if (ratio > 0.7) turn(1)
        }
    }

    const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
        if (prefs.flow !== 'paginated') return
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
        const now = Date.now()
        if (Math.abs(delta) < 12 || now - wheelLockRef.current < 350) return
        wheelLockRef.current = now
        turn(delta > 0 ? 1 : -1)
    }

    const handleScroll = () => {
        if (prefsRef.current.flow !== 'scroll') return
        const box = deviceRef.current
        if (!box) return
        const max = box.scrollHeight - box.clientHeight
        const fraction = max > 0 ? Math.min(1, box.scrollTop / max) : 0
        targetRef.current = { kind: 'fraction', value: fraction }
        emit(stateRef.current.index, 0, 1, fraction)
    }

    const theme = THEMES[prefs.theme]
    const frameHeight = prefs.flow === 'scroll' ? Math.max(contentHeight, device.height) : device.height

    return (
        <div className="epv-stage" ref={stageRef}>
            <div
                ref={deviceRef}
                className={`epv-device epv-device-${prefs.device} ${prefs.flow === 'scroll' ? 'is-scroll' : ''}`}
                style={{ width: device.width * scale, height: device.height * scale, background: theme.bg }}
                onScroll={handleScroll}
            >
                <div className="epv-sizer" style={{ height: frameHeight * scale }}>
                    <iframe
                        ref={iframeRef}
                        key={`${item?.id}`}
                        className="epv-frame"
                        title={item?.title || 'EPUB'}
                        sandbox="allow-same-origin"
                        srcDoc={srcDoc}
                        onLoad={handleLoad}
                        tabIndex={-1}
                        style={{
                            width: device.width,
                            height: frameHeight,
                            transform: `scale(${scale})`,
                            visibility: ready ? 'visible' : 'hidden'
                        }}
                    />
                    <div className="epv-hit" onClick={handleClick} onWheel={handleWheel} data-page={page} data-pages={pages} />
                </div>
            </div>
        </div>
    )
})
