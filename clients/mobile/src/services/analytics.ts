import { debugLog } from '../utils/debug'

/**
 * Analytics Service — local no-op.
 *
 * The app runs fully offline with no accounts, so nothing is tracked or sent
 * to a server. The API is kept so call-sites stay stable; events are only
 * logged in debug mode.
 */

export const track = (
    event: 'app_visit' | 'project_create' | 'project_open' | 'template_select',
    metadata?: Record<string, unknown>
): void => {
    debugLog(`[Analytics] (local, not sent) ${event}`, metadata)
}

/**
 * Track app visit (call once on app load)
 */
export const trackAppVisit = (): void => track('app_visit')

/**
 * Track project creation
 */
export const trackProjectCreate = (template?: string): void =>
    track('project_create', template ? { template } : undefined)

/**
 * Track project open
 */
export const trackProjectOpen = (projectId?: string): void =>
    track('project_open', projectId ? { projectId } : undefined)

/**
 * Track template selection
 */
export const trackTemplateSelect = (template: string): void =>
    track('template_select', { template })
