// Template Registry - Central export of all templates
import { ProjectTemplate, TemplateCategory } from './types'
import { createBlankTemplate } from './builtin/blank'
import { createNovelTemplate } from './builtin/novel'
import { createShortStoryTemplate } from './builtin/shortStory'
import { createScreenplayTemplate } from './builtin/screenplay'
import { createThesisTemplate } from './builtin/thesis'

// Re-export types
export * from './types'

// Get all builtin templates
export const getBuiltinTemplates = (): ProjectTemplate[] => [
    createBlankTemplate(),
    createNovelTemplate(),
    createShortStoryTemplate(),
    createScreenplayTemplate(),
    createThesisTemplate(),
]

// Get template by ID
export const getTemplateById = (id: string): ProjectTemplate | undefined => {
    return getBuiltinTemplates().find(t => t.id === id)
}

// Get template by slug
export const getTemplateBySlug = (slug: string): ProjectTemplate | undefined => {
    return getBuiltinTemplates().find(t => t.slug === slug)
}

// Get templates by category
export const getTemplatesByCategory = (category: TemplateCategory | null): ProjectTemplate[] => {
    const templates = getBuiltinTemplates()
    if (category === null) {
        return templates // Return all if no category specified
    }
    return templates.filter(t => t.category === category)
}

// Get all unique categories
export const getAllCategories = (): (TemplateCategory | null)[] => {
    const templates = getBuiltinTemplates()
    const categories = new Set(templates.map(t => t.category))
    return Array.from(categories)
}

// Category display info
export const categoryInfo: Record<TemplateCategory, { icon: string; order: number }> = {
    fiction: { icon: '📚', order: 1 },
    screenwriting: { icon: '🎬', order: 2 },
    academic: { icon: '🎓', order: 3 },
    nonfiction: { icon: '📝', order: 4 },
    custom: { icon: '⭐', order: 5 },
}
