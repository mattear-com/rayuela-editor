// Template Types for Rayuela Editor
import { BinderNode, ProjectMetadata } from '../stores/editor'

export type TemplateCategory =
    | 'fiction'
    | 'screenwriting'
    | 'academic'
    | 'nonfiction'
    | 'custom'

export interface ProjectTemplate {
    id: string
    slug: string                    // "novel", "screenplay", etc.
    icon: string                    // Emoji
    category: TemplateCategory | null // null for "blank"
    i18n: {
        [locale: string]: {
            name: string
            description: string
        }
    }
    binder: BinderNode              // Initial project structure
    defaultMetadata?: Partial<ProjectMetadata>
    tags?: string[]                 // For search
}

export interface TemplateRegistry {
    templates: ProjectTemplate[]
}
