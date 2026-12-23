import type { NodeViewProps } from '@tiptap/react'
import { useTranslation } from 'react-i18next'
import { NodeViewWrapper } from '@tiptap/react'
import { useEffect, useRef, useState } from 'react'
import { resolveImage, registerImage } from '../../utils/imageRegistry'
import { useEditorStore } from '../../stores/editor'

export function ResizableImage(props: NodeViewProps) {
    const { t } = useTranslation()
    const { node, updateAttributes, selected } = props
    const [isResizing, setIsResizing] = useState(false)
    const [startX, setStartX] = useState(0)
    const [startWidth, setStartWidth] = useState(0)
    const imageRef = useRef<HTMLImageElement>(null)
    const getDocumentImage = useEditorStore(s => s.getDocumentImage)
    const addDocumentImage = useEditorStore(s => s.addDocumentImage)
    const currentProjectId = useEditorStore(s => s.currentProjectId)
    const currentDocumentId = useEditorStore(s => s.currentDocumentId)

    const textAlign = node.attrs.textAlign || 'left'
    const width = node.attrs.width || '70%'

    // Resolve rayuela-img:// protocol to blob URL
    const rawSrc = node.attrs.src || ''
    const isBase64 = rawSrc.startsWith('data:image/')

    const resolveSrc = (src: string): string | null => {
        if (!src.startsWith('rayuela-img://')) return src
        const nodeId = src.replace('rayuela-img://', '')
        const cached = resolveImage(nodeId)
        if (cached) return cached
        const base64 = getDocumentImage(nodeId)
        if (base64) return registerImage(nodeId, base64)
        return null // not resolved yet
    }

    const [src, setSrc] = useState(() => resolveSrc(rawSrc) || rawSrc)

    // Externalize base64 image → save to binder, replace src with rayuela-img://
    const handleExternalize = (e: React.MouseEvent) => {
        e.stopPropagation()
        if (!isBase64 || !currentProjectId || !currentDocumentId) return

        // Store image in the binder as a child image node
        const imageId = addDocumentImage(currentProjectId, currentDocumentId, rawSrc)

        // Register in image registry for immediate display
        const blobUrl = registerImage(imageId, rawSrc)
        setSrc(blobUrl)

        // Update TipTap node src to rayuela-img://
        updateAttributes({ src: `rayuela-img://${imageId}` })
    }

    // Retry resolution if needed (handles timing when cache wasn't populated yet)
    useEffect(() => {
        const resolved = resolveSrc(rawSrc)
        if (resolved) { setSrc(resolved); return }

        // If still unresolved, retry after a short delay
        if (rawSrc.startsWith('rayuela-img://')) {
            const timer = setTimeout(() => {
                const retry = resolveSrc(rawSrc)
                if (retry) setSrc(retry)
            }, 100)
            return () => clearTimeout(timer)
        }
    }, [rawSrc, getDocumentImage])

    // Listen for image replacement events to refresh live in editor
    useEffect(() => {
        if (!rawSrc.startsWith('rayuela-img://')) return
        const nodeId = rawSrc.replace('rayuela-img://', '')
        const handler = (e: Event) => {
            const detail = (e as CustomEvent).detail
            if (detail?.nodeId === nodeId) {
                const newUrl = resolveImage(nodeId)
                if (newUrl) setSrc(newUrl)
            }
        }
        window.addEventListener('rayuela:image-replaced', handler)
        return () => window.removeEventListener('rayuela:image-replaced', handler)
    }, [rawSrc])

    useEffect(() => {
        if (!isResizing) return

        const onMouseMove = (e: MouseEvent) => {
            const diff = e.clientX - startX
            let newWidth = startWidth + diff
            if (newWidth < 100) newWidth = 100
            updateAttributes({ width: `${newWidth}px` })
        }

        const onMouseUp = () => {
            setIsResizing(false)
        }

        document.addEventListener('mousemove', onMouseMove)
        document.addEventListener('mouseup', onMouseUp)

        return () => {
            document.removeEventListener('mousemove', onMouseMove)
            document.removeEventListener('mouseup', onMouseUp)
        }
    }, [isResizing, startX, startWidth, updateAttributes])

    const onResizeStart = (e: React.MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        setIsResizing(true)
        setStartX(e.clientX)
        if (imageRef.current) {
            setStartWidth(imageRef.current.offsetWidth)
        }
    }

    return (
        <NodeViewWrapper
            className={`resizable-image-wrapper align-${textAlign}`}
            data-align={textAlign}
        >
            <div
                className="resizable-image-inner"
                style={{
                    width: width,
                    maxWidth: '100%'
                }}
            >
                <img
                    ref={imageRef}
                    src={src}
                    alt={node.attrs.alt}
                    style={{
                        width: '100%',
                        display: 'block',
                        borderRadius: '8px',
                        boxShadow: selected ? '0 0 0 3px var(--color-primary)' : 'none',
                    }}
                    className="editor-image"
                />

                {(selected || isResizing) && (
                    <div
                        className="resize-handle"
                        onMouseDown={onResizeStart}
                        style={{
                            position: 'absolute',
                            right: '-6px',
                            bottom: '10%',
                            top: '10%',
                            width: '12px',
                            cursor: 'ew-resize',
                            background: 'rgba(0,0,0,0.1)',
                            border: '1px solid rgba(255,255,255,0.5)',
                            borderRadius: '4px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            zIndex: 10
                        }}
                    >
                        <div style={{ width: '2px', height: '12px', background: 'white', borderRadius: '1px' }} />
                    </div>
                )}

                {/* Externalize base64 image → save to binder as rayuela-img:// */}
                {selected && isBase64 && (
                    <button
                        onClick={handleExternalize}
                        style={{
                            position: 'absolute',
                            top: '8px',
                            left: '8px',
                            height: '32px',
                            borderRadius: '8px',
                            border: 'none',
                            background: 'rgba(0,0,0,0.6)',
                            color: 'white',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '4px',
                            padding: '0 10px',
                            zIndex: 10,
                            backdropFilter: 'blur(4px)',
                            fontSize: '12px',
                            fontWeight: 500,
                        }}
                        title={t('resizableImage.externalize')}
                    >
                        📦 Externalize
                    </button>
                )}

                {/* Open in modal button — only for rayuela-img:// images */}
                {selected && rawSrc.startsWith('rayuela-img://') && (
                    <button
                        onClick={(e) => {
                            e.stopPropagation()
                            const nodeId = rawSrc.replace('rayuela-img://', '')
                            window.dispatchEvent(new CustomEvent('rayuela:open-image-modal', { detail: { nodeId } }))
                        }}
                        style={{
                            position: 'absolute',
                            top: '8px',
                            right: '8px',
                            width: '32px',
                            height: '32px',
                            borderRadius: '8px',
                            border: 'none',
                            background: 'rgba(0,0,0,0.6)',
                            color: 'white',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            zIndex: 10,
                            backdropFilter: 'blur(4px)',
                            fontSize: '16px',
                        }}
                        title={t('resizableImage.openImage')}
                    >
                        🔍
                    </button>
                )}
            </div>

            <style>{`
                .resizable-image-wrapper {
                    display: flex;
                    width: 100%;
                    position: relative;
                    line-height: 0;
                    margin: 12px 0;
                }
                .resizable-image-wrapper.align-left {
                    justify-content: flex-start;
                }
                .resizable-image-wrapper.align-center {
                    justify-content: center;
                }
                .resizable-image-wrapper.align-right {
                    justify-content: flex-end;
                }
                .resizable-image-inner {
                    position: relative;
                    display: block;
                    flex-shrink: 0;
                }
            `}</style>
        </NodeViewWrapper>
    )
}
