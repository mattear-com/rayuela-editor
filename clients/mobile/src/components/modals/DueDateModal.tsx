import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Calendar, Clock, Trash2 } from 'lucide-react'

interface DueDateModalProps {
    isOpen: boolean
    onClose: () => void
    onSave: (date: string | undefined) => void
    currentDate?: string
    nodeTitle: string
}

export function DueDateModal({ isOpen, onClose, onSave, currentDate, nodeTitle }: DueDateModalProps) {
    const parseExisting = () => {
        if (!currentDate) return { date: '', time: '' }
        if (currentDate.includes('T')) {
            const [d, t] = currentDate.split('T')
            return { date: d, time: t.slice(0, 5) }
        }
        return { date: currentDate, time: '' }
    }

    const existing = parseExisting()
    const [date, setDate] = useState(existing.date)
    const [time, setTime] = useState(existing.time)

    if (!isOpen) return null

    const handleSave = () => {
        if (!date) return
        const value = time ? `${date}T${time}` : date
        onSave(value)
        onClose()
    }

    const getRelativeInfo = () => {
        if (!date) return null
        const target = time ? new Date(`${date}T${time}`) : new Date(`${date}T23:59:59`)
        const diff = target.getTime() - Date.now()
        const days = Math.ceil(diff / 86400000)
        if (days < 0) return { text: `${Math.abs(days)}d overdue`, color: '#ef4444', bg: 'rgba(239,68,68,0.1)' }
        if (days === 0) return { text: 'Due today', color: '#f59e0b', bg: 'rgba(245,158,11,0.1)' }
        if (days === 1) return { text: 'Due tomorrow', color: '#f59e0b', bg: 'rgba(245,158,11,0.1)' }
        if (days <= 3) return { text: `${days} days left`, color: '#f59e0b', bg: 'rgba(245,158,11,0.1)' }
        return { text: `${days} days left`, color: '#22c55e', bg: 'rgba(34,197,94,0.1)' }
    }

    const relInfo = getRelativeInfo()

    return createPortal(
        <div className="modal-overlay-mobile" onClick={onClose}>
            <div className="modal-mobile" onClick={e => e.stopPropagation()} style={{ maxWidth: 380 }}>
                <div className="modal-body-mobile" style={{ paddingTop: 28, paddingBottom: 16 }}>
                    {/* Icon */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 20 }}>
                        <div style={{
                            width: 56, height: 56, borderRadius: '50%',
                            background: 'rgba(139,92,246,0.1)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            color: 'var(--color-primary)',
                        }}>
                            <Calendar size={28} />
                        </div>
                    </div>

                    <h3 style={{ textAlign: 'center', margin: '0 0 4px', fontSize: '1.05rem', fontWeight: 600, color: 'var(--color-text)' }}>
                        Set Deadline
                    </h3>
                    <p style={{ textAlign: 'center', color: 'var(--color-text-muted)', fontSize: '0.82rem', margin: '0 0 20px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {nodeTitle}
                    </p>

                    {/* Date */}
                    <div className="form-group-mobile">
                        <label><Calendar size={13} style={{ marginRight: 6, verticalAlign: 'middle' }} />Date</label>
                        <input
                            type="date"
                            className="input-mobile"
                            value={date}
                            onChange={(e) => setDate(e.target.value)}
                        />
                    </div>

                    {/* Time */}
                    <div className="form-group-mobile">
                        <label><Clock size={13} style={{ marginRight: 6, verticalAlign: 'middle' }} />Time (optional)</label>
                        <input
                            type="time"
                            className="input-mobile"
                            value={time}
                            onChange={(e) => setTime(e.target.value)}
                        />
                    </div>

                    {/* Relative Info */}
                    {relInfo && (
                        <div style={{
                            padding: '10px 14px',
                            borderRadius: 12,
                            background: relInfo.bg,
                            fontSize: '0.85rem',
                            fontWeight: 600,
                            color: relInfo.color,
                            textAlign: 'center',
                        }}>
                            {relInfo.text}
                        </div>
                    )}

                    {/* Remove */}
                    {currentDate && (
                        <button
                            onClick={() => { onSave(undefined); onClose() }}
                            style={{
                                marginTop: 12, display: 'flex', alignItems: 'center', justifyContent: 'center',
                                gap: 6, padding: '10px 14px', border: '1px solid rgba(239,68,68,0.2)',
                                background: 'rgba(239,68,68,0.06)', color: '#ef4444', borderRadius: 12,
                                cursor: 'pointer', fontSize: '0.85rem', fontWeight: 500, width: '100%',
                            }}
                        >
                            <Trash2 size={14} /> Remove Deadline
                        </button>
                    )}
                </div>

                <div className="modal-footer-mobile">
                    <button className="btn-cancel" onClick={onClose}>Cancel</button>
                    <button className="btn-save" disabled={!date} onClick={handleSave}>Save</button>
                </div>
            </div>
        </div>,
        document.body
    )
}
