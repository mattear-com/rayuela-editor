import { useEffect, useRef } from 'react'
import { useEditorStore, type BinderNode } from '../stores/editor'
import { showToast } from '../components/ui/Toast'

const CHECK_INTERVAL = 60_000 // Check every minute

/**
 * Scans all binder nodes for due dates and fires toast + browser notifications
 * for items that are due today, due soon, or overdue.
 * Time-aware: if a time is set, uses the exact timestamp for comparison.
 */
export function useDueDateChecker() {
    const notifiedRef = useRef<Map<string, string>>(new Map())

    useEffect(() => {
        if ('Notification' in window && Notification.permission === 'default') {
            Notification.requestPermission()
        }

        const checkDueDates = () => {
            const { projects } = useEditorStore.getState()
            const now = Date.now()

            const collectNodes = (node: BinderNode, results: { id: string; title: string; dueDate: string }[]) => {
                if (node.dueDate) {
                    results.push({
                        id: node.id,
                        title: node.title || node.name || 'Untitled',
                        dueDate: node.dueDate,
                    })
                }
                node.children?.forEach(c => collectNodes(c, results))
            }

            for (const project of projects) {
                const nodesWithDue: { id: string; title: string; dueDate: string }[] = []
                collectNodes(project.binder, nodesWithDue)

                for (const item of nodesWithDue) {
                    // Time-aware: use exact timestamp if time is included
                    const target = item.dueDate.includes('T')
                        ? new Date(item.dueDate).getTime()
                        : new Date(`${item.dueDate}T23:59:59`).getTime()

                    const diffMs = target - now
                    const diffHours = diffMs / (1000 * 60 * 60)

                    // Determine status based on exact time
                    let status: string | null = null
                    if (diffMs <= 0) {
                        status = 'overdue'
                    } else if (diffHours <= 1) {
                        status = 'due-soon'    // less than 1 hour left
                    } else if (diffHours <= 24) {
                        status = 'today'
                    } else if (diffHours <= 48) {
                        status = 'tomorrow'
                    }

                    if (!status) continue

                    const prevStatus = notifiedRef.current.get(item.id)
                    if (prevStatus === status) continue
                    notifiedRef.current.set(item.id, status)

                    console.log(`[DueDateChecker] 🔔 ${status.toUpperCase()}: "${item.title}" (due=${item.dueDate}, hours=${diffHours.toFixed(1)})`)

                    if (status === 'overdue') {
                        const overdueHours = Math.abs(diffHours)
                        const label = overdueHours < 1
                            ? `${Math.round(overdueHours * 60)}min ago`
                            : overdueHours < 24
                                ? `${Math.round(overdueHours)}h ago`
                                : `${Math.round(overdueHours / 24)}d ago`
                        showToast(`🔴 Overdue: "${item.title}" — ${label}`, 'error', 8000)
                        sendBrowserNotification(`⚠️ Overdue: ${item.title}`, `This document was due ${label}.`)
                    } else if (status === 'due-soon') {
                        const minsLeft = Math.round(diffHours * 60)
                        showToast(`🟠 Due in ${minsLeft}min: "${item.title}"`, 'error', 8000)
                        sendBrowserNotification(`⏰ Due soon: ${item.title}`, `Due in ${minsLeft} minutes!`)
                    } else if (status === 'today') {
                        const hoursLeft = Math.round(diffHours)
                        showToast(`🟡 Due in ${hoursLeft}h: "${item.title}"`, 'info', 8000)
                        sendBrowserNotification(`📅 Due today: ${item.title}`, `Due in ${hoursLeft} hours.`)
                    } else if (status === 'tomorrow') {
                        showToast(`🟡 Due tomorrow: "${item.title}"`, 'info', 8000)
                    }
                }
            }
        }

        const initialTimeout = setTimeout(checkDueDates, 3000)
        const interval = setInterval(checkDueDates, CHECK_INTERVAL)
        return () => { clearTimeout(initialTimeout); clearInterval(interval) }
    }, [])
}

function sendBrowserNotification(title: string, body: string) {
    if ('Notification' in window && Notification.permission === 'granted') {
        try {
            new Notification(title, { body, icon: '/logo192.png', tag: title })
        } catch { /* Safari iOS fallback */ }
    }
}
