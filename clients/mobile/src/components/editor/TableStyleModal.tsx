import { useState, useEffect } from 'react'
import { Settings } from 'lucide-react'
import type { Editor } from '@tiptap/react'
import type { TableWidth, TableBorderStyle, TableAlignment, TableStyleAttrs } from '../../extensions/customTable'
import { findParentNodeClosestToPos } from '@tiptap/core'

interface TableStyleModalProps {
    editor: Editor
    isOpen: boolean
    onClose: () => void
}

export function TableStyleModal({ editor, isOpen, onClose }: TableStyleModalProps) {
    const [tableWidth, setTableWidth] = useState<TableWidth>('100')
    const [tableStyle, setTableStyle] = useState<TableBorderStyle>('default')
    const [tableAlign, setTableAlign] = useState<TableAlignment>('left')
    const [zebraRows, setZebraRows] = useState(false)
    const [compactMode, setCompactMode] = useState(false)

    // Read current table attributes when modal opens
    useEffect(() => {
        if (!isOpen || !editor) return
        const { selection } = editor.state
        const tableNode = findParentNodeClosestToPos(selection.$from, (node) => {
            return node.type.name === 'table'
        })
        if (tableNode) {
            const attrs = tableNode.node.attrs
            setTableWidth(attrs.tableWidth || '100')
            setTableStyle(attrs.tableStyle || 'default')
            setTableAlign(attrs.tableAlign || 'left')
            setZebraRows(attrs.zebraRows || false)
            setCompactMode(attrs.compactMode || false)
        }
    }, [isOpen, editor])

    const applyStyle = (attrs: TableStyleAttrs) => {
        editor.chain().focus().setTableStyle(attrs).run()
    }

    const handleWidthChange = (value: TableWidth) => {
        setTableWidth(value)
        applyStyle({ tableWidth: value })
    }

    const handleStyleChange = (value: TableBorderStyle) => {
        setTableStyle(value)
        applyStyle({ tableStyle: value })
    }

    const handleAlignChange = (value: TableAlignment) => {
        setTableAlign(value)
        applyStyle({ tableAlign: value })
    }

    const handleZebraChange = (value: boolean) => {
        setZebraRows(value)
        applyStyle({ zebraRows: value })
    }

    const handleCompactChange = (value: boolean) => {
        setCompactMode(value)
        applyStyle({ compactMode: value })
    }

    if (!isOpen) return null

    return (
        <div className="modal-overlay-mobile" onClick={onClose}>
            <div className="entity-tooltip-modal table-style-modal" onClick={(e) => e.stopPropagation()}>
                <div className="modal-header-mobile">
                    <h2><Settings size={20} /> Table Style</h2>
                    <button className="close-btn" onClick={onClose}>×</button>
                </div>
                <div className="modal-body-mobile">
                    {/* Width */}
                    <div className="table-style-section">
                        <label className="table-style-label">Width</label>
                        <div className="table-style-options">
                            {([
                                { value: 'auto', label: 'Auto' },
                                { value: '50', label: '50%' },
                                { value: '75', label: '75%' },
                                { value: '100', label: '100%' },
                            ] as { value: TableWidth; label: string }[]).map((opt) => (
                                <button
                                    key={opt.value}
                                    className={`table-style-option ${tableWidth === opt.value ? 'active' : ''}`}
                                    onClick={() => handleWidthChange(opt.value)}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Border Style */}
                    <div className="table-style-section">
                        <label className="table-style-label">Borders</label>
                        <div className="table-style-options">
                            {([
                                { value: 'default', label: 'All' },
                                { value: 'rows-only', label: 'Rows' },
                                { value: 'outer-only', label: 'Outer' },
                                { value: 'borderless', label: 'None' },
                            ] as { value: TableBorderStyle; label: string }[]).map((opt) => (
                                <button
                                    key={opt.value}
                                    className={`table-style-option ${tableStyle === opt.value ? 'active' : ''}`}
                                    onClick={() => handleStyleChange(opt.value)}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Alignment */}
                    <div className="table-style-section">
                        <label className="table-style-label">Alignment</label>
                        <div className="table-style-options">
                            {([
                                { value: 'left', label: 'Left' },
                                { value: 'center', label: 'Center' },
                            ] as { value: TableAlignment; label: string }[]).map((opt) => (
                                <button
                                    key={opt.value}
                                    className={`table-style-option ${tableAlign === opt.value ? 'active' : ''}`}
                                    onClick={() => handleAlignChange(opt.value)}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Toggle switches */}
                    <div className="table-style-section">
                        <div className="table-style-toggle-row">
                            <label className="table-style-label">Zebra Rows</label>
                            <button
                                className={`table-style-toggle ${zebraRows ? 'active' : ''}`}
                                onClick={() => handleZebraChange(!zebraRows)}
                            >
                                <span className="toggle-track">
                                    <span className="toggle-thumb" />
                                </span>
                            </button>
                        </div>
                    </div>

                    <div className="table-style-section">
                        <div className="table-style-toggle-row">
                            <label className="table-style-label">Compact</label>
                            <button
                                className={`table-style-toggle ${compactMode ? 'active' : ''}`}
                                onClick={() => handleCompactChange(!compactMode)}
                            >
                                <span className="toggle-track">
                                    <span className="toggle-thumb" />
                                </span>
                            </button>
                        </div>
                    </div>
                </div>
                <div className="modal-footer-mobile">
                    <button className="btn-save" onClick={onClose}>
                        Done
                    </button>
                </div>
            </div>
        </div>
    )
}
