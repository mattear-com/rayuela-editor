import { debugLog } from '../utils/debug'

/**
 * Telemetry Service — local no-op.
 *
 * The app runs fully offline with no accounts, so usage events are no longer
 * sent anywhere. The tracking API is kept so call-sites stay stable; events
 * are only logged in debug mode.
 */

type TelemetryEvent =
    | 'feature_use'
    | 'compile_export'
    | 'ai_chat'
    | 'session_heartbeat'
    | 'layout_change'
    | 'doc_edit'
    // Extended events
    | 'project_save'
    | 'project_delete'
    | 'project_import'
    | 'file_import'
    | 'scrivener_import'
    | 'scrivener_export'
    | 'snapshot_create'
    | 'snapshot_restore'
    | 'entity_create'
    | 'comment_add'
    | 'search_global'
    | 'search_find_replace'
    | 'spell_check'
    | 'dictation_start'
    | 'goal_set'
    | 'writing_tools_use'
    | 'settings_change'

export const trackUsage = (event: TelemetryEvent, metadata?: Record<string, unknown>): void => {
    debugLog(`[Telemetry] (local, not sent) ${event}`, metadata)
}

// ═══════════════════════════════════════════
// Convenience helpers — Original
// ═══════════════════════════════════════════

export const trackFeature = (feature: string): void =>
    trackUsage('feature_use', { feature })

export const trackExport = (format: string): void =>
    trackUsage('compile_export', { format })

export const trackAIChat = (model: string): void =>
    trackUsage('ai_chat', { model })

export const trackLayoutChange = (mode: string): void =>
    trackUsage('layout_change', { mode })

export const trackDocEdit = (): void =>
    trackUsage('doc_edit')

// ═══════════════════════════════════════════
// Convenience helpers — Extended
// ═══════════════════════════════════════════

export const trackImport = (format: string): void =>
    trackUsage('file_import', { format })

export const trackProjectSave = (method: string): void =>
    trackUsage('project_save', { method })

export const trackProjectDelete = (): void =>
    trackUsage('project_delete')

export const trackProjectImport = (format: string): void =>
    trackUsage('project_import', { format })

export const trackScrivenerImport = (): void =>
    trackUsage('scrivener_import')

export const trackScrivenerExport = (): void =>
    trackUsage('scrivener_export')

export const trackSnapshot = (action: 'create' | 'restore'): void =>
    trackUsage(action === 'create' ? 'snapshot_create' : 'snapshot_restore')

export const trackEntity = (action: string): void =>
    trackUsage('entity_create', { action })

export const trackComment = (): void =>
    trackUsage('comment_add')

export const trackSearch = (type: 'global' | 'find_replace'): void =>
    trackUsage(type === 'global' ? 'search_global' : 'search_find_replace')

export const trackSpellCheck = (): void =>
    trackUsage('spell_check')

export const trackDictation = (): void =>
    trackUsage('dictation_start')

export const trackGoal = (type: string): void =>
    trackUsage('goal_set', { type })

export const trackWritingTools = (tool: string): void =>
    trackUsage('writing_tools_use', { tool })

export const trackSettings = (setting: string): void =>
    trackUsage('settings_change', { setting })

/** Heartbeat is a no-op in the local app. */
export const startHeartbeat = (): void => { }

export const stopHeartbeat = (): void => { }
